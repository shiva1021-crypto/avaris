export type OpticalEasingName =
  | 'linear'
  | 'smoothstep'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeOutQuart';

export type OpticalQualityMode = 'auto' | 'high' | 'medium' | 'bypass';

export type OpticalPresetId =
  | 'clean-baseline'
  | 'liquid-glass'
  | 'spatial-warp'
  | 'optical-fusion';

export interface LiquidGlassConfig {
  enabled: boolean;
  intensity: number;
  curvature: number;
  radius: number;
  falloff: number;
  movementSpeed: number;
  centerProtection: number;
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

export interface SpatialCompressionConfig {
  enabled: boolean;
  intensity: number;
  radialCompression: number;
  peripheralStretch: number;
  radius: number;
  centralSharpness: number;
  falloff: number;
  velocityInfluence: number;
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

export interface OpticalTransitionConfig {
  presetId: OpticalPresetId | 'custom';
  masterIntensity: number;
  quality: OpticalQualityMode;
  liquidGlass: LiquidGlassConfig;
  spatialCompression: SpatialCompressionConfig;
}

export interface OpticalShaderUniformState {
  active: boolean;
  qualityTier: number; // 1 = high, 0.5 = medium, 0 = bypass
  center: [number, number];
  time: number;
  glassEffective: number;
  glassCurvature: number;
  glassRadius: number;
  glassFalloff: number;
  glassMovementSpeed: number;
  glassCenterProtection: number;
  warpEffective: number;
  warpRadialCompression: number;
  warpPeripheralStretch: number;
  warpRadius: number;
  warpCentralSharpness: number;
  warpFalloff: number;
}

export interface OpticalEnvelopeSnapshot {
  glassEnvelope: number;
  warpEnvelope: number;
  glassEffective: number;
  warpEffective: number;
  active: boolean;
  effectiveQuality: 'bypass' | 'medium' | 'high';
  velocityFactor: number;
}

export const OPTICAL_PARAMETER_RANGES = {
  masterIntensity: { min: 0, max: 1.5, step: 0.01 },
  glass: {
    intensity: { min: 0, max: 1.5, step: 0.01 },
    curvature: { min: 0, max: 1.5, step: 0.01 },
    radius: { min: 0.25, max: 1.8, step: 0.01 },
    falloff: { min: 0.25, max: 3.0, step: 0.01 },
    movementSpeed: { min: 0, max: 2.5, step: 0.01 },
    centerProtection: { min: 0, max: 0.7, step: 0.01 },
    startProgress: { min: 0, max: 0.9, step: 0.01 },
    peakProgress: { min: 0.05, max: 0.95, step: 0.01 },
    endProgress: { min: 0.1, max: 0.99, step: 0.01 },
  },
  warp: {
    intensity: { min: 0, max: 1.5, step: 0.01 },
    radialCompression: { min: 0, max: 1.5, step: 0.01 },
    peripheralStretch: { min: 0, max: 1.5, step: 0.01 },
    radius: { min: 0.25, max: 1.8, step: 0.01 },
    centralSharpness: { min: 0, max: 1.0, step: 0.01 },
    falloff: { min: 0.25, max: 3.0, step: 0.01 },
    velocityInfluence: { min: 0, max: 1.5, step: 0.01 },
    startProgress: { min: 0, max: 0.9, step: 0.01 },
    peakProgress: { min: 0.05, max: 0.95, step: 0.01 },
    endProgress: { min: 0.1, max: 0.99, step: 0.01 },
  },
} as const;

export const OPTICAL_PRESETS: Record<OpticalPresetId, OpticalTransitionConfig> = {
  'clean-baseline': {
    presetId: 'clean-baseline',
    masterIntensity: 1.0,
    quality: 'auto',
    liquidGlass: {
      enabled: false,
      intensity: 0.0,
      curvature: 0.55,
      radius: 0.92,
      falloff: 1.35,
      movementSpeed: 0.85,
      centerProtection: 0.28,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.9,
      attackEasing: 'smoothstep',
      decayEasing: 'easeOutCubic',
    },
    spatialCompression: {
      enabled: false,
      intensity: 0.0,
      radialCompression: 0.55,
      peripheralStretch: 0.62,
      radius: 1.0,
      centralSharpness: 0.72,
      falloff: 1.25,
      velocityInfluence: 0.65,
      startProgress: 0.06,
      peakProgress: 0.52,
      endProgress: 0.92,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeOutCubic',
    },
  },
  'liquid-glass': {
    presetId: 'liquid-glass',
    masterIntensity: 1.0,
    quality: 'auto',
    liquidGlass: {
      enabled: true,
      intensity: 0.42,
      curvature: 0.58,
      radius: 0.92,
      falloff: 1.35,
      movementSpeed: 0.85,
      centerProtection: 0.28,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.9,
      attackEasing: 'smoothstep',
      decayEasing: 'easeOutCubic',
    },
    spatialCompression: {
      enabled: false,
      intensity: 0.0,
      radialCompression: 0.55,
      peripheralStretch: 0.62,
      radius: 1.0,
      centralSharpness: 0.72,
      falloff: 1.25,
      velocityInfluence: 0.65,
      startProgress: 0.06,
      peakProgress: 0.52,
      endProgress: 0.92,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeOutCubic',
    },
  },
  'spatial-warp': {
    presetId: 'spatial-warp',
    masterIntensity: 1.0,
    quality: 'auto',
    liquidGlass: {
      enabled: false,
      intensity: 0.0,
      curvature: 0.55,
      radius: 0.92,
      falloff: 1.35,
      movementSpeed: 0.85,
      centerProtection: 0.28,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.9,
      attackEasing: 'smoothstep',
      decayEasing: 'easeOutCubic',
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.48,
      radialCompression: 0.55,
      peripheralStretch: 0.62,
      radius: 1.0,
      centralSharpness: 0.72,
      falloff: 1.25,
      velocityInfluence: 0.65,
      startProgress: 0.06,
      peakProgress: 0.52,
      endProgress: 0.92,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeOutCubic',
    },
  },
  'optical-fusion': {
    presetId: 'optical-fusion',
    masterIntensity: 1.0,
    quality: 'auto',
    liquidGlass: {
      enabled: true,
      intensity: 0.28,
      curvature: 0.46,
      radius: 0.95,
      falloff: 1.45,
      movementSpeed: 0.75,
      centerProtection: 0.34,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.88,
      attackEasing: 'smoothstep',
      decayEasing: 'easeOutCubic',
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.34,
      radialCompression: 0.42,
      peripheralStretch: 0.48,
      radius: 1.02,
      centralSharpness: 0.78,
      falloff: 1.35,
      velocityInfluence: 0.55,
      startProgress: 0.08,
      peakProgress: 0.52,
      endProgress: 0.92,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeOutCubic',
    },
  },
};

export const ZERO_OPTICAL_UNIFORM_STATE: OpticalShaderUniformState = {
  active: false,
  qualityTier: 0,
  center: [0.5, 0.5],
  time: 0,
  glassEffective: 0,
  glassCurvature: 0,
  glassRadius: 0.92,
  glassFalloff: 1.35,
  glassMovementSpeed: 0.85,
  glassCenterProtection: 0.28,
  warpEffective: 0,
  warpRadialCompression: 0,
  warpPeripheralStretch: 0,
  warpRadius: 1.0,
  warpCentralSharpness: 0.72,
  warpFalloff: 1.25,
};

export function cloneOpticalConfig(config: OpticalTransitionConfig): OpticalTransitionConfig {
  return {
    presetId: config.presetId,
    masterIntensity: config.masterIntensity,
    quality: config.quality,
    liquidGlass: { ...config.liquidGlass },
    spatialCompression: { ...config.spatialCompression },
  };
}

export function applyOpticalEasing(t: number, easing: OpticalEasingName): number {
  const x = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'linear':
      return x;
    case 'smoothstep':
      return x * x * (3 - 2 * x);
    case 'easeInCubic':
      return x * x * x;
    case 'easeOutCubic':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'easeOutQuart':
      return 1 - Math.pow(1 - x, 4);
  }
}

export function evaluateTemporalEnvelope(
  progress: number,
  startProgress: number,
  peakProgress: number,
  endProgress: number,
  attackEasing: OpticalEasingName,
  decayEasing: OpticalEasingName,
): number {
  const start = Math.max(0, Math.min(0.95, startProgress));
  const peak = Math.max(start + 0.02, Math.min(0.97, peakProgress));
  const end = Math.max(peak + 0.02, Math.min(0.995, endProgress));

  if (progress <= start || progress >= end || progress >= 0.995) {
    return 0;
  }
  if (progress <= peak) {
    const t = (progress - start) / Math.max(0.0001, peak - start);
    return applyOpticalEasing(t, attackEasing);
  }
  const t = (progress - peak) / Math.max(0.0001, end - peak);
  return 1 - applyOpticalEasing(t, decayEasing);
}

export function sanitizeOpticalConfig(input: Partial<OpticalTransitionConfig>): OpticalTransitionConfig {
  const base = cloneOpticalConfig(OPTICAL_PRESETS['clean-baseline']);
  const clamp = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  const easings = new Set<OpticalEasingName>([
    'linear',
    'smoothstep',
    'easeInCubic',
    'easeOutCubic',
    'easeInOutCubic',
    'easeOutQuart',
  ]);
  const pickEasing = (v: unknown, fallback: OpticalEasingName): OpticalEasingName =>
    typeof v === 'string' && easings.has(v as OpticalEasingName) ? (v as OpticalEasingName) : fallback;

  const lg = (input.liquidGlass ?? {}) as Partial<LiquidGlassConfig>;
  const sc = (input.spatialCompression ?? {}) as Partial<SpatialCompressionConfig>;

  const gStart = clamp(lg.startProgress, 0, 0.9, base.liquidGlass.startProgress);
  const gPeak = Math.max(gStart + 0.02, clamp(lg.peakProgress, 0.05, 0.95, base.liquidGlass.peakProgress));
  const gEnd = Math.max(gPeak + 0.02, clamp(lg.endProgress, 0.1, 0.99, base.liquidGlass.endProgress));

  const wStart = clamp(sc.startProgress, 0, 0.9, base.spatialCompression.startProgress);
  const wPeak = Math.max(wStart + 0.02, clamp(sc.peakProgress, 0.05, 0.95, base.spatialCompression.peakProgress));
  const wEnd = Math.max(wPeak + 0.02, clamp(sc.endProgress, 0.1, 0.99, base.spatialCompression.endProgress));

  const validPresetIds = new Set(['clean-baseline', 'liquid-glass', 'spatial-warp', 'optical-fusion', 'custom']);
  const validQuality = new Set<OpticalQualityMode>(['auto', 'high', 'medium', 'bypass']);

  return {
    presetId:
      typeof input.presetId === 'string' && validPresetIds.has(input.presetId)
        ? (input.presetId as OpticalTransitionConfig['presetId'])
        : 'custom',
    masterIntensity: clamp(input.masterIntensity, 0, 1.5, base.masterIntensity),
    quality:
      typeof input.quality === 'string' && validQuality.has(input.quality as OpticalQualityMode)
        ? (input.quality as OpticalQualityMode)
        : 'auto',
    liquidGlass: {
      enabled: Boolean(lg.enabled),
      intensity: clamp(lg.intensity, 0, 1.5, base.liquidGlass.intensity),
      curvature: clamp(lg.curvature, 0, 1.5, base.liquidGlass.curvature),
      radius: clamp(lg.radius, 0.25, 1.8, base.liquidGlass.radius),
      falloff: clamp(lg.falloff, 0.25, 3.0, base.liquidGlass.falloff),
      movementSpeed: clamp(lg.movementSpeed, 0, 2.5, base.liquidGlass.movementSpeed),
      centerProtection: clamp(lg.centerProtection, 0, 0.7, base.liquidGlass.centerProtection),
      startProgress: gStart,
      peakProgress: gPeak,
      endProgress: gEnd,
      attackEasing: pickEasing(lg.attackEasing, base.liquidGlass.attackEasing),
      decayEasing: pickEasing(lg.decayEasing, base.liquidGlass.decayEasing),
    },
    spatialCompression: {
      enabled: Boolean(sc.enabled),
      intensity: clamp(sc.intensity, 0, 1.5, base.spatialCompression.intensity),
      radialCompression: clamp(sc.radialCompression, 0, 1.5, base.spatialCompression.radialCompression),
      peripheralStretch: clamp(sc.peripheralStretch, 0, 1.5, base.spatialCompression.peripheralStretch),
      radius: clamp(sc.radius, 0.25, 1.8, base.spatialCompression.radius),
      centralSharpness: clamp(sc.centralSharpness, 0, 1.0, base.spatialCompression.centralSharpness),
      falloff: clamp(sc.falloff, 0.25, 3.0, base.spatialCompression.falloff),
      velocityInfluence: clamp(sc.velocityInfluence, 0, 1.5, base.spatialCompression.velocityInfluence),
      startProgress: wStart,
      peakProgress: wPeak,
      endProgress: wEnd,
      attackEasing: pickEasing(sc.attackEasing, base.spatialCompression.attackEasing),
      decayEasing: pickEasing(sc.decayEasing, base.spatialCompression.decayEasing),
    },
  };
}
