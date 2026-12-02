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
import { perfMark, perfMeasure } from './perfMarks';

export interface Phase4ExtendedHookParams extends Phase4CompositeHookParams {
  pipeline?: RenderPipeline | null;
  elapsedTime?: number;
  lastFrameDurationMs?: number;
  gpuFrameMs?: number | null;
  reducedMotion?: boolean;
}

export class OpticalPhase4Runtime {
  private config: OpticalTransitionConfig = cloneOpticalConfig(OPTICAL_PRESETS['steven-reference']);
  private adaptiveQualityTier = 1; // 1 = high, 0.5 = medium, 0 = bypass
  private overBudgetFrames = 0;
  private underBudgetFrames = 0;
  private recordedFirstStevenEffect = false;
  private recordedPeakStevenEffect = false;
  private lastEnvelope: OpticalEnvelopeSnapshot = {
    scope: 'destination-only',
    glassEnvelope: 0,
    warpEnvelope: 0,
    waveEnvelope: 0,
    dispersionEnvelope: 0,
    anamorphicEnvelope: 0,
    radialBlurEnvelope: 0,
    glassEffective: 0,
    warpEffective: 0,
    waveEffective: 0,
    dispersionEffective: 0,
    anamorphicEffective: 0,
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

  getLastUniformState(): OpticalShaderUniformState {
    return { ...this.lastUniformState };
  }

  getAdaptiveQualityTier(): number {
    return this.adaptiveQualityTier;
  }

  resetBudgetTracker() {
    this.adaptiveQualityTier = 1;
    this.overBudgetFrames = 0;
    this.underBudgetFrames = 0;
    this.recordedFirstStevenEffect = false;
    this.recordedPeakStevenEffect = false;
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
    if (
      this.config.stevenReference.enabled &&
      this.config.quality === 'auto' &&
      this.adaptiveQualityTier === 0
    ) {
      this.adaptiveQualityTier = 0.5;
    }
    return this.adaptiveQualityTier;
  }

  evaluate(params: Phase4ExtendedHookParams): OpticalShaderUniformState {
    const {
      progress,
      projectedLensCenter,
      cameraVelocity,
      phase = 'APPROACH',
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
    const {
      scope,
      liquidGlass,
      spatialCompression,
      gravitationalWave,
      prismaticDispersion,
      anamorphicWarp,
    } = this.config;

    const env = (cfg: {
      enabled: boolean;
      startProgress: number;
      peakProgress: number;
      endProgress: number;
      attackEasing: Parameters<typeof evaluateTemporalEnvelope>[4];
      decayEasing: Parameters<typeof evaluateTemporalEnvelope>[5];
    }) =>
      cfg.enabled && master > 0.0001 && qualityTier > 0
        ? evaluateTemporalEnvelope(
            progress,
            cfg.startProgress,
            cfg.peakProgress,
            cfg.endProgress,
            cfg.attackEasing,
            cfg.decayEasing,
          )
        : 0;

    const glassEnvelope = env(liquidGlass);
    const warpEnvelope = env(spatialCompression);
    const waveEnvelope = env(gravitationalWave);
    const dispersionEnvelope = env(prismaticDispersion);
    const anamorphicEnvelope = env(anamorphicWarp);
    const steven = this.config.stevenReference;
    const radialBlurEnvelope =
      steven.enabled && master > 0.0001 && qualityTier > 0
        ? evaluateTemporalEnvelope(
            progress,
            0,
            steven.peakProgress,
            steven.decayProgress,
            'easeInCubic',
            'easeInOutCubic',
          )
        : 0;

    const computeVelFactor = (influence: number) => {
      const normalizedVelocity = Math.min(1.6, Math.max(0, cameraVelocity) / 4.5);
      const inf = Math.max(0, influence);
      if (cameraVelocity <= 0.0001) return 1.0;
      return Math.max(0.35, 1.0 - Math.min(0.65, inf * 0.5) + normalizedVelocity * inf * 0.85);
    };

    const warpVelFactor = computeVelFactor(spatialCompression.velocityInfluence);
    const dispVelFactor = computeVelFactor(prismaticDispersion.velocityInfluence);

    const glassEffective = glassEnvelope * liquidGlass.intensity * master;
    const warpEffective = warpEnvelope * spatialCompression.intensity * master * warpVelFactor;
    const waveEffective = waveEnvelope * gravitationalWave.intensity * master;
    const dispersionEffective = dispersionEnvelope * prismaticDispersion.intensity * master * dispVelFactor;
    const anamorphicEffective = anamorphicEnvelope * anamorphicWarp.intensity * master;
    const normalizedMotionVelocity = Math.min(1, Math.max(0, cameraVelocity) / 8);
    const radialBlurEffective =
      radialBlurEnvelope *
      steven.radialBlurIntensity *
      master *
      (cameraVelocity > 0.0001 ? normalizedMotionVelocity : 0);
    if (steven.enabled && radialBlurEffective > 0.0001 && !this.recordedFirstStevenEffect) {
      this.recordedFirstStevenEffect = true;
      perfMark('mybi:first-optical-effect', {
        presetId: this.config.presetId,
        scope,
        qualityTier,
        radialBlurEffective,
        radialBlurEnvelope,
        cameraVelocity,
        progress,
      });
      perfMeasure('mybi:click-to-first-optical-effect', 'mybi:explore-click', 'mybi:first-optical-effect');
      perfMeasure('mybi:approach-to-first-optical-effect', 'mybi:approach-start', 'mybi:first-optical-effect');
    }
    if (
      steven.enabled &&
      radialBlurEffective > 0.0001 &&
      progress >= steven.peakProgress &&
      !this.recordedPeakStevenEffect
    ) {
      this.recordedPeakStevenEffect = true;
      perfMark('mybi:peak-optical-effect', {
        presetId: this.config.presetId,
        scope,
        qualityTier,
        radialBlurEffective,
        radialBlurEnvelope,
        cameraVelocity,
        progress,
      });
    }

    const active =
      qualityTier > 0 &&
      (glassEffective > 0.0001 ||
        warpEffective > 0.0001 ||
        waveEffective > 0.0001 ||
        dispersionEffective > 0.0001 ||
        anamorphicEffective > 0.0001 ||
        radialBlurEffective > 0.0001);

    this.lastEnvelope = {
      scope,
      glassEnvelope,
      warpEnvelope,
      waveEnvelope,
      dispersionEnvelope,
      anamorphicEnvelope,
      radialBlurEnvelope,
      glassEffective,
      warpEffective,
      waveEffective,
      dispersionEffective,
      anamorphicEffective,
      active,
      effectiveQuality: qualityTier >= 0.75 ? 'high' : qualityTier >= 0.25 ? 'medium' : 'bypass',
      velocityFactor: warpVelFactor,
    };

    if (!active) {
      Object.assign(this.lastUniformState, ZERO_OPTICAL_UNIFORM_STATE, { scope });
      pipeline?.setOpticalState(ZERO_OPTICAL_UNIFORM_STATE);
      return this.lastUniformState;
    }

    this.lastUniformState.active = true;
    this.lastUniformState.scope = scope;
    this.lastUniformState.qualityTier = qualityTier;
    this.lastUniformState.center = [projectedLensCenter.x, projectedLensCenter.y];
    this.lastUniformState.time = elapsedTime;
    this.lastUniformState.progress = progress;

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

    this.lastUniformState.waveEffective = waveEffective;
    this.lastUniformState.waveAmplitude = gravitationalWave.amplitude;
    this.lastUniformState.waveFrequency = gravitationalWave.frequency;
    this.lastUniformState.waveSpeed = gravitationalWave.speed;
    this.lastUniformState.waveWidth = gravitationalWave.width;
    this.lastUniformState.waveRadius = gravitationalWave.radius;
    this.lastUniformState.waveFalloff = gravitationalWave.falloff;
    this.lastUniformState.waveDirection = gravitationalWave.direction === 'inward' ? -1 : 1;

    this.lastUniformState.dispersionEffective = dispersionEffective;
    this.lastUniformState.dispersionRadialFalloff = prismaticDispersion.radialFalloff;
    this.lastUniformState.dispersionChannelSeparation = prismaticDispersion.channelSeparation;
    this.lastUniformState.dispersionCentralProtection = prismaticDispersion.centralProtection;

    this.lastUniformState.anamorphicEffective = anamorphicEffective;
    this.lastUniformState.anamorphicHorizontal = anamorphicWarp.horizontalStrength;
    this.lastUniformState.anamorphicVertical = anamorphicWarp.verticalStrength;
    this.lastUniformState.anamorphicAngleRad = (anamorphicWarp.angleDeg * Math.PI) / 180;
    this.lastUniformState.anamorphicRadius = anamorphicWarp.radius;
    this.lastUniformState.anamorphicFalloff = anamorphicWarp.falloff;
    this.lastUniformState.radialBlurEffective = radialBlurEffective;
    this.lastUniformState.radialBlurRadius = steven.blurRadius;
    this.lastUniformState.radialBlurSamples = Math.min(
      steven.sampleCount,
      qualityTier >= 0.75 ? 12 : 8,
    );
    this.lastUniformState.radialChromaticDispersion = steven.chromaticDispersion;
    this.lastUniformState.radialBarrelDistortion = steven.barrelDistortion;

    // Avoid double distortion: in Full Frame during APPROACH (when home scene runs the unified full-frame pass),
    // keep RenderPipeline's destination buffer undistorted; carry into fullscreen pipeline at CROSSOVER/SETTLING.
    if (scope === 'full-frame' && phase === 'APPROACH') {
      pipeline?.setOpticalState(ZERO_OPTICAL_UNIFORM_STATE);
    } else {
      pipeline?.setOpticalState(this.lastUniformState);
    }

    return this.lastUniformState;
  }

  clearPipeline(pipeline?: RenderPipeline | null) {
    this.lastEnvelope = {
      ...this.lastEnvelope,
      glassEnvelope: 0,
      warpEnvelope: 0,
      waveEnvelope: 0,
      dispersionEnvelope: 0,
      anamorphicEnvelope: 0,
      radialBlurEnvelope: 0,
      glassEffective: 0,
      warpEffective: 0,
      waveEffective: 0,
      dispersionEffective: 0,
      anamorphicEffective: 0,
      active: false,
    };
    Object.assign(this.lastUniformState, ZERO_OPTICAL_UNIFORM_STATE, { scope: this.config.scope });
    pipeline?.setOpticalState(ZERO_OPTICAL_UNIFORM_STATE);
  }
}
