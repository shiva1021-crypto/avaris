import * as THREE from 'three';

export function createOpticalUniforms() {
  return {
    uOpticalActive: { value: 0 },
    uOpticalQuality: { value: 1 },
    uOpticalCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uOpticalTime: { value: 0 },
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
  };
}

export const opticalDistortionUniformDeclarations = /* glsl */ `
  uniform float uOpticalActive;
  uniform float uOpticalQuality;
  uniform vec2 uOpticalCenter;
  uniform float uOpticalTime;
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

    // Effect A: Liquid Glass Refraction (smooth curvature dome + slow organic wave normal gradient)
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

    // Effect B: Spatial Compression (nonlinear radial bend + peripheral stretch around sharp center)
    if (uWarpEffective > 0.0001) {
      float normR = r / max(uWarpRadius, 0.05);
      float sharpPower = 1.0 + clamp(uWarpCentralSharpness, 0.0, 1.0) * 2.6;
      float innerFocus = pow(smoothstep(0.08, 0.56, normR), sharpPower);
      float radialBand = pow(clamp(1.0 - smoothstep(0.45, 1.15, normR), 0.0, 1.0), max(0.25, uWarpFalloff));

      // Compress inner-mid band subtly inward while stretching peripheral rays smoothly outward.
      float compTerm = uWarpRadialCompression * innerFocus * radialBand * 0.135;
      float stretchBand = pow(smoothstep(0.22, 0.96, normR), 1.35) * clamp(1.0 - smoothstep(0.85, 1.35, normR), 0.15, 1.0);
      float stretchTerm = uWarpPeripheralStretch * innerFocus * stretchBand * 0.12;
      float radialShift = (compTerm - stretchTerm) * uWarpEffective;

      displacement += dir * radialShift;
    }

    // Clamp max aspect-space displacement & gently taper at viewport perimeter to prevent black/smear borders.
    float maxDisp = 0.22;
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
`;
