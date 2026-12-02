import * as THREE from 'three';
import { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import { applyPortalPreviewCamera } from '../studioWorld/StudioWorldCamera';
import type { StudioWorld } from '../studioWorld/types';
import type { StudioWebGLController } from '../webgl/types';
import { getDevicePerformanceProfile } from '../performance/deviceProfile';
import type { PreviewId } from './assets';

export const PREVIEW_TO_ROOM: Record<PreviewId, StudioRoomId> = {
  'business-marketing': 'marketing',
  'shop-brand-films': 'brand-films',
  'weddings-events': 'weddings-events',
  'our-work': 'work',
};

export interface LiveStudioPortal {
  readonly texture: THREE.Texture;
  readonly camera: THREE.PerspectiveCamera;
  readonly isReady: () => boolean;
  readonly hasRoomReady: (id: PreviewId) => boolean;
  setRoom(id: PreviewId): void;
  setPointer(nx: number, ny: number): void;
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
): Promise<LiveStudioPortal> {
  const renderer = webgl.renderer;
  const performanceProfile = getDevicePerformanceProfile();
  const size = Math.min(performanceProfile.portalSize, mobile ? 384 : 512);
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
  });
  portalPipeline.resize(size, size, 1);

  const portalCamera = new THREE.PerspectiveCamera(mobile ? 50 : 44, 1, 0.05, 70);
  const lookAtTarget = new THREE.Vector3();

  let disposed = false;
  let activeRoomId: StudioRoomId = 'marketing';
  let lastRenderedRoomId: StudioRoomId | null = null;
  let timeSinceRender = 1;
  let pointerX = 0;
  let pointerY = 0;

  await studioWorld.ensureRoomReady('marketing');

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
      setPointer() {},
      renderPortal() {},
      dispose() {},
    };
  }

  studioWorld.prepareRender('portal', activeRoomId);
  applyPortalPreviewCamera(portalCamera, activeRoomId, webgl.elapsed, pointerX, pointerY, mobile, lookAtTarget);
  // Pre-warm portal shader variants once at startup; destination shaders warm asynchronously with StudioWorld.
  await renderer.compileAsync(studioWorld.scene, portalCamera);

  return {
    texture: portalTarget.texture,
    camera: portalCamera,
    isReady: () => studioWorld.hasRoomReady('marketing'),
    hasRoomReady(id: PreviewId) {
      return studioWorld.hasRoomReady(PREVIEW_TO_ROOM[id]);
    },
    setRoom(id: PreviewId) {
      const nextRoom = PREVIEW_TO_ROOM[id];
      if (nextRoom !== activeRoomId) {
        activeRoomId = nextRoom;
        timeSinceRender = 1;
        if (nextRoom === 'weddings-events' || nextRoom === 'brand-films') {
          void studioWorld.ensureRoomReady(nextRoom);
        }
      }
    },
    setPointer(nx: number, ny: number) {
      pointerX = nx;
      pointerY = ny;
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
      const minInterval = forceHighRate ? 0 : 1 / 30;
      if (!roomChanged && timeSinceRender < minInterval) return;

      timeSinceRender = 0;
      lastRenderedRoomId = activeRoomId;

      studioWorld.prepareRender('portal', activeRoomId);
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
      portalPipeline.render(studioWorld.scene, portalCamera, elapsed, portalTarget);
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
