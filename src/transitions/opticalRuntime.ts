import type { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import {
  cloneOpticalConfig,
  evaluateTemporalEnvelope,
  OPTICAL_PRESETS,
  ZERO_OPTICAL_UNIFORM_STATE,
  type OpticalEnvelopeSnapshot,
  type OpticalPresetId,
  type OpticalShaderUniformState,
  type OpticalTransitionConfig,
} from './opticalConfig';
import type { Phase4CompositeHookParams } from './types';

export interface Phase4ExtendedHookParams extends Phase4CompositeHookParams {
  pipeline?: RenderPipeline | null;
  elapsedTime?: number;
  lastFrameDurationMs?: number;
  gpuFrameMs?: number | null;
  reducedMotion?: boolean;
}

export class OpticalPhase4Runtime {
  private config: OpticalTransitionConfig = cloneOpticalConfig(OPTICAL_PRESETS['clean-baseline']);
  private adaptiveQualityTier = 1; // 1 = high, 0.5 = medium, 0 = bypass
  private overBudgetFrames = 0;
  private underBudgetFrames = 0;
  private lastEnvelope: OpticalEnvelopeSnapshot = {
    glassEnvelope: 0,
    warpEnvelope: 0,
    glassEffective: 0,
    warpEffective: 0,
    active: false,
    effectiveQuality: 'bypass',
    velocityFactor: 1,
  };
  private readonly lastUniformState: OpticalShaderUniformState = { ...ZERO_OPTICAL_UNIFORM_STATE };

  getConfig(): OpticalTransitionConfig {
    return cloneOpticalConfig(this.config);
  }

  setConfig(nextConfig: OpticalTransitionConfig) {
    this.config = cloneOpticalConfig(nextConfig);
  }

  applyPreset(presetId: OpticalPresetId) {
    this.config = cloneOpticalConfig(OPTICAL_PRESETS[presetId]);
  }

  getLastEnvelope(): OpticalEnvelopeSnapshot {
    return { ...this.lastEnvelope };
  }

  getAdaptiveQualityTier(): number {
    return this.adaptiveQualityTier;
  }

  resetBudgetTracker() {
    this.adaptiveQualityTier = 1;
    this.overBudgetFrames = 0;
    this.underBudgetFrames = 0;
  }

  private resolveEffectiveQualityTier(
    frameMs: number,
    gpuMs: number | null,
    reducedMotion: boolean,
  ): number {
    if (reducedMotion || this.config.quality === 'bypass') {
      return 0;
    }
    if (this.config.quality === 'high') {
      return 1;
    }
    if (this.config.quality === 'medium') {
      return 0.5;
    }

    // Auto quality hysteresis: step down smoothly under sustained budget pressure (< 1 ms optical budget guard).
    const measuredFrameMs = gpuMs !== null && gpuMs > 0 ? Math.max(frameMs, gpuMs) : frameMs;
    if (measuredFrameMs > 34) {
      this.overBudgetFrames += 1;
      this.underBudgetFrames = 0;
      if (this.overBudgetFrames >= 4) {
        this.adaptiveQualityTier = 0;
      } else if (this.overBudgetFrames >= 2 && this.adaptiveQualityTier > 0.5) {
        this.adaptiveQualityTier = 0.5;
      }
    } else if (measuredFrameMs > 22) {
      this.overBudgetFrames += 1;
      this.underBudgetFrames = 0;
      if (this.overBudgetFrames >= 3 && this.adaptiveQualityTier > 0.5) {
        this.adaptiveQualityTier = 0.5;
      }
    } else if (measuredFrameMs > 0 && measuredFrameMs < 15.5) {
      this.underBudgetFrames += 1;
      this.overBudgetFrames = 0;
      if (this.underBudgetFrames >= 6 && this.adaptiveQualityTier < 1) {
        this.adaptiveQualityTier = Math.min(1, this.adaptiveQualityTier + 0.5);
      }
    }
    return this.adaptiveQualityTier;
  }

  evaluate(params: Phase4ExtendedHookParams): OpticalShaderUniformState {
    const {
      progress,
      projectedLensCenter,
      cameraVelocity,
      elapsedTime = 0,
      lastFrameDurationMs = 0,
      gpuFrameMs = null,
      reducedMotion = false,
      pipeline = null,
    } = params;

    const qualityTier = this.resolveEffectiveQualityTier(
      lastFrameDurationMs,
      gpuFrameMs,
      reducedMotion,
    );

    const master = Math.max(0, this.config.masterIntensity);
    const { liquidGlass, spatialCompression } = this.config;

    const glassEnvelope =
      liquidGlass.enabled && master > 0.0001 && qualityTier > 0
        ? evaluateTemporalEnvelope(
            progress,
            liquidGlass.startProgress,
            liquidGlass.peakProgress,
            liquidGlass.endProgress,
            liquidGlass.attackEasing,
            liquidGlass.decayEasing,
          )
        : 0;

    const warpEnvelope =
      spatialCompression.enabled && master > 0.0001 && qualityTier > 0
        ? evaluateTemporalEnvelope(
            progress,
            spatialCompression.startProgress,
            spatialCompression.peakProgress,
            spatialCompression.endProgress,
            spatialCompression.attackEasing,
            spatialCompression.decayEasing,
          )
        : 0;

    // Velocity-driven scaling for Spatial Compression: keeps paused scrubs inspectable cleanly
    // while boosting response naturally with forward lens approach speed.
    const normalizedVelocity = Math.min(1.6, Math.max(0, cameraVelocity) / 4.5);
    const velInfluence = Math.max(0, spatialCompression.velocityInfluence);
    const velocityFactor =
      cameraVelocity <= 0.0001
        ? 1.0
        : Math.max(0.35, (1.0 - Math.min(0.65, velInfluence * 0.5)) + normalizedVelocity * velInfluence * 0.85);

    const glassEffective = glassEnvelope * liquidGlass.intensity * master;
    const warpEffective = warpEnvelope * spatialCompression.intensity * master * velocityFactor;

    const active = qualityTier > 0 && (glassEffective > 0.0001 || warpEffective > 0.0001);

    this.lastEnvelope = {
      glassEnvelope,
      warpEnvelope,
      glassEffective,
      warpEffective,
      active,
      effectiveQuality: qualityTier >= 0.75 ? 'high' : qualityTier >= 0.25 ? 'medium' : 'bypass',
      velocityFactor,
    };

    if (!active) {
      Object.assign(this.lastUniformState, ZERO_OPTICAL_UNIFORM_STATE);
      pipeline?.setOpticalState(ZERO_OPTICAL_UNIFORM_STATE);
      return this.lastUniformState;
    }

    this.lastUniformState.active = true;
    this.lastUniformState.qualityTier = qualityTier;
    this.lastUniformState.center = [projectedLensCenter.x, projectedLensCenter.y];
    this.lastUniformState.time = elapsedTime;

    this.lastUniformState.glassEffective = glassEffective;
    this.lastUniformState.glassCurvature = liquidGlass.curvature;
    this.lastUniformState.glassRadius = liquidGlass.radius;
    this.lastUniformState.glassFalloff = liquidGlass.falloff;
    this.lastUniformState.glassMovementSpeed = liquidGlass.movementSpeed;
    this.lastUniformState.glassCenterProtection = liquidGlass.centerProtection;

    this.lastUniformState.warpEffective = warpEffective;
    this.lastUniformState.warpRadialCompression = spatialCompression.radialCompression;
    this.lastUniformState.warpPeripheralStretch = spatialCompression.peripheralStretch;
    this.lastUniformState.warpRadius = spatialCompression.radius;
    this.lastUniformState.warpCentralSharpness = spatialCompression.centralSharpness;
    this.lastUniformState.warpFalloff = spatialCompression.falloff;

    pipeline?.setOpticalState(this.lastUniformState);
    return this.lastUniformState;
  }

  clearPipeline(pipeline?: RenderPipeline | null) {
    this.lastEnvelope = {
      ...this.lastEnvelope,
      glassEnvelope: 0,
      warpEnvelope: 0,
      glassEffective: 0,
      warpEffective: 0,
      active: false,
    };
    Object.assign(this.lastUniformState, ZERO_OPTICAL_UNIFORM_STATE);
    pipeline?.setOpticalState(ZERO_OPTICAL_UNIFORM_STATE);
  }
}
