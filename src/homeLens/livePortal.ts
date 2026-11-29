import * as THREE from 'three';
import { createDigitalMarketingRoom } from '../digitalExperience/rooms/DigitalMarketingRoom';
import { loadBrandFilmsSet, type BrandFilmsHandle } from '../digitalScene/brandFilms';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import { loadGlobe, type GlobeHandle } from '../digitalScene/globe';
import { loadWeddingsEventsSet, type WeddingsEventsHandle } from '../digitalScene/weddingsEvents';
import { createWorkCube } from '../digitalScene/workCube';
import type { PreviewId } from './assets';

const PREVIEW_TO_ROOM: Record<PreviewId, StudioRoomId> = {
  'business-marketing': 'marketing',
  'shop-brand-films': 'brand-films',
  'weddings-events': 'weddings-events',
  'our-work': 'work',
};

export interface LiveStudioPortal {
  readonly texture: THREE.Texture;
  readonly isReady: () => boolean;
  setRoom(id: PreviewId): void;
  updateAndRender(delta: number, elapsed: number, forceHighRate?: boolean): void;
  dispose(): void;
}

export async function createLiveStudioPortal(
  renderer: THREE.WebGLRenderer,
  environmentTexture: THREE.Texture,
  mobile: boolean,
  signal: AbortSignal,
): Promise<LiveStudioPortal> {
  const size = mobile ? 384 : 512;
  const portalTarget = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  portalTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;

  const portalScene = new THREE.Scene();
  portalScene.background = new THREE.Color(0x030407);
  portalScene.environment = environmentTexture;
  portalScene.environmentIntensity = 0.58;

  const portalCamera = new THREE.PerspectiveCamera(42, 1, 0.05, 70);
  const lookAtTarget = new THREE.Vector3();

  const room = createDigitalMarketingRoom(mobile);
  room.pendant.visible = true;
  room.setMotionEnabled(true);
  portalScene.add(room.root);

  const workCube = createWorkCube(mobile);
  workCube.setMotionEnabled(true);
  portalScene.add(workCube.root);

  let globe: GlobeHandle | undefined;
  let weddingsEvents: WeddingsEventsHandle | undefined;
  let brandFilms: BrandFilmsHandle | undefined;
  let brandFilmsStarted = false;
  let coreReady = false;
  let disposed = false;
  let activeRoomId: StudioRoomId = 'marketing';
  let lastRenderedRoomId: StudioRoomId | null = null;
  let timeSinceRender = 1;
  let accumulatedDelta = 0;

  function syncRoomVisibility(roomId: StudioRoomId) {
    if (globe) globe.root.visible = roomId === 'marketing';
    if (workCube) workCube.root.visible = roomId === 'work';
    if (weddingsEvents) weddingsEvents.root.visible = roomId === 'weddings-events';
    if (brandFilms) brandFilms.root.visible = roomId === 'brand-films';
  }

  function applyRoomCamera(roomId: StudioRoomId, elapsed: number) {
    const { hub } = digitalSceneConfig;
    const cfg = digitalSceneConfig.rooms[roomId];
    const forwardX = Math.sin(cfg.yaw);
    const forwardZ = -Math.cos(cfg.yaw);
    const rightX = Math.cos(cfg.yaw);
    const rightZ = Math.sin(cfg.yaw);

    const driftX = Math.sin(elapsed * 0.45) * 0.08;
    const driftY = Math.cos(elapsed * 0.36) * 0.035;

    portalCamera.position.set(
      hub[0] + rightX * driftX,
      cfg.cameraY + driftY,
      hub[2] + rightZ * driftX,
    );
    lookAtTarget.set(
      hub[0] + forwardX * cfg.distance,
      cfg.targetY + driftY * 0.3,
      hub[2] + forwardZ * cfg.distance,
    );
    portalCamera.lookAt(lookAtTarget);
    const targetFov = mobile ? cfg.narrowFov : cfg.fov;
    if (Math.abs(portalCamera.fov - targetFov) > 0.01) {
      portalCamera.fov = targetFov;
      portalCamera.updateProjectionMatrix();
    }
    portalCamera.updateMatrixWorld(true);
  }

  function startBrandFilmsLoad() {
    if (brandFilmsStarted || disposed || signal.aborted) return;
    brandFilmsStarted = true;
    void loadBrandFilmsSet(signal, mobile)
      .then(handle => {
        if (disposed || signal.aborted) {
          handle.dispose();
          return;
        }
        brandFilms = handle;
        brandFilms.root.visible = activeRoomId === 'brand-films';
        brandFilms.setMotionEnabled(true);
        portalScene.add(brandFilms.root);
      })
      .catch(() => {});
  }

  const globePromise = loadGlobe(signal, { includeSurface: true, includeRings: false })
    .then(handle => {
      if (disposed || signal.aborted) {
        handle.dispose();
        return;
      }
      globe = handle;
      globe.root.visible = activeRoomId === 'marketing';
      globe.setMotionEnabled(true);
      portalScene.add(globe.root);
      coreReady = true;
    })
    .catch(err => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        console.warn('Portal globe failed to load:', err);
      }
      coreReady = true;
    });

  const weddingPromise = loadWeddingsEventsSet(signal, mobile)
    .then(handle => {
      if (disposed || signal.aborted) {
        handle.dispose();
        return;
      }
      weddingsEvents = handle;
      weddingsEvents.root.visible = activeRoomId === 'weddings-events';
      weddingsEvents.setMotionEnabled(true);
      portalScene.add(weddingsEvents.root);
    })
    .catch(() => {});

  // Defer parsing the heavy 37.8 MB Brand Films GLB until after initial mount settles
  const brandFilmsTimer = window.setTimeout(startBrandFilmsLoad, 900);

  await Promise.all([globePromise, weddingPromise]);
  if (disposed || signal.aborted) {
    window.clearTimeout(brandFilmsTimer);
    return {
      texture: portalTarget.texture,
      isReady: () => false,
      setRoom() {},
      updateAndRender() {},
      dispose() {},
    };
  }

  // Pre-compile portal shaders for every core room while still behind the intro veil
  // so hovering/opening the lens never stalls to compile materials.
  if (globe) globe.root.visible = true;
  if (workCube) workCube.root.visible = true;
  if (weddingsEvents) weddingsEvents.root.visible = true;
  applyRoomCamera(activeRoomId, 0);
  await renderer.compileAsync(portalScene, portalCamera);
  syncRoomVisibility(activeRoomId);

  return {
    texture: portalTarget.texture,
    isReady: () => coreReady,
    setRoom(id: PreviewId) {
      const nextRoom = PREVIEW_TO_ROOM[id];
      if (nextRoom !== activeRoomId) {
        activeRoomId = nextRoom;
        syncRoomVisibility(activeRoomId);
        timeSinceRender = 1;
        if (nextRoom === 'brand-films') startBrandFilmsLoad();
      }
    },
    updateAndRender(delta: number, elapsed: number, forceHighRate = false) {
      if (disposed) return;

      accumulatedDelta += delta;
      timeSinceRender += delta;
      const roomChanged = lastRenderedRoomId !== activeRoomId;
      const minInterval = forceHighRate ? 0 : 1 / 30;
      if (!roomChanged && timeSinceRender < minInterval) return;

      const stepDelta = roomChanged ? Math.max(accumulatedDelta, 0.016) : Math.min(accumulatedDelta, 0.08);
      accumulatedDelta = 0;
      timeSinceRender = 0;
      lastRenderedRoomId = activeRoomId;

      room.update(stepDelta, elapsed);
      if (activeRoomId === 'marketing') globe?.update(stepDelta, room.globeSpotlight);
      else if (activeRoomId === 'work') workCube.update(stepDelta);
      else if (activeRoomId === 'weddings-events') weddingsEvents?.update(stepDelta);
      else if (activeRoomId === 'brand-films') brandFilms?.update(stepDelta);

      applyRoomCamera(activeRoomId, elapsed);

      const previousTarget = renderer.getRenderTarget();
      const previousAutoClear = renderer.autoClear;
      renderer.autoClear = true;
      renderer.setRenderTarget(portalTarget);
      renderer.clear(true, true, false);
      renderer.render(portalScene, portalCamera);
      renderer.setRenderTarget(previousTarget);
      renderer.autoClear = previousAutoClear;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(brandFilmsTimer);
      portalTarget.dispose();
      room.dispose();
      globe?.dispose();
      workCube.dispose();
      weddingsEvents?.dispose();
      brandFilms?.dispose();
      portalScene.clear();
    },
  };
}
