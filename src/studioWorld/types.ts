import type * as THREE from 'three';
import type { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import type { DigitalMarketingRoomHandle } from '../digitalExperience/rooms/DigitalMarketingRoom';
import type { StudioRoomId } from '../digitalScene/config';
import type { AboutChairHandle } from '../digitalScene/aboutChair';
import type { BrandFilmsHandle } from '../digitalScene/brandFilms';
import type { GlobeHandle } from '../digitalScene/globe';
import type { WeddingsEventsHandle } from '../digitalScene/weddingsEvents';
import type { WorkCubeHandle } from '../digitalScene/workCube';

export type StudioWorldRenderMode = 'portal' | 'destination';

export interface StudioWorldDiagnostics {
  rendererCreationCount: number;
  rendererDisposalCount: number;
  canvasElement: HTMLCanvasElement;
  studioWorldCreationCount: number;
  studioWorldDisposalCount: number;
  sharedSceneUuid: string;
  globeUuid: string | null;
  loadedRooms: StudioRoomId[];
  loadedRoomCount: number;
  currentPreviewRoom: StudioRoomId;
  lockedTransitionDestination: string | null;
  sharedAnimationElapsed: number;
  worldUpdatesThisFrame: number;
  worldUpdateCountTotal: number;
  portalRenderCount: number;
  destinationRenderCount: number;
}

export interface StudioWorld {
  readonly scene: THREE.Scene;
  readonly room: DigitalMarketingRoomHandle;
  readonly workCube: WorkCubeHandle;
  readonly mobile: boolean;
  readonly createdAt: number;
  getGlobe(): GlobeHandle | undefined;
  getAboutChair(): AboutChairHandle | undefined;
  getBrandFilms(): BrandFilmsHandle | undefined;
  getWeddingsEvents(): WeddingsEventsHandle | undefined;
  hasRoomReady(roomId: StudioRoomId): boolean;
  getLoadedRooms(): StudioRoomId[];
  ensureRoomReady(roomId: StudioRoomId): Promise<void>;
  scheduleWarmup(): void;
  setMotionEnabled(enabled: boolean): void;
  setPointerTarget(x: number): void;
  step(frameIndex: number, delta: number, elapsed: number, reducedMotion: boolean): void;
  refreshRenderState(elapsed: number): void;
  prepareRender(mode: StudioWorldRenderMode, roomId?: StudioRoomId, reflectionStrength?: number): void;
  acquirePipeline(): RenderPipeline;
  warmShadersForCamera(camera: THREE.PerspectiveCamera): Promise<void>;
  getCleanForegroundRoots(): THREE.Object3D[];
  onForegroundLoaded(listener: (root: THREE.Object3D) => void): () => void;
  recordPortalRender(): void;
  recordDestinationRender(): void;
  getDiagnostics(): StudioWorldDiagnostics;
  dispose(): void;
}
