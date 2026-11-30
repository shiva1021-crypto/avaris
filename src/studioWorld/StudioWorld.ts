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
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x030407);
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
  const compiledWarmSignatures = new Set<string>();
  const inFlightWarmPromises = new Map<string, Promise<void>>();

  const foregroundListeners = new Set<(root: THREE.Object3D) => void>();

  function notifyForegroundLoaded(root: THREE.Object3D) {
    sharedPipeline?.addCleanForeground(root);
    foregroundListeners.forEach(listener => listener(root));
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

  async function warmShadersForCamera(camera: THREE.PerspectiveCamera): Promise<void> {
    if (disposed) return;
    const loadedKey = getLoadedRooms().join(',');
    if (compiledWarmSignatures.has(loadedKey)) return;
    const existing = inFlightWarmPromises.get(loadedKey);
    if (existing) {
      await existing;
      return;
    }

    const task = (async () => {
      const prevMode = currentMode;
      const prevRoom = currentRoomId;
      const pipeline = acquirePipeline();
      prepareRender('destination', currentRoomId);
      await pipeline.warmUp(scene, camera, getCleanForegroundRoots().length > 0);
      compiledWarmSignatures.add(loadedKey);
      prepareRender(prevMode, prevRoom);
    })();
    inFlightWarmPromises.set(loadedKey, task);
    try {
      await task;
    } finally {
      if (inFlightWarmPromises.get(loadedKey) === task) {
        inFlightWarmPromises.delete(loadedKey);
      }
    }
  }

  function scheduleWarmup() {
    if (disposed || warmupScheduled) return;
    warmupScheduled = true;
    void ensureGlobe().then(() => {
      if (disposed) return;
      const warmCam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 70);
      void warmShadersForCamera(warmCam);
    });
    // Prioritize Shop & Brand Films immediately (cycle #2) before Weddings & Events (#3).
    brandFilmsTimer = window.setTimeout(() => {
      if (!disposed) {
        void ensureBrandFilms().then(() => {
          if (disposed) return;
          const warmCam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 70);
          void warmShadersForCamera(warmCam);
        });
      }
    }, 150);
    weddingsTimer = window.setTimeout(() => {
      if (!disposed) {
        void ensureWeddingsEvents().then(() => {
          if (disposed) return;
          const warmCam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 70);
          void warmShadersForCamera(warmCam);
        });
      }
    }, 550);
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
    scene.background = new THREE.Color(0x030407);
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
    getLoadedRooms,
    ensureRoomReady,
    scheduleWarmup,
    setMotionEnabled,
    setPointerTarget: x => room.setPointerTarget(x),
    step,
    refreshRenderState,
    prepareRender,
    acquirePipeline,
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
