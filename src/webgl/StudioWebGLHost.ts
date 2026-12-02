import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createGraphicsQuality } from '../performance/deviceProfile';
import { perfMark, perfMeasure } from '../transitions/perfMarks';
import type {
  StudioWebGLContextStats,
  StudioWebGLController,
  StudioWebGLSceneId,
  StudioWebGLSceneRegistration,
} from './types';

export function createStudioWebGLHost(parkElement: HTMLElement): StudioWebGLController {
  const quality = createGraphicsQuality();
  const mobileMedia = matchMedia('(max-width: 767px), (pointer: coarse)');
  const motionMedia = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionMedia.matches;
  let disposed = false;
  let contextLost = false;

  const seamMeasure = document.createElement('div');
  seamMeasure.style.cssText = 'position:absolute;width:0;height:clamp(240px,40vh,380px);visibility:hidden;pointer-events:none';
  parkElement.appendChild(seamMeasure);
  const canvas = document.createElement('canvas');
  canvas.dataset.engine = 'three.js r182 · MYBI persistent';
  canvas.setAttribute('aria-hidden', 'true');
  parkElement.dataset.parked = 'true';
  parkElement.appendChild(canvas);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: quality.profile.tier !== 'low',
      powerPreference: 'default',
      preserveDrawingBuffer: false,
    });
  } catch (error) {
    canvas.remove();
    seamMeasure.remove();
    throw error;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.autoClear = true;

  let rendererCreations = 1;
  let rendererDisposals = 0;
  let contextLosses = 0;
  let contextRestores = 0;

  let sharedRoomEnv: THREE.WebGLRenderTarget | null = null;
  let bakedRoomEnv: THREE.DataTexture | null = null;
  let roomEnvironmentLoad: Promise<void> | null = null;
  let roomEnvironmentPrepared = false;
  const environmentAbort = new AbortController();
  const trackedRenderTargets = new Set<THREE.WebGLRenderTarget>();
  const cleanupCallbacks = new Set<() => void>();
  const contextRestoreListeners = new Set<(renderer: THREE.WebGLRenderer) => void>();
  const scenes = new Map<StudioWebGLSceneId, StudioWebGLSceneRegistration>();
  let activeSceneId: StudioWebGLSceneId | null = null;
  let offscreen = false;
  let transitionActive = false;
  let resizePending = false;
  let handoverTargetId: StudioWebGLSceneId | null = null;

  let animationFrame = 0;
  let lastFrameTime = performance.now();
  let elapsed = 0;
  let frameIndex = 0;
  let cssWidth = 1;
  let cssHeight = 1;
  let studioOverlay = { height: 1, seam: 240, reducedMotion };
  let lastPixelRatio = 1;

  // Optional EXT_disjoint_timer_query_webgl2 passive GPU timing (non-blocking, polls completed queries).
  interface ExtDisjointTimerQueryWebGL2 {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  }
  const glContext = renderer.getContext() as WebGL2RenderingContext;
  const timerExt =
    typeof WebGL2RenderingContext !== 'undefined' && glContext instanceof WebGL2RenderingContext
      ? (glContext.getExtension('EXT_disjoint_timer_query_webgl2') as ExtDisjointTimerQueryWebGL2 | null)
      : null;
  const pendingGpuQueries: WebGLQuery[] = [];
  let activeGpuQuery: WebGLQuery | null = null;
  let lastGpuFrameMs: number | null = null;
  let lastFrameIntervalMs = 0;
  let lastFrameDurationMs = 0;

  function pollCompletedGpuQueries() {
    if (!timerExt || pendingGpuQueries.length === 0) return;
    const disjoint = glContext.getParameter(timerExt.GPU_DISJOINT_EXT);
    while (pendingGpuQueries.length > 0) {
      const q = pendingGpuQueries[0];
      const available = glContext.getQueryParameter(q, glContext.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      pendingGpuQueries.shift();
      if (!disjoint) {
        const ns = glContext.getQueryParameter(q, glContext.QUERY_RESULT) as number;
        lastGpuFrameMs = Number((ns / 1_000_000).toFixed(2));
      }
      glContext.deleteQuery(q);
    }
  }

  const intersectionObserver = new IntersectionObserver(entries => {
    const activeHost = activeSceneId ? scenes.get(activeSceneId)?.hostElement : undefined;
    const entry = entries.find(candidate => candidate.target === activeHost);
    if (!entry) return;
    offscreen = !entry.isIntersecting;
    updateLoopVisibility();
  });
  const resizeObserver = new ResizeObserver(() => {
    resizeActiveScene();
  });
  resizeObserver.observe(parkElement);

  function updateCanvasTelemetry() {
    canvas.dataset.rendererCreations = String(rendererCreations);
    canvas.dataset.rendererDisposals = String(rendererDisposals);
    canvas.dataset.activeScene = activeSceneId ?? 'parked';
    canvas.dataset.quality = quality.profile.tier;
  }
  updateCanvasTelemetry();

  function stopLoop() {
    if (!animationFrame) return;
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }

  function scheduleNextFrame() {
    if (disposed || contextLost || reducedMotion || document.hidden || offscreen || animationFrame || !activeSceneId) {
      return;
    }
    animationFrame = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (disposed || contextLost || reducedMotion || document.hidden || offscreen || animationFrame || !activeSceneId) {
      return;
    }
    lastFrameTime = performance.now();
    scheduleNextFrame();
  }

  function resetRendererState() {
    if (disposed || contextLost) return;
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssWidth, cssHeight);
    renderer.autoClear = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }

  function prepareSharedRoomEnvironment(): Promise<void> | undefined {
    if (roomEnvironmentPrepared) return;
    if (!roomEnvironmentLoad) {
      roomEnvironmentLoad = (async () => {
        if (typeof DecompressionStream === 'undefined') return;
        perfMark('mybi:pmrem-load-start');
        const response = await fetch('/assets/studio-room-environment.pmrem', { signal: environmentAbort.signal });
        if (!response.ok || !response.body) return;
        const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
        const buffer = await new Response(stream).arrayBuffer();
        const width = 768;
        const height = 1024;
        if (disposed || buffer.byteLength !== width * height * 8) return;
        bakedRoomEnv = new THREE.DataTexture(new Uint16Array(buffer), width, height, THREE.RGBAFormat, THREE.HalfFloatType);
        bakedRoomEnv.mapping = THREE.CubeUVReflectionMapping;
        bakedRoomEnv.colorSpace = THREE.LinearSRGBColorSpace;
        bakedRoomEnv.minFilter = THREE.LinearFilter;
        bakedRoomEnv.magFilter = THREE.LinearFilter;
        bakedRoomEnv.needsUpdate = true;
        perfMeasure('mybi:pmrem-load', 'mybi:pmrem-load-start');
      })().catch(() => {
        // Older browsers and failed requests use the same environment generated locally.
      }).finally(() => { roomEnvironmentPrepared = true; });
    }
    return roomEnvironmentLoad;
  }

  function getSharedRoomEnvironment(): THREE.Texture {
    if (bakedRoomEnv) return bakedRoomEnv;
    if (!sharedRoomEnv) {
      perfMark('mybi:pmrem-start');
      const roomEnv = new RoomEnvironment();
      const pmrem = new THREE.PMREMGenerator(renderer);
      sharedRoomEnv = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      pmrem.dispose();
      perfMark('mybi:pmrem-end');
      perfMeasure('mybi:pmrem', 'mybi:pmrem-start', 'mybi:pmrem-end');
    }
    return sharedRoomEnv.texture;
  }

  function resizeActiveScene(renderWhenStopped = true) {
    if (disposed || !activeSceneId) return;
    const activeScene = scenes.get(activeSceneId);
    if (!activeScene) return;

    const bounds = parkElement.getBoundingClientRect();
    const width = Math.max(1, Math.round(bounds.width || window.innerWidth));
    const height = Math.max(1, Math.round(bounds.height || window.innerHeight));
    const narrow = width < 768 || mobileMedia.matches;
    const pixelRatio = Math.min(
      window.devicePixelRatio || 1, activeScene.dprCap(narrow),
      Math.sqrt(quality.profile.maxPixels / (width * height)),
    );
    if (transitionActive && (width !== cssWidth || height !== cssHeight || pixelRatio !== lastPixelRatio)) {
      resizePending = true;
      return;
    }
    const sizeChanged = width !== cssWidth || height !== cssHeight || pixelRatio !== lastPixelRatio;
    cssWidth = width;
    cssHeight = height;
    studioOverlay = { height, seam: seamMeasure.getBoundingClientRect().height || 240, reducedMotion };
    lastPixelRatio = pixelRatio;

    if (!contextLost && sizeChanged) {
      resetRendererState();
      renderer.setDrawingBufferSize(width, height, pixelRatio);
    }

    activeScene.resize(width, height, pixelRatio);

    if (renderWhenStopped && !contextLost && !document.hidden && !offscreen && (reducedMotion || !animationFrame)) {
      renderFrame(0, false);
    }
  }

  function renderFrame(delta: number, advanceUpdate: boolean) {
    if (disposed || contextLost || document.hidden || offscreen || !activeSceneId) return;
    const frameStart = performance.now();
    const activeScene = scenes.get(activeSceneId);
    if (!activeScene) return;

    if (advanceUpdate && frameIndex % 8 === 0) pollCompletedGpuQueries();
    if (timerExt && advanceUpdate && frameIndex % 8 === 0 && pendingGpuQueries.length < 4) {
      const q = glContext.createQuery();
      if (q) {
        glContext.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
        activeGpuQuery = q;
      }
    }

    try {
      if (advanceUpdate) activeScene.update(delta, elapsed, reducedMotion);
      if (activeSceneId !== activeScene.id) return;
      resetRendererState();
      activeScene.render(renderer, elapsed);
    } finally {
      if (timerExt && activeGpuQuery) {
        glContext.endQuery(timerExt.TIME_ELAPSED_EXT);
        pendingGpuQueries.push(activeGpuQuery);
        activeGpuQuery = null;
      }
    }
    lastFrameDurationMs = performance.now() - frameStart;
  }

  function tick(now: number) {
    animationFrame = 0;
    if (disposed || contextLost || reducedMotion || document.hidden || offscreen || !activeSceneId) return;

    lastFrameIntervalMs = Math.max(0, now - lastFrameTime);
    const delta = Math.min(lastFrameIntervalMs / 1000, 0.05);
    lastFrameTime = now;
    elapsed += delta;
    frameIndex += 1;

    renderFrame(delta, true);
    const canAdapt = !transitionActive && scenes.get(activeSceneId ?? 'home')?.canAdaptQuality?.() !== false;
    if (!canAdapt) quality.reset();
    if (canAdapt && quality.sample(lastFrameIntervalMs, lastFrameDurationMs, lastGpuFrameMs, now)) {
      updateCanvasTelemetry();
      lastGpuFrameMs = null;
      resizeActiveScene(false);
    } else if (!transitionActive && resizePending) {
      resizePending = false;
      resizeActiveScene(false);
    }
    scheduleNextFrame();
  }

  function mountCanvasToScene(scene: StudioWebGLSceneRegistration | null) {
    // Keep <canvas> permanently mounted inside the persistent root stage so
    // route switches and optical crossover never reparent the DOM element.
    if (canvas.parentElement !== parkElement) {
      parkElement.appendChild(canvas);
    }
    if (!scene) {
      parkElement.dataset.parked = 'true';
      canvas.removeAttribute('style');
      canvas.className = '';
      return;
    }

    parkElement.dataset.parked = 'false';
    canvas.removeAttribute('style');
    canvas.className = scene.canvasClassName;
  }

  function activateScene(id: StudioWebGLSceneId | null) {
    if (disposed) return;
    if (id !== null && !scenes.has(id)) return;

    if (id !== null && handoverTargetId === id) {
      handoverTargetId = null;
    } else if (id === null) {
      handoverTargetId = null;
    }
    if (activeSceneId === id) return;
    activeSceneId = id;
    intersectionObserver.disconnect();
    offscreen = false;
    quality.reset();
    updateCanvasTelemetry();

    if (!activeSceneId) {
      stopLoop();
      mountCanvasToScene(null);
      return;
    }

    const activeScene = scenes.get(activeSceneId)!;
    mountCanvasToScene(activeScene);
    intersectionObserver.observe(activeScene.hostElement);
    resizeActiveScene(false);
    renderFrame(0, false);
    startLoop();
  }

  function beginHandover(targetId: StudioWebGLSceneId) {
    if (disposed) return;
    handoverTargetId = targetId;
  }

  function resetFrameClock() {
    lastFrameTime = performance.now();
    lastFrameIntervalMs = 0;
  }

  function registerScene(scene: StudioWebGLSceneRegistration): () => void {
    if (disposed) {
      scene.dispose(false);
      return () => {};
    }

    const previous = scenes.get(scene.id);
    if (previous && previous !== scene) {
      if (activeSceneId === scene.id) {
        activeSceneId = null;
        mountCanvasToScene(null);
      }
      previous.dispose(true);
      scenes.delete(scene.id);
    }

    scenes.set(scene.id, scene);
    if (activeSceneId === scene.id) {
      mountCanvasToScene(scene);
      resizeActiveScene();
    }

    return () => {
      const current = scenes.get(scene.id);
      if (current !== scene) return;
      scenes.delete(scene.id);
      if (activeSceneId === scene.id) {
        activeSceneId = null;
        intersectionObserver.disconnect();
        updateCanvasTelemetry();
        stopLoop();
        // Keep the rendered destination frame visible on-screen during route handover
        // instead of parking/hiding <canvas> into a black flash gap.
        if (!handoverTargetId || handoverTargetId === scene.id) {
          mountCanvasToScene(null);
        }
      }
      scene.dispose(!disposed);
    };
  }

  function renderImmediate(id?: StudioWebGLSceneId) {
    if (disposed || contextLost) return;
    const targetId = id ?? activeSceneId;
    if (!targetId || targetId !== activeSceneId) return;
    renderFrame(0, false);
  }

  function requestResize(id?: StudioWebGLSceneId) {
    if (disposed) return;
    if (id && id !== activeSceneId) return;
    resizeActiveScene();
  }

  function trackRenderTarget(target: THREE.WebGLRenderTarget): () => void {
    trackedRenderTargets.add(target);
    return () => {
      trackedRenderTargets.delete(target);
    };
  }

  function registerCleanup(cleanup: () => void): () => void {
    cleanupCallbacks.add(cleanup);
    return () => {
      cleanupCallbacks.delete(cleanup);
    };
  }

  function registerContextRestore(listener: (renderer: THREE.WebGLRenderer) => void): () => void {
    contextRestoreListeners.add(listener);
    return () => {
      contextRestoreListeners.delete(listener);
    };
  }

  function updateLoopVisibility() {
    if (document.hidden || offscreen) stopLoop();
    else if (reducedMotion) renderFrame(0, false);
    else startLoop();
  }

  function onVisibilityChange() {
    if (disposed) return;
    const activeScene = activeSceneId ? scenes.get(activeSceneId) : undefined;
    activeScene?.onVisibilityChange?.(document.hidden);

    quality.reset();
    updateLoopVisibility();
  }

  function onMotionChange() {
    if (disposed) return;
    reducedMotion = motionMedia.matches;
    studioOverlay.reducedMotion = reducedMotion;
    const activeScene = activeSceneId ? scenes.get(activeSceneId) : undefined;
    activeScene?.onMotionChange?.(reducedMotion);

    if (reducedMotion) {
      stopLoop();
      renderFrame(0, false);
    } else {
      startLoop();
    }
  }

  function onContextLost(event: Event) {
    event.preventDefault();
    contextLost = true;
    contextLosses += 1;
    stopLoop();
    pendingGpuQueries.length = 0;
    activeGpuQuery = null;
    sharedRoomEnv?.dispose();
    sharedRoomEnv = null;
  }

  function onContextRestored() {
    if (disposed) return;
    contextLost = false;
    contextRestores += 1;
    if (bakedRoomEnv) bakedRoomEnv.needsUpdate = true;
    resetRendererState();
    contextRestoreListeners.forEach(listener => listener(renderer));
    const activeScene = activeSceneId ? scenes.get(activeSceneId) : undefined;
    activeScene?.onContextRestored?.(renderer);
    resizeActiveScene();
    startLoop();
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  motionMedia.addEventListener('change', onMotionChange);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  function getStats(): StudioWebGLContextStats {
    return {
      rendererCreations,
      rendererDisposals,
      contextLosses,
      contextRestores,
      activeSceneId,
      registeredScenes: Array.from(scenes.keys()),
      trackedRenderTargets: trackedRenderTargets.size,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      estimatedRenderTargetBytes: Array.from(trackedRenderTargets).reduce((sum, target) => {
        const colorBytes = target.texture.type === THREE.HalfFloatType ? 8 : 4;
        return sum + target.width * target.height * (colorBytes + (target.depthBuffer ? 4 : 0));
      }, 0),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    environmentAbort.abort();
    bakedRoomEnv?.dispose();
    bakedRoomEnv = null;
    activeSceneId = null;
    stopLoop();
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    for (const query of pendingGpuQueries) glContext.deleteQuery(query);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    motionMedia.removeEventListener('change', onMotionChange);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);

    scenes.forEach(scene => {
      try {
        scene.dispose(false);
      } catch {
        // Ignore cleanup errors during host shutdown.
      }
    });
    scenes.clear();

    cleanupCallbacks.forEach(cleanup => {
      try {
        cleanup();
      } catch {
        // Ignore cleanup errors during host shutdown.
      }
    });
    cleanupCallbacks.clear();
    contextRestoreListeners.clear();

    trackedRenderTargets.forEach(target => target.dispose());
    trackedRenderTargets.clear();

    sharedRoomEnv?.dispose();
    sharedRoomEnv = null;

    rendererDisposals += 1;
    updateCanvasTelemetry();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
    seamMeasure.remove();
  }

  return {
    canvas,
    renderer,
    get reducedMotion() {
      return reducedMotion;
    },
    get elapsed() {
      return elapsed;
    },
    get frameIndex() {
      return frameIndex;
    },
    get quality() { return quality.profile; },
    get conserveData() { return quality.conserveData; },
    setTransitionActive(active) {
      if (transitionActive === active) return;
      transitionActive = active;
      quality.reset();
    },
    registerScene,
    activateScene,
    beginHandover,
    resetFrameClock,
    getLastFrameIntervalMs: () => lastFrameIntervalMs,
    getLastFrameDurationMs: () => lastFrameDurationMs,
    getLastGpuFrameMs: () => lastGpuFrameMs,
    getStudioHeroOverlay: () => studioOverlay,
    getCssDimensions: () => ({ width: cssWidth, height: cssHeight, pixelRatio: lastPixelRatio }),
    renderImmediate,
    requestResize,
    prepareSharedRoomEnvironment,
    getSharedRoomEnvironment,
    trackRenderTarget,
    registerCleanup,
    registerContextRestore,
    resetRendererState,
    getStats,
    dispose,
  };
}
