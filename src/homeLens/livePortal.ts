import * as THREE from 'three';
import { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import { applyPortalPreviewCamera } from '../studioWorld/StudioWorldCamera';
import type { StudioWorld } from '../studioWorld/types';
import type { StudioWebGLController } from '../webgl/types';
import type { DevicePerformanceProfile } from '../performance/deviceProfile';
import type { PreviewId } from './assets';
import { perfMark, perfMeasure } from '../transitions/perfMarks';

export const PREVIEW_TO_ROOM: Record<PreviewId, StudioRoomId> = {
  'business-marketing': 'marketing',
  'shop-brand-films': 'brand-films',
  'weddings-events': 'weddings-events',
  'our-work': 'work',
  about: 'about',
};

export interface LiveStudioPortal {
  readonly texture: THREE.Texture;
  readonly camera: THREE.PerspectiveCamera;
  readonly isReady: () => boolean;
  readonly hasRoomReady: (id: PreviewId) => boolean;
  setRoom(id: PreviewId): void;
  setStudioRoom(roomId: StudioRoomId): void;
  setPointer(nx: number, ny: number): void;
  setQuality(profile: DevicePerformanceProfile): void;
  renderPortal(
    delta: number,
    elapsed: number,
    forceHighRate?: boolean,
    overrideCamera?: THREE.PerspectiveCamera,
  ): void;
  dispose(): void;
}

export async function createLiveStudioPortal(
  webgl: StudioWebGLController,
  studioWorld: StudioWorld,
  mobile: boolean,
  signal: AbortSignal,
  initialRoom: StudioRoomId = 'marketing',
): Promise<LiveStudioPortal> {
  const renderer = webgl.renderer;
  let profile = webgl.quality;
  const size = Math.min(profile.portalSize, mobile ? 384 : 512);
  const portalTarget = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  portalTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
  const untrackTarget = webgl.trackRenderTarget(portalTarget);

  const portalPipeline = new RenderPipeline(renderer, {
    mobile,
    floorY: digitalSceneConfig.floor.y,
    reflectionMaterial: studioWorld.room.floorMaterial,
    reflectionExclusions: studioWorld.room.reflectionExclusions,
    trackRenderTarget: target => webgl.trackRenderTarget(target),
  });
  studioWorld.getCleanForegroundRoots().forEach(root => portalPipeline.addCleanForeground(root));
  const unsubscribeForeground = studioWorld.onForegroundLoaded(root => {
    portalPipeline.addCleanForeground(root);
  }, root => portalPipeline.removeCleanForeground(root));
  portalPipeline.setQuality(profile);
  portalPipeline.resize(size, size, 1);

  const portalCamera = new THREE.PerspectiveCamera(mobile ? 50 : 44, 1, 0.05, 70);
  const lookAtTarget = new THREE.Vector3();

  let disposed = false;
  let activeRoomId = initialRoom;
  let lastRenderedRoomId: StudioRoomId | null = null;
  let timeSinceRender = 1;
  let pointerX = 0;
  let pointerY = 0;

  await studioWorld.ensureRoomReady(initialRoom);

  if (disposed || signal.aborted) {
    unsubscribeForeground();
    portalPipeline.dispose();
    untrackTarget();
    portalTarget.dispose();
    return {
      texture: portalTarget.texture,
      camera: portalCamera,
      isReady: () => false,
      hasRoomReady: () => false,
      setRoom() {},
      setStudioRoom() {},
      setPointer() {},
      setQuality() {},
      renderPortal() {},
      dispose() {},
    };
  }

  applyPortalPreviewCamera(portalCamera, activeRoomId, webgl.elapsed, pointerX, pointerY, mobile, lookAtTarget);
  if (initialRoom === 'marketing') {
    perfMark('mybi:portal-compile-start');
    await studioWorld.withRoomRender('portal', activeRoomId, () => portalPipeline.compile(studioWorld.scene, portalCamera));
    perfMeasure('mybi:portal-compile', 'mybi:portal-compile-start');
  }

  function setStudioRoom(roomId: StudioRoomId) {
    if (roomId === activeRoomId) return;
    activeRoomId = roomId;
    timeSinceRender = 1;
  }

  return {
    texture: portalTarget.texture,
    camera: portalCamera,
    isReady: () => !disposed,
    hasRoomReady(id: PreviewId) {
      return studioWorld.hasRoomReady(PREVIEW_TO_ROOM[id]);
    },
    setRoom(id: PreviewId) {
      setStudioRoom(PREVIEW_TO_ROOM[id]);
    },
    setStudioRoom,
    setPointer(nx: number, ny: number) {
      pointerX = nx;
      pointerY = ny;
    },
    setQuality(nextProfile) {
      if (profile === nextProfile) return;
      profile = nextProfile;
      const size = Math.min(profile.portalSize, mobile ? 384 : 512);
      portalTarget.setSize(size, size);
      portalPipeline.setQuality(profile);
      portalPipeline.resize(size, size, 1);
      lastRenderedRoomId = null;
    },
    renderPortal(
      delta: number,
      elapsed: number,
      forceHighRate = false,
      overrideCamera?: THREE.PerspectiveCamera,
    ) {
      if (disposed) return;

      timeSinceRender += delta;
      const roomChanged = lastRenderedRoomId !== activeRoomId;
      const minInterval = forceHighRate ? 0 : 1 / profile.portalHz;
      if (!roomChanged && timeSinceRender < minInterval) return;

      timeSinceRender = 0;
      lastRenderedRoomId = activeRoomId;

      if (overrideCamera) {
        portalCamera.position.copy(overrideCamera.position);
        portalCamera.quaternion.copy(overrideCamera.quaternion);
        portalCamera.aspect = 1;
        if (Math.abs(portalCamera.fov - overrideCamera.fov) > 0.01) {
          portalCamera.fov = overrideCamera.fov;
        }
        portalCamera.updateProjectionMatrix();
        portalCamera.updateMatrixWorld(true);
      } else {
        if (Math.abs(portalCamera.aspect - 1) > 0.001) {
          portalCamera.aspect = 1;
          portalCamera.updateProjectionMatrix();
        }
        applyPortalPreviewCamera(
          portalCamera,
          activeRoomId,
          elapsed,
          pointerX,
          pointerY,
          mobile,
          lookAtTarget,
        );
      }

      // Render through the same RenderPipeline used on destination routes so lighting,
      // reflections, bloom, tone curve, and isolated hero models match 1-to-1.
      const render = () => portalPipeline.render(studioWorld.scene, portalCamera, elapsed, portalTarget, {
        forceRefresh: roomChanged, heroOverlay: webgl.getStudioHeroOverlay(),
      });
      if (studioWorld.getDestinationCamera()) studioWorld.withRoomRender('portal', activeRoomId, render);
      else {
        studioWorld.prepareRender('portal', activeRoomId);
        render();
      }
      studioWorld.recordPortalRender();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeForeground();
      portalPipeline.dispose();
      untrackTarget();
      portalTarget.dispose();
    },
  };
}
