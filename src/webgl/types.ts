import type * as THREE from 'three';

export type StudioWebGLSceneId = 'home' | 'studio';

export interface StudioWebGLSceneRegistration {
  id: StudioWebGLSceneId;
  hostElement: HTMLElement;
  canvasClassName: string;
  dprCap(narrow: boolean): number;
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
}

export interface StudioWebGLController {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly reducedMotion: boolean;
  readonly elapsed: number;
  readonly frameIndex: number;
  registerScene(scene: StudioWebGLSceneRegistration): () => void;
  activateScene(id: StudioWebGLSceneId | null): void;
  beginHandover(targetId: StudioWebGLSceneId): void;
  resetFrameClock(): void;
  getLastFrameIntervalMs(): number;
  getLastFrameDurationMs(): number;
  getLastGpuFrameMs(): number | null;
  getCssDimensions(): { width: number; height: number; pixelRatio: number };
  renderImmediate(id?: StudioWebGLSceneId): void;
  requestResize(id?: StudioWebGLSceneId): void;
  getSharedRoomEnvironment(): THREE.WebGLRenderTarget;
  trackRenderTarget(target: THREE.WebGLRenderTarget): () => void;
  registerCleanup(cleanup: () => void): () => void;
  registerContextRestore(listener: (renderer: THREE.WebGLRenderer) => void): () => void;
  resetRendererState(): void;
  getStats(): StudioWebGLContextStats;
  dispose(): void;
}
