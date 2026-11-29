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
  updateAndRender(delta: number, elapsed: number): void;
  dispose(): void;
}

export async function createLiveStudioPortal(
  renderer: THREE.WebGLRenderer,
  environmentTexture: THREE.Texture,
  mobile: boolean,
  signal: AbortSignal,
): Promise<LiveStudioPortal> {
  const size = mobile ? 512 : 768;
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
  let coreReady = false;
  let disposed = false;
  let activeRoomId: StudioRoomId = 'marketing';
  let lastRenderedRoomId: StudioRoomId | null = null;

  function applyRoomCamera(roomId: StudioRoomId, elapsed: number) {
    const { hub } = digitalSceneConfig;
    const cfg = digitalSceneConfig.rooms[roomId];
    const forwardX = Math.sin(cfg.yaw);
    const forwardZ = -Math.cos(cfg.yaw);
    const rightX = Math.cos(cfg.yaw);
    const rightZ = Math.sin(cfg.yaw);

    // Subtle live studio camera drift inside the portal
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

  // Stage 1 core rooms are already preloaded in CacheStorage by assets.ts
  const globePromise = loadGlobe(signal, { includeSurface: true, includeRings: false })
    .then(handle => {
      if (disposed || signal.aborted) {
        handle.dispose();
        return;
      }
      globe = handle;
      globe.root.visible = true;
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
      weddingsEvents.root.visible = true;
      weddingsEvents.setMotionEnabled(true);
      portalScene.add(weddingsEvents.root);
    })
    .catch(() => {});

  // Stage 2 (Option A): warm up heavy Brand Films GLB in background
  void loadBrandFilmsSet(signal, mobile)
    .then(handle => {
      if (disposed || signal.aborted) {
        handle.dispose();
        return;
      }
      brandFilms = handle;
      brandFilms.root.visible = true;
      brandFilms.setMotionEnabled(true);
      portalScene.add(brandFilms.root);
    })
    .catch(() => {});

  await Promise.all([globePromise, weddingPromise]);
  applyRoomCamera(activeRoomId, 0);

  return {
    texture: portalTarget.texture,
    isReady: () => coreReady,
    setRoom(id: PreviewId) {
      activeRoomId = PREVIEW_TO_ROOM[id];
    },
    updateAndRender(delta: number, elapsed: number) {
      if (disposed) return;

      const stepDelta = lastRenderedRoomId === activeRoomId ? delta : Math.max(delta, 0.016);
      lastRenderedRoomId = activeRoomId;

      room.update(stepDelta, elapsed);
      globe?.update(stepDelta, room.globeSpotlight);
      workCube.update(stepDelta);
      weddingsEvents?.update(stepDelta);
      brandFilms?.update(stepDelta);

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
