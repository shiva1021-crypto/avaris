import * as THREE from 'three';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';

export interface DestinationCameraState {
  yaw: number;
  cameraY: number;
  targetY: number;
  distance: number;
  narrowPull: number;
  fov: number;
  narrowFov: number;
}

export function applyPortalPreviewCamera(
  camera: THREE.PerspectiveCamera,
  roomId: StudioRoomId,
  elapsed: number,
  pointerX: number,
  pointerY: number,
  mobile: boolean,
  lookAtTarget: THREE.Vector3,
) {
  const { hub } = digitalSceneConfig;
  const cfg = digitalSceneConfig.rooms[roomId];

  // Subtle breathing parallax around the true destination hero framing so scale & horizon match.
  const orbitYaw = Math.sin(elapsed * 0.42) * 0.14 + pointerX * 0.18;
  const forwardX = Math.sin(cfg.yaw + orbitYaw);
  const forwardZ = -Math.cos(cfg.yaw + orbitYaw);
  const rightX = Math.cos(cfg.yaw + orbitYaw);
  const rightZ = Math.sin(cfg.yaw + orbitYaw);

  const lateralArc = Math.sin(elapsed * 0.42) * 0.34 + pointerX * 0.30;
  const camY = cfg.cameraY + 0.04 + Math.sin(elapsed * 0.31) * 0.05 - pointerY * 0.12;
  const targetY = cfg.targetY + pointerY * 0.10;

  camera.position.set(
    hub[0] + rightX * lateralArc - forwardX * 0.14,
    camY,
    hub[2] + rightZ * lateralArc - forwardZ * 0.14,
  );
  lookAtTarget.set(
    hub[0] + Math.sin(cfg.yaw) * cfg.distance + rightX * (Math.sin(elapsed * 0.38) * 0.14),
    targetY,
    hub[2] - Math.cos(cfg.yaw) * cfg.distance + rightZ * (Math.sin(elapsed * 0.38) * 0.14),
  );
  camera.lookAt(lookAtTarget);

  const targetFov = mobile ? 50 : 44;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov = targetFov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld(true);
}

export function applyDestinationStudioCamera(
  camera: THREE.PerspectiveCamera,
  state: DestinationCameraState,
  pointerX: number,
  pointerY: number,
  narrow: boolean,
  finePointer: boolean,
  reducedMotion: boolean,
  lookAtTarget: THREE.Vector3,
) {
  const { hub } = digitalSceneConfig;
  const forwardX = Math.sin(state.yaw);
  const forwardZ = -Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw);
  const rightZ = Math.sin(state.yaw);
  const pull = narrow ? state.narrowPull : 0;
  const fov = narrow ? state.narrowFov : state.fov;
  const px = finePointer && !reducedMotion ? pointerX : 0;
  const py = finePointer && !reducedMotion ? pointerY : 0;

  camera.position.set(
    hub[0] + forwardX * pull + rightX * px,
    state.cameraY + py,
    hub[2] + forwardZ * pull + rightZ * px,
  );
  lookAtTarget.set(
    hub[0] + forwardX * state.distance,
    state.targetY + py * 0.25,
    hub[2] + forwardZ * state.distance,
  );
  camera.lookAt(lookAtTarget);
  if (Math.abs(camera.fov - fov) > 0.001) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld(true);
}
