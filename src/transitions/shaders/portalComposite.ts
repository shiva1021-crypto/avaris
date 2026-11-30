import type { Phase4CompositeHookParams } from '../types';

/**
 * Extension point reserved for Phase 4 full-screen optical GLSL effects
 * (radial zoom blur, dispersion, spatial ripple, MYBI Optical Singularity).
 * Phase 3 runs strictly as an unbiased passthrough without hiding discontinuities.
 */
export type Phase4CompositeHook = (params: Phase4CompositeHookParams) => void;

export const portalCompositePassthroughVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const portalCompositePassthroughFragment = /* glsl */ `
  uniform sampler2D uDestinationTexture;
  varying vec2 vUv;

  void main() {
    gl_FragColor = texture2D(uDestinationTexture, vUv);
  }
`;
