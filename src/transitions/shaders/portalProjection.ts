import * as THREE from 'three';

export const portalProjectionVertexShader = /* glsl */ `
  uniform float domeRadius;
  varying vec2 vUv;
  varying vec3 vDomeNormal;

  void main() {
    vec2 normXY = position.xy / max(domeRadius, 0.0001);
    float zSq = max(0.0, 1.0 - dot(normXY, normXY));
    vDomeNormal = normalize(vec3(normXY, sqrt(zSq)));
    vUv = normXY * 0.5 + 0.5;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const portalProjectionFragmentShader = /* glsl */ `
  uniform sampler2D previewMap;
  uniform vec2 uDrawingBufferResolution;
  uniform float uTargetAspect;
  uniform float uNeedsEncode;
  uniform float exposure;
  uniform float previewOpacity;
  uniform float previewZoom;
  uniform float detailZoom;
  uniform float uProjectionAlignment;
  uniform float uFullFrameMask;
  varying vec2 vUv;
  varying vec3 vDomeNormal;

  void main() {
    if (uFullFrameMask > 0.5) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    vec3 normal = normalize(vDomeNormal);
    float align = clamp(uProjectionAlignment, 0.0, 1.0);
    float curvature = (1.0 - clamp(detailZoom, 0.0, 1.0)) * (1.0 - align);
    vec3 refracted = refract(vec3(0.0, 0.0, -1.0), normal, 0.36 * curvature);

    // Aspect-corrected disc UV so widescreen/portrait render targets map into the circular bore without squashing.
    vec2 centered = (vUv - 0.5) / max(previewZoom, 0.5);
    float aspect = max(uTargetAspect, 0.01);
    vec2 aspectOffset = aspect >= 1.0
      ? vec2(centered.x / aspect, centered.y)
      : vec2(centered.x, centered.y * aspect);
    vec2 discUv = clamp(0.5 + aspectOffset - refracted.xy * (0.24 * curvature), 0.002, 0.998);

    vec2 screenUv = clamp(
      gl_FragCoord.xy / max(uDrawingBufferResolution, vec2(1.0)),
      0.0005,
      0.9995
    );
    vec2 sampleUv = mix(discUv, screenUv, align);

    // Single authoritative texture sample: zero dual-texture crossfade / zero ghosting.
    vec3 sampled = texture2D(previewMap, sampleUv).rgb;
    float dist = length(vUv - 0.5) * 2.0;
    float edgeShade = mix(1.0, 0.72 + 0.28 * (1.0 - pow(clamp(dist, 0.0, 1.0), 2.4)), curvature);

    if (uNeedsEncode > 0.5) {
      gl_FragColor = vec4(sampled * exposure * edgeShade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.a = previewOpacity;
    } else {
      gl_FragColor = vec4(sampled * edgeShade, previewOpacity);
    }
  }
`;

export function createPortalProjectionMaterial(
  initialTexture: THREE.Texture,
  opticalRadius: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: true,
    uniforms: {
      previewMap: { value: initialTexture },
      alignedDestMap: { value: initialTexture },
      uDrawingBufferResolution: { value: new THREE.Vector2(1, 1) },
      uTargetAspect: { value: 1 },
      uNeedsEncode: { value: 0 },
      exposure: { value: 1.54 },
      previewOpacity: { value: 0 },
      previewZoom: { value: 1 },
      detailZoom: { value: 0 },
      uProjectionAlignment: { value: 0 },
      uColorBlend: { value: 0 },
      uFullFrameMask: { value: 0 },
      domeRadius: { value: opticalRadius },
    },
    vertexShader: portalProjectionVertexShader,
    fragmentShader: portalProjectionFragmentShader,
  });
}
