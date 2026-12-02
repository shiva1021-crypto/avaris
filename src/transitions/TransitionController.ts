import * as THREE from 'three';
import type { RenderPipeline } from '../digitalExperience/core/RenderPipeline';
import { digitalSceneConfig, type StudioRoomId } from '../digitalScene/config';
import type { PreviewId } from '../homeLens/assets';
import type { StudioWorld } from '../studioWorld/types';
import type { StudioWebGLController } from '../webgl/types';
import { perfMark, perfMeasure } from './perfMarks';
import {
  buildDestinationPose,
  captureCameraPose,
  computeApertureViewportCoverage,
  computeApproachStopZ,
  interpolateCameraPose,
  measureApertureWorldGeometry,
  type LensApertureRefs,
} from './LensPortalTransition';
import type { Phase4CompositeHook } from './shaders/portalComposite';
import {
  type OpticalPresetId,
  type OpticalTransitionConfig,
} from './opticalConfig';
import { OpticalPhase4Runtime, type Phase4ExtendedHookParams } from './opticalRuntime';
import type {
  CameraPose,
  Phase4CompositeHookParams,
  ProjectedApertureMetrics,
  TransitionDiagnosticsSnapshot,
  TransitionLabDiagnostics,
  TransitionPhase,
} from './types';

export interface TransitionStartRequest {
  previewId: PreviewId;
  roomId: StudioRoomId;
  targetPath: string;
  portalCamera: THREE.PerspectiveCamera;
  homeCamera: THREE.PerspectiveCamera;
  prepareRoute: () => Promise<void>;
  onCameraMovementStart?: () => void;
  onCommitRoute: (targetPath: string) => void;
  onFailed?: () => void;
}

export interface ReverseTransitionStartRequest {
  previewId: PreviewId;
  roomId: StudioRoomId;
  portalCamera: THREE.PerspectiveCamera;
  homeCamera: THREE.PerspectiveCamera;
  destinationCamera?: THREE.PerspectiveCamera | null;
  onComplete?: () => void;
}

export interface ClaimedTransitionHandoff {
  pipeline: RenderPipeline;
  roomId: StudioRoomId;
  camera: THREE.PerspectiveCamera;
  remainingSeconds: number;
  currentProgress: number;
}

export interface TransitionFrameOutput {
  phase: TransitionPhase;
  progress: number;
  u: number;
  lensAlignAlpha: number;
  irisOpenAlpha: number;
  cameraPushAlpha: number;
  stopZ: number;
  detailZoom: number;
  projectionAlignment: number;
  colorBlend: number;
  portalRenderNeeded: boolean;
  crossoverScreenRenderOnly: boolean;
  transitionCamera: THREE.PerspectiveCamera;
  destinationTexture: THREE.Texture | null;
  drawingBufferWidth: number;
  drawingBufferHeight: number;
  metrics: ProjectedApertureMetrics | null;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(0.0001, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class TransitionController {
  private readonly webgl: StudioWebGLController;
  private readonly studioWorld: StudioWorld;
  private readonly mobile: boolean;

  private state: TransitionPhase = 'IDLE';
  private durationSeconds = 1.65;
  private playbackSpeed = 1;
  private paused = false;
  private transitionElapsed = 0;
  private progress = 0;
  private scrubProgress: number | null = null;
  private lastElapsedTime = 0;
  private approachFrameCount = 0;
  private recordedFirstCameraMove = false;
  private recordedFirstVisibleCameraMove = false;
  private readonly opticalRuntime = new OpticalPhase4Runtime();

  private lockedPreviewId: PreviewId | null = null;
  private lockedRoomId: StudioRoomId | null = null;
  private lockedPath: string | null = null;

  private homeStartPose: CameraPose | null = null;
  private portalStartPose: CameraPose | null = null;
  private destinationTargetPose: CameraPose | null = null;
  private currentTransitionPose: CameraPose | null = null;
  private homeCameraFov = 40;

  private readonly transitionCamera = new THREE.PerspectiveCamera(
    42,
    1,
    digitalSceneConfig.camera.near,
    digitalSceneConfig.camera.far,
  );

  private pipeline: RenderPipeline | null = null;
  private claimedPipelineRef: RenderPipeline | null = null;
  private destinationTarget: THREE.WebGLRenderTarget | null = null;

  private drawingBufferWidth = 1;
  private drawingBufferHeight = 1;
  private cssWidth = 1;
  private cssHeight = 1;
  private pixelRatio = 1;
  private renderTargetReallocations = 0;

  private lastFrameDurationMs = 0;
  private routeCommitFrame: number | null = null;
  private firstDestinationFrame: number | null = null;
  private lastCameraVelocity = 0;
  private readonly homeRestOrientation = new THREE.Quaternion();
  private readonly priorReversePosition = new THREE.Vector3();
  private readonly priorReverseOrientation = new THREE.Quaternion();
  private lastMetrics: ProjectedApertureMetrics | null = null;
  private lastProjectionAlignment = 0;
  private lastColorBlend = 0;

  private onCommitRoute: ((path: string) => void) | null = null;
  private onCameraMovementStart: (() => void) | null = null;
  private routeCommitted = false;
  private handoffClaimed = false;
  private disposed = false;
  private activeSessionToken = 0;
  private direction: 'forward' | 'reverse' = 'forward';
  private reverseReachedStart = false;
  private onReverseComplete: (() => void) | null = null;

  private readonly phase4Hooks = new Set<Phase4CompositeHook>();
  private replayCallback: (() => void) | null = null;
  private fullFramePrewarmHandler: ((width: number, height: number) => void) | null = null;
  private transitionPrewarmPromise: Promise<void> | null = null;
  private transitionPrewarmRoomId: StudioRoomId | null = null;

  constructor(webgl: StudioWebGLController, studioWorld: StudioWorld, mobile: boolean) {
    this.webgl = webgl;
    this.studioWorld = studioWorld;
    this.mobile = mobile;
    this.syncDrawingBufferSize();
    this.registerPhase4Hook(params => {
      this.opticalRuntime.evaluate(params as Phase4ExtendedHookParams);
    });
  }

  setFullFramePrewarmHandler(handler: ((width: number, height: number) => void) | null) {
    this.fullFramePrewarmHandler = handler;
  }

  private prewarmFullFrameIfSelected() {
    if (!this.fullFramePrewarmHandler) return;
    const cfg = this.opticalRuntime.getConfig();
    const anyEnabled =
      cfg.masterIntensity > 0 &&
      cfg.quality !== 'bypass' &&
      (cfg.liquidGlass.enabled ||
        cfg.spatialCompression.enabled ||
        cfg.gravitationalWave.enabled ||
        cfg.prismaticDispersion.enabled ||
        cfg.anamorphicWarp.enabled ||
        cfg.stevenReference.enabled);
    if (!anyEnabled || cfg.scope !== 'full-frame') return;
    this.fullFramePrewarmHandler(
      Math.max(1, this.drawingBufferWidth),
      Math.max(1, this.drawingBufferHeight),
    );
  }

  prewarmTransitionResources(roomId: StudioRoomId): Promise<void> {
    if (this.transitionPrewarmPromise) {
      return this.transitionPrewarmRoomId === roomId
        ? this.transitionPrewarmPromise
        : this.transitionPrewarmPromise.then(() => this.prewarmTransitionResources(roomId));
    }

    const prewarm = (async () => {
      const idlePrewarm = this.state === 'IDLE' || this.state === 'DESTINATION';
      if (idlePrewarm) perfMark('mybi:transition-idle-prewarm-start');
      this.syncDrawingBufferSize();
      this.ensureDestinationTargetAndPipeline();
      const aspect = this.cssWidth / Math.max(1, this.cssHeight);
      const narrow = this.cssWidth < 768 || this.mobile;
      const destination = buildDestinationPose(roomId, aspect, narrow);
      const warmCamera = this.transitionCamera.clone();
      interpolateCameraPose(destination.pose, destination.pose, 1, warmCamera);
      await this.studioWorld.ensureRoomReady(roomId);
      await this.studioWorld.warmShadersForCamera(warmCamera, roomId);
      this.prewarmFullFrameIfSelected();
      if (idlePrewarm) {
        perfMark('mybi:transition-idle-prewarm-end');
        perfMeasure(
          'mybi:transition-idle-prewarm',
          'mybi:transition-idle-prewarm-start',
          'mybi:transition-idle-prewarm-end',
        );
      }
    })();

    this.transitionPrewarmPromise = prewarm;
    this.transitionPrewarmRoomId = roomId;
    void prewarm.finally(() => {
      if (this.transitionPrewarmPromise === prewarm) {
        this.transitionPrewarmPromise = null;
        this.transitionPrewarmRoomId = null;
      }
    }).catch(() => {
      // The returned promise reports the preparation failure to its caller.
    });
    return prewarm;
  }

  getPhase(): TransitionPhase {
    return this.state;
  }

  isActive(): boolean {
    return (
      this.state === 'PREPARING' ||
      this.state === 'APPROACH' ||
      this.state === 'CROSSOVER' ||
      this.state === 'SETTLING'
    );
  }

  isReversing(): boolean {
    return this.direction === 'reverse' && this.state === 'APPROACH';
  }

  getProgress(): number {
    return this.progress;
  }

  isLockedForExplore(): boolean {
    return this.state !== 'IDLE' && this.state !== 'DESTINATION';
  }

  getLockedDestinationPath(): string | null {
    return this.lockedPath;
  }

  getTransitionCamera(): THREE.PerspectiveCamera {
    return this.transitionCamera;
  }

  getLastColorBlend(): number {
    return this.lastColorBlend;
  }

  getDuration(): number {
    return this.durationSeconds;
  }

  setDuration(seconds: number) {
    this.durationSeconds = Math.max(0.2, Math.min(8, seconds));
    if (this.scrubProgress !== null) {
      this.transitionElapsed = this.scrubProgress * this.durationSeconds;
    }
  }

  getPlaybackSpeed(): number {
    return this.playbackSpeed;
  }

  setPlaybackSpeed(speed: number) {
    this.playbackSpeed = Math.max(0.1, Math.min(2, speed));
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (!paused) {
      this.scrubProgress = null;
      this.webgl.resetFrameClock();
    }
  }

  getOpticalConfig(): OpticalTransitionConfig {
    return this.opticalRuntime.getConfig();
  }

  getOpticalUniformState() {
    return this.opticalRuntime.getLastUniformState();
  }

  setOpticalConfig(config: OpticalTransitionConfig) {
    this.opticalRuntime.setConfig(config);
    if (this.state === 'IDLE' || this.state === 'DESTINATION') {
      this.opticalRuntime.clearPipeline(this.pipeline ?? this.claimedPipelineRef);
    }
    this.prewarmFullFrameIfSelected();
    this.renderLabImmediateIfActive();
  }

  applyOpticalPreset(presetId: OpticalPresetId) {
    this.opticalRuntime.applyPreset(presetId);
    if (this.state === 'IDLE' || this.state === 'DESTINATION') {
      this.opticalRuntime.clearPipeline(this.pipeline ?? this.claimedPipelineRef);
    }
    this.prewarmFullFrameIfSelected();
    this.renderLabImmediateIfActive();
  }

  resetOpticalBaseline() {
    this.applyOpticalPreset('steven-reference');
  }

  private renderLabImmediateIfActive() {
    if (this.state === 'PREPARING' || this.state === 'APPROACH' || this.state === 'CROSSOVER') {
      this.webgl.renderImmediate('home');
    } else if (this.state === 'SETTLING' || this.state === 'DESTINATION') {
      this.notifyPhase4Hooks(
        this.progress,
        this.lastMetrics?.projectedCenterUv ?? { x: 0.5, y: 0.5 },
        this.lastMetrics?.apertureCoverage ?? 1.05,
        this.lastCameraVelocity,
        this.claimedPipelineRef ?? this.pipeline,
        this.lastElapsedTime,
      );
      this.webgl.renderImmediate('studio');
    }
  }

  private notifyPhase4Hooks(
    progress: number,
    projectedLensCenter: { x: number; y: number },
    apertureCoverage: number,
    cameraVelocity: number,
    pipeline: RenderPipeline | null,
    elapsedTime: number,
  ) {
    if (this.phase4Hooks.size === 0) return;
    const params: Phase4ExtendedHookParams = {
      progress,
      projectedLensCenter,
      apertureCoverage,
      cameraVelocity,
      drawingBufferResolution: {
        width: this.drawingBufferWidth,
        height: this.drawingBufferHeight,
      },
      destinationTexture: this.destinationTarget?.texture ?? null,
      direction: this.direction,
      phase: this.state,
      elapsedTime,
      lastFrameDurationMs: this.lastFrameDurationMs,
      gpuFrameMs: this.webgl.getLastGpuFrameMs(),
      reducedMotion: this.webgl.reducedMotion,
      qualityTier: this.webgl.quality.opticalQuality,
      radialSamples: this.webgl.quality.radialSamples,
      pipeline,
    };
    this.phase4Hooks.forEach(hook => hook(params as Phase4CompositeHookParams));
  }

  registerPhase4Hook(hook: Phase4CompositeHook): () => void {
    this.phase4Hooks.add(hook);
    return () => {
      this.phase4Hooks.delete(hook);
    };
  }

  setReplayHandler(handler: (() => void) | null) {
    this.replayCallback = handler;
  }

  private syncDrawingBufferSize() {
    const size = new THREE.Vector2();
    this.webgl.renderer.getDrawingBufferSize(size);
    this.drawingBufferWidth = Math.max(1, size.x);
    this.drawingBufferHeight = Math.max(1, size.y);
    this.pixelRatio = this.webgl.renderer.getPixelRatio();
    this.cssWidth = Math.max(1, Math.round(this.drawingBufferWidth / Math.max(0.5, this.pixelRatio)));
    this.cssHeight = Math.max(1, Math.round(this.drawingBufferHeight / Math.max(0.5, this.pixelRatio)));
  }

  resize(width: number, height: number, pixelRatio: number) {
    if (this.disposed) return;
    this.cssWidth = Math.max(1, width);
    this.cssHeight = Math.max(1, height);
    this.pixelRatio = pixelRatio;

    const targetW = Math.max(1, Math.round(this.cssWidth * pixelRatio));
    const targetH = Math.max(1, Math.round(this.cssHeight * pixelRatio));
    this.drawingBufferWidth = targetW;
    this.drawingBufferHeight = targetH;

    if (this.destinationTarget) {
      const acquired = this.studioWorld.acquireTransitionTarget(targetW, targetH);
      this.destinationTarget = acquired.target;
      if (acquired.reallocated) this.renderTargetReallocations += 1;
    }

    if (this.pipeline) {
      this.pipeline.setQuality(this.webgl.quality);
      this.pipeline.resize(this.cssWidth, this.cssHeight, pixelRatio);
    }

    if (this.lockedRoomId) {
      const narrow = this.cssWidth < 768 || this.mobile;
      const dest = buildDestinationPose(this.lockedRoomId, this.cssWidth / this.cssHeight, narrow);
      this.destinationTargetPose = dest.pose;
    }
  }

  private ensureDestinationTargetAndPipeline() {
    const targetW = Math.max(1, Math.round(this.cssWidth * this.pixelRatio));
    const targetH = Math.max(1, Math.round(this.cssHeight * this.pixelRatio));
    this.drawingBufferWidth = targetW;
    this.drawingBufferHeight = targetH;

    perfMark('mybi:target-alloc-start');
    const acquired = this.studioWorld.acquireTransitionTarget(targetW, targetH);
    this.destinationTarget = acquired.target;
    if (acquired.reallocated) this.renderTargetReallocations += 1;
    perfMark('mybi:target-alloc-end');
    perfMeasure('mybi:target-alloc', 'mybi:target-alloc-start', 'mybi:target-alloc-end');

    if (!this.pipeline) {
      perfMark('mybi:pipeline-init-start');
      this.pipeline = this.studioWorld.acquirePipeline();
      perfMark('mybi:pipeline-init-end');
      perfMeasure('mybi:pipeline-init', 'mybi:pipeline-init-start', 'mybi:pipeline-init-end');
    }
    this.pipeline.setQuality(this.webgl.quality);
    this.pipeline.resize(this.cssWidth, this.cssHeight, this.pixelRatio);
  }

  private releaseTransientTargets() {
    // Persistent transition target is owned by StudioWorld to avoid reallocation churn.
    this.destinationTarget = null;
  }

  private disposeOwnedPipelineIfUnclaimed() {
    // RenderPipeline is persistently owned by StudioWorld so StrictMode remounts
    // and route switches never re-allocate or dispose pre-compiled targets.
    this.pipeline = null;
  }

  async startTransition(request: TransitionStartRequest): Promise<void> {
    if (this.disposed || this.isLockedForExplore()) return;

    this.direction = 'forward';
    perfMark('mybi:prepare-start');
    this.webgl.setTransitionActive(true);
    this.studioWorld.setWarmupPaused(true);
    const sessionToken = ++this.activeSessionToken;
    this.state = 'PREPARING';
    this.progress = 0;
    this.transitionElapsed = 0;
    this.scrubProgress = null;
    this.routeCommitted = false;
    this.handoffClaimed = false;
    this.routeCommitFrame = null;
    this.firstDestinationFrame = null;
    this.claimedPipelineRef = null;
    this.opticalRuntime.resetBudgetTracker();
    this.opticalRuntime.clearPipeline(this.pipeline);

    this.lockedPreviewId = request.previewId;
    this.lockedRoomId = request.roomId;
    this.lockedPath = request.targetPath;
    this.onCommitRoute = request.onCommitRoute;
    this.onCameraMovementStart = request.onCameraMovementStart ?? null;
    perfMark('mybi:dest-locked');

    this.syncDrawingBufferSize();
    this.homeStartPose = captureCameraPose(request.homeCamera);
    this.homeRestOrientation.copy(request.homeCamera.quaternion);
    this.homeCameraFov = request.homeCamera.fov;

    const aspect = this.cssWidth / Math.max(1, this.cssHeight);
    const narrow = this.cssWidth < 768 || this.mobile;
    // Start transitionCamera at the portal camera's position/orientation/FOV but with true
    // canvas aspect so a single projection runs continuously from u = 0 without aspect jumps.
    this.portalStartPose = {
      ...captureCameraPose(request.portalCamera),
      aspect,
    };
    const dest = buildDestinationPose(request.roomId, aspect, narrow);
    this.destinationTargetPose = dest.pose;
    this.transitionCamera.copy(request.portalCamera);
    this.transitionCamera.aspect = aspect;
    this.transitionCamera.updateProjectionMatrix();
    this.currentTransitionPose = captureCameraPose(this.transitionCamera);

    try {
      perfMark('mybi:room-ready-start');
      const roomTask = this.studioWorld.ensureRoomReady(request.roomId).then(() => {
        perfMark('mybi:room-ready-end');
        perfMeasure('mybi:room-ready', 'mybi:room-ready-start', 'mybi:room-ready-end');
      });
      perfMark('mybi:route-module-start');
      const routeTask = request.prepareRoute().then(() => {
        perfMark('mybi:route-module-end');
        perfMeasure('mybi:route-module', 'mybi:route-module-start', 'mybi:route-module-end');
      });
      perfMark('mybi:compile-start');
      const transitionWarmTask = this.prewarmTransitionResources(request.roomId).then(() => {
        perfMark('mybi:compile-end');
        perfMeasure('mybi:compile', 'mybi:compile-start', 'mybi:compile-end');
      });
      await Promise.all([roomTask, routeTask, transitionWarmTask]);
      if (this.disposed || sessionToken !== this.activeSessionToken) return;

      perfMark('mybi:prepare-end');
      perfMeasure('mybi:preparing', 'mybi:prepare-start', 'mybi:prepare-end');

      // Reset playback clock right when visual transition begins so prep time never skews motion.
      if (this.scrubProgress !== null) {
        this.progress = this.scrubProgress;
        this.transitionElapsed = this.scrubProgress * this.durationSeconds;
      } else {
        this.transitionElapsed = 0;
        this.progress = 0;
      }
      this.approachFrameCount = 0;
      this.recordedFirstCameraMove = false;
      this.recordedFirstVisibleCameraMove = false;
      this.webgl.resetFrameClock();

      if (this.webgl.reducedMotion) {
        // Reduced motion: immediate deterministic crossover with zero intense camera flight.
        this.progress = 1;
        this.transitionElapsed = this.durationSeconds;
        interpolateCameraPose(this.portalStartPose, this.destinationTargetPose, 1, this.transitionCamera);
        this.currentTransitionPose = captureCameraPose(this.transitionCamera);
        this.studioWorld.prepareRender('destination', request.roomId);
        this.pipeline?.setEffectScales({ bloomScale: 1, vignetteScale: 1 });
        this.opticalRuntime.clearPipeline(this.pipeline);
        this.webgl.beginHandover('studio');
        this.state = 'CROSSOVER';
        this.commitRouteNow();
        return;
      }

      perfMark('mybi:approach-start');
      perfMeasure('mybi:click-to-approach-start', 'mybi:explore-click', 'mybi:approach-start');
      this.prewarmFullFrameIfSelected();
      this.state = 'APPROACH';
    } catch (error) {
      if (this.disposed || sessionToken !== this.activeSessionToken) return;
      console.error('Portal transition preparation failed; returning to homepage.', error);
      this.cancelToIdle();
      request.onFailed?.();
    }
  }

  startReverseTransition(request: ReverseTransitionStartRequest): boolean {
    if (this.disposed || (this.isActive() && this.state !== 'SETTLING')) return false;
    if (this.state === 'SETTLING') this.completeDestinationImmediate();
    if (this.webgl.reducedMotion) {
      this.cancelToIdle();
      request.onComplete?.();
      return true;
    }

    this.direction = 'reverse';
    this.reverseReachedStart = false;
    this.lastCameraVelocity = 0;
    this.onReverseComplete = request.onComplete ?? null;
    this.lockedPreviewId = request.previewId;
    this.lockedRoomId = request.roomId;
    this.lockedPath = '/';
    this.routeCommitted = true;
    this.handoffClaimed = false;
    this.progress = 1;
    this.transitionElapsed = this.durationSeconds;
    this.scrubProgress = null;
    this.approachFrameCount = 0;
    this.opticalRuntime.resetBudgetTracker();

    this.syncDrawingBufferSize();
    this.ensureDestinationTargetAndPipeline();
    this.homeStartPose = captureCameraPose(request.homeCamera);
    this.homeRestOrientation.copy(request.homeCamera.quaternion);
    this.homeCameraFov = request.homeCamera.fov;
    const aspect = this.cssWidth / Math.max(1, this.cssHeight);
    this.portalStartPose = { ...captureCameraPose(request.portalCamera), aspect };
    this.destinationTargetPose = request.destinationCamera
      ? { ...captureCameraPose(request.destinationCamera), aspect }
      : buildDestinationPose(request.roomId, aspect, this.cssWidth < 768 || this.mobile).pose;
    interpolateCameraPose(this.portalStartPose, this.destinationTargetPose, 1, this.transitionCamera);
    this.currentTransitionPose = captureCameraPose(this.transitionCamera);
    this.webgl.setTransitionActive(true);
    this.studioWorld.setWarmupPaused(true);
    this.webgl.resetFrameClock();
    this.state = 'APPROACH';
    perfMark('mybi:return-transition-start');
    return true;
  }

  private commitRouteNow() {
    if (this.routeCommitted || !this.lockedPath) return;
    this.routeCommitted = true;
    this.routeCommitFrame = this.webgl.frameIndex;
    perfMark('mybi:route-commit');
    this.onCommitRoute?.(this.lockedPath);
  }

  stepHomeTransition(
    delta: number,
    globalElapsed: number,
    homeCamera: THREE.PerspectiveCamera,
    apertureRefs: LensApertureRefs,
  ): TransitionFrameOutput {
    this.lastElapsedTime = globalElapsed;
    this.lastFrameDurationMs = this.webgl.getLastFrameDurationMs();
    const frameIntervalMs = this.webgl.getLastFrameIntervalMs();
    const gpuFrameMs = this.webgl.getLastGpuFrameMs();
    if (import.meta.env.DEV) perfMark('mybi:transition-frame', {
      phase: this.state,
      frameIntervalMs: Number(frameIntervalMs.toFixed(2)),
      cpuFrameMs: Number(this.lastFrameDurationMs.toFixed(2)),
      ...(gpuFrameMs === null ? {} : { gpuFrameMs }),
    });

    if (this.direction === 'reverse' && this.reverseReachedStart) {
      const complete = this.onReverseComplete;
      this.onReverseComplete = null;
      const resources = this.webgl.getStats();
      perfMark('mybi:return-transition-complete', {
        geometries: resources.geometries,
        textures: resources.textures,
        renderTargets: resources.trackedRenderTargets,
        renderTargetBytes: resources.estimatedRenderTargetBytes,
      });
      perfMeasure('mybi:return-transition-duration', 'mybi:return-transition-start', 'mybi:return-transition-complete');
      this.cancelToIdle();
      complete?.();
      return {
        phase: 'IDLE',
        progress: 0,
        u: 0,
        lensAlignAlpha: 0,
        irisOpenAlpha: 0,
        cameraPushAlpha: 0,
        stopZ: homeCamera.position.z,
        detailZoom: 0,
        projectionAlignment: 0,
        colorBlend: 1,
        portalRenderNeeded: true,
        crossoverScreenRenderOnly: false,
        transitionCamera: this.transitionCamera,
        destinationTexture: null,
        drawingBufferWidth: this.drawingBufferWidth,
        drawingBufferHeight: this.drawingBufferHeight,
        metrics: this.lastMetrics,
      };
    }

    if (this.state === 'PREPARING') {
      return {
        phase: this.state,
        progress: 0,
        u: 0,
        lensAlignAlpha: 0,
        irisOpenAlpha: 0,
        cameraPushAlpha: 0,
        stopZ: homeCamera.position.z,
        detailZoom: 0,
        projectionAlignment: 0,
        colorBlend: 0,
        portalRenderNeeded: true,
        crossoverScreenRenderOnly: false,
        transitionCamera: this.transitionCamera,
        destinationTexture: this.destinationTarget?.texture ?? null,
        drawingBufferWidth: this.drawingBufferWidth,
        drawingBufferHeight: this.drawingBufferHeight,
        metrics: this.lastMetrics,
      };
    }

    if (this.state === 'CROSSOVER') {
      // Destination pipeline draws full screen while React settles synchronous mount.
      if (this.destinationTargetPose) {
        interpolateCameraPose(
          this.portalStartPose!,
          this.destinationTargetPose,
          1,
          this.transitionCamera,
        );
      }
      this.currentTransitionPose = captureCameraPose(this.transitionCamera);
      this.studioWorld.prepareRender('destination', this.lockedRoomId ?? 'marketing');
      this.pipeline?.setEffectScales({ bloomScale: 1, vignetteScale: 1 });
      this.notifyPhase4Hooks(
        this.progress,
        this.lastMetrics?.projectedCenterUv ?? { x: 0.5, y: 0.5 },
        this.lastMetrics?.apertureCoverage ?? 1.05,
        this.lastCameraVelocity,
        this.pipeline,
        globalElapsed,
      );
      this.commitRouteNow();
      return {
        phase: this.state,
        progress: this.progress,
        u: this.progress,
        lensAlignAlpha: 1,
        irisOpenAlpha: 1,
        cameraPushAlpha: 1,
        stopZ: homeCamera.position.z,
        detailZoom: 1,
        projectionAlignment: 1,
        colorBlend: 1,
        portalRenderNeeded: false,
        crossoverScreenRenderOnly: true,
        transitionCamera: this.transitionCamera,
        destinationTexture: this.destinationTarget?.texture ?? null,
        drawingBufferWidth: this.drawingBufferWidth,
        drawingBufferHeight: this.drawingBufferHeight,
        metrics: this.lastMetrics,
      };
    }

    // APPROACH progression (smooth monotonic motion starting immediately at frame 1)
    if (this.scrubProgress !== null) {
      this.progress = this.scrubProgress;
      this.transitionElapsed = this.scrubProgress * this.durationSeconds;
    } else if (!this.paused) {
      // The shared RAF caps idle-scene simulation at 50 ms. Transition progress must
      // follow foreground wall time or slow frames stretch the authored flight.
      const transitionDelta = Math.min(0.12, Math.max(delta, frameIntervalMs / 1000));
      if (this.direction === 'reverse') {
        this.transitionElapsed = Math.max(0, this.transitionElapsed - transitionDelta * this.playbackSpeed);
        this.progress = this.transitionElapsed / this.durationSeconds;
        if (this.progress <= 0) this.reverseReachedStart = true;
      } else {
        this.transitionElapsed += transitionDelta * this.playbackSpeed;
        this.progress = Math.min(0.96, this.transitionElapsed / this.durationSeconds);
      }
    }

    const u = this.progress;
    const reversing = this.direction === 'reverse';
    const steven = this.opticalRuntime.getConfig().stevenReference;
    const lensAlignAlpha = smoothstep(0, 0.24, u);
    const irisOpenAlpha = smoothstep(0, 0.22, u);
    const pushProgress = !reversing && steven.enabled
      ? u + 0.06 * smoothstep(0, 0.10, u) * (1 - smoothstep(0.10, 0.38, u))
      : u;
    const baseCameraPush = smoothstep(0, 0.88, pushProgress);
    const acceleratedCameraPush = steven.enabled
      ? Math.pow(baseCameraPush, 1 + steven.cameraAcceleration * 0.4)
      : easeInOutCubic(baseCameraPush);
    const cameraPushAlpha = acceleratedCameraPush;
    const camSyncAlpha = steven.enabled
      ? smoothstep(0, 0.86, u)
      : smoothstep(0.0, 0.72, u);

    const detailZoom = smoothstep(0.04, 0.56, u);
    const projectionAlignment = smoothstep(0.1, 0.72, u);
    const colorBlend = 1;
    this.lastProjectionAlignment = projectionAlignment;
    this.lastColorBlend = colorBlend;

    // Synchronize the portal and studio camera through the same optical aperture.
    if (reversing) {
      this.priorReversePosition.copy(this.transitionCamera.position);
      this.priorReverseOrientation.copy(this.transitionCamera.quaternion);
    }
    if (this.portalStartPose && this.destinationTargetPose) {
      interpolateCameraPose(
        this.portalStartPose,
        this.destinationTargetPose,
        camSyncAlpha,
        this.transitionCamera,
      );
      this.currentTransitionPose = captureCameraPose(this.transitionCamera);
    }

    // Compute exact real-world aperture radius & non-clipping stop Z for current aspect/FOV.
    const aperture = measureApertureWorldGeometry(apertureRefs);
    const stopZ = computeApproachStopZ(
      aperture.center.z,
      aperture.frontBezelWorldZ,
      aperture.worldRadius,
      this.homeCameraFov,
      homeCamera.aspect,
      homeCamera.near,
    );

    const startPose = this.homeStartPose!;
    const prevZ = homeCamera.position.z;
    homeCamera.position.set(
      THREE.MathUtils.lerp(startPose.position[0], aperture.center.x, cameraPushAlpha),
      THREE.MathUtils.lerp(startPose.position[1], aperture.center.y, cameraPushAlpha),
      THREE.MathUtils.lerp(startPose.position[2], stopZ, cameraPushAlpha),
    );
    homeCamera.lookAt(aperture.center.x, aperture.center.y, aperture.center.z);
    const aimAlpha = reversing ? lensAlignAlpha : smoothstep(0, 0.55, cameraPushAlpha);
    homeCamera.quaternion.slerp(this.homeRestOrientation, 1 - aimAlpha);
    homeCamera.updateMatrixWorld(true);
    if (!this.paused && this.scrubProgress === null && delta > 0) {
      const homeTravel = Math.abs(homeCamera.position.z - prevZ);
      if (reversing) {
        const studioTravel = this.priorReversePosition.distanceTo(this.transitionCamera.position)
          + 4.5 * this.priorReverseOrientation.angleTo(this.transitionCamera.quaternion);
        const frameSeconds = Math.max(delta, frameIntervalMs / 1000);
        this.lastCameraVelocity = this.approachFrameCount > 0 ? Math.max(homeTravel, studioTravel) / frameSeconds : 0;
      } else {
        this.lastCameraVelocity = homeTravel / (delta * Math.max(0.1, this.playbackSpeed));
      }
    } else if (this.paused || this.scrubProgress !== null) {
      this.lastCameraVelocity = 0;
    }

    if (!reversing && !this.recordedFirstCameraMove && Math.abs(homeCamera.position.z - startPose.position[2]) > 0.00001) {
      this.recordedFirstCameraMove = true;
      perfMark('mybi:first-camera-move');
      perfMeasure('mybi:click-to-first-move', 'mybi:explore-click', 'mybi:first-camera-move');
      perfMeasure('mybi:approach-to-first-move', 'mybi:approach-start', 'mybi:first-camera-move');
    }
    if (!reversing && !this.recordedFirstVisibleCameraMove && cameraPushAlpha >= 0.0025) {
      this.recordedFirstVisibleCameraMove = true;
      perfMark('mybi:first-visible-camera-move', { cameraPushAlpha, progress: u });
      perfMeasure(
        'mybi:click-to-first-visible-move',
        'mybi:explore-click',
        'mybi:first-visible-camera-move',
      );
      this.onCameraMovementStart?.();
      this.onCameraMovementStart = null;
    }

    const metrics = computeApertureViewportCoverage(
      aperture.center,
      aperture.normal,
      aperture.worldRadius,
      homeCamera,
    );
    metrics.frontBezelWorldZ = aperture.frontBezelWorldZ;
    this.lastMetrics = metrics;

    // Invoke registered Phase 4 optical hooks immediately BEFORE compositing the transition target.
    this.notifyPhase4Hooks(
      u,
      metrics.projectedCenterUv,
      metrics.apertureCoverage,
      this.lastCameraVelocity,
      this.pipeline,
      globalElapsed,
    );

    // Render single authoritative destination texture continuously throughout APPROACH
    // with constant destination reflection, bloom and vignette (zero brightness ramps).
    if (this.pipeline && this.destinationTarget && this.lockedRoomId) {
      const cadence = Math.max(2, this.webgl.quality.reflectionInterval);
      const updateReflection = this.scrubProgress !== null || this.approachFrameCount % cadence === 0;
      this.approachFrameCount += 1;

      this.studioWorld.prepareRender('destination', this.lockedRoomId);
      this.pipeline.setEffectScales({ bloomScale: 1, vignetteScale: 1 });
      this.pipeline.render(
        this.studioWorld.scene,
        this.transitionCamera,
        globalElapsed,
        this.destinationTarget,
        { updateReflection, heroOverlay: this.webgl.getStudioHeroOverlay() },
      );
      if (this.direction === 'forward' && this.approachFrameCount === 1) {
        perfMark('mybi:first-dest-render');
        perfMeasure('mybi:prepare-to-first-dest-render', 'mybi:explore-click', 'mybi:first-dest-render');
      }
      this.studioWorld.recordDestinationRender();
    }

    // Require true optical viewport coverage before handover — never force a progress-only cut.
    if (
      this.direction === 'forward' &&
      !this.paused &&
      this.scrubProgress === null &&
      u >= Math.max(0.78, steven.enabled ? steven.decayProgress : 0.78) &&
      metrics.allCornersCovered &&
      metrics.apertureCoverage >= 1.02
    ) {
      perfMark('mybi:crossover');
      perfMeasure('mybi:approach-duration', 'mybi:approach-start', 'mybi:crossover');
      this.webgl.beginHandover('studio');
      this.state = 'CROSSOVER';
      this.commitRouteNow();
    }

    return {
      phase: this.state,
      progress: u,
      u,
      lensAlignAlpha,
      irisOpenAlpha,
      cameraPushAlpha,
      stopZ,
      detailZoom,
      projectionAlignment,
      colorBlend,
      portalRenderNeeded: false,
      crossoverScreenRenderOnly: this.state === 'CROSSOVER',
      transitionCamera: this.transitionCamera,
      destinationTexture: this.destinationTarget?.texture ?? null,
      drawingBufferWidth: this.drawingBufferWidth,
      drawingBufferHeight: this.drawingBufferHeight,
      metrics,
    };
  }

  renderCrossoverToScreen(globalElapsed: number) {
    if (!this.pipeline || !this.lockedRoomId) return;
    this.studioWorld.prepareRender('destination', this.lockedRoomId);
    this.pipeline.setEffectScales({ bloomScale: 1, vignetteScale: 1 });
    this.pipeline.render(this.studioWorld.scene, this.transitionCamera, globalElapsed, null, {
      heroOverlay: this.webgl.getStudioHeroOverlay(),
    });
    this.studioWorld.recordDestinationRender();
  }

  claimHandoff(requestedRoomId: StudioRoomId): ClaimedTransitionHandoff | null {
    if (
      this.disposed ||
      this.lockedRoomId !== requestedRoomId ||
      (this.state !== 'CROSSOVER' && this.state !== 'APPROACH' && this.state !== 'SETTLING')
    ) {
      return null;
    }

    const claimedPipeline = this.pipeline ?? this.studioWorld.acquirePipeline();
    this.claimedPipelineRef = claimedPipeline;
    this.releaseTransientTargets();

    this.pipeline = null;
    claimedPipeline.setEffectScales({ bloomScale: 1, vignetteScale: 1 });

    if (!this.handoffClaimed) {
      this.handoffClaimed = true;
      this.firstDestinationFrame = this.webgl.frameIndex;
    }
    this.state = this.webgl.reducedMotion ? 'DESTINATION' : 'SETTLING';
    if (this.webgl.reducedMotion) {
      this.opticalRuntime.clearPipeline(claimedPipeline);
    }

    const remainingSeconds = this.webgl.reducedMotion
      ? 0
      : Math.max(0.08, (1 - this.progress) * this.durationSeconds);

    return {
      pipeline: claimedPipeline,
      roomId: requestedRoomId,
      camera: this.transitionCamera.clone(),
      remainingSeconds,
      currentProgress: this.progress,
    };
  }

  advanceSettling(delta: number, globalElapsed = this.lastElapsedTime) {
    if (this.state !== 'SETTLING') return;
    this.lastElapsedTime = globalElapsed;
    if (this.scrubProgress !== null) {
      this.progress = this.scrubProgress;
      this.transitionElapsed = this.scrubProgress * this.durationSeconds;
    } else if (!this.paused) {
      const transitionDelta = Math.min(
        0.12,
        Math.max(delta, this.webgl.getLastFrameIntervalMs() / 1000),
      );
      this.transitionElapsed += transitionDelta * this.playbackSpeed;
      this.progress = Math.min(1, this.transitionElapsed / this.durationSeconds);
    }
    if (this.progress >= 1 && !this.paused && this.scrubProgress === null) {
      this.state = 'DESTINATION';
      this.webgl.setTransitionActive(false);
      this.studioWorld.setWarmupPaused(false);
      const completedPipeline = this.claimedPipelineRef ?? this.pipeline;
      this.opticalRuntime.clearPipeline(completedPipeline);
      this.claimedPipelineRef = null;
      perfMark('mybi:transition-complete');
      perfMeasure('mybi:total-explore-to-complete', 'mybi:explore-click', 'mybi:transition-complete');
      return;
    }
    this.notifyPhase4Hooks(
      this.progress,
      this.lastMetrics?.projectedCenterUv ?? { x: 0.5, y: 0.5 },
      this.lastMetrics?.apertureCoverage ?? 1.05,
      this.lastCameraVelocity,
      this.claimedPipelineRef ?? this.pipeline,
      globalElapsed,
    );
  }

  completeDestinationImmediate() {
    this.progress = 1;
    this.state = 'DESTINATION';
    this.paused = false;
    this.scrubProgress = null;
    this.webgl.setTransitionActive(false);
    this.studioWorld.setWarmupPaused(false);
    const completedPipeline = this.claimedPipelineRef ?? this.pipeline;
    this.opticalRuntime.clearPipeline(completedPipeline);
    this.claimedPipelineRef = null;
  }

  scrubTo(progress: number | null) {
    if (!import.meta.env.DEV) return;
    if (progress === null) {
      this.scrubProgress = null;
      return;
    }
    const clamped = Math.max(0, Math.min(1.0, progress));
    this.scrubProgress = clamped;
    this.paused = true;
    this.progress = clamped;
    this.transitionElapsed = clamped * this.durationSeconds;
    if (this.state === 'PREPARING' || this.state === 'APPROACH' || this.state === 'CROSSOVER') {
      this.webgl.renderImmediate('home');
    } else if (this.state === 'SETTLING' || this.state === 'DESTINATION') {
      this.notifyPhase4Hooks(
        this.progress,
        this.lastMetrics?.projectedCenterUv ?? { x: 0.5, y: 0.5 },
        this.lastMetrics?.apertureCoverage ?? 1.05,
        0,
        this.claimedPipelineRef ?? this.pipeline,
        this.lastElapsedTime,
      );
      this.webgl.renderImmediate('studio');
    }
  }

  replay() {
    if (!import.meta.env.DEV) return;
    this.scrubProgress = null;
    this.paused = false;
    this.replayCallback?.();
  }

  cancelToIdle() {
    this.activeSessionToken += 1;
    this.webgl.setTransitionActive(false);
    this.studioWorld.setWarmupPaused(false);
    this.opticalRuntime.clearPipeline(this.claimedPipelineRef ?? this.pipeline);
    this.claimedPipelineRef = null;
    this.paused = false;
    this.state = 'IDLE';
    this.progress = 0;
    this.transitionElapsed = 0;
    this.scrubProgress = null;
    this.lockedPreviewId = null;
    this.lockedRoomId = null;
    this.lockedPath = null;
    this.routeCommitted = false;
    this.onCommitRoute = null;
    this.onCameraMovementStart = null;
    this.direction = 'forward';
    this.reverseReachedStart = false;
    this.onReverseComplete = null;
    this.releaseTransientTargets();
    this.disposeOwnedPipelineIfUnclaimed();
  }

  getLabDiagnostics(): TransitionLabDiagnostics {
    return {
      ...this.getDiagnostics(),
      paused: this.paused,
      playbackSpeed: this.playbackSpeed,
      durationSeconds: this.durationSeconds,
      opticalEnvelope: this.opticalRuntime.getLastEnvelope(),
    };
  }

  getDiagnostics(): TransitionDiagnosticsSnapshot {
    const stats = this.webgl.getStats();
    const worldDiag = this.studioWorld.getDiagnostics();
    return {
      state: this.state,
      progress: this.progress,
      elapsedTransitionTime: this.transitionElapsed,
      lockedPreviewId: this.lockedPreviewId,
      lockedRoomId: this.lockedRoomId,
      lockedPath: this.lockedPath,
      portalCameraPose: this.portalStartPose,
      destinationCameraPose: this.destinationTargetPose,
      currentTransitionCameraPose: this.currentTransitionPose,
      homeCameraFov: this.homeCameraFov,
      portalFov: this.transitionCamera.fov,
      projectionAlignment: this.lastProjectionAlignment,
      colorBlend: this.lastColorBlend,
      apertureCoverage: this.lastMetrics?.apertureCoverage ?? 0,
      projectedLensCenter: this.lastMetrics?.projectedCenterUv ?? { x: 0.5, y: 0.5 },
      activeTargetDimensions: this.destinationTarget
        ? { width: this.destinationTarget.width, height: this.destinationTarget.height }
        : this.pipeline?.getDimensions() ?? null,
      renderTargetReallocations: this.renderTargetReallocations,
      worldUuid: worldDiag.sharedSceneUuid,
      globeUuid: worldDiag.globeUuid,
      canvasElement: this.webgl.canvas,
      rendererCreationCount: stats.rendererCreations,
      lastFrameIntervalMs: this.webgl.getLastFrameIntervalMs(),
      lastFrameDurationMs: this.lastFrameDurationMs,
      gpuFrameMs: this.webgl.getLastGpuFrameMs(),
      adaptiveScale: 1,
      lastPipelinePassCount: this.studioWorld.acquirePipeline().getLastRenderPassCount(),
      rendererInfo: {
        calls: this.studioWorld.acquirePipeline().getLastDrawStats().calls || this.webgl.renderer.info.render.calls,
        triangles: this.studioWorld.acquirePipeline().getLastDrawStats().triangles || this.webgl.renderer.info.render.triangles,
        geometries: this.webgl.renderer.info.memory.geometries,
        textures: this.webgl.renderer.info.memory.textures,
      },
      routeCommitFrame: this.routeCommitFrame,
      firstDestinationFrame: this.firstDestinationFrame,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.activeSessionToken += 1;
    this.releaseTransientTargets();
    this.disposeOwnedPipelineIfUnclaimed();
    this.phase4Hooks.clear();
    this.replayCallback = null;
  }
}

const controllers = new WeakMap<StudioWebGLController, TransitionController>();

export function acquireTransitionController(
  webgl: StudioWebGLController,
  studioWorld: StudioWorld,
  mobile: boolean,
): TransitionController {
  const existing = controllers.get(webgl);
  if (existing) return existing;

  const controller = new TransitionController(webgl, studioWorld, mobile);
  controllers.set(webgl, controller);
  webgl.registerCleanup(() => {
    controllers.delete(webgl);
    controller.dispose();
  });

  if (import.meta.env.DEV) {
    window.__MYBI_DEV__ = {
      ...window.__MYBI_DEV__!,
      getTransitionDiagnostics: () => controller.getDiagnostics(),
      getLabDiagnostics: () => controller.getLabDiagnostics(),
      scrubTransition: (p: number | null) => controller.scrubTo(p),
      replayTransition: () => controller.replay(),
      setTransitionPaused: (paused: boolean) => controller.setPaused(paused),
      setTransitionPlaybackSpeed: (speed: number) => controller.setPlaybackSpeed(speed),
      setTransitionDuration: (seconds: number) => controller.setDuration(seconds),
      getOpticalConfig: () => controller.getOpticalConfig(),
      setOpticalConfig: (config: OpticalTransitionConfig) => controller.setOpticalConfig(config),
      applyOpticalPreset: (presetId: OpticalPresetId) => controller.applyOpticalPreset(presetId),
      cancelTransition: () => controller.cancelToIdle(),
    };
  }

  return controller;
}

export function getExistingTransitionController(
  webgl: StudioWebGLController,
): TransitionController | null {
  return controllers.get(webgl) ?? null;
}
