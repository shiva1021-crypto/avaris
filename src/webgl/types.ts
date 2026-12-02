import type * as THREE from 'three';
import type { DevicePerformanceProfile } from '../performance/deviceProfile';

export type StudioWebGLSceneId = 'home' | 'studio';

export interface StudioWebGLSceneRegistration {
  id: StudioWebGLSceneId;
  hostElement: HTMLElement;
  canvasClassName: string;
  dprCap(narrow: boolean): number;
  canAdaptQuality?(): boolean;
  resize(width: number, height: number, pixelRatio: number): void;
  update(delta: number, elapsed: number, reducedMotion: boolean): void;
  render(renderer: THREE.WebGLRenderer, elapsed: number): void;
  onVisibilityChange?(hidden: boolean): void;
  onMotionChange?(reducedMotion: boolean): void;
  onContextRestored?(renderer: THREE.WebGLRenderer): void;
  dispose(sharedRendererStillAlive: boolean): void;
}

export interface StudioWebGLContextStats {
  rendererCreations: number;
  rendererDisposals: number;
  contextLosses: number;
  contextRestores: number;
  activeSceneId: StudioWebGLSceneId | null;
  registeredScenes: StudioWebGLSceneId[];
  trackedRenderTargets: number;
  geometries: number;
  textures: number;
  estimatedRenderTargetBytes: number;
}

export interface StudioWebGLController {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly reducedMotion: boolean;
  readonly elapsed: number;
  readonly frameIndex: number;
  readonly quality: DevicePerformanceProfile;
  readonly conserveData: boolean;
  setTransitionActive(active: boolean): void;
  registerScene(scene: StudioWebGLSceneRegistration): () => void;
  activateScene(id: StudioWebGLSceneId | null): void;
  beginHandover(targetId: StudioWebGLSceneId): void;
  resetFrameClock(): void;
  getLastFrameIntervalMs(): number;
  getLastFrameDurationMs(): number;
  getLastGpuFrameMs(): number | null;
  getStudioHeroOverlay(): { height: number; seam: number; reducedMotion: boolean };
  getCssDimensions(): { width: number; height: number; pixelRatio: number };
  renderImmediate(id?: StudioWebGLSceneId): void;
  requestResize(id?: StudioWebGLSceneId): void;
  prepareSharedRoomEnvironment(): Promise<void> | undefined;
  getSharedRoomEnvironment(): THREE.Texture;
  trackRenderTarget(target: THREE.WebGLRenderTarget): () => void;
  registerCleanup(cleanup: () => void): () => void;
  registerContextRestore(listener: (renderer: THREE.WebGLRenderer) => void): () => void;
  resetRendererState(): void;
  getStats(): StudioWebGLContextStats;
  dispose(): void;
}
