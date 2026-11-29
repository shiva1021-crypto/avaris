import * as THREE from 'three';
import { digitalSceneConfig } from '../digitalScene/config';
import { loadBrandFilmsSet, type BrandFilmsHandle } from '../digitalScene/brandFilms';
import { loadGlobe, type GlobeHandle } from '../digitalScene/globe';
import { loadWeddingsEventsSet, type WeddingsEventsHandle } from '../digitalScene/weddingsEvents';
import { createWorkCube, type WorkCubeHandle } from '../digitalScene/workCube';
import type { PreviewId } from './assets';

interface HoloUniformState {
  uHoloMix: { value: number };
  uHoloTime: { value: number };
  uHoloPulse: { value: number };
  uHoloTint: { value: THREE.Color };
}

interface HoloSlot {
  pivot: THREE.Group;
  holoUniforms: HoloUniformState[];
}

export interface HologramProjector {
  root: THREE.Group;
  setRoom(id: PreviewId | null): void;
  setBeamOrigin(x: number, y: number, z: number): void;
  setTransitionState(holoMix: number, beamStrength: number, objectReveal?: number): void;
  captureGlobeSync(): void;
  getInteractiveObjects(): THREE.Object3D[];
  update(delta: number, elapsed: number, spotlight?: THREE.SpotLight): void;
  dispose(): void;
}

function injectHologramMaterial(
  material: THREE.Material,
  sharedTime: { value: number },
  sharedPulse: { value: number },
  holoUniforms: HoloUniformState[],
) {
  if (material instanceof THREE.ShaderMaterial) {
    return;
  }

  const state: HoloUniformState = {
    uHoloMix: { value: 1 },
    uHoloTime: sharedTime,
    uHoloPulse: sharedPulse,
    uHoloTint: { value: new THREE.Color(0xe5e4e2) },
  };
  holoUniforms.push(state);

  material.onBeforeCompile = shader => {
    shader.uniforms.uHoloMix = state.uHoloMix;
    shader.uniforms.uHoloTime = state.uHoloTime;
    shader.uniforms.uHoloPulse = state.uHoloPulse;
    shader.uniforms.uHoloTint = state.uHoloTint;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHoloWorldPos;
        varying vec3 vHoloWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHoloWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vHoloWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uHoloMix;
        uniform float uHoloTime;
        uniform float uHoloPulse;
        uniform vec3 uHoloTint;
        varying vec3 vHoloWorldPos;
        varying vec3 vHoloWorldNormal;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uHoloMix > 0.002) {
          vec3 holoN = normalize(vHoloWorldNormal);
          vec3 holoV = normalize(cameraPosition - vHoloWorldPos);
          float fresnel = pow(1.0 - clamp(abs(dot(holoN, holoV)), 0.0, 1.0), 2.1);
          float scan = 0.5 + 0.5 * sin(vHoloWorldPos.y * 86.0 - uHoloTime * 4.8);
          float fineLine = smoothstep(0.66, 0.98, scan);
          float sweepBand = exp(-pow(fract(vHoloWorldPos.y * 0.42 - uHoloTime * 0.44) - 0.5, 2.0) * 34.0);
          float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 holoColor = mix(gl_FragColor.rgb, uHoloTint * (0.42 + luma * 1.12), 0.32);
          holoColor += uHoloTint * (fresnel * 0.56 + fineLine * 0.10 + sweepBand * 0.20 + uHoloPulse * 0.36);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, holoColor, clamp(uHoloMix, 0.0, 1.0));
        }`,
      );
  };
  material.customProgramCacheKey = () => 'mybi-hologram-neutral-v2';
  material.needsUpdate = true;
}

function attachHologramShaderToGroup(
  group: THREE.Object3D,
  sharedTime: { value: number },
  sharedPulse: { value: number },
  holoUniforms: HoloUniformState[],
) {
  group.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    materials.forEach(mat => injectHologramMaterial(mat, sharedTime, sharedPulse, holoUniforms));
  });
}

export async function createHologramProjector(
  mobile: boolean,
  signal: AbortSignal,
): Promise<HologramProjector> {
  if (signal.aborted) {
    throw new DOMException('Hologram projector aborted', 'AbortError');
  }

  const root = new THREE.Group();
  root.name = 'MYBIHologramProjectorRoot';

  const sharedTime = { value: 0 };
  const sharedPulse = { value: 0 };

  // Pure neutral monochrome silver upward projection cone (no blue tint).
  const beamGroup = new THREE.Group();
  beamGroup.name = 'MYBIHologramBeamGroup';
  beamGroup.position.set(0, 0.22, digitalSceneConfig.globe.position[2]);
  beamGroup.visible = false;
  root.add(beamGroup);

  const innerBeamGeo = new THREE.CylinderGeometry(1.22, 0.24, 2.85, 64, 1, true);
  innerBeamGeo.translate(0, 1.425, 0);
  const innerBeamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: sharedTime,
      uPulse: sharedPulse,
      uStrength: { value: 0 },
      uColor: { value: new THREE.Color(0xe5e4e2) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform float uStrength;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float centerFacing = pow(abs(dot(N, V)), 1.75);
        float verticalFade = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - smoothstep(0.26, 1.0, vUv.y), 1.4);
        float rays = 0.78 + 0.22 * sin(vUv.x * 56.0 + uTime * 1.2);
        float scan = 0.5 + 0.5 * sin(vUv.y * 30.0 - uTime * 3.8);
        float ring = smoothstep(0.78, 1.0, scan) * 0.28;
        float alpha = centerFacing * verticalFade * (0.12 * rays + ring + uPulse * 0.10) * uStrength;
        gl_FragColor = vec4(uColor * (0.9 + uPulse * 0.55), alpha);
      }
    `,
  });
  const innerBeam = new THREE.Mesh(innerBeamGeo, innerBeamMat);
  innerBeam.renderOrder = 5;
  innerBeam.raycast = () => {};
  beamGroup.add(innerBeam);

  const outerBeamGeo = new THREE.CylinderGeometry(1.62, 0.34, 3.05, 64, 1, true);
  outerBeamGeo.translate(0, 1.525, 0);
  const outerBeamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: sharedTime,
      uPulse: sharedPulse,
      uStrength: { value: 0 },
      uColor: { value: new THREE.Color(0xb8b9bc) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform float uStrength;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float edge = pow(abs(dot(N, V)), 2.25);
        float fade = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.24, 1.0, vUv.y));
        float pulseSweep = exp(-pow(fract(vUv.y - uTime * 0.32) - 0.5, 2.0) * 18.0) * 0.18;
        float alpha = edge * fade * (0.065 + pulseSweep + uPulse * 0.06) * uStrength;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  const outerBeam = new THREE.Mesh(outerBeamGeo, outerBeamMat);
  outerBeam.renderOrder = 4;
  outerBeam.raycast = () => {};
  beamGroup.add(outerBeam);

  // Neutral silver aperture core sitting inside the lowered upward lens iris.
  const emitterGeo = new THREE.CircleGeometry(0.28, 64);
  const emitterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: sharedTime,
      uPulse: sharedPulse,
      uStrength: { value: 0 },
      uColor: { value: new THREE.Color(0xf0f0ee) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform float uStrength;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float core = exp(-r * r * 5.2);
        float ring = smoothstep(0.05, 0.0, abs(r - (0.64 + sin(uTime * 2.2) * 0.04)));
        float burst = smoothstep(0.08, 0.0, abs(r - (1.0 - uPulse * 0.85))) * uPulse;
        float edgeMask = 1.0 - smoothstep(0.75, 1.0, r);
        float alpha = edgeMask * (core * 0.45 + ring * 0.28 + burst * 0.5) * uStrength;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  const emitterDisc = new THREE.Mesh(emitterGeo, emitterMat);
  emitterDisc.rotation.x = -Math.PI / 2;
  emitterDisc.position.y = 0.012;
  emitterDisc.renderOrder = 6;
  emitterDisc.raycast = () => {};
  beamGroup.add(emitterDisc);

  const slots = new Map<PreviewId, HoloSlot>();
  const stageGroup = new THREE.Group();
  stageGroup.name = 'MYBIHologramObjectsStage';
  stageGroup.visible = false;
  root.add(stageGroup);

  let globeHandle: GlobeHandle | undefined;
  let workCubeHandle: WorkCubeHandle | undefined;
  let weddingsHandle: WeddingsEventsHandle | undefined;
  let brandFilmsHandle: BrandFilmsHandle | undefined;

  let weddingsLoad: Promise<void> | undefined;
  let brandFilmsLoad: Promise<void> | undefined;
  let disposed = false;
  let activeId: PreviewId | null = 'business-marketing';
  let materialMix = 1;
  let beamStrength = 0;
  let objectReveal = 0;
  let entryProgress = 1;
  let switchPulse = 0;

  // Load ONLY the 8KB-masked Business Marketing Globe immediately for zero-lag explore.
  const loadedGlobe = await loadGlobe(signal);
  if (signal.aborted) {
    loadedGlobe.dispose();
    throw new DOMException('Hologram projector aborted', 'AbortError');
  }

  globeHandle = loadedGlobe;
  const globePivot = new THREE.Group();
  globePivot.name = 'HoloSlot-business-marketing';
  globePivot.visible = false;
  globePivot.add(globeHandle.root);
  stageGroup.add(globePivot);
  slots.set('business-marketing', { pivot: globePivot, holoUniforms: [] });

  function ensureWorkCubeLoaded() {
    if (workCubeHandle || disposed) return;
    workCubeHandle = createWorkCube(mobile);
    workCubeHandle.root.position.set(0, 0, 0);
    workCubeHandle.root.rotation.y =
      digitalSceneConfig.workCube.rotationY - digitalSceneConfig.rooms.work.yaw;
    const workUniforms: HoloUniformState[] = [];
    attachHologramShaderToGroup(workCubeHandle.root, sharedTime, sharedPulse, workUniforms);
    workUniforms.forEach(u => { u.uHoloMix.value = materialMix; });

    const workPivot = new THREE.Group();
    workPivot.name = 'HoloSlot-our-work';
    workPivot.visible = activeId === 'our-work';
    workPivot.add(workCubeHandle.root);
    stageGroup.add(workPivot);
    slots.set('our-work', { pivot: workPivot, holoUniforms: workUniforms });
  }

  function ensureWeddingsLoaded() {
    if (weddingsLoad || disposed) return weddingsLoad;
    weddingsLoad = loadWeddingsEventsSet(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return;
        }
        weddingsHandle = handle;
        handle.root.position.set(0, 0, 0);
        handle.root.rotation.y =
          digitalSceneConfig.weddingsEvents.rotationY - digitalSceneConfig.rooms['weddings-events'].yaw;
        const uniforms: HoloUniformState[] = [];
        attachHologramShaderToGroup(handle.root, sharedTime, sharedPulse, uniforms);
        uniforms.forEach(u => { u.uHoloMix.value = materialMix; });

        const pivot = new THREE.Group();
        pivot.name = 'HoloSlot-weddings-events';
        pivot.visible = activeId === 'weddings-events';
        pivot.add(handle.root);
        stageGroup.add(pivot);
        slots.set('weddings-events', { pivot, holoUniforms: uniforms });
        if (activeId === 'weddings-events') {
          entryProgress = 0;
          switchPulse = 1;
        }
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('Could not load Weddings hologram object.', error);
      });
    return weddingsLoad;
  }

  function ensureBrandFilmsLoaded() {
    if (brandFilmsLoad || disposed) return brandFilmsLoad;
    brandFilmsLoad = loadBrandFilmsSet(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return;
        }
        brandFilmsHandle = handle;
        handle.root.position.set(0, 0, 0);
        handle.root.rotation.y =
          digitalSceneConfig.brandFilms.rotationY - digitalSceneConfig.rooms['brand-films'].yaw;
        const uniforms: HoloUniformState[] = [];
        attachHologramShaderToGroup(handle.root, sharedTime, sharedPulse, uniforms);
        uniforms.forEach(u => { u.uHoloMix.value = materialMix; });

        const pivot = new THREE.Group();
        pivot.name = 'HoloSlot-shop-brand-films';
        pivot.visible = activeId === 'shop-brand-films';
        pivot.add(handle.root);
        stageGroup.add(pivot);
        slots.set('shop-brand-films', { pivot, holoUniforms: uniforms });
        if (activeId === 'shop-brand-films') {
          entryProgress = 0;
          switchPulse = 1;
        }
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('Could not load Brand Films hologram object.', error);
      });
    return brandFilmsLoad;
  }

  function syncVisibility() {
    const visible = activeId !== null && (beamStrength > 0.004 || objectReveal > 0.004);
    stageGroup.visible = visible;
    for (const [id, slot] of slots.entries()) {
      slot.pivot.visible = visible && id === activeId;
    }
  }

  function setRoom(id: PreviewId | null) {
    if (id === 'our-work') ensureWorkCubeLoaded();
    if (id === 'weddings-events') void ensureWeddingsLoaded();
    if (id === 'shop-brand-films') void ensureBrandFilmsLoaded();
    if (id === activeId) return;
    activeId = id;
    if (id !== null) {
      entryProgress = 0;
      switchPulse = 1;
    }
    syncVisibility();
  }

  function setBeamOrigin(x: number, y: number, z: number) {
    beamGroup.position.set(x, y, z);
  }

  function setTransitionState(nextHoloMix: number, nextBeamStrength: number, nextObjectReveal = 1) {
    materialMix = nextHoloMix;
    beamStrength = nextBeamStrength;
    objectReveal = nextObjectReveal;
    innerBeamMat.uniforms.uStrength.value = beamStrength;
    outerBeamMat.uniforms.uStrength.value = beamStrength;
    emitterMat.uniforms.uStrength.value = beamStrength;
    beamGroup.visible = activeId !== null && beamStrength > 0.005;
    for (const slot of slots.values()) {
      for (const u of slot.holoUniforms) {
        u.uHoloMix.value = materialMix;
      }
    }
    syncVisibility();
  }

  function captureGlobeSync() {
    globeHandle?.captureSyncState();
  }

  function getInteractiveObjects(): THREE.Object3D[] {
    if (!activeId || objectReveal < 0.25) return [];
    const activeSlot = slots.get(activeId);
    return activeSlot ? [activeSlot.pivot] : [];
  }

  function update(delta: number, elapsed: number, spotlight?: THREE.SpotLight) {
    if (disposed) return;
    sharedTime.value = elapsed;

    if (entryProgress < 1) {
      entryProgress = Math.min(1, entryProgress + delta / 0.45);
    }
    if (switchPulse > 0) {
      switchPulse = Math.max(0, switchPulse - delta / 0.52);
    }
    sharedPulse.value = switchPulse;

    const easedEntry = (1 - Math.pow(1 - entryProgress, 3)) * objectReveal;
    if (activeId !== null) {
      const activeSlot = slots.get(activeId);
      if (activeSlot) {
        const s = 0.72 + 0.28 * easedEntry;
        activeSlot.pivot.scale.setScalar(Math.max(0.001, s));
        activeSlot.pivot.position.y = (1 - easedEntry) * -0.26;
      }

      const targetZ = activeId === 'business-marketing' ? digitalSceneConfig.globe.position[2] : 0;
      const dz = targetZ - beamGroup.position.z;
      beamGroup.rotation.x = THREE.MathUtils.lerp(
        beamGroup.rotation.x,
        Math.atan2(dz, 1.55) * 0.48,
        Math.min(1, delta * 8 + 0.08),
      );
    }

    if (activeId === 'business-marketing') globeHandle?.update(delta, spotlight);
    else if (activeId === 'our-work') workCubeHandle?.update(delta);
    else if (activeId === 'weddings-events') weddingsHandle?.update(delta);
    else if (activeId === 'shop-brand-films') brandFilmsHandle?.update(delta);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    innerBeamGeo.dispose();
    innerBeamMat.dispose();
    outerBeamGeo.dispose();
    outerBeamMat.dispose();
    emitterGeo.dispose();
    emitterMat.dispose();
    globeHandle?.dispose();
    workCubeHandle?.dispose();
    weddingsHandle?.dispose();
    brandFilmsHandle?.dispose();
    root.clear();
  }

  syncVisibility();

  return {
    root,
    setRoom,
    setBeamOrigin,
    setTransitionState,
    captureGlobeSync,
    getInteractiveObjects,
    update,
    dispose,
  };
}
