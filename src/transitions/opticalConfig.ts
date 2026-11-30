export type OpticalEasingName =
  | 'linear'
  | 'smoothstep'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeOutQuart';

export type OpticalQualityMode = 'auto' | 'high' | 'medium' | 'bypass';

export type DistortionScope = 'destination-only' | 'full-frame';

export type OpticalPresetId =
  | 'clean-baseline'
  | 'liquid-glass'
  | 'spatial-warp'
  | 'optical-fusion'
  | 'gravity-wave'
  | 'prismatic-optics'
  | 'anamorphic-cinema'
  | 'liquid-singularity'
  | 'full-frame-optical-warp'
  | 'mybi-liquid-singularity'
  | 'mybi-spatial-collapse'
  | 'mybi-cinematic-optics'
  | 'steven-reference';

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

export interface GravitationalWaveConfig {
  enabled: boolean;
  intensity: number;
  amplitude: number;
  frequency: number;
  speed: number;
  width: number;
  radius: number;
  falloff: number;
  direction: 'outward' | 'inward';
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

export interface PrismaticDispersionConfig {
  enabled: boolean;
  intensity: number;
  radialFalloff: number;
  channelSeparation: number;
  centralProtection: number;
  velocityInfluence: number;
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

export interface AnamorphicWarpConfig {
  enabled: boolean;
  intensity: number;
  horizontalStrength: number;
  verticalStrength: number;
  angleDeg: number;
  radius: number;
  falloff: number;
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

export interface StevenReferenceConfig {
  enabled: boolean;
  cameraAcceleration: number;
  radialBlurIntensity: number;
  blurRadius: number;
  sampleCount: number;
  chromaticDispersion: number;
  barrelDistortion: number;
  peakProgress: number;
  decayProgress: number;
}

export interface OpticalTransitionConfig {
  presetId: OpticalPresetId | 'custom';
  scope: DistortionScope;
  masterIntensity: number;
  quality: OpticalQualityMode;
  liquidGlass: LiquidGlassConfig;
  spatialCompression: SpatialCompressionConfig;
  gravitationalWave: GravitationalWaveConfig;
  prismaticDispersion: PrismaticDispersionConfig;
  anamorphicWarp: AnamorphicWarpConfig;
  stevenReference: StevenReferenceConfig;
}

export interface OpticalShaderUniformState {
  active: boolean;
  scope: DistortionScope;
  qualityTier: number; // 1 = high, 0.5 = medium, 0 = bypass
  center: [number, number];
  time: number;
  progress: number;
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
  waveEffective: number;
  waveAmplitude: number;
  waveFrequency: number;
  waveSpeed: number;
  waveWidth: number;
  waveRadius: number;
  waveFalloff: number;
  waveDirection: number; // +1 outward, -1 inward
  dispersionEffective: number;
  dispersionRadialFalloff: number;
  dispersionChannelSeparation: number;
  dispersionCentralProtection: number;
  anamorphicEffective: number;
  anamorphicHorizontal: number;
  anamorphicVertical: number;
  anamorphicAngleRad: number;
  anamorphicRadius: number;
  anamorphicFalloff: number;
  radialBlurEffective: number;
  radialBlurRadius: number;
  radialBlurSamples: number;
  radialChromaticDispersion: number;
  radialBarrelDistortion: number;
}

export interface OpticalEnvelopeSnapshot {
  scope: DistortionScope;
  glassEnvelope: number;
  warpEnvelope: number;
  waveEnvelope: number;
  dispersionEnvelope: number;
  anamorphicEnvelope: number;
  radialBlurEnvelope: number;
  glassEffective: number;
  warpEffective: number;
  waveEffective: number;
  dispersionEffective: number;
  anamorphicEffective: number;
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
  wave: {
    intensity: { min: 0, max: 1.5, step: 0.01 },
    amplitude: { min: 0, max: 1.5, step: 0.01 },
    frequency: { min: 1.0, max: 18.0, step: 0.1 },
    speed: { min: 0.2, max: 3.5, step: 0.05 },
    width: { min: 0.06, max: 0.75, step: 0.01 },
    radius: { min: 0.25, max: 1.8, step: 0.01 },
    falloff: { min: 0.25, max: 3.0, step: 0.01 },
    startProgress: { min: 0, max: 0.9, step: 0.01 },
    peakProgress: { min: 0.05, max: 0.95, step: 0.01 },
    endProgress: { min: 0.1, max: 0.99, step: 0.01 },
  },
  dispersion: {
    intensity: { min: 0, max: 1.5, step: 0.01 },
    radialFalloff: { min: 0.25, max: 3.0, step: 0.01 },
    channelSeparation: { min: 0, max: 2.0, step: 0.01 },
    centralProtection: { min: 0, max: 0.85, step: 0.01 },
    velocityInfluence: { min: 0, max: 1.5, step: 0.01 },
    startProgress: { min: 0, max: 0.9, step: 0.01 },
    peakProgress: { min: 0.05, max: 0.95, step: 0.01 },
    endProgress: { min: 0.1, max: 0.99, step: 0.01 },
  },
  anamorphic: {
    intensity: { min: 0, max: 1.5, step: 0.01 },
    horizontalStrength: { min: -1.0, max: 1.5, step: 0.01 },
    verticalStrength: { min: -1.0, max: 1.5, step: 0.01 },
    angleDeg: { min: -90, max: 90, step: 1 },
    radius: { min: 0.25, max: 1.8, step: 0.01 },
    falloff: { min: 0.25, max: 3.0, step: 0.01 },
    startProgress: { min: 0, max: 0.9, step: 0.01 },
    peakProgress: { min: 0.05, max: 0.95, step: 0.01 },
    endProgress: { min: 0.1, max: 0.99, step: 0.01 },
  },
  stevenReference: {
    cameraAcceleration: { min: 0, max: 1, step: 0.01 },
    radialBlurIntensity: { min: 0, max: 1.5, step: 0.01 },
    blurRadius: { min: 0.005, max: 0.18, step: 0.001 },
    sampleCount: { min: 8, max: 12, step: 1 },
    chromaticDispersion: { min: 0, max: 0.06, step: 0.001 },
    barrelDistortion: { min: -0.3, max: 0.3, step: 0.005 },
    peakProgress: { min: 0.3, max: 0.7, step: 0.01 },
    decayProgress: { min: 0.65, max: 0.95, step: 0.01 },
  },
} as const;

const BASE_GLASS: LiquidGlassConfig = {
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
};

const BASE_WARP: SpatialCompressionConfig = {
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
};

const BASE_WAVE: GravitationalWaveConfig = {
  enabled: false,
  intensity: 0.0,
  amplitude: 0.52,
  frequency: 6.5,
  speed: 1.35,
  width: 0.28,
  radius: 1.15,
  falloff: 1.1,
  direction: 'outward',
  startProgress: 0.06,
  peakProgress: 0.46,
  endProgress: 0.9,
  attackEasing: 'smoothstep',
  decayEasing: 'easeOutCubic',
};

const BASE_DISPERSION: PrismaticDispersionConfig = {
  enabled: false,
  intensity: 0.0,
  radialFalloff: 1.3,
  channelSeparation: 0.8,
  centralProtection: 0.36,
  velocityInfluence: 0.6,
  startProgress: 0.08,
  peakProgress: 0.5,
  endProgress: 0.9,
  attackEasing: 'smoothstep',
  decayEasing: 'easeOutCubic',
};

const BASE_ANAMORPHIC: AnamorphicWarpConfig = {
  enabled: false,
  intensity: 0.0,
  horizontalStrength: 0.62,
  verticalStrength: -0.24,
  angleDeg: 0,
  radius: 1.1,
  falloff: 1.25,
  startProgress: 0.05,
  peakProgress: 0.48,
  endProgress: 0.9,
  attackEasing: 'easeInOutCubic',
  decayEasing: 'easeOutCubic',
};

const BASE_STEVEN_REFERENCE: StevenReferenceConfig = {
  enabled: false,
  cameraAcceleration: 0.72,
  radialBlurIntensity: 1.0,
  blurRadius: 0.11,
  sampleCount: 10,
  chromaticDispersion: 0.024,
  barrelDistortion: 0.12,
  peakProgress: 0.54,
  decayProgress: 0.86,
};

function makePreset(
  presetId: OpticalPresetId,
  overrides: {
    scope?: DistortionScope;
    liquidGlass?: Partial<LiquidGlassConfig>;
    spatialCompression?: Partial<SpatialCompressionConfig>;
    gravitationalWave?: Partial<GravitationalWaveConfig>;
    prismaticDispersion?: Partial<PrismaticDispersionConfig>;
    anamorphicWarp?: Partial<AnamorphicWarpConfig>;
    stevenReference?: Partial<StevenReferenceConfig>;
  } = {},
): OpticalTransitionConfig {
  return {
    presetId,
    scope: overrides.scope ?? 'destination-only',
    masterIntensity: 1.0,
    quality: 'auto',
    liquidGlass: { ...BASE_GLASS, ...overrides.liquidGlass },
    spatialCompression: { ...BASE_WARP, ...overrides.spatialCompression },
    gravitationalWave: { ...BASE_WAVE, ...overrides.gravitationalWave },
    prismaticDispersion: { ...BASE_DISPERSION, ...overrides.prismaticDispersion },
    anamorphicWarp: { ...BASE_ANAMORPHIC, ...overrides.anamorphicWarp },
    stevenReference: { ...BASE_STEVEN_REFERENCE, ...overrides.stevenReference },
  };
}

export const OPTICAL_PRESETS: Record<OpticalPresetId, OpticalTransitionConfig> = {
  'clean-baseline': makePreset('clean-baseline'),
  'liquid-glass': makePreset('liquid-glass', {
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
    },
  }),
  'spatial-warp': makePreset('spatial-warp', {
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
    },
  }),
  'optical-fusion': makePreset('optical-fusion', {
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
    },
  }),
  'gravity-wave': makePreset('gravity-wave', {
    gravitationalWave: {
      enabled: true,
      intensity: 0.55,
      amplitude: 0.64,
      frequency: 6.2,
      speed: 1.35,
      width: 0.28,
      radius: 1.18,
      falloff: 1.15,
      direction: 'outward',
      startProgress: 0.06,
      peakProgress: 0.48,
      endProgress: 0.9,
    },
  }),
  'prismatic-optics': makePreset('prismatic-optics', {
    spatialCompression: {
      enabled: true,
      intensity: 0.24,
      radialCompression: 0.34,
      peripheralStretch: 0.38,
      radius: 1.02,
      centralSharpness: 0.82,
      falloff: 1.35,
      velocityInfluence: 0.55,
      startProgress: 0.07,
      peakProgress: 0.5,
      endProgress: 0.9,
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.52,
      radialFalloff: 1.35,
      channelSeparation: 0.92,
      centralProtection: 0.42,
      velocityInfluence: 0.65,
      startProgress: 0.08,
      peakProgress: 0.5,
      endProgress: 0.9,
    },
  }),
  'anamorphic-cinema': makePreset('anamorphic-cinema', {
    anamorphicWarp: {
      enabled: true,
      intensity: 0.54,
      horizontalStrength: 0.68,
      verticalStrength: -0.26,
      angleDeg: 0,
      radius: 1.12,
      falloff: 1.25,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.9,
    },
  }),
  'liquid-singularity': makePreset('liquid-singularity', {
    liquidGlass: {
      enabled: true,
      intensity: 0.44,
      curvature: 0.62,
      radius: 0.96,
      falloff: 1.35,
      movementSpeed: 0.9,
      centerProtection: 0.32,
      startProgress: 0.05,
      peakProgress: 0.48,
      endProgress: 0.9,
    },
    gravitationalWave: {
      enabled: true,
      intensity: 0.26,
      amplitude: 0.38,
      frequency: 5.5,
      speed: 1.25,
      width: 0.32,
      radius: 1.15,
      falloff: 1.3,
      direction: 'outward',
      startProgress: 0.08,
      peakProgress: 0.46,
      endProgress: 0.86,
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.3,
      radialFalloff: 1.45,
      channelSeparation: 0.62,
      centralProtection: 0.45,
      velocityInfluence: 0.55,
      startProgress: 0.1,
      peakProgress: 0.5,
      endProgress: 0.88,
    },
  }),
  'full-frame-optical-warp': makePreset('full-frame-optical-warp', {
    scope: 'full-frame',
    liquidGlass: {
      enabled: true,
      intensity: 0.32,
      curvature: 0.5,
      radius: 1.05,
      falloff: 1.3,
      movementSpeed: 0.78,
      centerProtection: 0.26,
      startProgress: 0.05,
      peakProgress: 0.46,
      endProgress: 0.88,
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.38,
      radialCompression: 0.46,
      peripheralStretch: 0.52,
      radius: 1.1,
      centralSharpness: 0.76,
      falloff: 1.2,
      velocityInfluence: 0.6,
      startProgress: 0.06,
      peakProgress: 0.5,
      endProgress: 0.9,
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.28,
      radialFalloff: 1.35,
      channelSeparation: 0.65,
      centralProtection: 0.4,
      velocityInfluence: 0.55,
      startProgress: 0.08,
      peakProgress: 0.48,
      endProgress: 0.88,
    },
  }),
  'mybi-liquid-singularity': makePreset('mybi-liquid-singularity', {
    scope: 'full-frame',
    liquidGlass: {
      enabled: true,
      intensity: 0.85,
      curvature: 0.72,
      radius: 1.0,
      falloff: 1.45,
      movementSpeed: 0.82,
      centerProtection: 0.3,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.2,
      radialCompression: 0.4,
      peripheralStretch: 0.42,
      radius: 1.0,
      centralSharpness: 0.68,
      falloff: 1.4,
      velocityInfluence: 0.45,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    gravitationalWave: {
      enabled: true,
      intensity: 0.35,
      amplitude: 0.48,
      frequency: 5.8,
      speed: 1.2,
      width: 0.34,
      radius: 1.12,
      falloff: 1.3,
      direction: 'outward',
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.15,
      radialFalloff: 1.5,
      channelSeparation: 0.68,
      centralProtection: 0.48,
      velocityInfluence: 0.35,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
  }),
  'mybi-spatial-collapse': makePreset('mybi-spatial-collapse', {
    scope: 'full-frame',
    liquidGlass: {
      enabled: true,
      intensity: 0.3,
      curvature: 0.62,
      radius: 1.0,
      falloff: 1.3,
      movementSpeed: 0.9,
      centerProtection: 0.25,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.8,
      radialCompression: 0.88,
      peripheralStretch: 0.92,
      radius: 1.08,
      centralSharpness: 0.92,
      falloff: 1.15,
      velocityInfluence: 0.9,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    gravitationalWave: {
      enabled: true,
      intensity: 0.65,
      amplitude: 0.78,
      frequency: 7.2,
      speed: 1.7,
      width: 0.24,
      radius: 1.18,
      falloff: 1.1,
      direction: 'outward',
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.2,
      radialFalloff: 1.25,
      channelSeparation: 0.8,
      centralProtection: 0.4,
      velocityInfluence: 0.6,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    anamorphicWarp: {
      enabled: true,
      intensity: 0.1,
      horizontalStrength: 0.7,
      verticalStrength: -0.24,
      angleDeg: 0,
      radius: 1.08,
      falloff: 1.2,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
  }),
  'mybi-cinematic-optics': makePreset('mybi-cinematic-optics', {
    liquidGlass: {
      enabled: true,
      intensity: 0.35,
      curvature: 0.5,
      radius: 0.96,
      falloff: 1.4,
      movementSpeed: 0.72,
      centerProtection: 0.34,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    spatialCompression: {
      enabled: true,
      intensity: 0.25,
      radialCompression: 0.36,
      peripheralStretch: 0.42,
      radius: 0.98,
      centralSharpness: 0.76,
      falloff: 1.35,
      velocityInfluence: 0.5,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    gravitationalWave: {
      enabled: true,
      intensity: 0.1,
      amplitude: 0.32,
      frequency: 5.2,
      speed: 1.05,
      width: 0.36,
      radius: 1.08,
      falloff: 1.25,
      direction: 'outward',
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    prismaticDispersion: {
      enabled: true,
      intensity: 0.25,
      radialFalloff: 1.5,
      channelSeparation: 0.72,
      centralProtection: 0.52,
      velocityInfluence: 0.4,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
    anamorphicWarp: {
      enabled: true,
      intensity: 0.75,
      horizontalStrength: 0.92,
      verticalStrength: -0.32,
      angleDeg: -6,
      radius: 1.12,
      falloff: 1.35,
      startProgress: 0.15,
      peakProgress: 0.35,
      endProgress: 0.85,
      attackEasing: 'easeInOutCubic',
      decayEasing: 'easeInCubic',
    },
  }),
  'steven-reference': makePreset('steven-reference', {
    scope: 'full-frame',
    stevenReference: {
      enabled: true,
      cameraAcceleration: 0.72,
      radialBlurIntensity: 1.0,
      blurRadius: 0.11,
      sampleCount: 10,
      chromaticDispersion: 0.024,
      barrelDistortion: 0.12,
      peakProgress: 0.54,
      decayProgress: 0.86,
    },
  }),
};

export const ZERO_OPTICAL_UNIFORM_STATE: OpticalShaderUniformState = {
  active: false,
  scope: 'destination-only',
  qualityTier: 0,
  center: [0.5, 0.5],
  time: 0,
  progress: 0,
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
  waveEffective: 0,
  waveAmplitude: 0.52,
  waveFrequency: 6.5,
  waveSpeed: 1.35,
  waveWidth: 0.28,
  waveRadius: 1.15,
  waveFalloff: 1.1,
  waveDirection: 1,
  dispersionEffective: 0,
  dispersionRadialFalloff: 1.3,
  dispersionChannelSeparation: 0.8,
  dispersionCentralProtection: 0.36,
  anamorphicEffective: 0,
  anamorphicHorizontal: 0.62,
  anamorphicVertical: -0.24,
  anamorphicAngleRad: 0,
  anamorphicRadius: 1.1,
  anamorphicFalloff: 1.25,
  radialBlurEffective: 0,
  radialBlurRadius: 0,
  radialBlurSamples: 0,
  radialChromaticDispersion: 0,
  radialBarrelDistortion: 0,
};

export function cloneOpticalConfig(config: OpticalTransitionConfig): OpticalTransitionConfig {
  return {
    presetId: config.presetId,
    scope: config.scope,
    masterIntensity: config.masterIntensity,
    quality: config.quality,
    liquidGlass: { ...config.liquidGlass },
    spatialCompression: { ...config.spatialCompression },
    gravitationalWave: { ...config.gravitationalWave },
    prismaticDispersion: { ...config.prismaticDispersion },
    anamorphicWarp: { ...config.anamorphicWarp },
    stevenReference: { ...config.stevenReference },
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

  const sanitizeTiming = (
    src: { startProgress?: unknown; peakProgress?: unknown; endProgress?: unknown; attackEasing?: unknown; decayEasing?: unknown },
    fallback: { startProgress: number; peakProgress: number; endProgress: number; attackEasing: OpticalEasingName; decayEasing: OpticalEasingName },
  ) => {
    const startProgress = clamp(src.startProgress, 0, 0.9, fallback.startProgress);
    const peakProgress = Math.max(startProgress + 0.02, clamp(src.peakProgress, 0.05, 0.95, fallback.peakProgress));
    const endProgress = Math.max(peakProgress + 0.02, clamp(src.endProgress, 0.1, 0.99, fallback.endProgress));
    return {
      startProgress,
      peakProgress,
      endProgress,
      attackEasing: pickEasing(src.attackEasing, fallback.attackEasing),
      decayEasing: pickEasing(src.decayEasing, fallback.decayEasing),
    };
  };

  const lg = (input.liquidGlass ?? {}) as Partial<LiquidGlassConfig>;
  const sc = (input.spatialCompression ?? {}) as Partial<SpatialCompressionConfig>;
  const gw = (input.gravitationalWave ?? {}) as Partial<GravitationalWaveConfig>;
  const pd = (input.prismaticDispersion ?? {}) as Partial<PrismaticDispersionConfig>;
  const aw = (input.anamorphicWarp ?? {}) as Partial<AnamorphicWarpConfig>;
  const sr = (input.stevenReference ?? {}) as Partial<StevenReferenceConfig>;

  const validPresetIds = new Set(Object.keys(OPTICAL_PRESETS).concat('custom'));
  const validQuality = new Set<OpticalQualityMode>(['auto', 'high', 'medium', 'bypass']);
  const validScope = new Set<DistortionScope>(['destination-only', 'full-frame']);

  return {
    presetId:
      typeof input.presetId === 'string' && validPresetIds.has(input.presetId)
        ? (input.presetId as OpticalTransitionConfig['presetId'])
        : 'custom',
    scope:
      typeof input.scope === 'string' && validScope.has(input.scope as DistortionScope)
        ? (input.scope as DistortionScope)
        : 'destination-only',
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
      ...sanitizeTiming(lg, base.liquidGlass),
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
      ...sanitizeTiming(sc, base.spatialCompression),
    },
    gravitationalWave: {
      enabled: Boolean(gw.enabled),
      intensity: clamp(gw.intensity, 0, 1.5, base.gravitationalWave.intensity),
      amplitude: clamp(gw.amplitude, 0, 1.5, base.gravitationalWave.amplitude),
      frequency: clamp(gw.frequency, 1.0, 18.0, base.gravitationalWave.frequency),
      speed: clamp(gw.speed, 0.2, 3.5, base.gravitationalWave.speed),
      width: clamp(gw.width, 0.06, 0.75, base.gravitationalWave.width),
      radius: clamp(gw.radius, 0.25, 1.8, base.gravitationalWave.radius),
      falloff: clamp(gw.falloff, 0.25, 3.0, base.gravitationalWave.falloff),
      direction: gw.direction === 'inward' ? 'inward' : 'outward',
      ...sanitizeTiming(gw, base.gravitationalWave),
    },
    prismaticDispersion: {
      enabled: Boolean(pd.enabled),
      intensity: clamp(pd.intensity, 0, 1.5, base.prismaticDispersion.intensity),
      radialFalloff: clamp(pd.radialFalloff, 0.25, 3.0, base.prismaticDispersion.radialFalloff),
      channelSeparation: clamp(pd.channelSeparation, 0, 2.0, base.prismaticDispersion.channelSeparation),
      centralProtection: clamp(pd.centralProtection, 0, 0.85, base.prismaticDispersion.centralProtection),
      velocityInfluence: clamp(pd.velocityInfluence, 0, 1.5, base.prismaticDispersion.velocityInfluence),
      ...sanitizeTiming(pd, base.prismaticDispersion),
    },
    anamorphicWarp: {
      enabled: Boolean(aw.enabled),
      intensity: clamp(aw.intensity, 0, 1.5, base.anamorphicWarp.intensity),
      horizontalStrength: clamp(aw.horizontalStrength, -1.0, 1.5, base.anamorphicWarp.horizontalStrength),
      verticalStrength: clamp(aw.verticalStrength, -1.0, 1.5, base.anamorphicWarp.verticalStrength),
      angleDeg: clamp(aw.angleDeg, -90, 90, base.anamorphicWarp.angleDeg),
      radius: clamp(aw.radius, 0.25, 1.8, base.anamorphicWarp.radius),
      falloff: clamp(aw.falloff, 0.25, 3.0, base.anamorphicWarp.falloff),
      ...sanitizeTiming(aw, base.anamorphicWarp),
    },
    stevenReference: {
      enabled: Boolean(sr.enabled),
      cameraAcceleration: clamp(sr.cameraAcceleration, 0, 1, base.stevenReference.cameraAcceleration),
      radialBlurIntensity: clamp(sr.radialBlurIntensity, 0, 1.5, base.stevenReference.radialBlurIntensity),
      blurRadius: clamp(sr.blurRadius, 0.005, 0.18, base.stevenReference.blurRadius),
      sampleCount: Math.round(clamp(sr.sampleCount, 8, 12, base.stevenReference.sampleCount)),
      chromaticDispersion: clamp(sr.chromaticDispersion, 0, 0.06, base.stevenReference.chromaticDispersion),
      barrelDistortion: clamp(sr.barrelDistortion, -0.3, 0.3, base.stevenReference.barrelDistortion),
      peakProgress: clamp(sr.peakProgress, 0.3, 0.7, base.stevenReference.peakProgress),
      decayProgress: clamp(sr.decayProgress, 0.65, 0.95, base.stevenReference.decayProgress),
    },
  };
}
