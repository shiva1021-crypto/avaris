import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StudioWebGLController } from '../webgl/types';
import {
  preloadHomeLensAssets,
  reportHomeLensStage,
  type PreviewId,
} from './assets';
import { homeLensConfig } from './config';
import {
  createLiveStudioPortal,
  PREVIEW_TO_ROOM,
  type LiveStudioPortal,
} from './livePortal';
import {
  acquireStudioWorld,
  setDiagnosticLockedDestination,
  setDiagnosticPreviewRoom,
} from '../studioWorld/StudioWorldManager';
import { createPortalProjectionMaterial } from '../transitions/shaders/portalProjection';
import {
  applyOpticalUniformState,
  createOpticalUniforms,
  fullFrameCompositeFragmentShader,
  fullFrameCompositeVertexShader,
} from '../transitions/shaders/opticalDistortion';
import type { LensApertureRefs } from '../transitions/LensPortalTransition';
import { acquireTransitionController, type TransitionController, type TransitionFrameOutput } from '../transitions/TransitionController';
import { perfMark, perfMeasure } from '../transitions/perfMarks';
import { scheduleIdleWork } from '../performance/deviceProfile';
import type { StudioWorld } from '../studioWorld/types';
import type { StudioRoomId } from '../digitalScene/config';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BASE_EXPOSURE = 1.18;

const CYCLE_ORDER: readonly PreviewId[] = [
  'business-marketing',
  'shop-brand-films',
  'weddings-events',
  'our-work',
  'about',
];

const cyclePaths: Record<PreviewId, string> = {
  'business-marketing': '/services/',
  'shop-brand-films': '/brand-films/',
  'weddings-events': '/weddings-events/',
  'our-work': '/work/',
  about: '/about/',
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
  onTransitionResourcesReady?: () => void;
  onCameraMovementStart?: () => void;
  onTransitionFailed?: () => void;
  onReturnComplete?: () => void;
}

export async function mountHomeLensScene(
  host: HTMLElement,
  signal: AbortSignal,
  webgl: StudioWebGLController,
  options: HomeLensMountOptions = {},
) {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
  const finePointer = matchMedia('(pointer: fine)').matches;
  let prefersReducedMotion = webgl.reducedMotion;
  const shouldReveal = !(options.deferReveal && !prefersReducedMotion);
  let disposed = false;

  const renderer = webgl.renderer;
  const environmentReady = webgl.prepareSharedRoomEnvironment();
  let currentExposure = shouldReveal ? BASE_EXPOSURE : 0.28;
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0a0a);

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

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  perfMark('mybi:lens-fetch-start');
  const { modelBuffer } = await preloadHomeLensAssets();
  perfMark('mybi:lens-fetch-end');
  perfMeasure('mybi:lens-fetch', 'mybi:lens-fetch-start', 'mybi:lens-fetch-end');
  if (signal.aborted) {
    throw abortError();
  }

  reportHomeLensStage('parsing', 0.84);
  perfMark('mybi:lens-parse-start');
  const gltf = await loader.parseAsync(modelBuffer, '/assets/models/');
  perfMark('mybi:lens-parse-end');
  perfMeasure('mybi:lens-parse', 'mybi:lens-parse-start', 'mybi:lens-parse-end');

  await environmentReady;

  // Obsidian 1x1 placeholder texture used only while iris is closed; never displayed visually.
  const emptyPortalTexture = new THREE.DataTexture(new Uint8Array([3, 4, 7, 255]), 1, 1, THREE.RGBAFormat);
  emptyPortalTexture.colorSpace = THREE.LinearSRGBColorSpace;
  emptyPortalTexture.needsUpdate = true;

  if (signal.aborted) {
    disposeModel(gltf.scene);
    emptyPortalTexture.dispose();
    throw abortError();
  }

  scene.environment = webgl.getSharedRoomEnvironment();
  const model = gltf.scene;
  let irisBackZ = Number.POSITIVE_INFINITY;
  const lensTextures = new Set<THREE.Texture>([scene.environment]);

  const animatedTransforms = new Set(
    gltf.animations.flatMap(clip => clip.tracks.flatMap(track => {
      const binding = THREE.PropertyBinding.parseTrackName(track.name);
      return binding.propertyName === 'morphTargetInfluences' ? [] : [binding.nodeName];
    })),
  );
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!animatedTransforms.has(object.name) && !animatedTransforms.has(object.uuid)) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }

    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture && !lensTextures.has(value)) {
          lensTextures.add(value);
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
    emptyPortalTexture.dispose();
    throw new Error('The animated lens requires Lens_Open and Lens_Close clips.');
  }

  const mixer = new THREE.AnimationMixer(model);
  const openDuration = openClip.duration;
  const closeDuration = closeClip.duration;
  const openAction = mixer.clipAction(openClip);
  const closeAction = mixer.clipAction(closeClip);
  let activeIrisAction: THREE.AnimationAction | undefined;
  let irisOpenTime = 0;

  function sampleIris(action: THREE.AnimationAction, time: number) {
    if (action !== activeIrisAction) {
      activeIrisAction?.stop();
      action.reset().setLoop(THREE.LoopOnce, 1).setEffectiveWeight(1).play();
      action.paused = true;
      activeIrisAction = action;
    }
    action.time = time;
    irisOpenTime = action === openAction ? time : openDuration * (1 - time / closeDuration);
    mixer.update(0);
  }

  sampleIris(openAction, 0);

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
  const previewMaterial = createPortalProjectionMaterial(
    emptyPortalTexture,
    opticalRadius,
  );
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

  const apertureRefs: LensApertureRefs = {
    lensHolder,
    model,
    opticalSeat,
    previewDisc,
    localOpticalRadius: opticalRadius,
  };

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

  let studioWorld: StudioWorld | undefined;
  let transitionController: TransitionController | undefined;
  let livePortal: LiveStudioPortal | undefined;
  let livePortalPromise: Promise<LiveStudioPortal | undefined> | null = null;
  let cancelPortalWarmup: (() => void) | undefined;
  let homePreviewPrepared = false;
  let reverseSourceCamera: THREE.PerspectiveCamera | null = null;
  let cancelOptionalWarmup: (() => void) | undefined;
  let previewWarmupPending = false;
  let transitionResourcesPrepared = false;
  let latestFrameOut: TransitionFrameOutput | null = null;

  // Lazy Full-Frame compositor resources (allocated ONLY if scope === 'full-frame' is enabled).
  let fullFrameTarget: THREE.WebGLRenderTarget | null = null;
  let untrackFullFrameTarget: (() => void) | null = null;
  let fullFramePassScene: THREE.Scene | null = null;
  let fullFramePassCamera: THREE.OrthographicCamera | null = null;
  let fullFrameQuadGeometry: THREE.PlaneGeometry | null = null;
  let fullFrameMaterial: THREE.ShaderMaterial | null = null;
  let fullFrameTargetWarm = false;
  let fullFrameProgramWarm = false;
  let fullFrameCompositeRecorded = false;
  let reverseCompositeRecorded = false;
  let firstVisibleCameraFrameRecorded = false;
  const unregisterFullFrameContextRestore = webgl.registerContextRestore(() => {
    fullFrameTargetWarm = false;
    fullFrameProgramWarm = false;
  });

  function ensureFullFrameCompositor(width: number, height: number) {
    if (!fullFrameTarget) {
      fullFrameTarget = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      fullFrameTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
      untrackFullFrameTarget = webgl.trackRenderTarget(fullFrameTarget);
      fullFrameTargetWarm = false;

      fullFramePassScene = new THREE.Scene();
      fullFramePassCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      fullFrameQuadGeometry = new THREE.PlaneGeometry(2, 2);
      fullFrameMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uHomeFrame: { value: null },
          uDestinationFrame: { value: null },
          uResolution: { value: new THREE.Vector2(width, height) },
          uExposure: { value: currentExposure },
          uProjectionAlignment: { value: 0 },
          uDetailZoom: { value: 0 },
          uTargetAspect: { value: width / Math.max(1, height) },
          uApertureScreenRadius: { value: 0.35 },
          ...createOpticalUniforms(),
        },
        vertexShader: fullFrameCompositeVertexShader,
        fragmentShader: fullFrameCompositeFragmentShader,
        depthTest: false,
        depthWrite: false,
        toneMapped: true,
      });
      const quad = new THREE.Mesh(fullFrameQuadGeometry, fullFrameMaterial);
      quad.frustumCulled = false;
      fullFramePassScene.add(quad);
    } else if (fullFrameTarget.width !== width || fullFrameTarget.height !== height) {
      fullFrameTarget.setSize(width, height);
      fullFrameTargetWarm = false;
    }
  }
  let irisCyclePhase = 0;
  let cycleStartElapsed: number | null = null;
  let activeCycleSlot = 0;
  let lastCycleBucket = 0;
  const irisCyclePeriod = Math.PI * 2 / 1.45;
  let currentCyclePage: PreviewId = 'business-marketing';
  let firstLensRendered = false;
  let firstPortalRendered = false;
  let lockedPreviewId: PreviewId = 'business-marketing';
  let revealActive = shouldReveal;
  let revealProgress = shouldReveal ? 1 : 0;
  let transitionStartOpenTime = 0;
  let transitionStartPosY = baseLensY;
  let transitionStartRotX = 0;
  let transitionStartRotY = 0;
  let transitionStartRotZ = 0;
  let transitionCommitted = false;
  let lastGlobalElapsed = webgl.elapsed;

  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let sceneElapsed = 0;
  let unregisterScene: (() => void) | undefined;

  function onPointerMove(event: PointerEvent) {
    if (!finePointer || prefersReducedMotion || disposed || transitionController?.isLockedForExplore()) return;
    pointerTargetX = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    pointerTargetY = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  }

  function onPointerLeave() {
    pointerTargetX = 0;
    pointerTargetY = 0;
  }

  function commitNavigation(targetPath: string) {
    if (transitionCommitted || disposed) return;
    transitionCommitted = true;
    if (options.onNavigate) {
      options.onNavigate(targetPath);
    } else {
      window.location.assign(targetPath);
    }
  }

  function prewarmFullFrame(width: number, height: number) {
    if (disposed) return;
    ensureFullFrameCompositor(width, height);
    if (fullFramePassScene && fullFramePassCamera) {
      if (!fullFrameProgramWarm) {
        renderer.compile(fullFramePassScene, fullFramePassCamera);
        fullFrameProgramWarm = true;
      }
      if (!fullFrameTargetWarm && fullFrameTarget) {
        const previousTarget = renderer.getRenderTarget();
        const previousClearColor = renderer.getClearColor(new THREE.Color());
        const previousClearAlpha = renderer.getClearAlpha();
        const previousToneMapping = renderer.toneMapping;
        const previousColorSpace = renderer.outputColorSpace;
        try {
          renderer.setRenderTarget(fullFrameTarget);
          renderer.setClearColor(0x000000, 0);
          renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
          renderer.toneMapping = THREE.NoToneMapping;
          renderer.render(scene, camera);
          fullFrameTargetWarm = true;
        } finally {
          renderer.setRenderTarget(previousTarget);
          renderer.toneMapping = previousToneMapping;
          renderer.outputColorSpace = previousColorSpace;
          renderer.setClearColor(previousClearColor, previousClearAlpha);
        }
      }
    }
  }

  function ensureStudio() {
    if (!studioWorld) studioWorld = acquireStudioWorld(webgl, mobile);
    if (!transitionController) {
      transitionController = acquireTransitionController(webgl, studioWorld, mobile);
      transitionController.applyOpticalPreset('steven-reference');
      transitionController.setFullFramePrewarmHandler(prewarmFullFrame);
      const { width, height, pixelRatio } = webgl.getCssDimensions();
      transitionController.resize(width, height, pixelRatio);
    }
    return { world: studioWorld, controller: transitionController };
  }

  function prepareNextPreview() {
    const world = studioWorld;
    if (!world || previewWarmupPending || cancelOptionalWarmup || !transitionResourcesPrepared) return;
    const nextRoom = PREVIEW_TO_ROOM[CYCLE_ORDER[(activeCycleSlot + 1) % CYCLE_ORDER.length]];
    if (world.hasRoomReady(nextRoom) && world.isTransitionWarmReady(nextRoom)) return;
    cancelOptionalWarmup = scheduleIdleWork(() => {
      cancelOptionalWarmup = undefined;
      if (disposed || transitionController?.isActive()) return;
      previewWarmupPending = true;
      void world.preparePreviewRoom(nextRoom, () =>
        !transitionController?.isActive() && webgl.canvas.dataset.activeScene === 'home',
      ).finally(() => { previewWarmupPending = false; });
    }, 320, () => !transitionController?.isActive() && webgl.canvas.dataset.activeScene === 'home', 2, 1500);
  }

  function explore(path?: string) {
    const controller = transitionController;
    firstVisibleCameraFrameRecorded = false;
    if (controller?.isLockedForExplore() || disposed) return;
    if (!controller) {
      transitionCommitted = false;
      commitNavigation(path ?? '/services/');
      return;
    }
    const matchedPreview = path
      ? CYCLE_ORDER.find(id => cyclePaths[id] === path)
      : undefined;

    if (!path && !livePortal && !livePortalPromise) {
      transitionCommitted = false;
      commitNavigation('/services/');
      return;
    }
    if (!path && (!livePortal?.isReady() || !livePortal.hasRoomReady(currentCyclePage))) return;

    perfMark('mybi:explore-click');
    transitionCommitted = false;

    lockedPreviewId = matchedPreview ?? currentCyclePage;
    const targetPath = path ?? cyclePaths[lockedPreviewId];
    const targetRoomId = PREVIEW_TO_ROOM[lockedPreviewId];

    setDiagnosticLockedDestination(targetPath);
    transitionStartOpenTime = irisOpenTime;
    transitionStartPosY = lensHolder.position.y;
    transitionStartRotX = lensHolder.rotation.x;
    transitionStartRotY = lensHolder.rotation.y;
    transitionStartRotZ = lensHolder.rotation.z;

    if (!livePortal) {
      if (livePortalPromise) {
        void livePortalPromise.then(portal => {
          if (disposed || signal.aborted || controller.isLockedForExplore()) return;
          if (!portal) {
            Promise.resolve(options.onTransitionStart?.(targetPath)).finally(() => commitNavigation(targetPath));
            return;
          }
          if (portal.hasRoomReady(lockedPreviewId)) {
            portal.setRoom(lockedPreviewId);
          }
          void controller.startTransition({
            previewId: lockedPreviewId,
            roomId: targetRoomId,
            targetPath,
            portalCamera: portal.camera,
            homeCamera: camera,
            prepareRoute: () => Promise.resolve(options.onTransitionStart?.(targetPath)),
            onCameraMovementStart: () => {
              options.onCameraMovementStart?.();
            },
            onCommitRoute: commitNavigation,
            onFailed: () => {
              setDiagnosticLockedDestination(null);
              options.onTransitionFailed?.();
            },
          });
        });
        return;
      }
      Promise.resolve(options.onTransitionStart?.(targetPath)).finally(() => commitNavigation(targetPath));
      return;
    }

    if (livePortal.hasRoomReady(lockedPreviewId)) {
      livePortal.setRoom(lockedPreviewId);
    }

    void controller.startTransition({
      previewId: lockedPreviewId,
      roomId: targetRoomId,
      targetPath,
      portalCamera: livePortal.camera,
      homeCamera: camera,
      prepareRoute: () => Promise.resolve(options.onTransitionStart?.(targetPath)),
      onCameraMovementStart: () => {
        options.onCameraMovementStart?.();
      },
      onCommitRoute: commitNavigation,
      onFailed: () => {
        setDiagnosticLockedDestination(null);
        options.onTransitionFailed?.();
      },
    });
  }

  function activate() {
    if (disposed) return;
    webgl.activateScene('home');
  }

  async function prepareReturn(roomId: StudioRoomId) {
    if (disposed || webgl.reducedMotion) return;
    cancelPortalWarmup?.();
    cancelPortalWarmup = undefined;
    const { world, controller } = ensureStudio();
    const portal = await preparePortal(roomId);
    if (!portal || disposed) return;
    await world.ensureRoomReady(roomId);
    portal.setQuality(webgl.quality);
    portal.setStudioRoom(roomId);
    portal.renderPortal(0, webgl.elapsed, true);
    await controller.prewarmTransitionResources(roomId);
    reverseSourceCamera = world.getDestinationCamera()?.clone() ?? null;
  }

  function returnFromStudio(roomId: StudioRoomId) {
    if (disposed || webgl.reducedMotion || !livePortal || !transitionController) return false;
    const previewId = (Object.entries(PREVIEW_TO_ROOM) as Array<[PreviewId, import('../digitalScene/config').StudioRoomId]>)
      .find(([, room]) => room === roomId)?.[0] ?? 'business-marketing';
    currentCyclePage = previewId;
    lockedPreviewId = previewId;
    activeCycleSlot = CYCLE_ORDER.indexOf(previewId);
    camera.position.copy(heroCamPos);
    camera.lookAt(heroCamLook);
    camera.updateMatrixWorld(true);
    latestFrameOut = null;
    lastGlobalElapsed = webgl.elapsed;
    firstVisibleCameraFrameRecorded = true;
    reverseCompositeRecorded = false;
    const started = transitionController.startReverseTransition({
      previewId,
      roomId,
      portalCamera: livePortal.camera,
      homeCamera: camera,
      destinationCamera: reverseSourceCamera,
      onComplete: () => {
        cycleStartElapsed = sceneElapsed + 0.25;
        lastCycleBucket = 0;
        previewDisc.visible = false;
        options.onReturnComplete?.();
        startBackgroundWork();
      },
    });
    reverseSourceCamera = null;
    if (started) {
      options.onCameraMovementStart?.();
      activate();
    }
    return started;
  }

  function updateScene(delta: number, globalElapsed: number, reducedMotion: boolean) {
    if (disposed) return;
    prefersReducedMotion = reducedMotion;
    lastGlobalElapsed = globalElapsed;
    if (delta > 0) sceneElapsed += webgl.getLastFrameIntervalMs() / 1000;

    // Advance the shared destination world exactly once per frame.
    if (livePortal) studioWorld?.step(webgl.frameIndex, delta, globalElapsed, reducedMotion);

    const activePhase = transitionController?.getPhase() ?? 'IDLE';
    const lockedInTransition = activePhase !== 'IDLE' && activePhase !== 'DESTINATION';

    if (!lockedInTransition) {
      if (finePointer && !prefersReducedMotion && delta > 0) {
        const ease = 1 - Math.exp(-delta * 4.8);
        pointerX += (pointerTargetX - pointerX) * ease;
        pointerY += (pointerTargetY - pointerY) * ease;
      }
      livePortal?.setPointer(pointerX, pointerY);

      if (!prefersReducedMotion) {
        const liveReady = Boolean(livePortal?.isReady() && livePortal.hasRoomReady(currentCyclePage));
        if (liveReady && !firstPortalRendered && livePortal) {
          livePortal.setRoom(currentCyclePage);
          livePortal.renderPortal(0, globalElapsed, true);
          firstPortalRendered = true;
          perfMark('mybi:first-portal-render');
        }

        if (!liveReady || !firstPortalRendered || !livePortal) {
          // Keep physical iris strictly shut until live StudioWorld portal renders its first frame.
          sampleIris(openAction, 0);
          setDiagnosticPreviewRoom(PREVIEW_TO_ROOM[currentCyclePage]);
          previewMaterial.uniforms.previewOpacity.value = 0;
          previewMaterial.uniforms.detailZoom.value = 0;
          previewMaterial.uniforms.uProjectionAlignment.value = 0;
          previewMaterial.uniforms.uTargetAspect.value = 1;
          previewDisc.visible = false;
        } else {
          if (cycleStartElapsed === null) {
            cycleStartElapsed = sceneElapsed;
            perfMark('mybi:iris-idle-cycle-start');
          }
          irisCyclePhase = Math.max(0, sceneElapsed - cycleStartElapsed);
          const cycleBucket = Math.floor(irisCyclePhase / irisCyclePeriod);
          let cycleTime = irisCyclePhase % irisCyclePeriod;
          if (cycleBucket !== lastCycleBucket) {
            lastCycleBucket = 0;
            cycleStartElapsed = sceneElapsed;
            cycleTime = 0;
            const nextSlot = (activeCycleSlot + 1) % CYCLE_ORDER.length;
            const nextPreview = CYCLE_ORDER[nextSlot];
            if (cycleBucket > 0 && livePortal.hasRoomReady(nextPreview) &&
                studioWorld?.isTransitionWarmReady(PREVIEW_TO_ROOM[nextPreview])) {
              activeCycleSlot = nextSlot;
              currentCyclePage = nextPreview;
              livePortal.setRoom(nextPreview);
              livePortal.renderPortal(0, globalElapsed, true);
              perfMark('mybi:live-preview-' + PREVIEW_TO_ROOM[nextPreview]);
            }
          }
          prepareNextPreview();
          // The original clips meet at the fully open and fully closed poses.
          const closeStart = irisCyclePeriod - closeDuration / 1.4;
          if (cycleTime >= closeStart) {
            sampleIris(closeAction, Math.min(closeDuration, (cycleTime - closeStart) * 1.4));
          } else {
            sampleIris(openAction, Math.min(openDuration, cycleTime * 1.45));
          }
          setDiagnosticPreviewRoom(PREVIEW_TO_ROOM[currentCyclePage]);
          const portalVisible = irisOpenTime > openDuration * 0.015;
          previewMaterial.uniforms.previewOpacity.value = portalVisible ? 1 : 0;
          previewMaterial.uniforms.detailZoom.value = 0;
          previewMaterial.uniforms.uProjectionAlignment.value = 0;
          previewMaterial.uniforms.uTargetAspect.value = 1;
          previewDisc.visible = portalVisible;

          if (portalVisible) {
            livePortal.setRoom(currentCyclePage);
            livePortal.renderPortal(delta, globalElapsed);
            previewMaterial.uniforms.previewMap.value = livePortal.texture;
            previewMaterial.uniforms.uNeedsEncode.value = 0;
          }
        }
      } else {
        setDiagnosticPreviewRoom('marketing');
        previewMaterial.uniforms.detailZoom.value = 0;
        previewMaterial.uniforms.uProjectionAlignment.value = 0;
        previewMaterial.uniforms.uTargetAspect.value = 1;
        if (livePortal?.isReady() && livePortal.hasRoomReady('business-marketing')) {
          livePortal.setRoom('business-marketing');
          livePortal.renderPortal(0, globalElapsed, true);
          if (!firstPortalRendered) {
            firstPortalRendered = true;
            perfMark('mybi:first-portal-render');
          }
          sampleIris(openAction, openDuration * 0.88);
          previewMaterial.uniforms.previewMap.value = livePortal.texture;
          previewMaterial.uniforms.uNeedsEncode.value = 0;
          previewMaterial.uniforms.previewOpacity.value = 1;
          previewDisc.visible = true;
        } else {
          sampleIris(openAction, 0);
          previewMaterial.uniforms.previewOpacity.value = 0;
          previewDisc.visible = false;
        }
      }

      const revealMult = revealActive && revealProgress < 1
        ? (() => {
            revealProgress = Math.min(1, revealProgress + delta / 0.85);
            const er = 1 - Math.pow(1 - revealProgress, 3);
            currentExposure = 0.28 + (BASE_EXPOSURE - 0.28) * er;
            return 0.96 + 0.04 * er;
          })()
        : 1;

      const idleYaw = prefersReducedMotion ? 0 : Math.sin(sceneElapsed * 0.55) * 0.055;
      const idlePitch = prefersReducedMotion ? 0 : Math.cos(sceneElapsed * 0.42) * 0.032;
      const idleFloatY = prefersReducedMotion ? 0 : Math.sin(sceneElapsed * 0.82) * 0.038;

      lensHolder.scale.setScalar(baseScale * revealMult);
      lensHolder.position.set(0, baseLensY + idleFloatY, baseLensZ);
      lensHolder.rotation.set(
        idlePitch + pointerY * 0.08,
        idleYaw + pointerX * 0.13,
        pointerX * -0.02,
      );
      camera.position.copy(heroCamPos);
      camera.lookAt(heroCamLook);
      return;
    }

    if (activePhase === 'PREPARING') {
      if (lockedPreviewId === currentCyclePage && firstPortalRendered) return;
      // Hold lens & portal steady while shaders, RenderPipeline, and destination assets prepare.
      // Never display any static fallback texture inside the lens.
      if (livePortal?.isReady() && livePortal.hasRoomReady(lockedPreviewId)) {
        livePortal.setRoom(lockedPreviewId);
        livePortal.renderPortal(delta, globalElapsed, true);
        previewMaterial.uniforms.previewMap.value = livePortal.texture;
        previewMaterial.uniforms.uNeedsEncode.value = 0;
        previewMaterial.uniforms.previewOpacity.value = 1;
        previewDisc.visible = true;
      } else if (livePortal?.isReady() && livePortal.hasRoomReady(currentCyclePage)) {
        livePortal.setRoom(currentCyclePage);
        livePortal.renderPortal(delta, globalElapsed, true);
        previewMaterial.uniforms.previewMap.value = livePortal.texture;
        previewMaterial.uniforms.uNeedsEncode.value = 0;
        previewMaterial.uniforms.previewOpacity.value = 1;
        previewDisc.visible = true;
      } else {
        sampleIris(openAction, 0);
        previewMaterial.uniforms.previewOpacity.value = 0;
        previewDisc.visible = false;
      }
      previewMaterial.uniforms.uTargetAspect.value = 1;
      previewMaterial.uniforms.uProjectionAlignment.value = 0;
      return;
    }

    // APPROACH or CROSSOVER: render ONLY the single authoritative destination target (no livePortal duplicate pass).
    if (!transitionController) return;
    const roughU = transitionController.getProgress();
    const reversing = transitionController.isReversing();
    if (reversing) {
      transitionStartPosY = baseLensY + Math.sin(sceneElapsed * 0.82) * 0.038;
      transitionStartRotX = Math.cos(sceneElapsed * 0.42) * 0.032 + pointerY * 0.08;
      transitionStartRotY = Math.sin(sceneElapsed * 0.55) * 0.055 + pointerX * 0.13;
      transitionStartRotZ = pointerX * -0.02;
    }
    const roughAlign = THREE.MathUtils.clamp(reversing ? roughU / 0.24 : (roughU - 0.05) / 0.42, 0, 1);
    const alignS = roughAlign * roughAlign * (3 - 2 * roughAlign);
    const roughIris = Math.max(0, Math.min(1, roughU / 0.22));
    const irisS = roughIris * roughIris * (3 - 2 * roughIris);

    lensHolder.scale.setScalar(baseScale);
    lensHolder.position.set(0, THREE.MathUtils.lerp(transitionStartPosY, baseLensY, alignS), baseLensZ);
    lensHolder.rotation.set(
      transitionStartRotX * (1 - alignS),
      transitionStartRotY * (1 - alignS),
      transitionStartRotZ * (1 - alignS),
    );
    if (reversing) {
      sampleIris(closeAction, closeDuration * THREE.MathUtils.clamp(1 - roughU / 0.35, 0, 1));
    } else {
      sampleIris(openAction, THREE.MathUtils.lerp(transitionStartOpenTime, openDuration * 0.96, irisS));
    }

    const frameOut = transitionController.stepHomeTransition(delta, globalElapsed, camera, apertureRefs);
    latestFrameOut = frameOut;

    previewDisc.visible = frameOut.phase !== 'IDLE' && (!reversing || irisOpenTime > 0);
    previewMaterial.uniforms.previewOpacity.value = previewDisc.visible ? 1 : 0;
    previewMaterial.uniforms.detailZoom.value = frameOut.detailZoom;
    previewMaterial.uniforms.uProjectionAlignment.value = frameOut.projectionAlignment;
    previewMaterial.uniforms.uDrawingBufferResolution.value.set(
      frameOut.drawingBufferWidth,
      frameOut.drawingBufferHeight,
    );
    previewMaterial.uniforms.uTargetAspect.value =
      frameOut.drawingBufferWidth / Math.max(1, frameOut.drawingBufferHeight);
    if (frameOut.destinationTexture) {
      previewMaterial.uniforms.previewMap.value = frameOut.destinationTexture;
      previewMaterial.uniforms.uNeedsEncode.value = 0;
    }
  }

  function renderScene(activeRenderer: THREE.WebGLRenderer) {
    if (disposed) return;
    const phase = transitionController?.getPhase() ?? 'IDLE';
    const reversing = transitionController?.isReversing() ?? false;
    if (phase === 'CROSSOVER' || (reversing && !latestFrameOut && transitionController?.getProgress() === 1)) {
      transitionController?.renderCrossoverToScreen(lastGlobalElapsed);
      return;
    }
    if (
      phase === 'APPROACH' &&
      (!latestFrameOut || Math.abs(latestFrameOut.progress - (transitionController?.getProgress() ?? 0)) > 0.0005)
    ) {
      updateScene(0, lastGlobalElapsed, prefersReducedMotion);
    }

    const opticalState = transitionController?.getOpticalUniformState();
    const useFullFrame =
      phase === 'APPROACH' &&
      (reversing || (opticalState?.active &&
        opticalState.scope === 'full-frame' &&
        opticalState.qualityTier > 0)) &&
      Boolean(latestFrameOut?.destinationTexture);

    if (useFullFrame && latestFrameOut && opticalState) {
      const targetW = Math.max(1, latestFrameOut.drawingBufferWidth);
      const targetH = Math.max(1, latestFrameOut.drawingBufferHeight);
      ensureFullFrameCompositor(targetW, targetH);

      if (fullFrameTarget && fullFrameMaterial && fullFramePassScene && fullFramePassCamera) {
        const prevTarget = activeRenderer.getRenderTarget();
        const prevToneMapping = activeRenderer.toneMapping;
        const prevExposure = activeRenderer.toneMappingExposure;
        const prevColorSpace = activeRenderer.outputColorSpace;

        try {
          // 1. Render linear HDR lens housing into fullFrameTarget with bore pixels alpha-punched cleanly.
          previewMaterial.uniforms.uFullFrameMask.value = 1;
          previewMaterial.blending = THREE.NoBlending;
          activeRenderer.setRenderTarget(fullFrameTarget);
          activeRenderer.setClearColor(0x0a0a0a, 1);
          activeRenderer.outputColorSpace = THREE.LinearSRGBColorSpace;
          activeRenderer.toneMapping = THREE.NoToneMapping;
          activeRenderer.autoClear = true;
          activeRenderer.shadowMap.enabled = false;
          activeRenderer.clear(true, true, false);
          activeRenderer.render(scene, camera);
          fullFrameTargetWarm = true;
        } finally {
          previewMaterial.uniforms.uFullFrameMask.value = 0;
          previewMaterial.blending = THREE.NormalBlending;
        }

        // 2. Single-pass Full-Frame Optical Composite -> Screen (zero double tone-mapping, zero double warp).
        applyOpticalUniformState(fullFrameMaterial.uniforms, opticalState);
        if (reversing && !opticalState.active && latestFrameOut.metrics) {
          const { x, y } = latestFrameOut.metrics.projectedCenterUv;
          fullFrameMaterial.uniforms.uOpticalCenter.value.set(x, y);
        }
        fullFrameMaterial.uniforms.uHomeFrame.value = fullFrameTarget.texture;
        fullFrameMaterial.uniforms.uDestinationFrame.value = latestFrameOut.destinationTexture;
        fullFrameMaterial.uniforms.uResolution.value.set(targetW, targetH);
        fullFrameMaterial.uniforms.uExposure.value = currentExposure;
        fullFrameMaterial.uniforms.uProjectionAlignment.value = latestFrameOut.projectionAlignment;
        fullFrameMaterial.uniforms.uDetailZoom.value = latestFrameOut.detailZoom;
        fullFrameMaterial.uniforms.uTargetAspect.value = targetW / Math.max(1, targetH);
        fullFrameMaterial.uniforms.uApertureScreenRadius.value = latestFrameOut.metrics?.projectedRadiusUvY ?? 0.35;

        activeRenderer.setRenderTarget(prevTarget);
        activeRenderer.outputColorSpace = prevColorSpace;
        activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
        activeRenderer.toneMappingExposure = 1;
        activeRenderer.clear(true, true, false);
        activeRenderer.render(fullFramePassScene, fullFramePassCamera);
        if (!firstVisibleCameraFrameRecorded && latestFrameOut.cameraPushAlpha >= 0.0025) {
          firstVisibleCameraFrameRecorded = true;
          perfMark('mybi:first-visible-camera-frame', {
            cameraPushAlpha: latestFrameOut.cameraPushAlpha,
            progress: latestFrameOut.progress,
          });
          perfMeasure(
            'mybi:click-to-first-visible-frame',
            'mybi:explore-click',
            'mybi:first-visible-camera-frame',
          );
        }

        activeRenderer.toneMapping = prevToneMapping;
        activeRenderer.toneMappingExposure = prevExposure;
        if (reversing && opticalState.active && !reverseCompositeRecorded) {
          reverseCompositeRecorded = true;
          perfMark('mybi:first-reverse-full-frame-composite', {
            progress: latestFrameOut.progress,
            radialBlur: opticalState.radialBlurEffective,
            samples: opticalState.radialBlurSamples,
          });
        }
        if (!reversing && !fullFrameCompositeRecorded) {
          fullFrameCompositeRecorded = true;
          perfMark('mybi:first-full-frame-composite', {
            presetId: transitionController?.getOpticalConfig().presetId ?? 'steven-reference',
            scope: opticalState.scope,
            qualityTier: opticalState.qualityTier,
            radialBlurEffective: opticalState.radialBlurEffective,
            width: targetW,
            height: targetH,
          });
        }
        return;
      }
    }

    activeRenderer.setClearColor(0x0a0a0a, 1);
    activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    activeRenderer.toneMappingExposure = currentExposure;
    activeRenderer.autoClear = true;
    activeRenderer.shadowMap.enabled = false;
    activeRenderer.render(scene, camera);
    if (
      phase === 'APPROACH' &&
      latestFrameOut &&
      !firstVisibleCameraFrameRecorded &&
      latestFrameOut.cameraPushAlpha >= 0.0025
    ) {
      firstVisibleCameraFrameRecorded = true;
      perfMark('mybi:first-visible-camera-frame', {
        cameraPushAlpha: latestFrameOut.cameraPushAlpha,
        progress: latestFrameOut.progress,
      });
      perfMeasure(
        'mybi:click-to-first-visible-frame',
        'mybi:explore-click',
        'mybi:first-visible-camera-frame',
      );
    }
    if (!firstLensRendered) {
      firstLensRendered = true;
      perfMark('mybi:first-lens-render');
    }
  }

  function reveal() {
    if (disposed) return;
    startBackgroundWork();
    if (revealActive) return;
    revealActive = true;
    if (prefersReducedMotion) {
      revealProgress = 1;
      lensHolder.scale.setScalar(baseScale);
      currentExposure = BASE_EXPOSURE;
      webgl.renderImmediate('home');
    }
  }

  function resizeScene(width: number, height: number, pixelRatio: number) {
    if (disposed) return;
    livePortal?.setQuality(webgl.quality);
    studioWorld?.scheduleCacheTrim();
    transitionController?.resize(width, height, pixelRatio);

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

    if (!transitionController?.isLockedForExplore()) {
      const revealMult = revealActive && revealProgress < 1
        ? 0.96 + 0.04 * (1 - Math.pow(1 - revealProgress, 3))
        : 1;
      lensHolder.scale.setScalar(baseScale * revealMult);
      lensHolder.position.y = baseLensY;
      camera.position.copy(heroCamPos);
      camera.lookAt(heroCamLook);
    }
  }

  function disposeResources() {
    if (disposed) return;
    disposed = true;
    cancelPortalWarmup?.();
    cancelOptionalWarmup?.();
    transitionController?.setFullFramePrewarmHandler(null);
    setDiagnosticLockedDestination(null);
    const activePhase = transitionController?.getPhase();
    if (activePhase === 'PREPARING' || activePhase === 'APPROACH') {
      transitionController?.cancelToIdle();
    }
    if (finePointer) {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    }
    signal.removeEventListener('abort', dispose);
    unregisterFullFrameContextRestore();
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    const releaseGpuMemory = () => {
      untrackFullFrameTarget?.();
      untrackFullFrameTarget = null;
      fullFrameTarget?.dispose();
      fullFrameTarget = null;
      fullFrameTargetWarm = false;
      fullFrameProgramWarm = false;
      fullFrameMaterial?.dispose();
      fullFrameMaterial = null;
      fullFrameQuadGeometry?.dispose();
      fullFrameQuadGeometry = null;
      fullFramePassScene?.clear();
      fullFramePassScene = null;
      fullFramePassCamera = null;
      disposeModel(model);
      emptyPortalTexture.dispose();
      livePortal?.dispose();
      previewGeometry.dispose();
      previewMaterial.dispose();
      scene.environment = null;
      scene.clear();
    };
    // Defer heavy GLB geometry/texture disposal briefly past route handover so the
    // first destination UI paint renders immediately with zero frame hitch.
    if (activePhase === 'CROSSOVER' || activePhase === 'SETTLING' || activePhase === 'DESTINATION') {
      window.setTimeout(releaseGpuMemory, 80);
    } else {
      releaseGpuMemory();
    }
  }

  function dispose() {
    if (unregisterScene) {
      const release = unregisterScene;
      unregisterScene = undefined;
      release();
    } else {
      disposeResources();
    }
  }

  reportHomeLensStage('compiling', 0.94);
  renderer.initTexture(emptyPortalTexture);
  previewMaterial.uniforms.previewMap.value = emptyPortalTexture;
  previewMaterial.uniforms.uNeedsEncode.value = 0;
  previewMaterial.uniforms.previewOpacity.value = 0;
  previewDisc.visible = false;

  perfMark('mybi:lens-compile-start');
  await renderer.compileAsync(scene, camera);
  perfMark('mybi:lens-compile-end');
  perfMeasure('mybi:lens-compile', 'mybi:lens-compile-start', 'mybi:lens-compile-end');
  perfMark('mybi:lens-texture-upload-start');
  for (const texture of lensTextures) {
    if (signal.aborted) break;
    // Give the intro a paint opportunity between individual uploads.
    await new Promise<void>(resolve => {
      const resume = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const frame = requestAnimationFrame(() => window.setTimeout(resume, 0));
      function onAbort() {
        cancelAnimationFrame(frame);
        resume();
      }
      signal.addEventListener('abort', onAbort, { once: true });
    });
    if (signal.aborted) break;
    renderer.initTexture(texture);
  }
  perfMeasure('mybi:lens-texture-upload', 'mybi:lens-texture-upload-start');
  if (signal.aborted) {
    disposeResources();
    throw abortError();
  }

  signal.addEventListener('abort', dispose, { once: true });
  if (finePointer) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  }

  unregisterScene = webgl.registerScene({
    id: 'home',
    hostElement: host,
    canvasClassName: 'home-lens-canvas',
    dprCap: narrow => narrow ? Math.min(2, webgl.quality.dprCap + 0.5) : webgl.quality.dprCap,
    resize: resizeScene,
    update: updateScene,
    render: renderScene,
    onMotionChange: nextReducedMotion => {
      prefersReducedMotion = nextReducedMotion;
      if (nextReducedMotion) {
        pointerX = 0;
        pointerY = 0;
        camera.position.copy(heroCamPos);
        camera.lookAt(heroCamLook);
      }
    },
    onContextRestored: restoredRenderer => {
      scene.environment = webgl.getSharedRoomEnvironment();
      restoredRenderer.initTexture(emptyPortalTexture);
    },
    dispose: () => {
      disposeResources();
    },
  });
  reportHomeLensStage('ready', 1);

  function preparePortal(roomId: StudioRoomId = 'marketing') {
    if (livePortalPromise) return livePortalPromise;
    const { world } = ensureStudio();
    livePortalPromise = createLiveStudioPortal(webgl, world, mobile, signal, roomId)
      .then(async portal => {
        if (disposed || signal.aborted) {
          portal.dispose();
          return undefined;
        }
        livePortal = portal;
        return portal;
      })
      .catch(error => {
        livePortalPromise = null;
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('Live studio portal unavailable.', error);
        }
        return undefined;
      });
    return livePortalPromise;
  }

  function startBackgroundWork() {
    if (disposed || homePreviewPrepared || cancelPortalWarmup) return;
    cancelPortalWarmup = scheduleIdleWork(() => {
      cancelPortalWarmup = undefined;
      if (disposed || signal.aborted || homePreviewPrepared) return;
      homePreviewPrepared = true;
      void options.onTransitionStart?.(cyclePaths[currentCyclePage]);
      void preparePortal().then(async portal => {
        if (!portal || disposed) return;
        await studioWorld?.ensureRoomReady(PREVIEW_TO_ROOM[currentCyclePage]);
        if (disposed) return;
        portal.setRoom(currentCyclePage);
        perfMark('mybi:portal-first-render-start');
        portal.renderPortal(0, webgl.elapsed, true);
        perfMeasure('mybi:portal-first-render', 'mybi:portal-first-render-start');
        firstPortalRendered = true;
        perfMark('mybi:first-portal-render');
        if (prefersReducedMotion) {
          sampleIris(openAction, openDuration * 0.88);
          previewMaterial.uniforms.previewMap.value = portal.texture;
          previewMaterial.uniforms.uNeedsEncode.value = 0;
          previewMaterial.uniforms.previewOpacity.value = 1;
          previewDisc.visible = true;
          webgl.renderImmediate('home');
        }
        try {
          await transitionController?.prewarmTransitionResources(PREVIEW_TO_ROOM[currentCyclePage]);
        } catch (error) {
          console.warn('Transition preparation did not complete.', error);
        }
      }).finally(() => {
        if (disposed) return;
        transitionResourcesPrepared = true;
        options.onTransitionResourcesReady?.();
      });
    }, options.deferReveal ? 700 : 120, () => true, 0);
  }

  function startLabTransition(path?: string, startPaused = false) {
    if (disposed) return;
    if (!transitionController) return;
    transitionController.setPaused(startPaused);
    if (startPaused) {
      transitionController.scrubTo(transitionController.getProgress());
    }
    explore(path);
  }

  if (import.meta.env.DEV) {
    window.__MYBI_DEV__ = {
      ...window.__MYBI_DEV__!,
      startLabTransition,
    };
  }

  return {
    dispose,
    reveal,
    explore,
    activate,
    prepareReturn,
    returnFromStudio,
  };
}
