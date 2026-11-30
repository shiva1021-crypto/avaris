import * as THREE from 'three';
import type { OpticalShaderUniformState } from '../opticalConfig';

export function createOpticalUniforms() {
  return {
    uOpticalActive: { value: 0 },
    uOpticalQuality: { value: 1 },
    uOpticalCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uOpticalTime: { value: 0 },
    uOpticalProgress: { value: 0 },
    uGlassEffective: { value: 0 },
    uGlassCurvature: { value: 0.55 },
    uGlassRadius: { value: 0.92 },
    uGlassFalloff: { value: 1.35 },
    uGlassMovementSpeed: { value: 0.85 },
    uGlassCenterProtection: { value: 0.28 },
    uWarpEffective: { value: 0 },
    uWarpRadialCompression: { value: 0.55 },
    uWarpPeripheralStretch: { value: 0.62 },
    uWarpRadius: { value: 1.0 },
    uWarpCentralSharpness: { value: 0.72 },
    uWarpFalloff: { value: 1.25 },
    uWaveEffective: { value: 0 },
    uWaveAmplitude: { value: 0.52 },
    uWaveFrequency: { value: 6.5 },
    uWaveSpeed: { value: 1.35 },
    uWaveWidth: { value: 0.28 },
    uWaveRadius: { value: 1.15 },
    uWaveFalloff: { value: 1.1 },
    uWaveDirection: { value: 1 },
    uDispersionEffective: { value: 0 },
    uDispersionRadialFalloff: { value: 1.3 },
    uDispersionChannelSeparation: { value: 0.8 },
    uDispersionCentralProtection: { value: 0.36 },
    uAnamorphicEffective: { value: 0 },
    uAnamorphicHorizontal: { value: 0.62 },
    uAnamorphicVertical: { value: -0.24 },
    uAnamorphicAngleRad: { value: 0 },
    uAnamorphicRadius: { value: 1.1 },
    uAnamorphicFalloff: { value: 1.25 },
    uRadialBlurEffective: { value: 0 },
    uRadialBlurRadius: { value: 0 },
    uRadialBlurSamples: { value: 0 },
    uRadialChromaticDispersion: { value: 0 },
    uRadialBarrelDistortion: { value: 0 },
  };
}

export const opticalDistortionUniformDeclarations = /* glsl */ `
  uniform float uOpticalActive;
  uniform float uOpticalQuality;
  uniform vec2 uOpticalCenter;
  uniform float uOpticalTime;
  uniform float uOpticalProgress;
  uniform float uGlassEffective;
  uniform float uGlassCurvature;
  uniform float uGlassRadius;
  uniform float uGlassFalloff;
  uniform float uGlassMovementSpeed;
  uniform float uGlassCenterProtection;
  uniform float uWarpEffective;
  uniform float uWarpRadialCompression;
  uniform float uWarpPeripheralStretch;
  uniform float uWarpRadius;
  uniform float uWarpCentralSharpness;
  uniform float uWarpFalloff;
  uniform float uWaveEffective;
  uniform float uWaveAmplitude;
  uniform float uWaveFrequency;
  uniform float uWaveSpeed;
  uniform float uWaveWidth;
  uniform float uWaveRadius;
  uniform float uWaveFalloff;
  uniform float uWaveDirection;
  uniform float uDispersionEffective;
  uniform float uDispersionRadialFalloff;
  uniform float uDispersionChannelSeparation;
  uniform float uDispersionCentralProtection;
  uniform float uAnamorphicEffective;
  uniform float uAnamorphicHorizontal;
  uniform float uAnamorphicVertical;
  uniform float uAnamorphicAngleRad;
  uniform float uAnamorphicRadius;
  uniform float uAnamorphicFalloff;
  uniform float uRadialBlurEffective;
  uniform float uRadialBlurRadius;
  uniform float uRadialBlurSamples;
  uniform float uRadialChromaticDispersion;
  uniform float uRadialBarrelDistortion;
`;

export const opticalDistortionGlsl = /* glsl */ `
  vec2 computeOpticalSampleUv(vec2 uv, vec2 resolution) {
    if (uOpticalActive < 0.5 || uOpticalQuality < 0.1) {
      return uv;
    }

    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 aspectScale = aspect >= 1.0 ? vec2(aspect, 1.0) : vec2(1.0, 1.0 / max(aspect, 0.001));
    vec2 delta = (uv - uOpticalCenter) * aspectScale;
    float r = length(delta);
    vec2 dir = r > 0.0001 ? delta / r : vec2(0.0);

    vec2 displacement = vec2(0.0);

    // Effect A: Liquid Glass Refraction
    if (uGlassEffective > 0.0001) {
      float normR = r / max(uGlassRadius, 0.05);
      float guard = clamp(uGlassCenterProtection, 0.0, 0.72);
      float centerMask = smoothstep(guard * 0.45, guard + 0.24, normR);
      float outerFalloff = pow(clamp(1.0 - smoothstep(0.32, 1.05, normR), 0.0, 1.0), max(0.25, uGlassFalloff));
      float glassEnvelope = uGlassEffective * centerMask * outerFalloff;

      float domeSlope = uGlassCurvature * smoothstep(0.0, 0.75, normR) * 0.095;
      vec2 waveGrad = vec2(0.0);
      if (uOpticalQuality >= 0.75) {
        float t = uOpticalTime * uGlassMovementSpeed;
        float p1 = delta.x * 4.4 + delta.y * 2.7 - t * 1.15;
        float p2 = -delta.x * 2.9 + delta.y * 4.6 + t * 0.85;
        waveGrad = vec2(
          cos(p1) * 0.62 - cos(p2) * 0.44,
          sin(p1) * 0.44 + cos(p2) * 0.58
        ) * (0.042 * (0.4 + 0.6 * uGlassCurvature));
      } else {
        float t = uOpticalTime * uGlassMovementSpeed;
        float p1 = delta.x * 4.0 + delta.y * 2.8 - t;
        waveGrad = vec2(cos(p1), sin(p1)) * (0.032 * (0.4 + 0.6 * uGlassCurvature));
      }

      displacement += -(dir * domeSlope + waveGrad) * glassEnvelope;
    }

    // Effect B: Spatial Compression
    if (uWarpEffective > 0.0001) {
      float normR = r / max(uWarpRadius, 0.05);
      float sharpPower = 1.0 + clamp(uWarpCentralSharpness, 0.0, 1.0) * 2.6;
      float innerFocus = pow(smoothstep(0.08, 0.56, normR), sharpPower);
      float radialBand = pow(clamp(1.0 - smoothstep(0.45, 1.15, normR), 0.0, 1.0), max(0.25, uWarpFalloff));

      float compTerm = uWarpRadialCompression * innerFocus * radialBand * 0.135;
      float stretchBand = pow(smoothstep(0.22, 0.96, normR), 1.35) * clamp(1.0 - smoothstep(0.85, 1.35, normR), 0.15, 1.0);
      float stretchTerm = uWarpPeripheralStretch * innerFocus * stretchBand * 0.12;
      float radialShift = (compTerm - stretchTerm) * uWarpEffective;

      displacement += dir * radialShift;
    }

    // Effect C: Gravitational Optical Wave (localized travelling wave bending pixels cleanly)
    if (uWaveEffective > 0.0001) {
      float travelPos = clamp(uOpticalProgress * uWaveSpeed * 0.82, 0.0, 1.0);
      float waveFrontR = uWaveDirection >= 0.0
        ? mix(0.08, uWaveRadius, travelPos)
        : mix(uWaveRadius, 0.08, travelPos);
      float distFromFront = (r - waveFrontR) / max(uWaveWidth, 0.05);
      float packet = exp(-distFromFront * distFromFront * 2.2);
      float wavePhase = (r - waveFrontR) * uWaveFrequency * 6.2831853 - uOpticalTime * uWaveSpeed * 2.4 * uWaveDirection;
      float centerGuard = smoothstep(0.05, 0.22, r / max(uWaveRadius, 0.05));
      float falloffMask = pow(clamp(1.0 - smoothstep(uWaveRadius * 0.55, uWaveRadius * 1.15, r), 0.0, 1.0), max(0.25, uWaveFalloff));
      float waveShift = cos(wavePhase) * packet * centerGuard * falloffMask * uWaveAmplitude * uWaveEffective * 0.068;

      displacement += dir * waveShift;
    }

    // Effect E: Anamorphic Optical Warp (rotated anisotropic nonlinear compression)
    if (uAnamorphicEffective > 0.0001) {
      float normR = r / max(uAnamorphicRadius, 0.05);
      float anaCenter = smoothstep(0.05, 0.36, normR);
      float anaFalloff = pow(clamp(1.0 - smoothstep(0.45, 1.25, normR), 0.0, 1.0), max(0.25, uAnamorphicFalloff));
      float s = sin(uAnamorphicAngleRad);
      float c = cos(uAnamorphicAngleRad);
      vec2 localDelta = vec2(delta.x * c + delta.y * s, -delta.x * s + delta.y * c);
      vec2 localOffset = vec2(
        localDelta.x * abs(localDelta.x) * uAnamorphicHorizontal,
        localDelta.y * abs(localDelta.y) * uAnamorphicVertical
      ) * (0.145 * anaCenter * anaFalloff * uAnamorphicEffective);
      vec2 worldOffset = vec2(localOffset.x * c - localOffset.y * s, localOffset.x * s + localOffset.y * c);
      displacement += worldOffset;
    }

    // Clamp max aspect-space displacement & gently taper at viewport perimeter to prevent black/smear borders.
    float maxDisp = 0.24;
    float dispLen = length(displacement);
    if (dispLen > maxDisp) {
      displacement *= maxDisp / dispLen;
    }

    vec2 uvOffset = displacement / aspectScale;
    float minEdge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    float borderTaper = smoothstep(0.0, 0.085, minEdge);
    vec2 warpedUv = uv + uvOffset * borderTaper;

    vec2 safeMin = vec2(1.0) / max(resolution, vec2(1.0));
    return clamp(warpedUv, safeMin, vec2(1.0) - safeMin);
  }

  vec2 computePrismaticOffset(vec2 uv, vec2 warpedUv, vec2 resolution) {
    if (uOpticalActive < 0.5 || uOpticalQuality < 0.1 || uDispersionEffective <= 0.0001) {
      return vec2(0.0);
    }
    float aspect = resolution.x / max(resolution.y, 1.0);
    vec2 aspectScale = aspect >= 1.0 ? vec2(aspect, 1.0) : vec2(1.0, 1.0 / max(aspect, 0.001));
    vec2 delta = (uv - uOpticalCenter) * aspectScale;
    float r = length(delta);
    vec2 dir = r > 0.0001 ? (delta / r) / aspectScale : vec2(0.0);

    float guard = clamp(uDispersionCentralProtection, 0.0, 0.85);
    float radialCurve = pow(smoothstep(guard * 0.4, guard + 0.55, r), max(0.25, uDispersionRadialFalloff));
    vec2 fieldDelta = warpedUv - uv;
    vec2 dispVec = (dir * (0.0042 * radialCurve) + fieldDelta * 0.12) * uDispersionEffective * uDispersionChannelSeparation;

    float minEdge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    dispVec *= smoothstep(0.0, 0.06, minEdge);

    float lenD = length(dispVec);
    float maxDisp = 0.012;
    if (lenD > maxDisp) {
      dispVec *= maxDisp / lenD;
    }
    return dispVec;
  }
`;

export const fullFrameCompositeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const fullFrameCompositeFragmentShader = /* glsl */ `
  uniform sampler2D uHomeFrame;
  uniform sampler2D uDestinationFrame;
  uniform vec2 uResolution;
  uniform float uExposure;
  uniform float uProjectionAlignment;
  uniform float uDetailZoom;
  uniform float uTargetAspect;
  uniform float uApertureScreenRadius;
  ${opticalDistortionUniformDeclarations}
  ${opticalDistortionGlsl}
  varying vec2 vUv;

  vec3 sampleDestinationProjection(vec2 screenUv, vec2 safeMin) {
    float align = clamp(uProjectionAlignment, 0.0, 1.0);
    float aspect = max(uTargetAspect, 0.01);
    vec2 delta = screenUv - uOpticalCenter;
    float rad = max(uApertureScreenRadius, 0.01);
    vec2 normDisk = vec2(delta.x * aspect, delta.y) / rad;
    vec2 aspectOffset = aspect >= 1.0
      ? vec2(normDisk.x * 0.5 / aspect, normDisk.y * 0.5)
      : vec2(normDisk.x * 0.5, normDisk.y * 0.5 * aspect);
    vec2 discUv = clamp(0.5 + aspectOffset, safeMin, vec2(1.0) - safeMin);
    vec2 destUv = mix(discUv, clamp(screenUv, safeMin, vec2(1.0) - safeMin), align);
    return texture2D(uDestinationFrame, destUv).rgb;
  }

  vec3 encodeLinearHomeToSrgb(vec3 linearRgb) {
    vec4 prev = gl_FragColor;
    gl_FragColor = vec4(linearRgb * uExposure, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 outRgb = gl_FragColor.rgb;
    gl_FragColor = prev;
    return outRgb;
  }

  vec3 sampleComposedFrame(vec2 screenUv) {
    vec2 safeMin = vec2(1.0) / max(uResolution, vec2(1.0));
    vec2 sourceUv = clamp(screenUv, safeMin, vec2(1.0) - safeMin);
    vec2 warpedUv = computeOpticalSampleUv(sourceUv, uResolution);
    vec2 disp = computePrismaticOffset(sourceUv, warpedUv, uResolution);

    vec4 homeSample = texture2D(uHomeFrame, warpedUv);
    vec3 destColor = vec3(0.0);
    if (homeSample.a < 0.998) {
      if (length(disp) > 0.00001) {
        vec2 rUv = clamp(warpedUv + disp, safeMin, vec2(1.0) - safeMin);
        vec2 bUv = clamp(warpedUv - disp, safeMin, vec2(1.0) - safeMin);
        destColor = vec3(
          sampleDestinationProjection(rUv, safeMin).r,
          sampleDestinationProjection(warpedUv, safeMin).g,
          sampleDestinationProjection(bUv, safeMin).b
        );
      } else {
        destColor = sampleDestinationProjection(warpedUv, safeMin);
      }
    }

    vec3 homeSrgb = vec3(0.0);
    if (homeSample.a > 0.002) {
      if (length(disp) > 0.00001) {
        vec3 linearDisp = vec3(
          texture2D(uHomeFrame, clamp(warpedUv + disp, safeMin, vec2(1.0) - safeMin)).r,
          homeSample.g,
          texture2D(uHomeFrame, clamp(warpedUv - disp, safeMin, vec2(1.0) - safeMin)).b
        );
        homeSrgb = encodeLinearHomeToSrgb(linearDisp);
      } else {
        homeSrgb = encodeLinearHomeToSrgb(homeSample.rgb);
      }
    }

    return mix(destColor, homeSrgb, clamp(homeSample.a, 0.0, 1.0));
  }

  void main() {
    vec2 safeMin = vec2(1.0) / max(uResolution, vec2(1.0));
    if (uRadialBlurEffective <= 0.0001 || uRadialBlurSamples < 1.0) {
      gl_FragColor = vec4(sampleComposedFrame(vUv), 1.0);
      return;
    }

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 aspectScale = aspect >= 1.0
      ? vec2(aspect, 1.0)
      : vec2(1.0, 1.0 / max(aspect, 0.001));
    vec2 delta = (vUv - uOpticalCenter) * aspectScale;
    float radiusSquared = dot(delta, delta);
    vec2 radialDir = length(delta) > 0.0001 ? normalize(delta) / aspectScale : vec2(0.0);
    vec2 barrelUv = uOpticalCenter + (vUv - uOpticalCenter) *
      (1.0 + uRadialBarrelDistortion * uRadialBlurEffective * radiusSquared);
    float blurDistance = uRadialBlurRadius * uRadialBlurEffective;
    float sampleCount = clamp(floor(uRadialBlurSamples + 0.5), 1.0, 12.0);
    vec3 accumulated = vec3(0.0);
    float totalWeight = 0.0;

    for (int i = 0; i < 12; i++) {
      if (float(i) >= sampleCount) break;
      float t = sampleCount > 1.0 ? float(i) / (sampleCount - 1.0) : 0.0;
      float weight = mix(1.25, 0.75, t);
      vec2 tapUv = barrelUv - radialDir * blurDistance * t;
      accumulated += sampleComposedFrame(clamp(tapUv, safeMin, vec2(1.0) - safeMin)) * weight;
      totalWeight += weight;
    }

    vec3 blurred = accumulated / max(totalWeight, 0.0001);
    float chromaticOffset = blurDistance * uRadialChromaticDispersion * 4.0;
    if (chromaticOffset > 0.00001) {
      vec3 redTrail = sampleComposedFrame(clamp(barrelUv + radialDir * chromaticOffset, safeMin, vec2(1.0) - safeMin));
      vec3 blueTrail = sampleComposedFrame(clamp(barrelUv - radialDir * chromaticOffset, safeMin, vec2(1.0) - safeMin));
      blurred.r = mix(blurred.r, redTrail.r, 0.72);
      blurred.b = mix(blurred.b, blueTrail.b, 0.72);
    }

    gl_FragColor = vec4(blurred, 1.0);
  }
`;

export function applyOpticalUniformState(
  u: Record<string, THREE.IUniform>,
  state: OpticalShaderUniformState,
) {
  const active = state.active && state.qualityTier > 0;
  u.uOpticalActive.value = active ? 1 : 0;
  u.uOpticalQuality.value = state.qualityTier;
  (u.uOpticalCenter.value as THREE.Vector2).set(state.center[0], state.center[1]);
  u.uOpticalTime.value = state.time;
  u.uOpticalProgress.value = state.progress;

  u.uGlassEffective.value = state.glassEffective;
  u.uGlassCurvature.value = state.glassCurvature;
  u.uGlassRadius.value = state.glassRadius;
  u.uGlassFalloff.value = state.glassFalloff;
  u.uGlassMovementSpeed.value = state.glassMovementSpeed;
  u.uGlassCenterProtection.value = state.glassCenterProtection;

  u.uWarpEffective.value = state.warpEffective;
  u.uWarpRadialCompression.value = state.warpRadialCompression;
  u.uWarpPeripheralStretch.value = state.warpPeripheralStretch;
  u.uWarpRadius.value = state.warpRadius;
  u.uWarpCentralSharpness.value = state.warpCentralSharpness;
  u.uWarpFalloff.value = state.warpFalloff;

  u.uWaveEffective.value = state.waveEffective;
  u.uWaveAmplitude.value = state.waveAmplitude;
  u.uWaveFrequency.value = state.waveFrequency;
  u.uWaveSpeed.value = state.waveSpeed;
  u.uWaveWidth.value = state.waveWidth;
  u.uWaveRadius.value = state.waveRadius;
  u.uWaveFalloff.value = state.waveFalloff;
  u.uWaveDirection.value = state.waveDirection;

  u.uDispersionEffective.value = state.dispersionEffective;
  u.uDispersionRadialFalloff.value = state.dispersionRadialFalloff;
  u.uDispersionChannelSeparation.value = state.dispersionChannelSeparation;
  u.uDispersionCentralProtection.value = state.dispersionCentralProtection;

  u.uAnamorphicEffective.value = state.anamorphicEffective;
  u.uAnamorphicHorizontal.value = state.anamorphicHorizontal;
  u.uAnamorphicVertical.value = state.anamorphicVertical;
  u.uAnamorphicAngleRad.value = state.anamorphicAngleRad;
  u.uAnamorphicRadius.value = state.anamorphicRadius;
  u.uAnamorphicFalloff.value = state.anamorphicFalloff;
  u.uRadialBlurEffective.value = state.radialBlurEffective;
  u.uRadialBlurRadius.value = state.radialBlurRadius;
  u.uRadialBlurSamples.value = state.radialBlurSamples;
  u.uRadialChromaticDispersion.value = state.radialChromaticDispersion;
  u.uRadialBarrelDistortion.value = state.radialBarrelDistortion;
}

