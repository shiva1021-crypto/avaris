import type { StudioRoomId } from '../digitalScene/config';
import type { OpticalPresetId, OpticalTransitionConfig } from '../transitions/opticalConfig';
import type { TransitionDiagnosticsSnapshot, TransitionLabDiagnostics } from '../transitions/types';
import type { StudioWebGLController } from '../webgl/types';
import { createStudioWorld } from './StudioWorld';
import type { StudioWorld, StudioWorldDiagnostics } from './types';

let activeWorld: StudioWorld | null = null;
let activeWebGL: StudioWebGLController | null = null;
let creationCount = 0;
let disposalCount = 0;
let currentPreviewRoom: StudioRoomId = 'marketing';
let lockedTransitionDestination: string | null = null;

declare global {
  interface Window {
    __MYBI_DEV__?: {
      getDiagnostics: () => StudioWorldDiagnostics | null;
      getWebGLStats: () => ReturnType<StudioWebGLController['getStats']> | null;
      getTransitionDiagnostics?: () => TransitionDiagnosticsSnapshot | null;
      getLabDiagnostics?: () => TransitionLabDiagnostics | null;
      scrubTransition?: (progress: number | null) => void;
      replayTransition?: () => void;
      setTransitionPaused?: (paused: boolean) => void;
      setTransitionPlaybackSpeed?: (speed: number) => void;
      setTransitionDuration?: (seconds: number) => void;
      getOpticalConfig?: () => OpticalTransitionConfig;
      setOpticalConfig?: (config: OpticalTransitionConfig) => void;
      applyOpticalPreset?: (presetId: OpticalPresetId) => void;
      cancelTransition?: () => void;
      startLabTransition?: (path?: string, paused?: boolean) => void;
    };
  }
}

function updateDevGlobals() {
  if (!import.meta.env.DEV) return;
  window.__MYBI_DEV__ = {
    ...window.__MYBI_DEV__,
    getDiagnostics: () => activeWorld?.getDiagnostics() ?? null,
    getWebGLStats: () => activeWebGL?.getStats() ?? null,
  };
}

export function acquireStudioWorld(
  webgl: StudioWebGLController,
  mobile: boolean,
): StudioWorld {
  if (activeWorld && activeWebGL === webgl) {
    return activeWorld;
  }

  if (activeWorld) {
    activeWorld.dispose();
    activeWorld = null;
    disposalCount += 1;
  }

  activeWebGL = webgl;
  creationCount += 1;

  const world = createStudioWorld(webgl, mobile, {
    getCreationCount: () => creationCount,
    getDisposalCount: () => disposalCount,
    getPreviewRoom: () => currentPreviewRoom,
    getLockedTransitionDestination: () => lockedTransitionDestination,
  });
  activeWorld = world;
  updateDevGlobals();

  webgl.registerCleanup(() => {
    if (activeWorld === world) {
      activeWorld = null;
      activeWebGL = null;
      disposalCount += 1;
      world.dispose();
      updateDevGlobals();
    }
  });

  return world;
}

export function getExistingStudioWorld(): StudioWorld | null {
  return activeWorld;
}

export function setDiagnosticPreviewRoom(roomId: StudioRoomId) {
  currentPreviewRoom = roomId;
  updateDevGlobals();
}

export function setDiagnosticLockedDestination(path: string | null) {
  lockedTransitionDestination = path;
  updateDevGlobals();
}
