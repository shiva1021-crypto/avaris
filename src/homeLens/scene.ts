import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  decodeBlobToImage,
  HOME_LENS_PREVIEW_SOURCES,
  preloadHomeLensAssets,
  reportHomeLensStage,
  warmBackgroundStudioAssets,
  type PreviewId,
} from './assets';
import { homeLensConfig } from './config';
import { createLiveStudioPortal, type LiveStudioPortal } from './livePortal';

const BASE_EXPOSURE = 1.18;

const CYCLE_ORDER: readonly PreviewId[] = [
  'business-marketing',
  'shop-brand-films',
  'weddings-events',
  'our-work',
];

const cyclePaths: Record<PreviewId, string> = {
  'business-marketing': '/services/',
  'shop-brand-films': '/brand-films/',
  'weddings-events': '/weddings-events/',
  'our-work': '/work/',
};

function abortError() {
  return new DOMException('Homepage lens mount aborted', 'AbortError');
}

function normalizeAnimationClip(source: THREE.AnimationClip) {
  const clip = source.clone();
  let firstKeyframe = Number.POSITIVE_INFINITY;

  clip.tracks.forEach(track => {
    if (track.times.length > 0) firstKeyframe = Math.min(firstKeyframe, track.times[0]);
  });

  if (Number.isFinite(firstKeyframe) && firstKeyframe !== 0) {
    clip.tracks.forEach(track => {
      for (let index = 0; index < track.times.length; index += 1) {
        track.times[index] -= firstKeyframe;
      }
    });
  }

  clip.resetDuration();
  return clip;
}

function disposeModel(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
      materials.add(material);
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) textures.add(value);
      });
    });
  });

  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

export interface HomeLensMountOptions {
  deferReveal?: boolean;
  onNavigate?: (path: string) => void;
  onTransitionStart?: (path: string) => Promise<void> | void;
}

export async function mountHomeLensScene(
  host: HTMLElement,
  signal: AbortSignal,
  options: HomeLensMountOptions = {},
) {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
  const finePointer = matchMedia('(pointer: fine)').matches;
  const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shouldReveal = !(options.deferReveal && !prefersReducedMotion);
  let disposed = false;

  const canvas = document.createElement('canvas');
  canvas.className = 'home-lens-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x0a0a0a, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = shouldReveal ? BASE_EXPOSURE : 0.28;
  renderer.shadowMap.enabled = false;
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0a0a);

  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentTarget = pmrem.fromScene(environment, 0.04);
  environment.dispose();
  pmrem.dispose();
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.48;

  const camera = new THREE.PerspectiveCamera(
    mobile ? 42 : 40,
    1,
    homeLensConfig.camera.near,
    homeLensConfig.camera.far,
  );
  const heroCamPos = new THREE.Vector3(0, mobile ? 1.5 : 1.48, mobile ? 7.15 : 6.9);
  const heroCamLook = new THREE.Vector3(0, mobile ? 1.56 : 1.52, -1.1);
  camera.position.copy(heroCamPos);
  camera.lookAt(heroCamLook);

  const loader = new GLTFLoader();
  const previewIds = Object.keys(HOME_LENS_PREVIEW_SOURCES) as PreviewId[];
  const { modelBuffer, previewBlobs } = await preloadHomeLensAssets();
  if (signal.aborted) {
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw abortError();
  }

  reportHomeLensStage('parsing', 0.84);
  const [gltf, ...decodedImages] = await Promise.all([
    loader.parseAsync(modelBuffer, '/assets/models/'),
    ...previewIds.map(id => decodeBlobToImage(previewBlobs[id])),
  ]);
  const previewTextures = Object.fromEntries(
    previewIds.map((id, index) => {
      const texture = new THREE.Texture(decodedImages[index]);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = maxAnisotropy;
      texture.needsUpdate = true;
      return [id, texture];
    }),
  ) as Record<PreviewId, THREE.Texture>;
  if (signal.aborted) {
    disposeModel(gltf.scene);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw abortError();
  }

  const model = gltf.scene;
  let irisBackZ = Number.POSITIVE_INFINITY;

  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!object.name.startsWith('Iris_Blade_')) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }

    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) {
          value.anisotropy = Math.max(value.anisotropy, maxAnisotropy);
          value.needsUpdate = true;
        }
      });

      if (material instanceof THREE.MeshStandardMaterial) {
        // Balanced environment reflection preserves original dark finish with crisp bevels.
        material.envMapIntensity = 0.72;
        if (object.name.startsWith('Iris_Blade_')) {
          material.color.set(0x14161a);
          material.metalness = 0.58;
          material.roughness = 0.48;
          material.emissive.set(0x050608);
          material.emissiveIntensity = 0.12;
          material.side = THREE.DoubleSide;
        }
        material.needsUpdate = true;
      }
    });
  });

  const normalizedClips = new Map(
    gltf.animations.map(source => [source.name, normalizeAnimationClip(source)]),
  );
  const openClip = normalizedClips.get('Lens_Open');
  const closeClip = normalizedClips.get('Lens_Close');
  if (!openClip || !closeClip) {
    disposeModel(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw new Error('The animated lens requires Lens_Open and Lens_Close clips.');
  }

  const mixer = new THREE.AnimationMixer(model);
  const openDuration = openClip.duration;
  const openAction = mixer.clipAction(openClip);
  const closeAction = mixer.clipAction(closeClip);
  openAction.setLoop(THREE.LoopOnce, 1);
  openAction.clampWhenFinished = true;
  closeAction.setLoop(THREE.LoopOnce, 1);
  closeAction.clampWhenFinished = true;

  openAction.reset();
  openAction.enabled = true;
  openAction.setEffectiveWeight(1);
  openAction.play();
  openAction.paused = true;
  openAction.time = 0;
  mixer.update(0);

  const rawLensBounds = new THREE.Box3().setFromObject(model);
  const rawLensSize = rawLensBounds.getSize(new THREE.Vector3());
  const lensLocalDiameter = Math.max(rawLensSize.x, rawLensSize.y, 0.85);

  let baseScale = mobile ? 2.85 : 3.22;
  let baseLensY = mobile ? 1.56 : 1.52;
  const baseLensZ = -1.1;

  const lensHolder = new THREE.Group();
  lensHolder.name = 'MYBIHeroCameraLens';
  lensHolder.add(model);

  lensHolder.updateMatrixWorld(true);
  model.traverse(object => {
    if (object instanceof THREE.Mesh && object.name.startsWith('Iris_Blade_')) {
      const box = new THREE.Box3().setFromObject(object);
      if (Number.isFinite(box.min.z)) {
        irisBackZ = Math.min(irisBackZ, box.min.z);
      }
    }
  });
  if (!Number.isFinite(irisBackZ)) irisBackZ = 0.032;

  const opticalSeat = model.getObjectByName('Glass_Seat_Trim');
  const measuredOpticalSize = opticalSeat
    ? new THREE.Box3().setFromObject(opticalSeat).getSize(new THREE.Vector3())
    : new THREE.Vector3(0.7079, 0.7079, 0);
  const opticalRadius = Math.min(measuredOpticalSize.x, measuredOpticalSize.y) * 0.5 * 0.96;

  // Convex 3D water-drop optical refraction preview dome behind the iris blades (zero white glaze).
  const domeScaleZ = 0.14;
  const previewGeometry = new THREE.SphereGeometry(opticalRadius, 64, 32, 0, Math.PI * 2, 0, Math.PI * 0.5);
  previewGeometry.rotateX(Math.PI * 0.5);
  const previewMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: true,
    uniforms: {
      previewMap: { value: previewTextures['business-marketing'] },
      exposure: { value: 1.54 },
      previewOpacity: { value: 0 },
      previewZoom: { value: 1 },
      detailZoom: { value: 0 },
      domeRadius: { value: opticalRadius },
    },
    vertexShader: /* glsl */ `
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
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D previewMap;
      uniform float exposure;
      uniform float previewOpacity;
      uniform float previewZoom;
      uniform float detailZoom;
      varying vec2 vUv;
      varying vec3 vDomeNormal;

      void main() {
        vec3 normal = normalize(vDomeNormal);
        float curvature = 1.0 - clamp(detailZoom, 0.0, 1.0);
        vec3 refracted = refract(vec3(0.0, 0.0, -1.0), normal, 0.42 * curvature);
        vec2 baseUv = (vUv - 0.5) / max(previewZoom, 0.5) + 0.5;
        vec2 refractedUv = clamp(baseUv - refracted.xy * (0.28 * curvature), 0.002, 0.998);

        vec3 image = texture2D(previewMap, refractedUv).rgb * exposure;
        float dist = length(vUv - 0.5) * 2.0;
        float edgeShade = mix(1.0, 0.58 + 0.42 * (1.0 - pow(clamp(dist, 0.0, 1.0), 2.4)), curvature);
        gl_FragColor = vec4(image * edgeShade, previewOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const previewDisc = new THREE.Mesh(previewGeometry, previewMaterial);
  previewDisc.name = 'WaterDropPortalPreview';
  previewDisc.scale.set(1, 1, domeScaleZ);
  previewDisc.position.z = irisBackZ - 0.004 - opticalRadius * domeScaleZ;
  previewDisc.renderOrder = 1;
  previewDisc.visible = false;
  lensHolder.add(previewDisc);

  lensHolder.position.set(0, baseLensY, baseLensZ);
  lensHolder.scale.setScalar(shouldReveal ? baseScale : baseScale * 0.96);
  lensHolder.updateMatrixWorld(true);
  scene.add(lensHolder);

  // Balanced 4-way studio lighting (top, bottom, left, right) keeping matte-black depth.
  const ambient = new THREE.AmbientLight(0xdadada, 0.14);
  const topLight = new THREE.DirectionalLight(0xf6f6f4, 1.85);
  topLight.position.set(0, 7.2, 3.8);
  const bottomLight = new THREE.DirectionalLight(0xf0f0ee, 1.55);
  bottomLight.position.set(0, -6.4, 3.8);
  const leftLight = new THREE.DirectionalLight(0xf4f4f2, 1.65);
  leftLight.position.set(-6.8, 0.4, 3.6);
  const rightLight = new THREE.DirectionalLight(0xf2f2f0, 1.55);
  rightLight.position.set(6.8, 0.4, 3.6);
  scene.add(ambient, topLight, bottomLight, leftLight, rightLight);

  let livePortal: LiveStudioPortal | undefined;
  let irisCyclePhase = 0;
  let currentCyclePage: PreviewId = 'business-marketing';
  let revealActive = shouldReveal;
  let revealProgress = shouldReveal ? 1 : 0;
  let isTransitioning = false;
  let transitionProgress = 0;
  let transitionPreloadReady = true;
  let transitionCompleted = false;
  let transitionTargetPath = '/services/';

  let narrowViewport = mobile;
  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let elapsed = 0;
  let previousFrame = performance.now();
  let animationFrame = 0;

  function onPointerMove(event: PointerEvent) {
    if (!finePointer || prefersReducedMotion || disposed || isTransitioning) return;
    pointerTargetX = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    pointerTargetY = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  }

  function onPointerLeave() {
    pointerTargetX = 0;
    pointerTargetY = 0;
  }

  function finishTransition() {
    if (transitionCompleted || disposed) return;
    transitionCompleted = true;
    if (options.onNavigate) {
      options.onNavigate(transitionTargetPath);
    } else {
      window.location.assign(transitionTargetPath);
    }
  }

  function explore(path?: string) {
    if (isTransitioning || disposed) return;
    isTransitioning = true;
    transitionCompleted = false;
    transitionProgress = 0;
    transitionTargetPath = path ?? cyclePaths[currentCyclePage];

    closeAction.stop();
    openAction.enabled = true;
    openAction.paused = false;
    openAction.timeScale = prefersReducedMotion ? 4 : 1.45;
    openAction.play();

    const preload = options.onTransitionStart?.(transitionTargetPath);
    if (preload && typeof (preload as Promise<void>).then === 'function') {
      transitionPreloadReady = false;
      Promise.resolve(preload)
        .catch(() => {})
        .finally(() => {
          transitionPreloadReady = true;
          if (transitionProgress >= 1) finishTransition();
        });
    } else {
      transitionPreloadReady = true;
    }
  }

  function render(now: number) {
    animationFrame = 0;
    if (disposed || document.hidden) return;
    const delta = Math.min((now - previousFrame) / 1000, 0.05);
    previousFrame = now;
    elapsed += delta;

    if (finePointer && !prefersReducedMotion && delta > 0) {
      const ease = 1 - Math.exp(-delta * 4.8);
      pointerX += (pointerTargetX - pointerX) * ease;
      pointerY += (pointerTargetY - pointerY) * ease;
    }
    livePortal?.setPointer(pointerX, pointerY);

    if (!isTransitioning && !prefersReducedMotion) {
      irisCyclePhase = elapsed * 1.45;
      const cycle = 0.5 - 0.5 * Math.cos(irisCyclePhase);
      const easedIris = cycle * cycle * (3 - 2 * cycle);
      openAction.paused = true;
      openAction.time = openDuration * (0.04 + 0.88 * easedIris);

      const cycleIndex = Math.floor(irisCyclePhase / (Math.PI * 2)) % CYCLE_ORDER.length;
      currentCyclePage = CYCLE_ORDER[cycleIndex];
      const portalAlpha = easedIris > 0.035 ? Math.min(1, (easedIris - 0.035) / 0.14) : 0;
      previewMaterial.uniforms.previewOpacity.value = portalAlpha;
      previewDisc.visible = portalAlpha > 0.005;

      if (portalAlpha > 0.005) {
        if (livePortal?.isReady() && livePortal.hasRoomReady(currentCyclePage)) {
          livePortal.setRoom(currentCyclePage);
          livePortal.updateAndRender(delta, now / 1000);
          previewMaterial.uniforms.previewMap.value = livePortal.texture;
        } else {
          previewMaterial.uniforms.previewMap.value = previewTextures[currentCyclePage];
        }
      }
    } else if (!isTransitioning && prefersReducedMotion) {
      previewMaterial.uniforms.previewOpacity.value = 0.92;
      previewMaterial.uniforms.previewMap.value = livePortal?.isReady()
        ? livePortal.texture
        : previewTextures['business-marketing'];
      previewDisc.visible = true;
    }

    mixer.update(delta);

    const revealMult = revealActive && revealProgress < 1
      ? (() => {
          revealProgress = Math.min(1, revealProgress + delta / 0.85);
          const er = 1 - Math.pow(1 - revealProgress, 3);
          renderer.toneMappingExposure = 0.28 + (BASE_EXPOSURE - 0.28) * er;
          return 0.96 + 0.04 * er;
        })()
      : 1;

    const idleYaw = prefersReducedMotion ? 0 : Math.sin(elapsed * 0.55) * 0.055;
    const idlePitch = prefersReducedMotion ? 0 : Math.cos(elapsed * 0.42) * 0.032;
    const idleFloatY = prefersReducedMotion ? 0 : Math.sin(elapsed * 0.82) * 0.038;

    lensHolder.scale.setScalar(baseScale * revealMult);
    lensHolder.position.set(0, baseLensY + idleFloatY, baseLensZ);
    lensHolder.rotation.set(
      idlePitch + pointerY * 0.08,
      idleYaw + pointerX * 0.13,
      pointerX * -0.02,
    );

    if (isTransitioning) {
      const duration = prefersReducedMotion ? 0.16 : 0.78;
      const nextProgress = Math.min(1, transitionProgress + delta / duration);
      transitionProgress = transitionPreloadReady ? nextProgress : Math.min(0.45, nextProgress);

      const t = transitionProgress;
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      previewDisc.visible = true;
      previewMaterial.uniforms.previewOpacity.value = 1;
      previewMaterial.uniforms.detailZoom.value = Math.min(1, eased / 0.65);
      previewMaterial.uniforms.previewZoom.value = 1 + 0.18 * eased;
      if (livePortal?.isReady() && livePortal.hasRoomReady(currentCyclePage)) {
        livePortal.setRoom(currentCyclePage);
        livePortal.updateAndRender(delta, now / 1000, true);
        previewMaterial.uniforms.previewMap.value = livePortal.texture;
      }

      camera.position.set(
        0,
        THREE.MathUtils.lerp(heroCamPos.y, baseLensY, eased),
        THREE.MathUtils.lerp(heroCamPos.z, baseLensZ + 1.15, eased),
      );
      camera.lookAt(0, THREE.MathUtils.lerp(heroCamLook.y, baseLensY, eased), baseLensZ);

      if (transitionPreloadReady && transitionProgress > 0.42) {
        const handoffLinear = Math.min(1, (transitionProgress - 0.42) / 0.58);
        const handoff = handoffLinear * handoffLinear * (3 - 2 * handoffLinear);
        const homePage = host.closest('.homepage');
        if (homePage instanceof HTMLElement) {
          homePage.style.setProperty('--home-handoff', String(handoff));
        }
      }

      if (transitionProgress >= 1 && transitionPreloadReady) {
        finishTransition();
      }
    } else {
      camera.position.copy(heroCamPos);
      camera.lookAt(heroCamLook);
    }

    renderer.render(scene, camera);
    if (!prefersReducedMotion && !disposed && !document.hidden) {
      animationFrame = requestAnimationFrame(render);
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
    } else if (!disposed && !prefersReducedMotion && !animationFrame) {
      previousFrame = performance.now();
      animationFrame = requestAnimationFrame(render);
    }
  }

  function reveal() {
    if (disposed || revealActive) return;
    revealActive = true;
    if (prefersReducedMotion) {
      revealProgress = 1;
      lensHolder.scale.setScalar(baseScale);
      renderer.toneMappingExposure = BASE_EXPOSURE;
      renderer.render(scene, camera);
    }
  }

  function fit() {
    if (disposed) return;
    const bounds = host.getBoundingClientRect();
    const width = Math.max(1, Math.round(bounds.width));
    const height = Math.max(1, Math.round(bounds.height));
    narrowViewport = width < 768 || mobile;
    const portraitFrame = width < 768;
    camera.fov = portraitFrame ? 42 : 40;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    if (portraitFrame) {
      heroCamPos.set(0, 1.52, 7.15);
      heroCamLook.set(0, 1.58, -1.1);
      baseLensY = 1.54;
      const dist = heroCamPos.z - baseLensZ;
      const halfVisH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
      const halfVisW = halfVisH * camera.aspect;
      const maxScaleByWidth = (halfVisW * 2 * 0.84) / lensLocalDiameter;
      const maxScaleByHeight = (halfVisH * 2 * 0.5) / lensLocalDiameter;
      baseScale = Math.min(3.22, Math.min(maxScaleByWidth, maxScaleByHeight));
    } else {
      heroCamPos.set(0, 1.48, 6.9);
      heroCamLook.set(0, 1.52, -1.1);
      baseLensY = 1.52;
      baseScale = 3.22;
    }

    if (!isTransitioning) {
      const revealMult = revealActive && revealProgress < 1
        ? 0.96 + 0.04 * (1 - Math.pow(1 - revealProgress, 3))
        : 1;
      lensHolder.scale.setScalar(baseScale * revealMult);
      lensHolder.position.y = baseLensY;
      camera.position.copy(heroCamPos);
      camera.lookAt(heroCamLook);
    }

    const dprCap = narrowViewport ? 2 : 1.75;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (finePointer) {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    }
    if (animationFrame) cancelAnimationFrame(animationFrame);
    signal.removeEventListener('abort', dispose);
    disposeModel(model);
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    livePortal?.dispose();
    previewGeometry.dispose();
    previewMaterial.dispose();
    scene.clear();
    environmentTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    const homePage = host.closest('.homepage');
    if (homePage instanceof HTMLElement) {
      homePage.style.removeProperty('--home-handoff');
    }
    canvas.remove();
  }

  reportHomeLensStage('compiling', 0.94);
  try {
    livePortal = await createLiveStudioPortal(renderer, environmentTarget.texture, mobile, signal);
    livePortal.setRoom('business-marketing');
    livePortal.updateAndRender(0, 0, true);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      dispose();
      throw error;
    }
    console.warn('Live water-drop portal unavailable; falling back to static preview.', error);
  }
  if (signal.aborted) {
    dispose();
    throw abortError();
  }
  Object.values(previewTextures).forEach(texture => renderer.initTexture(texture));
  await renderer.compileAsync(scene, camera);
  if (signal.aborted) {
    dispose();
    throw abortError();
  }

  const resizeObserver = new ResizeObserver(fit);
  signal.addEventListener('abort', dispose, { once: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (finePointer) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  }
  resizeObserver.observe(host);
  fit();
  if (!prefersReducedMotion) {
    animationFrame = requestAnimationFrame(render);
  }
  warmBackgroundStudioAssets();
  reportHomeLensStage('ready', 1);

  return {
    dispose,
    reveal,
    explore,
  };
}
