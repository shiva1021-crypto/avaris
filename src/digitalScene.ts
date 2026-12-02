import * as THREE from 'three';
import gsap from 'gsap';
import type { RenderPipeline } from './digitalExperience/core/RenderPipeline';
import { digitalSceneConfig, type StudioRoomId } from './digitalScene/config';
import { applyDestinationStudioCamera } from './studioWorld/StudioWorldCamera';
import { acquireStudioWorld } from './studioWorld/StudioWorldManager';
import { getExistingTransitionController } from './transitions/TransitionController';
import type { StudioWebGLController } from './webgl/types';
import { getDevicePerformanceProfile, scheduleIdleWork } from './performance/deviceProfile';

export interface DigitalSceneController {
  setRoom(room: StudioRoomId, immediate?: boolean): void;
}

function abortError() {
  return new DOMException('Digital marketing scene mount aborted', 'AbortError');
}

export async function mountDigitalScene(
  host: HTMLElement,
  signal: AbortSignal,
  webgl: StudioWebGLController,
  initialRoom: StudioRoomId = 'marketing',
): Promise<DigitalSceneController> {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(pointer: coarse), (max-width: 767px)').matches;
  const performanceProfile = getDevicePerformanceProfile();
  const finePointer = matchMedia('(pointer: fine)').matches;
  let reducedMotion = webgl.reducedMotion;

  const studioWorld = acquireStudioWorld(webgl, mobile);
  const transitionController = getExistingTransitionController(webgl);
  const handoff = transitionController?.claimHandoff(initialRoom) ?? null;
  if (!handoff && !studioWorld.hasRoomReady(initialRoom)) {
    await studioWorld.ensureRoomReady(initialRoom);
  }
  if (signal.aborted) {
    throw abortError();
  }

  let activeRoomId: StudioRoomId = initialRoom;
  let camera: THREE.PerspectiveCamera | undefined = handoff?.camera;
  // Persistent RenderPipeline owned by StudioWorld so React StrictMode remounts
  // and route adoption reuse the exact same pre-compiled targets without disposal.
  const pipeline: RenderPipeline = handoff?.pipeline ?? studioWorld.acquirePipeline();
  let unregisterScene: (() => void) | undefined;
  let unsubscribeForeground: (() => void) | undefined;
  let cameraTween: gsap.core.Tween | undefined;
  let disposed = false;
  let cancelOptionalWarmup: (() => void) | undefined;
  let narrow = mobile;

  const initialCamera = digitalSceneConfig.rooms[initialRoom];
  const cameraState = {
    yaw: initialCamera.yaw,
    cameraY: initialCamera.cameraY,
    targetY: initialCamera.targetY,
    distance: initialCamera.distance,
    narrowPull: initialCamera.narrowPull,
    fov: initialCamera.fov,
    narrowFov: initialCamera.narrowFov,
  };
  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  const target = new THREE.Vector3();

  function applyCamera() {
    if (disposed || !camera) return;
    applyDestinationStudioCamera(
      camera,
      cameraState,
      pointerX,
      pointerY,
      narrow,
      finePointer,
      reducedMotion,
      target,
    );
  }

  function updateScene(delta: number, globalElapsed: number, hostReducedMotion: boolean) {
    if (disposed || !camera) return;
    reducedMotion = hostReducedMotion;
    transitionController?.advanceSettling(delta, globalElapsed);
    if (finePointer && !reducedMotion && delta > 0) {
      const ease = 1 - Math.exp(-delta * 4.2);
      pointerX += (pointerTargetX - pointerX) * ease;
      pointerY += (pointerTargetY - pointerY) * ease;
      applyCamera();
    }
    // Advance the shared destination world exactly once per frame.
    studioWorld.step(webgl.frameIndex, delta, globalElapsed, reducedMotion);
  }

  function renderScene(activeRenderer: THREE.WebGLRenderer, globalElapsed: number) {
    if (disposed || !camera || !pipeline) return;
    studioWorld.prepareRender('destination', activeRoomId);
    activeRenderer.setClearColor(0x030407, 1);
    activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    activeRenderer.toneMappingExposure = 1.9;
    activeRenderer.autoClear = true;
    activeRenderer.shadowMap.enabled = performanceProfile.shadows;
    activeRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
    pipeline.render(studioWorld.scene, camera, globalElapsed);
    studioWorld.recordDestinationRender();
  }

  function resizeScene(width: number, height: number, pixelRatio: number) {
    if (disposed || !camera || !pipeline) return;
    narrow = width < 768 || mobile;
    camera.aspect = width / height;
    applyCamera();
    camera.updateProjectionMatrix();
    pipeline.resize(width, height, pixelRatio);
  }

  function onPointerMove(event: PointerEvent) {
    if (!finePointer || reducedMotion || disposed) return;
    const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    pointerTargetX = nx * 0.19;
    pointerTargetY = -ny * 0.075;
    studioWorld.setPointerTarget(nx);
  }

  function onPointerLeave() {
    pointerTargetX = 0;
    pointerTargetY = 0;
    studioWorld.setPointerTarget(0);
  }

  function handleMotionChange(nextReducedMotion: boolean) {
    reducedMotion = nextReducedMotion;
    studioWorld.setMotionEnabled(!reducedMotion);
    if (reducedMotion) {
      cameraTween?.kill();
      pointerX = 0;
      pointerY = 0;
      applyCamera();
    }
  }

  function disposeResources() {
    if (disposed) return;
    disposed = true;
    cameraTween?.kill();
    cancelOptionalWarmup?.();
    signal.removeEventListener('abort', onAbort);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', onPointerLeave);
    unsubscribeForeground?.();
    // Shared StudioWorld & RenderPipeline persist across StrictMode remounts and route changes.
    const normalizedPath = window.location.pathname.replace(/\/index\.html$/, '/').replace(/\/?$/, '/');
    const stillInStudio =
      normalizedPath === '/services/' ||
      normalizedPath === '/brand-films/' ||
      normalizedPath === '/weddings-events/' ||
      normalizedPath === '/work/' ||
      normalizedPath === '/about/';
    if (
      !stillInStudio &&
      transitionController &&
      (transitionController.getPhase() === 'SETTLING' || transitionController.getPhase() === 'DESTINATION')
    ) {
      transitionController.cancelToIdle();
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

  function onAbort() {
    dispose();
  }

  function setRoom(nextRoom: StudioRoomId, immediate = false) {
    if (disposed) return;
    activeRoomId = nextRoom;
    if (!studioWorld.hasRoomReady(nextRoom)) {
      void studioWorld.ensureRoomReady(nextRoom);
    }
    const destination = digitalSceneConfig.rooms[nextRoom];
    let targetYaw = destination.yaw;
    while (targetYaw - cameraState.yaw > Math.PI) targetYaw -= Math.PI * 2;
    while (targetYaw - cameraState.yaw < -Math.PI) targetYaw += Math.PI * 2;
    cameraTween?.kill();

    if (immediate || reducedMotion) {
      Object.assign(cameraState, destination, { yaw: targetYaw });
      applyCamera();
      webgl.renderImmediate('studio');
      return;
    }

    gsap.ticker.lagSmoothing(1200, 100);
    cameraTween = gsap.to(cameraState, {
      yaw: targetYaw,
      cameraY: destination.cameraY,
      targetY: destination.targetY,
      distance: destination.distance,
      narrowPull: destination.narrowPull,
      fov: destination.fov,
      narrowFov: destination.narrowFov,
      duration: 1.55,
      ease: 'power3.inOut',
      onUpdate: () => {
        applyCamera();
        if (reducedMotion || document.hidden) webgl.renderImmediate('studio');
      },
      onComplete: () => {
        applyCamera();
        webgl.renderImmediate('studio');
      },
    });
  }

  try {
    if (!camera) {
      camera = new THREE.PerspectiveCamera(
        digitalSceneConfig.camera.fov,
        1,
        digitalSceneConfig.camera.near,
        digitalSceneConfig.camera.far,
      );
      applyCamera();
    }

    studioWorld.getCleanForegroundRoots().forEach(root => pipeline.addCleanForeground(root));

    unsubscribeForeground = studioWorld.onForegroundLoaded(root => {
      if (disposed) return;
      pipeline.addCleanForeground(root);
      webgl.renderImmediate('studio');
    });

    // Warm remaining rooms quietly once entering the 360° destination studio.
    if (performanceProfile.eagerOptionalRooms) {
      cancelOptionalWarmup = scheduleIdleWork(
        () => studioWorld.scheduleWarmup(),
        performanceProfile.backgroundWarmDelayMs,
      );
    }

    signal.addEventListener('abort', onAbort, { once: true });
    if (finePointer) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerleave', onPointerLeave);
    }

    studioWorld.setMotionEnabled(!reducedMotion);

    unregisterScene = webgl.registerScene({
      id: 'studio',
      hostElement: host,
      canvasClassName: 'digital-scene-canvas',
      dprCap: isNarrow => (
        Math.min(performanceProfile.dprCap, isNarrow
          ? digitalSceneConfig.performance.mobileDpr
          : digitalSceneConfig.performance.desktopDpr)
      ),
      resize: resizeScene,
      update: updateScene,
      render: renderScene,
      onMotionChange: handleMotionChange,
      dispose: () => {
        disposeResources();
      },
    });
    webgl.activateScene('studio');
    return { setRoom };
  } catch (error) {
    dispose();
    throw error;
  }
}
