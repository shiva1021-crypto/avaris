import * as THREE from 'three';

export interface HomeLensMaterials {
  body: THREE.MeshPhysicalMaterial;
  activeBody: THREE.MeshPhysicalMaterial;
  silver: THREE.MeshStandardMaterial;
  activeEdge: THREE.MeshStandardMaterial;
  recess: THREE.MeshStandardMaterial;
  aperture: THREE.MeshStandardMaterial;
  groove: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  glassDepth: THREE.MeshPhysicalMaterial;
  glassCoating: THREE.ShaderMaterial;
  glassHighlight: THREE.MeshBasicMaterial;
  all: THREE.Material[];
}

export function createHomeLensMaterials(): HomeLensMaterials {
  const body = new THREE.MeshPhysicalMaterial({
    color: 0x050608,
    metalness: 0.96,
    roughness: 0.34,
    clearcoat: 0.42,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.72,
  });

  const activeBody = new THREE.MeshPhysicalMaterial({
    color: 0x3b0816,
    metalness: 0.86,
    roughness: 0.3,
    clearcoat: 0.72,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.82,
    emissive: 0x190208,
    emissiveIntensity: 0.22,
  });

  const silver = new THREE.MeshStandardMaterial({
    color: 0x858b90,
    metalness: 1,
    roughness: 0.27,
    envMapIntensity: 1.05,
  });

  const activeEdge = new THREE.MeshStandardMaterial({
    color: 0x9b2946,
    metalness: 0.9,
    roughness: 0.24,
    emissive: 0x7b1d36,
    emissiveIntensity: 0.54,
    envMapIntensity: 0.9,
    toneMapped: false,
  });

  const recess = new THREE.MeshStandardMaterial({
    color: 0x030405,
    metalness: 0.82,
    roughness: 0.3,
    envMapIntensity: 0.82,
  });

  const aperture = new THREE.MeshStandardMaterial({
    color: 0x08090b,
    metalness: 0.9,
    roughness: 0.24,
    envMapIntensity: 0.78,
    side: THREE.DoubleSide,
  });

  const groove = new THREE.MeshStandardMaterial({
    color: 0x191c20,
    metalness: 0.96,
    roughness: 0.18,
    envMapIntensity: 1.08,
  });

  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x071018,
    metalness: 0,
    roughness: 0.055,
    transmission: 0.18,
    thickness: 0.5,
    ior: 1.46,
    attenuationColor: new THREE.Color(0x536878),
    attenuationDistance: 1.4,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 0.72,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
  });

  const glassDepth = new THREE.MeshPhysicalMaterial({
    color: 0x020305,
    metalness: 0.12,
    roughness: 0.12,
    transmission: 0.06,
    thickness: 0.7,
    ior: 1.42,
    clearcoat: 0.8,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 0.46,
    side: THREE.DoubleSide,
  });

  const glassCoating = new THREE.ShaderMaterial({
    uniforms: {
      coolTint: { value: new THREE.Color(0x315b72) },
      warmTint: { value: new THREE.Color(0x7b1d36) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 coolTint;
      uniform vec3 warmTint;

      void main() {
        vec2 p = vUv - 0.5;
        float radius = length(p) * 2.0;
        float rim = smoothstep(0.2, 1.0, radius);
        float coolSweep = exp(-24.0 * pow(p.y - p.x * 0.34 - 0.12, 2.0));
        float warmSweep = exp(-30.0 * pow(p.x + p.y * 0.48 + 0.18, 2.0));
        float softHighlight = exp(-48.0 * dot(p - vec2(-0.19, 0.22), p - vec2(-0.19, 0.22)));
        vec3 color = vec3(0.003, 0.007, 0.012);
        color += coolTint * coolSweep * 0.24;
        color += warmTint * warmSweep * 0.18;
        color += vec3(0.8, 0.88, 0.94) * softHighlight * 0.17;
        gl_FragColor = vec4(color, 0.28 + rim * 0.22);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const glassHighlight = new THREE.MeshBasicMaterial({
    color: 0xe5e4e2,
    transparent: true,
    opacity: 0.09,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  return {
    body,
    activeBody,
    silver,
    activeEdge,
    recess,
    aperture,
    groove,
    glass,
    glassDepth,
    glassCoating,
    glassHighlight,
    all: [
      body,
      activeBody,
      silver,
      activeEdge,
      recess,
      aperture,
      groove,
      glass,
      glassDepth,
      glassCoating,
      glassHighlight,
    ],
  };
}

