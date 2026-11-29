import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { digitalSceneConfig } from '../digitalScene/config';
import {
  decodeBlobToImage,
  HOME_LENS_PREVIEW_SOURCES,
  preloadHomeLensAssets,
  reportHomeLensStage,
  warmBackgroundStudioAssets,
  type PreviewId,
} from './assets';
import { homeLensConfig } from './config';
import type { HologramProjector } from './hologramProjector';
import { createLiveStudioPortal, type LiveStudioPortal } from './livePortal';

const CYCLE_ORDER: readonly PreviewId[] = [
  'business-marketing',
  'shop-brand-films',
  'weddings-events',
  'our-work',
];

const BASE_EXPOSURE = 1.24;

const navNodeIds: Record<string, PreviewId> = {
  Nav_Business: 'business-marketing',
  Nav_Brand: 'shop-brand-films',
  Nav_Wedding: 'weddings-events',
  Nav_Work: 'our-work',
};

const segmentPaths: Record<PreviewId, string> = {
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
  onActiveChange?: (id: PreviewId | null) => void;
  onExploreStart?: () => void;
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
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x040507, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = shouldReveal ? BASE_EXPOSURE : 0.28;
  renderer.shadowMap.enabled = false;
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);

  const scene = new THREE.Scene();
  scene.background = null;

  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentTarget = pmrem.fromScene(environment, 0.04);
  environment.dispose();
  pmrem.dispose();
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.58;

  const marketingCamera = digitalSceneConfig.rooms.marketing;
  const camera = new THREE.PerspectiveCamera(
    mobile ? 50 : 40,
    1,
    homeLensConfig.camera.near,
    homeLensConfig.camera.far,
  );
  const heroCamPos = new THREE.Vector3(0, 1.38, mobile ? 7.6 : 6.9);
  const heroCamLook = new THREE.Vector3(0, 1.52, -1.1);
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
  const navTargets: THREE.Mesh[] = [];
  let irisBackZ = Number.POSITIVE_INFINITY;

  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!object.name.startsWith('Iris_Blade_')) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }
    if (navNodeIds[object.name]) {
      navTargets.push(object);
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
        material.envMapIntensity = 0.85;
        if (object.name.startsWith('Iris_Blade_')) {
          material.color.set(0x16181c);
          material.metalness = 0.62;
          material.roughness = 0.44;
          material.emissive.set(0x060709);
          material.emissiveIntensity = 0.16;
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

  const baseScale = mobile ? 1.72 : 2.02;
  const baseLensY = mobile ? 1.56 : 1.58;
  const baseLensZ = -1.1;
  const downScale = mobile ? 0.72 : 0.80;

  const lensHolder = new THREE.Group();
  lensHolder.name = 'MYBIHeroCameraLens';
  lensHolder.add(model);

  // Measure iris back Z & optical seat radius at unit scale before transforming lensHolder.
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
      exposure: { value: 1.48 },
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

  // Measure downward upward-facing lens bounds once so it rests flush on floor y = 0.
  lensHolder.rotation.set(-Math.PI / 2, 0, 0);
  lensHolder.scale.setScalar(downScale);
  lensHolder.position.set(0, 0, 0);
  lensHolder.updateMatrixWorld(true);
  const downBounds = new THREE.Box3().setFromObject(lensHolder);
  const downLensY = -downBounds.min.y + 0.008;
  const downApertureTopY = Math.max(0.10, downLensY + downBounds.max.y - 0.025);

  // Restore initial centered front-facing pose.
  lensHolder.rotation.set(0, 0, 0);
  lensHolder.position.set(0, baseLensY, baseLensZ);
  lensHolder.scale.setScalar(shouldReveal ? baseScale : baseScale * 0.96);
  lensHolder.updateMatrixWorld(true);
  scene.add(lensHolder);

  // Single-pass procedural obsidian studio floor shader (zero double-render lag).
  const floorGroup = new THREE.Group();
  floorGroup.name = 'MYBIHeroStudioFloor';

  const floorGeo = new THREE.PlaneGeometry(16, 12);
  const floorMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uSheenColor: { value: new THREE.Color(0x2d3035) },
      uRingColor: { value: new THREE.Color(0xe5e4e2) },
      uOpacity: { value: 1 },
      uBeamStrength: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSheenColor;
      uniform vec3 uRingColor;
      uniform float uOpacity;
      uniform float uBeamStrength;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float dist = length(p * vec2(1.0, 1.25));
        float sheen = pow(smoothstep(1.0, 0.0, dist), 2.8) * 0.42;
        float coreShadow = 1.0 - smoothstep(0.05, 0.32, dist);
        float horizonRing = smoothstep(0.008, 0.0, abs(dist - 0.34)) * (0.14 + uBeamStrength * 0.16);
        float centerPool = exp(-dist * dist * 16.0) * 0.18 * uBeamStrength;
        vec3 col = mix(uSheenColor * sheen, vec3(0.012, 0.014, 0.018), coreShadow * 0.65);
        col += uRingColor * (horizonRing + centerPool);
        float alpha = clamp((sheen + horizonRing + centerPool + coreShadow * 0.25) * uOpacity, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const floorPlane = new THREE.Mesh(floorGeo, floorMat);
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.set(0, 0, baseLensZ);
  floorGroup.add(floorPlane);
  scene.add(floorGroup);

  // Top, left, and right neutral studio lights to preserve solid-black contrast
  // while sculpting crisp specular edges on the lens bezel and grip ridges.
  const ambient = new THREE.AmbientLight(0xd8d8d6, 0.12);
  const topLight = new THREE.DirectionalLight(0xf5f5f3, 2.35);
  topLight.position.set(0, 7.2, 2.2);
  const leftLight = new THREE.DirectionalLight(0xededeb, 2.05);
  leftLight.position.set(-6.5, 2.2, 3.2);
  const rightLight = new THREE.DirectionalLight(0xe5e4e2, 1.75);
  rightLight.position.set(6.5, 2.2, 3.2);
  const projectorGlow = new THREE.PointLight(0xe5e4e2, 0, 8.5, 1.8);
  projectorGlow.position.set(0, 0.95, digitalSceneConfig.globe.position[2]);

  const spotConfig = digitalSceneConfig.lighting.spotlight;
  const globeSpotlight = new THREE.SpotLight(
    spotConfig.color,
    spotConfig.intensity,
    spotConfig.distance,
    spotConfig.angle,
    spotConfig.penumbra,
    spotConfig.decay,
  );
  globeSpotlight.position.set(
    spotConfig.anchor[0],
    spotConfig.anchor[1] - spotConfig.cordLength - 0.44,
    spotConfig.anchor[2],
  );
  globeSpotlight.target.position.set(...spotConfig.target);
  scene.add(
    ambient,
    topLight,
    leftLight,
    rightLight,
    projectorGlow,
    globeSpotlight,
    globeSpotlight.target,
  );

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(2, 2);

  let livePortal: LiveStudioPortal | undefined;
  let projector: HologramProjector | undefined;
  let irisCyclePhase = 0;
  let projectorTask: Promise<void> | undefined;
  let isExploring = false;
  let exploreProgress = 0;
  let irisOpened = false;
  let activeSegment: PreviewId = 'business-marketing';
  let currentProjectorZ: number = digitalSceneConfig.globe.position[2];
  let targetProjectorZ: number = digitalSceneConfig.globe.position[2];

  const freezeRot = new THREE.Euler();
  const freezePos = new THREE.Vector3();
  let freezeScale = baseScale;

  let revealActive = shouldReveal;
  let revealProgress = shouldReveal ? 1 : 0;
  let isTransitioning = false;
  let transitionProgress = 0;
  let transitionPreloadReady = true;
  let transitionCompleted = false;
  let transitionTargetId: PreviewId = 'business-marketing';

  let narrowViewport = mobile;
  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let downPoint: { x: number; y: number } | null = null;
  let elapsed = 0;
  let previousFrame = performance.now();
  let animationFrame = 0;

  function ensureProjectorLoaded() {
    if (projectorTask || disposed) return projectorTask;
    projectorTask = import('./hologramProjector')
      .then(({ createHologramProjector }) => createHologramProjector(mobile, signal))
      .then(instance => {
        if (disposed || signal.aborted) {
          instance.dispose();
          return;
        }
        projector = instance;
        projector.setBeamOrigin(0, downApertureTopY, currentProjectorZ);
        projector.setRoom(activeSegment);
        scene.add(projector.root);
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('Hologram projector could not load.', error);
      });
    return projectorTask;
  }

  function openIris() {
    if (irisOpened) return;
    irisOpened = true;
    closeAction.stop();
    openAction.enabled = true;
    openAction.paused = false;
    openAction.timeScale = prefersReducedMotion ? 4 : 1.45;
    openAction.play();
  }

  function closeIris() {
    if (!irisOpened) return;
    irisOpened = false;
    openAction.stop();
    closeAction.reset();
    closeAction.paused = false;
    closeAction.timeScale = prefersReducedMotion ? 4 : 1.4;
    closeAction.play();
  }

  function finishTransition() {
    if (transitionCompleted || disposed) return;
    transitionCompleted = true;
    const path = segmentPaths[transitionTargetId];
    if (options.onNavigate) {
      options.onNavigate(path);
    } else {
      window.location.assign(path);
    }
  }

  function explore() {
    if (isExploring || isTransitioning || disposed) return;
    isExploring = true;
    exploreProgress = 0;
    freezeRot.copy(lensHolder.rotation);
    freezePos.copy(lensHolder.position);
    freezeScale = lensHolder.scale.x;

    options.onExploreStart?.();
    options.onActiveChange?.(activeSegment);
    void ensureProjectorLoaded();
    warmBackgroundStudioAssets();

    if (prefersReducedMotion) {
      exploreProgress = 1;
      openIris();
    }
  }

  function selectSegment(id: PreviewId) {
    if (isTransitioning || disposed) return;
    if (!isExploring) {
      activeSegment = id;
      targetProjectorZ = id === 'business-marketing' ? digitalSceneConfig.globe.position[2] : 0;
      currentProjectorZ = targetProjectorZ;
      explore();
      return;
    }
    if (id === activeSegment) return;
    activeSegment = id;
    targetProjectorZ = id === 'business-marketing' ? digitalSceneConfig.globe.position[2] : 0;
    projector?.setRoom(id);
    options.onActiveChange?.(id);
  }

  function enterSegment(id?: PreviewId) {
    const targetId = id ?? activeSegment;
    if (isTransitioning || disposed) return;
    transitionTargetId = targetId;
    if (targetId !== activeSegment) {
      selectSegment(targetId);
    }
    isTransitioning = true;
    transitionCompleted = false;
    transitionProgress = 0;
    canvas.style.cursor = 'default';

    projector?.captureGlobeSync();
    closeIris();

    const path = segmentPaths[targetId];
    const preload = options.onTransitionStart?.(path);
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

  function hitTestInteractive(clientX: number, clientY: number) {
    if (!isExploring) return { navId: null as PreviewId | null, hitHologram: false };
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { navId: null as PreviewId | null, hitHologram: false };
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    if (projector) {
      const holoHits = raycaster.intersectObjects(projector.getInteractiveObjects(), true);
      if (holoHits.length > 0) {
        return { navId: null, hitHologram: true };
      }
    }
    const navHits = raycaster.intersectObjects(navTargets, false);
    if (navHits.length > 0) {
      return { navId: navNodeIds[navHits[0].object.name] ?? null, hitHologram: false };
    }
    return { navId: null, hitHologram: false };
  }

  function onPointerMove(event: PointerEvent) {
    if (disposed || isTransitioning) return;
    if (finePointer && !prefersReducedMotion) {
      pointerTargetX = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointerTargetY = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    }
    if (isExploring) {
      const { navId, hitHologram } = hitTestInteractive(event.clientX, event.clientY);
      canvas.style.cursor = navId || hitHologram ? 'pointer' : '';
    }
  }

  function onPointerLeave() {
    pointerTargetX = 0;
    pointerTargetY = 0;
    canvas.style.cursor = '';
  }

  function onPointerDown(event: PointerEvent) {
    downPoint = { x: event.clientX, y: event.clientY };
  }

  function onClick(event: MouseEvent) {
    if (disposed || isTransitioning || !isExploring) return;
    if (downPoint && Math.hypot(event.clientX - downPoint.x, event.clientY - downPoint.y) > 18) return;
    const { navId, hitHologram } = hitTestInteractive(event.clientX, event.clientY);
    if (hitHologram) {
      enterSegment(activeSegment);
    } else if (navId) {
      if (navId === activeSegment) enterSegment(navId);
      else selectSegment(navId);
    }
  }

  function render(now: number) {
    animationFrame = 0;
    if (disposed || document.hidden) return;
    const delta = Math.min((now - previousFrame) / 1000, 0.05);
    previousFrame = now;
    elapsed += delta;

    if (!isExploring && !prefersReducedMotion) {
      irisCyclePhase = elapsed * 1.45;
      const cycle = 0.5 - 0.5 * Math.cos(irisCyclePhase);
      const easedIris = cycle * cycle * (3 - 2 * cycle);
      openAction.paused = true;
      openAction.time = openDuration * (0.04 + 0.88 * easedIris);

      const cycleIndex = Math.floor(irisCyclePhase / (Math.PI * 2)) % CYCLE_ORDER.length;
      const cyclePage = CYCLE_ORDER[cycleIndex];
      const portalAlpha = easedIris > 0.035 ? Math.min(1, (easedIris - 0.035) / 0.14) : 0;
      previewMaterial.uniforms.previewOpacity.value = portalAlpha;
      previewDisc.visible = portalAlpha > 0.005;

      if (portalAlpha > 0.005) {
        if (livePortal?.isReady() && livePortal.hasRoomReady(cyclePage)) {
          livePortal.setRoom(cyclePage);
          livePortal.updateAndRender(delta, now / 1000);
          previewMaterial.uniforms.previewMap.value = livePortal.texture;
        } else {
          previewMaterial.uniforms.previewMap.value = previewTextures[cyclePage];
        }
      }
    } else if (!isExploring && prefersReducedMotion) {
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

    if (finePointer && !prefersReducedMotion && delta > 0) {
      const ease = 1 - Math.exp(-delta * 4.8);
      pointerX += (pointerTargetX - pointerX) * ease;
      pointerY += (pointerTargetY - pointerY) * ease;
    }

    const px = finePointer && !prefersReducedMotion ? pointerX * 0.19 : 0;
    const py = finePointer && !prefersReducedMotion ? -pointerY * 0.075 : 0;

    if (!isExploring) {
      // Act 1: Front-facing animated studio hero lens with continuous iris breathing.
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
      floorPlane.position.z = baseLensZ;

      camera.fov = narrowViewport ? 50 : 40;
      camera.position.copy(heroCamPos);
      camera.lookAt(heroCamLook);
    } else {
      // Act 2: Lens smoothly turns up-facing & lowers flush underneath the 1:1 hologram.
      if (exploreProgress < 1) {
        exploreProgress = Math.min(1, exploreProgress + delta / 0.92);
        if (exploreProgress > 0.34) openIris();
      }
      const et = exploreProgress;
      const eEase = et < 0.5 ? 4 * et * et * et : 1 - Math.pow(-2 * et + 2, 3) / 2;
      const previewFade = Math.max(0, 1 - eEase * 3.5);
      previewMaterial.uniforms.previewOpacity.value = previewFade;
      previewDisc.visible = previewFade > 0.005;

      currentProjectorZ += (targetProjectorZ - currentProjectorZ) * Math.min(1, delta * 8 + 0.08);

      const targetFov = narrowViewport ? marketingCamera.narrowFov : marketingCamera.fov;
      const heroFov = narrowViewport ? 50 : 40;
      const nextFov = THREE.MathUtils.lerp(heroFov, targetFov, eEase);
      if (Math.abs(camera.fov - nextFov) > 0.01) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }

      const pull = narrowViewport ? marketingCamera.narrowPull : 0;
      const destCamX = px;
      const destCamY = marketingCamera.cameraY + py;
      const destCamZ = marketingCamera.distance + pull;
      camera.position.set(
        THREE.MathUtils.lerp(heroCamPos.x, destCamX, eEase),
        THREE.MathUtils.lerp(heroCamPos.y, destCamY, eEase),
        THREE.MathUtils.lerp(heroCamPos.z, destCamZ, eEase),
      );
      camera.lookAt(
        0,
        THREE.MathUtils.lerp(heroCamLook.y, marketingCamera.targetY + py * 0.25, eEase),
        THREE.MathUtils.lerp(heroCamLook.z, 0, eEase),
      );

      globeSpotlight.position.x = spotConfig.anchor[0] + px * 3.8;
      globeSpotlight.position.z = spotConfig.anchor[2];

      lensHolder.scale.setScalar(THREE.MathUtils.lerp(freezeScale, downScale, eEase));
      lensHolder.rotation.set(
        THREE.MathUtils.lerp(freezeRot.x, -Math.PI / 2, eEase),
        THREE.MathUtils.lerp(freezeRot.y, 0, eEase),
        THREE.MathUtils.lerp(freezeRot.z, 0, eEase),
      );
      lensHolder.position.set(
        0,
        THREE.MathUtils.lerp(freezePos.y, downLensY, eEase),
        THREE.MathUtils.lerp(freezePos.z, currentProjectorZ, eEase),
      );
      floorPlane.position.z = lensHolder.position.z;
      projector?.setBeamOrigin(0, downApertureTopY, lensHolder.position.z);

      const holoAppearance = eEase > 0.36 ? Math.min(1, (eEase - 0.36) / 0.56) : 0;

      if (isTransitioning) {
        const duration = prefersReducedMotion ? 0.16 : 0.86;
        const nextProgress = Math.min(1, transitionProgress + delta / duration);
        transitionProgress = transitionPreloadReady ? nextProgress : Math.min(0.38, nextProgress);

        const t = transitionProgress;
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        const beamFade = Math.max(0, 1 - eased * 2.1) * holoAppearance;
        const holoFade = Math.max(0, 1 - eased * 1.4);
        projector?.setTransitionState(holoFade, beamFade, 1);
        floorMat.uniforms.uBeamStrength.value = beamFade;
        floorMat.uniforms.uOpacity.value = Math.max(0, 1 - eased * 1.25);
        projectorGlow.intensity = 4.2 * beamFade;
        lensHolder.position.y -= eased * 0.14;

        if (transitionPreloadReady && transitionProgress > 0.36) {
          const handoffLinear = Math.min(1, (transitionProgress - 0.36) / 0.64);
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
        projector?.setTransitionState(1, holoAppearance, holoAppearance);
        floorMat.uniforms.uBeamStrength.value = holoAppearance;
        projectorGlow.intensity = 4.2 * holoAppearance;
      }

      projector?.update(delta, now / 1000, globeSpotlight);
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
    camera.fov = isExploring
      ? (narrowViewport ? marketingCamera.narrowFov : marketingCamera.fov)
      : (narrowViewport ? 50 : 40);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const dprCap = narrowViewport ? 1.25 : 1.5;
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
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('click', onClick);
    if (animationFrame) cancelAnimationFrame(animationFrame);
    signal.removeEventListener('abort', dispose);
    disposeModel(model);
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    livePortal?.dispose();
    previewGeometry.dispose();
    previewMaterial.dispose();
    projector?.dispose();
    floorGeo.dispose();
    floorMat.dispose();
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
  canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
  canvas.addEventListener('click', onClick);
  resizeObserver.observe(host);
  fit();
  if (!prefersReducedMotion) {
    animationFrame = requestAnimationFrame(render);
  }
  reportHomeLensStage('ready', 1);

  return {
    dispose,
    reveal,
    explore,
    selectSegment,
    enterSegment,
    setHoveredId: (_id: PreviewId | null) => {},
  };
}
