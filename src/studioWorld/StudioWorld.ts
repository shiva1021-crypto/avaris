import * as THREE from 'three';
import { scheduleIdleWork, waitForIdle } from '../performance/deviceProfile';
import { perfMark, perfMeasure } from '../transitions/perfMarks';
import { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import { createDigitalMarketingRoom } from '../digitalExperience/rooms/DigitalMarketingRoom';
import { loadAboutChair, type AboutChairHandle } from '../digitalScene/aboutChair';
import { loadBrandFilmsSet, type BrandFilmsHandle } from '../digitalScene/brandFilms';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import { loadGlobe, type GlobeHandle } from '../digitalScene/globe';
import { loadWeddingsEventsSet, type WeddingsEventsHandle } from '../digitalScene/weddingsEvents';
import { createWorkCube } from '../digitalScene/workCube';
import type { StudioWebGLController } from '../webgl/types';
import type { StudioWorld, StudioWorldDiagnostics, StudioWorldRenderMode } from './types';

export interface StudioWorldTelemetryHooks {
  getCreationCount(): number;
  getDisposalCount(): number;
  getPreviewRoom(): StudioRoomId;
  getLockedTransitionDestination(): string | null;
}

export function createStudioWorld(
  webgl: StudioWebGLController,
  mobile: boolean,
  telemetry: StudioWorldTelemetryHooks,
): StudioWorld {
  const lifecycleAbort = new AbortController();
  const signal = lifecycleAbort.signal;
  const STUDIO_BG_COLOR = new THREE.Color(0x030407);
  const scene = new THREE.Scene();
  scene.background = STUDIO_BG_COLOR;
  scene.fog = null;
  scene.environment = webgl.getSharedRoomEnvironment();
  scene.environmentIntensity = 0.58;

  const room = createDigitalMarketingRoom(mobile);
  room.pendant.visible = true;
  scene.add(room.root);
  const baseFloorReflectionStrength = room.floorMaterial.uniforms.uReflectionStrength.value;

  const workCube = createWorkCube(mobile);
  scene.add(workCube.root);
  room.reflectionExclusions.push(workCube.root);

  let globe: GlobeHandle | undefined;
  let globeTask: Promise<GlobeHandle | undefined> | undefined;
  let brandFilms: BrandFilmsHandle | undefined;
  let brandFilmsTask: Promise<BrandFilmsHandle | undefined> | undefined;
  let weddingsEvents: WeddingsEventsHandle | undefined;
  let weddingsEventsTask: Promise<WeddingsEventsHandle | undefined> | undefined;
  let aboutChair: AboutChairHandle | undefined;
  let aboutChairTask: Promise<AboutChairHandle | undefined> | undefined;

  let disposed = false;
  let motionEnabled = !webgl.reducedMotion;
  let warmupScheduled = false;
  let warmupPaused = false;
  let workTexturesReady = false;
  let cancelCacheTrim: (() => void) | undefined;
  const roomUse = new Map<StudioRoomId, number>();
  const promoteDecode = new Map<StudioRoomId, () => void>();
  let destinationCamera: THREE.PerspectiveCamera | null = null;

  let lastSteppedFrame = -1;
  let sharedElapsed = webgl.elapsed;
  let worldUpdatesThisFrame = 0;
  let worldUpdateCountTotal = 0;
  let portalRenderCount = 0;
  let destinationRenderCount = 0;
  let currentMode: StudioWorldRenderMode = 'portal';
  let currentRoomId: StudioRoomId = 'marketing';
  let sharedPipeline: RenderPipeline | null = null;
  let sharedTransitionTarget: THREE.WebGLRenderTarget | null = null;
  let untrackTransitionTarget: (() => void) | null = null;
  const pendingCompileRoots = new Set<THREE.Object3D>();
  const warmReadyRooms = new Set<StudioRoomId>();
  const inFlightWarmPromises = new Map<string, Promise<void>>();
  const promotedWarmups = new Set<string>();

  const foregroundListeners = new Set<(root: THREE.Object3D) => void>();
  const foregroundReleaseListeners = new Set<(root: THREE.Object3D) => void>();

  function notifyForegroundLoaded(root: THREE.Object3D) {
    pendingCompileRoots.add(root);
    sharedPipeline?.addCleanForeground(root);
    foregroundListeners.forEach(listener => listener(root));
  }

  function setWarmupPaused(paused: boolean) {
    warmupPaused = paused;
  }

  function ensureGlobe(): Promise<GlobeHandle | undefined> {
    if (globe) return Promise.resolve(globe);
    if (globeTask) return globeTask;
    globeTask = loadGlobe(signal, { includeSurface: true, includeRings: false })
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return undefined;
        }
        globe = handle;
        globe.setMotionEnabled(motionEnabled);
        scene.add(globe.root);
        prepareRender(currentMode, currentRoomId);
        return handle;
      })
      .catch(error => {
        globeTask = undefined;
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('Shared StudioWorld globe failed to load:', error);
        }
        return undefined;
      });
    return globeTask;
  }

  function ensureBrandFilms(beforeDecode?: () => Promise<void>): Promise<BrandFilmsHandle | undefined> {
    if (brandFilms) return Promise.resolve(brandFilms);
    if (brandFilmsTask) return brandFilmsTask;
    brandFilmsTask = loadBrandFilmsSet(signal, mobile, beforeDecode)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return undefined;
        }
        brandFilms = handle;
        brandFilms.setMotionEnabled(motionEnabled);
        scene.add(brandFilms.root);
        if (!room.reflectionExclusions.includes(brandFilms.root)) {
          room.reflectionExclusions.push(brandFilms.root);
        }
        prepareRender(currentMode, currentRoomId);
        notifyForegroundLoaded(brandFilms.root);
        return handle;
      })
      .catch(error => {
        brandFilmsTask = undefined;
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('The Brand Films headphone set could not load.', error);
        }
        return undefined;
      });
    return brandFilmsTask;
  }

  function ensureWeddingsEvents(beforeDecode?: () => Promise<void>): Promise<WeddingsEventsHandle | undefined> {
    if (weddingsEvents) return Promise.resolve(weddingsEvents);
    if (weddingsEventsTask) return weddingsEventsTask;
    weddingsEventsTask = loadWeddingsEventsSet(signal, mobile, beforeDecode)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return undefined;
        }
        weddingsEvents = handle;
        weddingsEvents.setMotionEnabled(motionEnabled);
        scene.add(weddingsEvents.root);
        if (!room.reflectionExclusions.includes(weddingsEvents.root)) {
          room.reflectionExclusions.push(weddingsEvents.root);
        }
        prepareRender(currentMode, currentRoomId);
        notifyForegroundLoaded(weddingsEvents.root);
        return handle;
      })
      .catch(error => {
        weddingsEventsTask = undefined;
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('The Weddings and Events sculpture could not load.', error);
        }
        return undefined;
      });
    return weddingsEventsTask;
  }

  function ensureAboutChair(beforeDecode?: () => Promise<void>): Promise<AboutChairHandle | undefined> {
    if (aboutChair) return Promise.resolve(aboutChair);
    if (aboutChairTask) return aboutChairTask;
    aboutChairTask = loadAboutChair(signal, mobile, beforeDecode)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return undefined;
        }
        aboutChair = handle;
        aboutChair.setMotionEnabled(motionEnabled);
        scene.add(aboutChair.root);
        if (!room.reflectionExclusions.includes(aboutChair.root)) {
          room.reflectionExclusions.push(aboutChair.root);
        }
        prepareRender(currentMode, currentRoomId);
        notifyForegroundLoaded(aboutChair.root);
        return handle;
      })
      .catch(error => {
        aboutChairTask = undefined;
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('The About director chair could not load.', error);
        }
        return undefined;
      });
    return aboutChairTask;
  }

  function setMotionEnabled(enabled: boolean) {
    if (disposed || motionEnabled === enabled) return;
    motionEnabled = enabled;
    room.setMotionEnabled(enabled);
    globe?.setMotionEnabled(enabled);
    workCube.setMotionEnabled(enabled);
    brandFilms?.setMotionEnabled(enabled);
    weddingsEvents?.setMotionEnabled(enabled);
    aboutChair?.setMotionEnabled(enabled);
  }

  function hasRoomReady(roomId: StudioRoomId): boolean {
    if (roomId === 'marketing') return Boolean(globe);
    if (roomId === 'work') return workTexturesReady;
    if (roomId === 'brand-films') return Boolean(brandFilms);
    if (roomId === 'weddings-events') return Boolean(weddingsEvents);
    if (roomId === 'about') return Boolean(aboutChair);
    return false;
  }

  function getLoadedRooms(): StudioRoomId[] {
    const loaded: StudioRoomId[] = workTexturesReady ? ['work'] : [];
    if (globe) loaded.unshift('marketing');
    if (brandFilms) loaded.push('brand-films');
    if (weddingsEvents) loaded.push('weddings-events');
    if (aboutChair) loaded.push('about');
    return loaded;
  }

  async function ensureRoomReady(roomId: StudioRoomId): Promise<void> {
    if (disposed) return;
    promoteDecode.get(roomId)?.();
    await loadRoom(roomId);
  }

  async function loadRoom(roomId: StudioRoomId, beforeDecode?: () => Promise<void>) {
    roomUse.set(roomId, performance.now());
    if (roomId === 'marketing') {
      await ensureGlobe();
      return;
    }
    if (roomId === 'brand-films') {
      await ensureBrandFilms(beforeDecode);
      scheduleCacheTrim();
      return;
    }
    if (roomId === 'weddings-events') {
      await ensureWeddingsEvents(beforeDecode);
      scheduleCacheTrim();
      return;
    }
    if (roomId === 'about') {
      await ensureAboutChair(beforeDecode);
      scheduleCacheTrim();
      return;
    }
    if (roomId === 'work' && !workTexturesReady) {
      await workCube.loadTextures();
      workTexturesReady = true;
    }
  }

  function scheduleCacheTrim() {
    if (disposed || webgl.quality.eagerOptionalRooms || cancelCacheTrim) return;
    cancelCacheTrim = scheduleIdleWork(() => {
      cancelCacheTrim = undefined;
      if (disposed || webgl.quality.eagerOptionalRooms) return;
      // Asset audit estimates for material textures with mipmaps and geometry buffers.
      const budget = webgl.quality.tier === 'lite' && webgl.canvas.dataset.activeScene !== 'home' ? 72 : 80;
      const cached = [
        { id: 'brand-films', handle: brandFilms, mib: 27, clear: () => { brandFilms = brandFilmsTask = undefined; } },
        { id: 'weddings-events', handle: weddingsEvents, mib: 45, clear: () => { weddingsEvents = weddingsEventsTask = undefined; } },
        { id: 'about', handle: aboutChair, mib: 3, clear: () => { aboutChair = aboutChairTask = undefined; } },
      ] as const;
      const byUse = cached.filter(item => item.handle)
        .sort((a, b) => (roomUse.get(a.id) ?? 0) - (roomUse.get(b.id) ?? 0));
      let total = byUse.reduce((sum, item) => sum + item.mib, 0);
      for (const item of byUse) {
        if (total <= budget) break;
        if (item.id === currentRoomId || inFlightWarmPromises.has(item.id) ||
            performance.now() - (roomUse.get(item.id) ?? 0) < 8000) continue;
        const handle = item.handle!;
        pendingCompileRoots.delete(handle.root);
        warmReadyRooms.delete(item.id);
        sharedPipeline?.removeCleanForeground(handle.root);
        foregroundReleaseListeners.forEach(listener => listener(handle.root));
        const index = room.reflectionExclusions.indexOf(handle.root);
        if (index >= 0) room.reflectionExclusions.splice(index, 1);
        handle.root.removeFromParent();
        handle.dispose();
        item.clear();
        total -= item.mib;
      }
    }, 1800, () => !warmupPaused);
  }

  function isTransitionWarmReady(roomId: StudioRoomId): boolean {
    return warmReadyRooms.has(roomId);
  }

  async function uploadRoomTextures(root: THREE.Object3D, wait: () => Promise<void>) {
    const textures = new Set<THREE.Texture>();
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
    for (const texture of textures) {
      await wait();
      webgl.renderer.initTexture(texture);
    }
  }

  function acquireTransitionTarget(width: number, height: number): { target: THREE.WebGLRenderTarget; reallocated: boolean } {
    const targetW = Math.max(1, Math.round(width));
    const targetH = Math.max(1, Math.round(height));
    let reallocated = false;
    if (!sharedTransitionTarget) {
      sharedTransitionTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      sharedTransitionTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
      untrackTransitionTarget = webgl.trackRenderTarget(sharedTransitionTarget);
      reallocated = true;
    } else if (sharedTransitionTarget.width !== targetW || sharedTransitionTarget.height !== targetH) {
      sharedTransitionTarget.setSize(targetW, targetH);
      reallocated = true;
    }
    return { target: sharedTransitionTarget, reallocated };
  }

  function acquirePipeline(): RenderPipeline {
    if (!sharedPipeline) {
      sharedPipeline = new RenderPipeline(webgl.renderer, {
        mobile,
        floorY: digitalSceneConfig.floor.y,
        reflectionMaterial: room.floorMaterial,
        reflectionExclusions: room.reflectionExclusions,
        trackRenderTarget: target => webgl.trackRenderTarget(target),
      });
      sharedPipeline.setQuality(webgl.quality);
      getCleanForegroundRoots().forEach(root => sharedPipeline?.addCleanForeground(root));
    }
    return sharedPipeline;
  }

  async function warmShadersForCamera(
    camera: THREE.PerspectiveCamera,
    roomId?: StudioRoomId,
    options?: { background?: boolean },
  ): Promise<void> {
    if (disposed) return;
    const targetKey = roomId ?? 'all';
    const roomSpecificRoot =
      roomId === 'brand-films' ? brandFilms?.root
      : roomId === 'weddings-events' ? weddingsEvents?.root
      : roomId === 'about' ? aboutChair?.root
      : undefined;
    const targetNeedsCompile = roomId
      ? Boolean(roomSpecificRoot && pendingCompileRoots.has(roomSpecificRoot))
      : pendingCompileRoots.size > 0;
    const roomAlreadyWarm = !roomId || warmReadyRooms.has(roomId);
    if (sharedPipeline?.hasWarmedOnce() && roomAlreadyWarm && !targetNeedsCompile) {
      return;
    }
    const existing = inFlightWarmPromises.get(targetKey);
    if (existing) {
      if (!options?.background) promotedWarmups.add(targetKey);
      await existing;
      return;
    }

    const task = (async () => {
      const pipeline = acquirePipeline();
      const targetRoom = roomId ?? currentRoomId;
      const withRoom = <T,>(run: () => T) => withRoomRender('destination', targetRoom, run);
      const roots = roomId
        ? (roomSpecificRoot && targetNeedsCompile ? [roomSpecificRoot] : [])
        : Array.from(pendingCompileRoots);
      if (pipeline.hasWarmedOnce() && roots.length === 0) {
        warmReadyRooms.add(targetRoom);
        return;
      }
      const { width, height, pixelRatio } = webgl.getCssDimensions();
      pipeline.setQuality(webgl.quality);
      pipeline.resize(width, height, pixelRatio);
      const mark = 'mybi:room-compile-' + targetRoom;
      perfMark(mark + '-start');
      await withRoom(() => pipeline.hasWarmedOnce()
        ? Promise.all(roots.map(root => webgl.renderer.compileAsync(root, camera, scene)))
        : pipeline.compile(scene, camera, getCleanForegroundRoots().length > 0));
      perfMeasure(mark, mark + '-start');
      if (options?.background && !promotedWarmups.has(targetKey)) {
        await waitForIdle(signal, () => !warmupPaused || promotedWarmups.has(targetKey), 1500);
      }
      if (disposed) return;
      const current = webgl.getCssDimensions();
      pipeline.setQuality(webgl.quality);
      pipeline.resize(current.width, current.height, current.pixelRatio);
      const { target } = acquireTransitionTarget(current.width * current.pixelRatio, current.height * current.pixelRatio);
      withRoom(() => pipeline.warmRender(scene, camera, target));
      roots.forEach(root => pendingCompileRoots.delete(root));
      if (roomId) {
        warmReadyRooms.add(roomId);
      } else {
        getLoadedRooms().forEach(id => warmReadyRooms.add(id));
      }
    })();
    inFlightWarmPromises.set(targetKey, task);
    try {
      await task;
    } finally {
      if (inFlightWarmPromises.get(targetKey) === task) {
        inFlightWarmPromises.delete(targetKey);
        promotedWarmups.delete(targetKey);
      }
    }
  }

  function scheduleWarmup() {
    if (disposed || warmupScheduled) return;
    warmupScheduled = true;

    void (async () => {
      for (const roomId of ['brand-films', 'weddings-events', 'work', 'about'] as const) {
        if (webgl.conserveData || !webgl.quality.eagerOptionalRooms) break;
        await preparePreviewRoom(roomId);
      }
    })().finally(() => { warmupScheduled = false; });
  }

  const previewPreparation = new Map<StudioRoomId, Promise<void>>();

  function preparePreviewRoom(roomId: StudioRoomId, canRun = () => true) {
    if (disposed || (hasRoomReady(roomId) && isTransitionWarmReady(roomId))) return Promise.resolve();
    const existing = previewPreparation.get(roomId);
    if (existing) return existing;
    const wait = () => waitForIdle(signal, () => !warmupPaused && canRun(), 1500);
    const mark = 'mybi:background-room-' + roomId;
    const task = (async () => {
      await wait();
      perfMark(mark + '-start');
      const loadNow = new Promise<void>(resolve => promoteDecode.set(roomId, resolve));
      try {
        await loadRoom(roomId, () => Promise.race([wait(), loadNow]));
      } finally {
        promoteDecode.delete(roomId);
      }
      if (!hasRoomReady(roomId)) return;
      await wait();
      const root = roomId === 'brand-films' ? brandFilms?.root
        : roomId === 'weddings-events' ? weddingsEvents?.root
        : roomId === 'about' ? aboutChair?.root : roomId === 'work' ? workCube.root : globe?.root;
      if (root) await uploadRoomTextures(root, wait);
      await wait();
      const { width, height } = webgl.getCssDimensions();
      const cfg = digitalSceneConfig.rooms[roomId];
      const camera = new THREE.PerspectiveCamera(42, width / Math.max(1, height), 0.05, 70);
      const [x, , z] = digitalSceneConfig.hub;
      camera.position.set(x, cfg.cameraY, z);
      camera.lookAt(x + Math.sin(cfg.yaw) * cfg.distance, cfg.targetY, z - Math.cos(cfg.yaw) * cfg.distance);
      camera.updateMatrixWorld(true);
      await warmShadersForCamera(camera, roomId, { background: true });
      perfMeasure(mark, mark + '-start');
    })().catch(error => {
      if (!signal.aborted) console.warn('Studio preview preparation did not complete.', error);
    }).finally(() => { previewPreparation.delete(roomId); });
    previewPreparation.set(roomId, task);
    return task;
  }

  function step(frameIndex: number, delta: number, elapsed: number, reducedMotion: boolean, turning = false) {
    if (disposed) return;
    setMotionEnabled(!reducedMotion);
    if (frameIndex === lastSteppedFrame) {
      return;
    }
    lastSteppedFrame = frameIndex;
    worldUpdatesThisFrame = 1;
    sharedElapsed = elapsed;
    worldUpdateCountTotal += 1;

    room.update(delta, elapsed);
    const modelDelta = delta > 0 ? webgl.getLastFrameIntervalMs() / 1000 : 0;
    if (turning || currentRoomId === 'marketing') globe?.update(modelDelta, room.globeSpotlight);
    if (turning || currentRoomId === 'about') aboutChair?.update(modelDelta);
    if (turning || currentRoomId === 'brand-films') brandFilms?.update(modelDelta);
    if (turning || currentRoomId === 'weddings-events') weddingsEvents?.update(modelDelta);
    if (turning || currentRoomId === 'work') workCube.update(modelDelta);
  }

  function refreshRenderState(elapsed: number) {
    if (disposed) return;
    sharedElapsed = elapsed;
    room.update(0, elapsed);
  }

  function prepareRender(
    mode: StudioWorldRenderMode,
    roomId: StudioRoomId = 'marketing',
    reflectionStrength?: number,
  ) {
    if (disposed) return;
    currentMode = mode;
    currentRoomId = roomId;

    if (mode === 'portal') {
      if (globe) globe.root.visible = roomId === 'marketing';
      workCube.root.visible = roomId === 'work';
      if (weddingsEvents) weddingsEvents.root.visible = roomId === 'weddings-events';
      if (brandFilms) brandFilms.root.visible = roomId === 'brand-films';
      if (aboutChair) aboutChair.root.visible = roomId === 'about';
      room.setPointerTarget(0);
      room.floorMaterial.uniforms.uReflectionStrength.value =
        reflectionStrength ?? baseFloorReflectionStrength;
      return;
    }

    if (globe) globe.root.visible = true;
    workCube.root.visible = true;
    if (weddingsEvents) weddingsEvents.root.visible = true;
    if (brandFilms) brandFilms.root.visible = true;
    if (aboutChair) aboutChair.root.visible = true;
    room.floorMaterial.uniforms.uReflectionStrength.value =
      reflectionStrength ?? baseFloorReflectionStrength;
  }

  function withRoomRender<T>(mode: StudioWorldRenderMode, roomId: StudioRoomId, run: () => T): T {
    const previousMode = currentMode;
    const previousRoom = currentRoomId;
    try {
      prepareRender(mode, roomId);
      return run();
    } finally {
      prepareRender(previousMode, previousRoom);
    }
  }

  function getCleanForegroundRoots(): THREE.Object3D[] {
    const roots: THREE.Object3D[] = [];
    if (aboutChair) roots.push(aboutChair.root);
    if (brandFilms) roots.push(brandFilms.root);
    if (weddingsEvents) roots.push(weddingsEvents.root);
    return roots;
  }

  function onForegroundLoaded(
    listener: (root: THREE.Object3D) => void,
    onRelease?: (root: THREE.Object3D) => void,
  ): () => void {
    foregroundListeners.add(listener);
    if (onRelease) foregroundReleaseListeners.add(onRelease);
    return () => {
      foregroundListeners.delete(listener);
      if (onRelease) foregroundReleaseListeners.delete(onRelease);
    };
  }

  const unregisterRestore = webgl.registerContextRestore(() => {
    if (!disposed) {
      scene.environment = webgl.getSharedRoomEnvironment();
    }
  });

  function getDiagnostics(): StudioWorldDiagnostics {
    const stats = webgl.getStats();
    const loadedRooms = getLoadedRooms();
    return {
      rendererCreationCount: stats.rendererCreations,
      rendererDisposalCount: stats.rendererDisposals,
      canvasElement: webgl.canvas,
      studioWorldCreationCount: telemetry.getCreationCount(),
      studioWorldDisposalCount: telemetry.getDisposalCount(),
      sharedSceneUuid: scene.uuid,
      globeUuid: globe?.root.uuid ?? null,
      loadedRooms,
      warmReadyRooms: Array.from(warmReadyRooms),
      loadedRoomCount: loadedRooms.length,
      currentPreviewRoom: telemetry.getPreviewRoom(),
      lockedTransitionDestination: telemetry.getLockedTransitionDestination(),
      sharedAnimationElapsed: sharedElapsed,
      worldUpdatesThisFrame,
      worldUpdateCountTotal,
      portalRenderCount,
      destinationRenderCount,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    lifecycleAbort.abort();
    cancelCacheTrim?.();
    unregisterRestore();
    foregroundListeners.clear();
    foregroundReleaseListeners.clear();
    untrackTransitionTarget?.();
    untrackTransitionTarget = null;
    sharedTransitionTarget?.dispose();
    sharedTransitionTarget = null;
    sharedPipeline?.dispose();
    sharedPipeline = null;
    aboutChair?.dispose();
    brandFilms?.dispose();
    weddingsEvents?.dispose();
    workCube.dispose();
    globe?.dispose();
    room.dispose();
    scene.environment = null;
    scene.clear();
  }

  return {
    scene,
    room,
    workCube,
    mobile,
    createdAt: performance.now(),
    getGlobe: () => globe,
    getAboutChair: () => aboutChair,
    getBrandFilms: () => brandFilms,
    getWeddingsEvents: () => weddingsEvents,
    hasRoomReady,
    isTransitionWarmReady,
    getLoadedRooms,
    ensureRoomReady,
    scheduleWarmup,
    preparePreviewRoom,
    scheduleCacheTrim,
    setWarmupPaused,
    setMotionEnabled,
    setPointerTarget: x => room.setPointerTarget(x),
    step,
    refreshRenderState,
    prepareRender,
    withRoomRender,
    setDestinationCamera: camera => { destinationCamera = camera; },
    getDestinationCamera: () => destinationCamera,
    acquirePipeline,
    acquireTransitionTarget,
    warmShadersForCamera,
    getCleanForegroundRoots,
    onForegroundLoaded,
    recordPortalRender: () => { portalRenderCount += 1; },
    recordDestinationRender: () => { destinationRenderCount += 1; },
    getDiagnostics,
    dispose,
  };
}

export function getRoomFocusDistance(roomId: StudioRoomId): number {
  return digitalSceneConfig.rooms[roomId].distance;
}
