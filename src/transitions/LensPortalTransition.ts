import * as THREE from 'three';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import type { CameraPose, ProjectedApertureMetrics } from './types';

export interface LensApertureRefs {
  lensHolder: THREE.Group;
  model: THREE.Object3D;
  opticalSeat?: THREE.Object3D;
  previewDisc: THREE.Mesh;
  localOpticalRadius: number;
}

const tempBox = new THREE.Box3();
const tempVecA = new THREE.Vector3();
const tempVecB = new THREE.Vector3();
const tempVecC = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();
const tempRight = new THREE.Vector3();
const tempUp = new THREE.Vector3();
const tempNormal = new THREE.Vector3();
const tempScale = new THREE.Vector3();
const tempProjected = new THREE.Vector3();

const RING_SAMPLES = 16;
const ringPoly: Array<{ x: number; y: number }> = Array.from({ length: RING_SAMPLES }, () => ({ x: 0, y: 0 }));

const VIEWPORT_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

export function captureCameraPose(camera: THREE.PerspectiveCamera): CameraPose {
  return {
    position: [camera.position.x, camera.position.y, camera.position.z],
    quaternion: [camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w],
    fov: camera.fov,
    aspect: camera.aspect,
  };
}

export function buildDestinationPose(
  roomId: StudioRoomId,
  aspect: number,
  narrow: boolean,
): { pose: CameraPose; fov: number; pull: number } {
  const { hub, rooms } = digitalSceneConfig;
  const cfg = rooms[roomId];
  const pull = narrow ? cfg.narrowPull : 0;
  const fov = narrow ? cfg.narrowFov : cfg.fov;

  const forwardX = Math.sin(cfg.yaw);
  const forwardZ = -Math.cos(cfg.yaw);

  const probe = new THREE.PerspectiveCamera(fov, aspect, digitalSceneConfig.camera.near, digitalSceneConfig.camera.far);
  probe.position.set(
    hub[0] + forwardX * pull,
    cfg.cameraY,
    hub[2] + forwardZ * pull,
  );
  probe.lookAt(
    hub[0] + forwardX * cfg.distance,
    cfg.targetY,
    hub[2] + forwardZ * cfg.distance,
  );
  probe.updateMatrixWorld(true);

  return {
    pose: captureCameraPose(probe),
    fov,
    pull,
  };
}

export function interpolateCameraPose(
  from: CameraPose,
  to: CameraPose,
  alpha: number,
  outCamera: THREE.PerspectiveCamera,
) {
  const t = Math.max(0, Math.min(1, alpha));
  tempVecA.set(...from.position);
  tempVecB.set(...to.position);
  outCamera.position.lerpVectors(tempVecA, tempVecB, t);

  const qFrom = new THREE.Quaternion(...from.quaternion);
  const qTo = new THREE.Quaternion(...to.quaternion);
  outCamera.quaternion.slerpQuaternions(qFrom, qTo, t);

  const nextFov = THREE.MathUtils.lerp(from.fov, to.fov, t);
  const nextAspect = THREE.MathUtils.lerp(from.aspect, to.aspect, t);
  if (Math.abs(outCamera.fov - nextFov) > 0.001 || Math.abs(outCamera.aspect - nextAspect) > 0.0005) {
    outCamera.fov = nextFov;
    outCamera.aspect = nextAspect;
    outCamera.updateProjectionMatrix();
  }
  outCamera.updateMatrixWorld(true);
}

export function measureApertureWorldGeometry(refs: LensApertureRefs) {
  refs.lensHolder.updateMatrixWorld(true);
  refs.previewDisc.getWorldPosition(tempVecA);
  refs.lensHolder.getWorldScale(tempScale);
  refs.lensHolder.getWorldQuaternion(tempQuat);

  tempNormal.set(0, 0, 1).applyQuaternion(tempQuat).normalize();

  // Verify clear aperture world radius directly against Glass_Seat_Trim bounds and preview disc.
  let seatWorldRadius = refs.localOpticalRadius * Math.min(tempScale.x, tempScale.y);
  if (refs.opticalSeat) {
    tempBox.setFromObject(refs.opticalSeat);
    tempBox.getSize(tempVecB);
    seatWorldRadius = Math.min(seatWorldRadius, Math.min(tempVecB.x, tempVecB.y) * 0.5);
  }

  tempBox.setFromObject(refs.model);
  const frontBezelWorldZ = tempBox.max.z;

  return {
    center: tempVecA.clone(),
    normal: tempNormal.clone(),
    worldRadius: Math.max(0.05, seatWorldRadius),
    frontBezelWorldZ,
  };
}

export function computeApproachStopZ(
  apertureCenterWorldZ: number,
  frontBezelWorldZ: number,
  apertureWorldRadius: number,
  fovDeg: number,
  aspect: number,
  nearPlane: number,
): number {
  const halfTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const cornerScale = Math.sqrt(aspect * aspect + 1);
  // Required distance along optical axis so clear circular bore encloses all 4 viewport corners with 6% safety margin.
  const requiredDistance = apertureWorldRadius / Math.max(0.001, 1.06 * halfTan * cornerScale);
  const targetZ = apertureCenterWorldZ + requiredDistance;
  // Never clip through front bezel or rear iris near plane.
  const minNonClippingZ = Math.max(frontBezelWorldZ + nearPlane + 0.08, apertureCenterWorldZ + nearPlane + 0.14);
  return Math.max(targetZ, minNonClippingZ);
}

export function computeApertureViewportCoverage(
  apertureCenter: THREE.Vector3,
  apertureNormal: THREE.Vector3,
  worldRadius: number,
  camera: THREE.PerspectiveCamera,
): ProjectedApertureMetrics {
  camera.updateMatrixWorld(true);

  tempProjected.copy(apertureCenter).project(camera);
  const cx = tempProjected.x;
  const cy = tempProjected.y;

  tempVecC.set(0, 1, 0);
  if (Math.abs(apertureNormal.dot(tempVecC)) > 0.95) {
    tempVecC.set(1, 0, 0);
  }
  tempRight.crossVectors(tempVecC, apertureNormal).normalize();
  tempUp.crossVectors(apertureNormal, tempRight).normalize();

  let minProjectedRadius = Infinity;
  let maxProjectedRadius = 0;
  let maxProjectedRadiusY = 0;

  for (let i = 0; i < RING_SAMPLES; i += 1) {
    const angle = (i / RING_SAMPLES) * Math.PI * 2;
    tempVecC
      .copy(apertureCenter)
      .addScaledVector(tempRight, Math.cos(angle) * worldRadius)
      .addScaledVector(tempUp, Math.sin(angle) * worldRadius);
    tempProjected.copy(tempVecC).project(camera);
    ringPoly[i].x = tempProjected.x;
    ringPoly[i].y = tempProjected.y;

    const r = Math.hypot(tempProjected.x - cx, tempProjected.y - cy);
    maxProjectedRadiusY = Math.max(maxProjectedRadiusY, Math.abs(tempProjected.y - cy));
    if (r < minProjectedRadius) minProjectedRadius = r;
    if (r > maxProjectedRadius) maxProjectedRadius = r;
  }

  let minCornerCoverage = Infinity;
  let allInside = true;

  for (const [cornerX, cornerY] of VIEWPORT_CORNERS) {
    // Ray from projected center toward viewport corner: find intersection with convex 16-gon.
    const dx = cornerX - cx;
    const dy = cornerY - cy;
    const cornerDist = Math.hypot(dx, dy);
    if (cornerDist < 1e-5) continue;

    let boundaryT = Infinity;
    for (let i = 0; i < RING_SAMPLES; i += 1) {
      const a = ringPoly[i];
      const b = ringPoly[(i + 1) % RING_SAMPLES];
      const sx = b.x - a.x;
      const sy = b.y - a.y;
      const denom = dx * sy - dy * sx;
      if (Math.abs(denom) < 1e-7) continue;
      const ax = a.x - cx;
      const ay = a.y - cy;
      const t = (ax * sy - ay * sx) / denom;
      const u = (ax * dy - ay * dx) / denom;
      if (t > 0 && u >= -0.02 && u <= 1.02) {
        if (t < boundaryT) boundaryT = t;
      }
    }

    if (!Number.isFinite(boundaryT)) {
      allInside = false;
      minCornerCoverage = 0;
    } else {
      // boundaryT >= 1.0 means corner lies inside the projected aperture ring.
      if (boundaryT < 1.0) allInside = false;
      if (boundaryT < minCornerCoverage) minCornerCoverage = boundaryT;
    }
  }

  if (!Number.isFinite(minCornerCoverage)) minCornerCoverage = 0;

  return {
    projectedCenterNdc: { x: cx, y: cy },
    projectedCenterUv: { x: cx * 0.5 + 0.5, y: cy * 0.5 + 0.5 },
    projectedRadiusUvY: Math.max(0.01, maxProjectedRadiusY * 0.5),
    apertureCoverage: minCornerCoverage,
    allCornersCovered: allInside,
    worldRadius,
    frontBezelWorldZ: apertureCenter.z,
    apertureCenterWorldZ: apertureCenter.z,
  };
}
