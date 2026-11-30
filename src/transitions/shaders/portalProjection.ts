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
  uniform sampler2D alignedDestMap;
  uniform vec2 uDrawingBufferResolution;
  uniform float exposure;
  uniform float previewOpacity;
  uniform float previewZoom;
  uniform float detailZoom;
  uniform float uProjectionAlignment;
  uniform float uColorBlend;
  varying vec2 vUv;
  varying vec3 vDomeNormal;

  void main() {
    vec3 normal = normalize(vDomeNormal);
    float curvature = 1.0 - clamp(detailZoom, 0.0, 1.0);
    vec3 refracted = refract(vec3(0.0, 0.0, -1.0), normal, 0.42 * curvature);
    vec2 baseUv = (vUv - 0.5) / max(previewZoom, 0.5) + 0.5;
    vec2 refractedUv = clamp(baseUv - refracted.xy * (0.28 * curvature), 0.002, 0.998);

    // Idle water-drop preview branch: preserves exact ACESFilmic + sRGB idle output.
    vec3 portalLinear = texture2D(previewMap, refractedUv).rgb * exposure;
    float dist = length(vUv - 0.5) * 2.0;
    float edgeShade = mix(1.0, 0.58 + 0.42 * (1.0 - pow(clamp(dist, 0.0, 1.0), 2.4)), curvature);

    gl_FragColor = vec4(portalLinear * edgeShade, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 portalEncoded = gl_FragColor.rgb;

    // Aligned destination branch: already tone-mapped and gamma-encoded by RenderPipeline.
    vec2 screenUv = clamp(
      gl_FragCoord.xy / max(uDrawingBufferResolution, vec2(1.0)),
      0.0005,
      0.9995
    );
    float align = clamp(uProjectionAlignment, 0.0, 1.0);
    vec2 opticalWarp = refracted.xy * (0.06 * (1.0 - align));
    vec2 destUv = clamp(screenUv - opticalWarp, 0.0005, 0.9995);
    vec3 destEncoded = texture2D(alignedDestMap, destUv).rgb;

    vec3 outColor = mix(portalEncoded, destEncoded, clamp(uColorBlend, 0.0, 1.0));
    gl_FragColor = vec4(outColor, previewOpacity);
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
      exposure: { value: 1.54 },
      previewOpacity: { value: 0 },
      previewZoom: { value: 1 },
      detailZoom: { value: 0 },
      uProjectionAlignment: { value: 0 },
      uColorBlend: { value: 0 },
      domeRadius: { value: opticalRadius },
    },
    vertexShader: portalProjectionVertexShader,
    fragmentShader: portalProjectionFragmentShader,
  });
}
