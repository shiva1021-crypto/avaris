import type * as THREE from 'three';
import type { StudioRoomId } from '../digitalScene/config';
import type { PreviewId } from '../homeLens/assets';

export type TransitionPhase =
  | 'IDLE'
  | 'PREPARING'
  | 'APPROACH'
  | 'CROSSOVER'
  | 'SETTLING'
  | 'DESTINATION';

export interface CameraPose {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  fov: number;
  aspect: number;
}

export interface ProjectedApertureMetrics {
  projectedCenterNdc: { x: number; y: number };
  projectedCenterUv: { x: number; y: number };
  apertureCoverage: number;
  allCornersCovered: boolean;
  worldRadius: number;
  frontBezelWorldZ: number;
  apertureCenterWorldZ: number;
}

export interface Phase4CompositeHookParams {
  progress: number;
  projectedLensCenter: { x: number; y: number };
  apertureCoverage: number;
  cameraVelocity: number;
  drawingBufferResolution: { width: number; height: number };
  destinationTexture: THREE.Texture | null;
  direction: 'forward' | 'reverse';
}

export interface TransitionDiagnosticsSnapshot {
  state: TransitionPhase;
  progress: number;
  elapsedTransitionTime: number;
  lockedPreviewId: PreviewId | null;
  lockedRoomId: StudioRoomId | null;
  lockedPath: string | null;
  portalCameraPose: CameraPose | null;
  destinationCameraPose: CameraPose | null;
  currentTransitionCameraPose: CameraPose | null;
  homeCameraFov: number;
  portalFov: number;
  projectionAlignment: number;
  colorBlend: number;
  apertureCoverage: number;
  projectedLensCenter: { x: number; y: number };
  activeTargetDimensions: { width: number; height: number } | null;
  renderTargetReallocations: number;
  worldUuid: string | null;
  globeUuid: string | null;
  canvasElement: HTMLCanvasElement;
  rendererCreationCount: number;
  lastFrameDurationMs: number;
  gpuFrameMs: number | null;
  adaptiveScale: number;
  lastPipelinePassCount: number;
  rendererInfo: {
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
  };
  routeCommitFrame: number | null;
  firstDestinationFrame: number | null;
}
