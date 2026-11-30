import * as THREE from 'three';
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
  scene.environment = webgl.getSharedRoomEnvironment().texture;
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
  const warmupResumeResolvers: Array<() => void> = [];
  let weddingsTimer: number | undefined;
  let brandFilmsTimer: number | undefined;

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

  const foregroundListeners = new Set<(root: THREE.Object3D) => void>();

  function notifyForegroundLoaded(root: THREE.Object3D) {
    pendingCompileRoots.add(root);
    sharedPipeline?.addCleanForeground(root);
    foregroundListeners.forEach(listener => listener(root));
  }

  function setWarmupPaused(paused: boolean) {
    warmupPaused = paused;
    if (!paused && warmupResumeResolvers.length > 0) {
      const resolvers = warmupResumeResolvers.splice(0);
      resolvers.forEach(resolve => resolve());
    }
  }

  function waitIfWarmupPaused(): Promise<void> {
    if (!warmupPaused || disposed) return Promise.resolve();
    return new Promise(resolve => {
      warmupResumeResolvers.push(resolve);
    });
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

  function ensureBrandFilms(): Promise<BrandFilmsHandle | undefined> {
    if (brandFilms) return Promise.resolve(brandFilms);
    if (brandFilmsTask) return brandFilmsTask;
    brandFilmsTask = loadBrandFilmsSet(signal, mobile)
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

  function ensureWeddingsEvents(): Promise<WeddingsEventsHandle | undefined> {
    if (weddingsEvents) return Promise.resolve(weddingsEvents);
    if (weddingsEventsTask) return weddingsEventsTask;
    weddingsEventsTask = loadWeddingsEventsSet(signal, mobile)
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

  function ensureAboutChair(): Promise<AboutChairHandle | undefined> {
    if (aboutChair) return Promise.resolve(aboutChair);
    if (aboutChairTask) return aboutChairTask;
    aboutChairTask = loadAboutChair(signal, mobile)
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
    if (roomId === 'work') return true;
    if (roomId === 'brand-films') return Boolean(brandFilms);
    if (roomId === 'weddings-events') return Boolean(weddingsEvents);
    if (roomId === 'about') return Boolean(aboutChair);
    return false;
  }

  function getLoadedRooms(): StudioRoomId[] {
    const loaded: StudioRoomId[] = ['work'];
    if (globe) loaded.unshift('marketing');
    if (brandFilms) loaded.push('brand-films');
    if (weddingsEvents) loaded.push('weddings-events');
    if (aboutChair) loaded.push('about');
    return loaded;
  }

  async function ensureRoomReady(roomId: StudioRoomId): Promise<void> {
    if (disposed) return;
    if (roomId === 'marketing') {
      await ensureGlobe();
      return;
    }
    if (roomId === 'brand-films') {
      await ensureBrandFilms();
      return;
    }
    if (roomId === 'weddings-events') {
      await ensureWeddingsEvents();
      return;
    }
    if (roomId === 'about') {
      await ensureAboutChair();
    }
  }

  function isTransitionWarmReady(roomId: StudioRoomId): boolean {
    return warmReadyRooms.has(roomId);
  }

  function nextAnimationFrame(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
  }

  function initObjectTextures(root: THREE.Object3D) {
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach(mat => {
        Object.values(mat).forEach(val => {
          if (val instanceof THREE.Texture) {
            webgl.renderer.initTexture(val);
          }
        });
      });
    });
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
      getCleanForegroundRoots().forEach(root => sharedPipeline?.addCleanForeground(root));
    }
    return sharedPipeline;
  }

  async function warmShadersForCamera(
    camera: THREE.PerspectiveCamera,
    roomId?: StudioRoomId,
    options?: { compileAllPending?: boolean },
  ): Promise<void> {
    if (disposed) return;
    const targetKey = roomId ?? 'all';
    const roomSpecificRoot =
      roomId === 'brand-films' ? brandFilms?.root
      : roomId === 'weddings-events' ? weddingsEvents?.root
      : roomId === 'about' ? aboutChair?.root
      : undefined;
    const targetNeedsCompile = options?.compileAllPending
      ? pendingCompileRoots.size > 0
      : roomId
        ? Boolean(roomSpecificRoot && pendingCompileRoots.has(roomSpecificRoot))
        : pendingCompileRoots.size > 0;
    const roomAlreadyWarm = !roomId || warmReadyRooms.has(roomId);
    if (sharedPipeline?.hasWarmedOnce() && roomAlreadyWarm && !targetNeedsCompile) {
      return;
    }
    const existing = inFlightWarmPromises.get(targetKey);
    if (existing) {
      await existing;
      return;
    }

    const task = (async () => {
      const prevMode = currentMode;
      const prevRoom = currentRoomId;
      const pipeline = acquirePipeline();
      const dims = webgl.getCssDimensions();
      const cssW = Math.max(320, dims.width);
      const cssH = Math.max(320, dims.height);
      const dpr = Math.max(1, dims.pixelRatio);
      pipeline.resize(cssW, cssH, dpr);
      const { target: warmTarget } = acquireTransitionTarget(cssW * dpr, cssH * dpr);

      const targetRoom = roomId ?? currentRoomId;
      const rootsToCompile = options?.compileAllPending || !roomId
        ? Array.from(pendingCompileRoots)
        : (roomSpecificRoot && pendingCompileRoots.has(roomSpecificRoot) ? [roomSpecificRoot] : []);
      prepareRender('destination', targetRoom);
      if (pipeline.hasWarmedOnce() && rootsToCompile.length > 0) {
        // Incrementally compile only the needed room root(s) instead of re-warming the entire pipeline.
        if (getCleanForegroundRoots().length > 0) {
          pipeline.ensureForegroundMergeTargets();
          await Promise.all(rootsToCompile.map(root => webgl.renderer.compileAsync(root, camera, scene)));
        }
        if (warmTarget && cssW > 1 && cssH > 1) {
          pipeline.render(scene, camera, 0, warmTarget, { updateReflection: true });
        }
        rootsToCompile.forEach(root => pendingCompileRoots.delete(root));
      } else {
        await pipeline.warmUp(scene, camera, getCleanForegroundRoots().length > 0, warmTarget);
        if (!roomId || options?.compileAllPending) {
          pendingCompileRoots.clear();
        } else if (roomSpecificRoot) {
          pendingCompileRoots.delete(roomSpecificRoot);
        }
      }
      if (roomId) {
        warmReadyRooms.add(roomId);
      } else {
        getLoadedRooms().forEach(id => warmReadyRooms.add(id));
      }
      prepareRender(prevMode, prevRoom);
    })();
    inFlightWarmPromises.set(targetKey, task);
    try {
      await task;
    } finally {
      if (inFlightWarmPromises.get(targetKey) === task) {
        inFlightWarmPromises.delete(targetKey);
      }
    }
  }

  function scheduleWarmup() {
    if (disposed || warmupScheduled) return;
    warmupScheduled = true;

    const runWarmQueue = async () => {
      try {
        await ensureGlobe();
        if (disposed) return;
        await waitIfWarmupPaused();
        await nextAnimationFrame();
        if (disposed) return;
        const dims = webgl.getCssDimensions();
        const aspect = Math.max(0.5, dims.width / Math.max(1, dims.height));
        const warmCam = new THREE.PerspectiveCamera(42, aspect, 0.05, 70);
        const mktCfg = digitalSceneConfig.rooms.marketing;
        warmCam.position.set(digitalSceneConfig.hub[0], mktCfg.cameraY, digitalSceneConfig.hub[2]);
        warmCam.lookAt(digitalSceneConfig.hub[0], mktCfg.targetY, 0);
        warmCam.updateMatrixWorld(true);
        await waitIfWarmupPaused();
        await warmShadersForCamera(warmCam, 'marketing');
        warmReadyRooms.add('work');

        await nextAnimationFrame();
        await nextAnimationFrame();
        await waitIfWarmupPaused();
        if (disposed) return;
        const bf = await ensureBrandFilms();
        if (disposed) return;
        if (bf) {
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          initObjectTextures(bf.root);
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          const bfCfg = digitalSceneConfig.rooms['brand-films'];
          warmCam.position.set(digitalSceneConfig.hub[0], bfCfg.cameraY, digitalSceneConfig.hub[2]);
          warmCam.lookAt(
            digitalSceneConfig.hub[0] + Math.sin(bfCfg.yaw) * bfCfg.distance,
            bfCfg.targetY,
            digitalSceneConfig.hub[2] - Math.cos(bfCfg.yaw) * bfCfg.distance,
          );
          warmCam.updateMatrixWorld(true);
          await waitIfWarmupPaused();
          await warmShadersForCamera(warmCam, 'brand-films');
        }

        await nextAnimationFrame();
        await nextAnimationFrame();
        await waitIfWarmupPaused();
        if (disposed) return;
        const we = await ensureWeddingsEvents();
        if (disposed) return;
        if (we) {
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          initObjectTextures(we.root);
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          const weCfg = digitalSceneConfig.rooms['weddings-events'];
          warmCam.position.set(digitalSceneConfig.hub[0], weCfg.cameraY, digitalSceneConfig.hub[2]);
          warmCam.lookAt(
            digitalSceneConfig.hub[0] + Math.sin(weCfg.yaw) * weCfg.distance,
            weCfg.targetY,
            digitalSceneConfig.hub[2] - Math.cos(weCfg.yaw) * weCfg.distance,
          );
          warmCam.updateMatrixWorld(true);
          await waitIfWarmupPaused();
          await warmShadersForCamera(warmCam, 'weddings-events');
        }

        await nextAnimationFrame();
        await nextAnimationFrame();
        await waitIfWarmupPaused();
        if (disposed) return;
        const ac = await ensureAboutChair();
        if (disposed) return;
        if (ac) {
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          initObjectTextures(ac.root);
          await waitIfWarmupPaused();
          await nextAnimationFrame();
          const acCfg = digitalSceneConfig.rooms.about;
          warmCam.position.set(digitalSceneConfig.hub[0], acCfg.cameraY, digitalSceneConfig.hub[2]);
          warmCam.lookAt(
            digitalSceneConfig.hub[0] + Math.sin(acCfg.yaw) * acCfg.distance,
            acCfg.targetY,
            digitalSceneConfig.hub[2] - Math.cos(acCfg.yaw) * acCfg.distance,
          );
          warmCam.updateMatrixWorld(true);
          await waitIfWarmupPaused();
          await warmShadersForCamera(warmCam, 'about');
        }
      } catch {
        // Fallback ensureRoomReady still guarantees readiness on demand.
      }
    };

    void runWarmQueue();
  }

  function step(frameIndex: number, delta: number, elapsed: number, reducedMotion: boolean) {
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
    globe?.update(delta, room.globeSpotlight);
    aboutChair?.update(delta);
    brandFilms?.update(delta);
    weddingsEvents?.update(delta);
    workCube.update(delta);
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
    scene.background = STUDIO_BG_COLOR;
    scene.environment = webgl.getSharedRoomEnvironment().texture;
    scene.environmentIntensity = 0.58;

    if (mode === 'portal') {
      if (globe) globe.root.visible = roomId === 'marketing';
      workCube.root.visible = roomId === 'work';
      if (weddingsEvents) weddingsEvents.root.visible = roomId === 'weddings-events';
      if (brandFilms) brandFilms.root.visible = roomId === 'brand-films';
      if (aboutChair) aboutChair.root.visible = roomId === 'about';
      room.setPointerTarget(0);
      room.floorMaterial.uniforms.uReflectionStrength.value =
        reflectionStrength ?? baseFloorReflectionStrength * 0.72;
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

  function getCleanForegroundRoots(): THREE.Object3D[] {
    const roots: THREE.Object3D[] = [];
    if (aboutChair) roots.push(aboutChair.root);
    if (brandFilms) roots.push(brandFilms.root);
    if (weddingsEvents) roots.push(weddingsEvents.root);
    return roots;
  }

  function onForegroundLoaded(listener: (root: THREE.Object3D) => void): () => void {
    foregroundListeners.add(listener);
    return () => {
      foregroundListeners.delete(listener);
    };
  }

  const unregisterRestore = webgl.registerContextRestore(() => {
    if (!disposed) {
      scene.environment = webgl.getSharedRoomEnvironment().texture;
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
    if (weddingsTimer !== undefined) window.clearTimeout(weddingsTimer);
    if (brandFilmsTimer !== undefined) window.clearTimeout(brandFilmsTimer);
    unregisterRestore();
    foregroundListeners.clear();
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

  void ensureGlobe();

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
    setWarmupPaused,
    setMotionEnabled,
    setPointerTarget: x => room.setPointerTarget(x),
    step,
    refreshRenderState,
    prepareRender,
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
