import * as THREE from 'three';
import gsap from 'gsap';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RenderPipeline } from './digitalExperience/core/RenderPipeline';
import {
  createDigitalMarketingRoom,
  type DigitalMarketingRoomHandle,
} from './digitalExperience/rooms/DigitalMarketingRoom';
import { digitalSceneConfig, type StudioRoomId } from './digitalScene/config';
import { loadGlobe, type GlobeHandle } from './digitalScene/globe';
import { loadAboutChair, type AboutChairHandle } from './digitalScene/aboutChair';
import { loadBrandFilmsSet, type BrandFilmsHandle } from './digitalScene/brandFilms';
import {
  loadWeddingsEventsSet,
  type WeddingsEventsHandle,
} from './digitalScene/weddingsEvents';
import { createWorkCube, type WorkCubeHandle } from './digitalScene/workCube';

export interface DigitalSceneController {
  setRoom(room: StudioRoomId, immediate?: boolean): void;
}

function abortError() {
  return new DOMException('Digital marketing scene mount aborted', 'AbortError');
}

export async function mountDigitalScene(
  host: HTMLElement,
  signal: AbortSignal,
  initialRoom: StudioRoomId = 'marketing',
): Promise<DigitalSceneController> {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(pointer: coarse), (max-width: 767px)').matches;
  const finePointer = matchMedia('(pointer: fine)').matches;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionQuery.matches;

  const canvas = document.createElement('canvas');
  canvas.className = 'digital-scene-canvas';
  canvas.dataset.engine = 'three.js r182 · MYBI multipass';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  let renderer: THREE.WebGLRenderer | undefined;
  let scene: THREE.Scene | undefined;
  let camera: THREE.PerspectiveCamera | undefined;
  let room: DigitalMarketingRoomHandle | undefined;
  let globe: GlobeHandle | undefined;
  let aboutChair: AboutChairHandle | undefined;
  let aboutChairTask: Promise<AboutChairHandle | undefined> | undefined;
  let brandFilms: BrandFilmsHandle | undefined;
  let brandFilmsTask: Promise<BrandFilmsHandle | undefined> | undefined;
  let weddingsEvents: WeddingsEventsHandle | undefined;
  let weddingsEventsTask: Promise<WeddingsEventsHandle | undefined> | undefined;
  let workCube: WorkCubeHandle | undefined;
  let pipeline: RenderPipeline | undefined;
  let environmentTarget: THREE.WebGLRenderTarget | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let cameraTween: gsap.core.Tween | undefined;
  let frame = 0;
  let disposed = false;
  let lastTime = 0;
  let elapsed = 0;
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
    const { hub } = digitalSceneConfig;
    const forwardX = Math.sin(cameraState.yaw);
    const forwardZ = -Math.cos(cameraState.yaw);
    const rightX = Math.cos(cameraState.yaw);
    const rightZ = Math.sin(cameraState.yaw);
    const pull = narrow ? cameraState.narrowPull : 0;
    const fov = narrow ? cameraState.narrowFov : cameraState.fov;
    const px = finePointer && !reducedMotion ? pointerX : 0;
    const py = finePointer && !reducedMotion ? pointerY : 0;

    camera.position.set(
      hub[0] + forwardX * pull + rightX * px,
      cameraState.cameraY + py,
      hub[2] + forwardZ * pull + rightZ * px,
    );
    target.set(
      hub[0] + forwardX * cameraState.distance,
      cameraState.targetY + py * 0.25,
      hub[2] + forwardZ * cameraState.distance,
    );
    camera.lookAt(target);
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  }

  function stopLoop() {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function startLoop() {
    if (disposed || reducedMotion || document.hidden || frame || !room || !pipeline) return;
    lastTime = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function renderFrame(delta: number) {
    if (disposed || !renderer || !camera || !scene || !room || !pipeline) return;
    if (delta > 0) elapsed += delta;
    if (finePointer && !reducedMotion && delta > 0) {
      const ease = 1 - Math.exp(-delta * 4.2);
      pointerX += (pointerTargetX - pointerX) * ease;
      pointerY += (pointerTargetY - pointerY) * ease;
      applyCamera();
    }
    room.update(delta, elapsed);
    globe?.update(delta, room.globeSpotlight);
    aboutChair?.update(delta);
    brandFilms?.update(delta);
    weddingsEvents?.update(delta);
    workCube?.update(delta);
    pipeline.render(scene, camera, elapsed);
  }

  function tick(now: number) {
    frame = 0;
    if (disposed || reducedMotion || document.hidden) return;
    const delta = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    renderFrame(delta);
    startLoop();
  }

  function fit() {
    if (disposed || !renderer || !camera || !pipeline) return;
    const bounds = host.getBoundingClientRect();
    const width = Math.max(1, Math.round(bounds.width));
    const height = Math.max(1, Math.round(bounds.height));
    narrow = width < 768 || mobile;
    const dprCap = narrow
      ? digitalSceneConfig.performance.mobileDpr
      : digitalSceneConfig.performance.desktopDpr;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, dprCap);

    camera.aspect = width / height;
    applyCamera();
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    pipeline.resize(width, height, pixelRatio);
    if (!document.hidden && (reducedMotion || !frame)) renderFrame(0);
  }

  function onPointerMove(event: PointerEvent) {
    if (!finePointer || reducedMotion || disposed) return;
    const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    pointerTargetX = nx * 0.19;
    pointerTargetY = -ny * 0.075;
    room?.setPointerTarget(nx);
  }

  function onPointerLeave() {
    pointerTargetX = 0;
    pointerTargetY = 0;
    room?.setPointerTarget(0);
  }

  function onVisibilityChange() {
    if (document.hidden) stopLoop();
    else if (reducedMotion) renderFrame(0);
    else startLoop();
  }

  function onMotionChange() {
    reducedMotion = motionQuery.matches;
    room?.setMotionEnabled(!reducedMotion);
    globe?.setMotionEnabled(!reducedMotion);
    aboutChair?.setMotionEnabled(!reducedMotion);
    brandFilms?.setMotionEnabled(!reducedMotion);
    weddingsEvents?.setMotionEnabled(!reducedMotion);
    workCube?.setMotionEnabled(!reducedMotion);
    if (reducedMotion) {
      cameraTween?.kill();
      pointerX = 0;
      pointerY = 0;
      applyCamera();
      stopLoop();
      renderFrame(0);
    } else {
      startLoop();
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cameraTween?.kill();
    stopLoop();
    resizeObserver?.disconnect();
    signal.removeEventListener('abort', onAbort);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    motionQuery.removeEventListener('change', onMotionChange);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', onPointerLeave);
    pipeline?.dispose();
    scene && (scene.environment = null);
    environmentTarget?.dispose();
    workCube?.dispose();
    weddingsEvents?.dispose();
    brandFilms?.dispose();
    globe?.dispose();
    room?.dispose();
    aboutChair?.dispose();
    scene?.clear();
    renderer?.dispose();
    renderer?.forceContextLoss();
    canvas.remove();
  }

  function onAbort() {
    dispose();
  }

  function setRoom(nextRoom: StudioRoomId, immediate = false) {
    if (disposed) return;
    if (!brandFilms && nextRoom === 'brand-films') void ensureBrandFilms();
    if (!weddingsEvents && nextRoom === 'weddings-events') void ensureWeddingsEvents();
    if (!aboutChair && nextRoom === 'about') void ensureAboutChair();
    const destination = digitalSceneConfig.rooms[nextRoom];
    let targetYaw = destination.yaw;
    while (targetYaw - cameraState.yaw > Math.PI) targetYaw -= Math.PI * 2;
    while (targetYaw - cameraState.yaw < -Math.PI) targetYaw += Math.PI * 2;
    cameraTween?.kill();

    if (immediate || reducedMotion) {
      Object.assign(cameraState, destination, { yaw: targetYaw });
      applyCamera();
      renderFrame(0);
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
        if (!frame) renderFrame(0);
      },
      onComplete: () => {
        applyCamera();
        if (!frame) renderFrame(0);
      },
    });
  }

  function ensureBrandFilms() {
    if (brandFilms) return Promise.resolve(brandFilms);
    if (brandFilmsTask) return brandFilmsTask;
    brandFilmsTask = loadBrandFilmsSet(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted || !scene) {
          handle.dispose();
          return undefined;
        }
        brandFilms = handle;
        brandFilms.root.visible = true;
        brandFilms.setMotionEnabled(!reducedMotion);
        scene.add(brandFilms.root);
        if (room && !room.reflectionExclusions.includes(brandFilms.root)) {
          room.reflectionExclusions.push(brandFilms.root);
        }
        pipeline?.addCleanForeground(brandFilms.root);
        renderFrame(0);
        return handle;
      })
      .catch(error => {
        brandFilmsTask = undefined;
        if (error instanceof DOMException && error.name === 'AbortError') return undefined;
        console.error('The Brand Films headphone set could not load.', error);
        return undefined;
      });
    return brandFilmsTask;
  }

  function ensureAboutChair() {
    if (aboutChair) return Promise.resolve(aboutChair);
    if (aboutChairTask) return aboutChairTask;
    aboutChairTask = loadAboutChair(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted || !scene) {
          handle.dispose();
          return undefined;
        }
        aboutChair = handle;
        aboutChair.root.visible = true;
        aboutChair.setMotionEnabled(!reducedMotion);
        scene.add(aboutChair.root);
        if (room && !room.reflectionExclusions.includes(aboutChair.root)) {
          room.reflectionExclusions.push(aboutChair.root);
        }
        pipeline?.addCleanForeground(aboutChair.root);
        renderFrame(0);
        return handle;
      })
      .catch(error => {
        aboutChairTask = undefined;
        if (error instanceof DOMException && error.name === 'AbortError') return undefined;
        console.error('The About director chair could not load.', error);
        return undefined;
      });
    return aboutChairTask;
  }

  function ensureWeddingsEvents() {
    if (weddingsEvents) return Promise.resolve(weddingsEvents);
    if (weddingsEventsTask) return weddingsEventsTask;
    weddingsEventsTask = loadWeddingsEventsSet(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted || !scene) {
          handle.dispose();
          return undefined;
        }
        weddingsEvents = handle;
        weddingsEvents.root.visible = true;
        weddingsEvents.setMotionEnabled(!reducedMotion);
        scene.add(weddingsEvents.root);
        if (room && !room.reflectionExclusions.includes(weddingsEvents.root)) {
          room.reflectionExclusions.push(weddingsEvents.root);
        }
        pipeline?.addCleanForeground(weddingsEvents.root);
        renderFrame(0);
        return handle;
      })
      .catch(error => {
        weddingsEventsTask = undefined;
        if (error instanceof DOMException && error.name === 'AbortError') return undefined;
        console.error('The Weddings and Events sculpture could not load.', error);
        return undefined;
      });
    return weddingsEventsTask;
  }

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.setClearColor(0x030407, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.9;
    renderer.autoClear = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x030407);
    scene.fog = null;

    // A hidden studio environment gives dark products controlled soft-box
    // reflections without adding visible geometry to the 360-degree room.
    const reflectionRoom = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer);
    environmentTarget = pmrem.fromScene(reflectionRoom, 0.04);
    reflectionRoom.dispose();
    pmrem.dispose();
    scene.environment = environmentTarget.texture;
    scene.environmentIntensity = 0.58;
    camera = new THREE.PerspectiveCamera(
      digitalSceneConfig.camera.fov,
      1,
      digitalSceneConfig.camera.near,
      digitalSceneConfig.camera.far,
    );

    room = createDigitalMarketingRoom(mobile);
    room.pendant.visible = true;
    scene.add(room.root);
    workCube = createWorkCube(mobile);
    scene.add(workCube.root);
    room.reflectionExclusions.push(workCube.root);
    const globeTask = loadGlobe(signal, { includeSurface: true, includeRings: false });
    const initialAboutChairTask = ensureAboutChair();
    const initialBrandFilmsTask = ensureBrandFilms();
    const initialWeddingsEventsTask = ensureWeddingsEvents();
    globe = await globeTask;
    globe.root.visible = true;
    scene.add(globe.root);
    pipeline = new RenderPipeline(renderer, {
      mobile,
      floorY: digitalSceneConfig.floor.y,
      reflectionMaterial: room.floorMaterial,
      reflectionExclusions: room.reflectionExclusions,
    });

    // Only await the initially requested room's heavy GLB so entering any
    // destination page never stalls on another room's 37.8 MB asset.
    if (initialRoom === 'brand-films') await initialBrandFilmsTask;
    else if (initialRoom === 'weddings-events') await initialWeddingsEventsTask;
    else if (initialRoom === 'about') await initialAboutChairTask;

    void initialAboutChairTask.then(handle => {
      if (handle && !disposed) pipeline?.addCleanForeground(handle.root);
    });
    void initialBrandFilmsTask.then(handle => {
      if (handle && !disposed) pipeline?.addCleanForeground(handle.root);
    });
    void initialWeddingsEventsTask.then(handle => {
      if (handle && !disposed) pipeline?.addCleanForeground(handle.root);
    });

    signal.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery.addEventListener('change', onMotionChange);
    if (finePointer) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerleave', onPointerLeave);
    }

    applyCamera();
    fit();
    resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(host);
    room.setMotionEnabled(!reducedMotion);
    globe.setMotionEnabled(!reducedMotion);
    aboutChair?.setMotionEnabled(!reducedMotion);
    brandFilms?.setMotionEnabled(!reducedMotion);
    weddingsEvents?.setMotionEnabled(!reducedMotion);
    workCube.setMotionEnabled(!reducedMotion);
    renderFrame(0);
    startLoop();
    return { setRoom };
  } catch (error) {
    dispose();
    throw error;
  }
}
