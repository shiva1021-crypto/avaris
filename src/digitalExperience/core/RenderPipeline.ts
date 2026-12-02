import { studioHeroOverlayGlsl } from '../shaders/heroOverlay';
import * as THREE from 'three';
import type { DevicePerformanceProfile } from '../../performance/deviceProfile';
import {
  bloomExtractFragmentShader,
  blurFragmentShader,
  compositeFragmentShader,
  fullscreenVertexShader,
} from '../shaders/post';
import {
  ZERO_OPTICAL_UNIFORM_STATE,
  type OpticalShaderUniformState,
} from '../../transitions/opticalConfig';
import {
  applyOpticalUniformState,
  createOpticalUniforms,
  opticalDistortionGlsl,
  opticalDistortionUniformDeclarations,
} from '../../transitions/shaders/opticalDistortion';
import type { ReflectiveFloorMaterial } from '../materials/ReflectiveFloorMaterial';

interface PipelineOptions {
  mobile: boolean;
  floorY: number;
  reflectionMaterial: ReflectiveFloorMaterial;
  reflectionExclusions: THREE.Object3D[];
  trackRenderTarget?: (target: THREE.WebGLRenderTarget) => () => void;
}

function createTarget(depthBuffer = false, linear = false) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: linear ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer,
    stencilBuffer: false,
  });
  target.texture.colorSpace = linear ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
  return target;
}

const foregroundMergeFragmentShader = `
  uniform sampler2D uBase;
  uniform sampler2D uForeground;
  uniform vec2 uOpticalResolution;
  uniform float uForceSrgbEncode;
  ${studioHeroOverlayGlsl}
  ${opticalDistortionUniformDeclarations}
  ${opticalDistortionGlsl}
  varying vec2 vUv;

  void main() {
    vec2 safeMin = vec2(1.0) / max(uOpticalResolution, vec2(1.0));
    vec2 sampleUv = computeOpticalSampleUv(vUv, uOpticalResolution);
    vec2 disp = computePrismaticOffset(vUv, sampleUv, uOpticalResolution);
    vec4 fg = texture2D(uForeground, sampleUv);
    vec2 rUv = clamp(sampleUv + disp, safeMin, vec2(1.0) - safeMin);
    vec2 bUv = clamp(sampleUv - disp, safeMin, vec2(1.0) - safeMin);

    vec3 baseEncoded = length(disp) > 0.00001
      ? vec3(
          texture2D(uBase, rUv).r,
          texture2D(uBase, sampleUv).g,
          texture2D(uBase, bUv).b
        )
      : texture2D(uBase, sampleUv).rgb;

    if (fg.a <= 0.001) {
      gl_FragColor = vec4(applyStudioHeroOverlay(baseEncoded, vUv), 1.0);
      return;
    }

    vec3 fgLinear = length(disp) > 0.00001
      ? vec3(
          texture2D(uForeground, rUv).r,
          fg.g,
          texture2D(uForeground, bUv).b
        )
      : fg.rgb;
    gl_FragColor = vec4(fgLinear, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 fgEncoded = uForceSrgbEncode > 0.5
      ? sRGBTransferOETF(gl_FragColor).rgb
      : gl_FragColor.rgb;
    gl_FragColor = vec4(applyStudioHeroOverlay(mix(baseEncoded, fgEncoded, clamp(fg.a, 0.0, 1.0)), vUv), 1.0);
  }
`;

export class RenderPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly mobile: boolean;
  private readonly floorY: number;
  private readonly reflectionMaterial: ReflectiveFloorMaterial;
  private readonly reflectionExclusions: THREE.Object3D[];
  private readonly sceneTarget = createTarget(true);
  private readonly reflectionRaw = createTarget(true);
  private readonly reflectionBlurA = createTarget();
  private readonly reflectionBlurB = createTarget();
  private readonly bloomRaw = createTarget();
  private readonly bloomBlurA = createTarget();
  private readonly bloomBlurB = createTarget();
  private compositeTempTarget: THREE.WebGLRenderTarget | null = null;
  private foregroundTarget: THREE.WebGLRenderTarget | null = null;
  private readonly passScene = new THREE.Scene();
  private readonly passCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly passQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly cleanForeground: THREE.Object3D[] = [];
  private readonly foregroundBounds = new WeakMap<THREE.Object3D, THREE.Sphere>();
  private readonly viewFrustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly visibleForegroundScratch: THREE.Object3D[] = [];
  private readonly foregroundVisibilityScratch: boolean[] = [];
  private readonly reflectionVisibilityScratch: boolean[] = [];
  private readonly sceneVisibilityScratch: boolean[] = [];
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly reflectorPosition = new THREE.Vector3();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly reflectorNormal = new THREE.Vector3(0, 1, 0);
  private readonly reflectionView = new THREE.Vector3();
  private readonly reflectionTarget = new THREE.Vector3();
  private readonly reflectionLookAt = new THREE.Vector3();
  private readonly cameraRotation = new THREE.Matrix4();
  private readonly reflectionMatrix = new THREE.Matrix4();
  private readonly reflectionBias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1,
  );
  private readonly blurMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uInput: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uDirection: { value: new THREE.Vector2(1, 0) },
    },
    vertexShader: fullscreenVertexShader,
    fragmentShader: blurFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  private readonly bloomMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uInput: { value: null },
      uThreshold: { value: 0.62 },
      uSoftKnee: { value: 0.25 },
    },
    vertexShader: fullscreenVertexShader,
    fragmentShader: bloomExtractFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  private readonly compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uScene: { value: null },
      uBloom: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uBloomStrength: { value: 0.92 },
      uVignetteStrength: { value: 0.22 },
      uDistortion: { value: 0.006 },
      uGrain: { value: 0.006 },
      uOpticalApplyInComposite: { value: 1 },
      uStudioHeroOverlay: { value: new THREE.Vector4() },
      ...createOpticalUniforms(),
    },
    vertexShader: fullscreenVertexShader,
    fragmentShader: compositeFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  private readonly foregroundMergeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: null },
      uForeground: { value: null },
      uOpticalResolution: { value: new THREE.Vector2(1, 1) },
      uForceSrgbEncode: { value: 0 },
      uStudioHeroOverlay: { value: new THREE.Vector4() },
      ...createOpticalUniforms(),
    },
    vertexShader: fullscreenVertexShader,
    fragmentShader: foregroundMergeFragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: true,
  });
  private opticalActive = false;

  private width = 1;
  private height = 1;
  private profile: DevicePerformanceProfile | undefined;
  private qualityChanged = false;
  private renderIndex = 0;
  private scaledWidth = 1;
  private scaledHeight = 1;
  private reflectionWidth = 1;
  private reflectionHeight = 1;
  private bloomWidth = 1;
  private bloomHeight = 1;
  private hasReflectionTexture = false;
  private lastPassCount = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private warmedOnce = false;
  private readonly trackTargetFn?: (target: THREE.WebGLRenderTarget) => () => void;
  private readonly savedClearColor = new THREE.Color();
  private readonly savedViewport = new THREE.Vector4();
  private readonly savedScissor = new THREE.Vector4();
  private readonly untrackCallbacks: Array<() => void> = [];

  constructor(renderer: THREE.WebGLRenderer, options: PipelineOptions) {
    this.renderer = renderer;
    this.mobile = options.mobile;
    this.floorY = options.floorY;
    this.reflectionMaterial = options.reflectionMaterial;
    this.reflectionExclusions = options.reflectionExclusions;
    this.trackTargetFn = options.trackRenderTarget;
    this.passQuad.frustumCulled = false;
    this.passScene.add(this.passQuad);

    if (options.trackRenderTarget) {
      [
        this.sceneTarget,
        this.reflectionRaw,
        this.reflectionBlurA,
        this.reflectionBlurB,
        this.bloomRaw,
        this.bloomBlurA,
        this.bloomBlurB,
      ].forEach(target => {
        this.untrackCallbacks.push(options.trackRenderTarget!(target));
      });
    }
  }

  public ensureForegroundMergeTargets() {
    if (!this.compositeTempTarget) {
      this.compositeTempTarget = createTarget(false, false);
      this.compositeTempTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
      this.compositeTempTarget.setSize(this.scaledWidth, this.scaledHeight);
      if (this.trackTargetFn) this.untrackCallbacks.push(this.trackTargetFn(this.compositeTempTarget));
    }
    if (!this.foregroundTarget) {
      this.foregroundTarget = createTarget(true, true);
      this.foregroundTarget.setSize(this.scaledWidth, this.scaledHeight);
      if (this.trackTargetFn) this.untrackCallbacks.push(this.trackTargetFn(this.foregroundTarget));
    }
  }

  getLastRenderPassCount(): number {
    return this.lastPassCount;
  }

  getLastDrawStats(): { calls: number; triangles: number } {
    return { calls: this.lastDrawCalls, triangles: this.lastTriangles };
  }

  async compile(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    includeForeground = false,
  ): Promise<void> {
    if (includeForeground) {
      this.ensureForegroundMergeTargets();
    }
    const previousTarget = this.renderer.getRenderTarget();
    const previousMaterial = this.passQuad.material;
    const previousShadows = this.renderer.shadowMap.enabled;
    const tasks: Promise<unknown>[] = [];
    try {
      this.renderer.shadowMap.enabled = false;
      this.renderer.setRenderTarget(this.sceneTarget);
      tasks.push(this.renderer.compileAsync(scene, camera));
      const passes = [this.blurMaterial, this.bloomMaterial, this.compositeMaterial];
      if (includeForeground) passes.push(this.foregroundMergeMaterial);
      for (const material of passes) {
        this.passQuad.material = material;
        tasks.push(this.renderer.compileAsync(this.passScene, this.passCamera));
      }
    } finally {
      this.passQuad.material = previousMaterial;
      this.renderer.shadowMap.enabled = previousShadows;
      this.renderer.setRenderTarget(previousTarget);
    }
    await Promise.all(tasks);
  }

  warmRender(scene: THREE.Scene, camera: THREE.PerspectiveCamera, target: THREE.WebGLRenderTarget) {
    this.render(scene, camera, 0, target, { forceRefresh: true });
    this.warmedOnce = true;
    this.hasReflectionTexture = false;
  }

  hasWarmedOnce(): boolean {
    return this.warmedOnce;
  }

  setQuality(profile: DevicePerformanceProfile) {
    this.qualityChanged ||= this.profile !== profile;
    this.profile = profile;
  }

  private applyInternalTargetSizes() {
    this.hasReflectionTexture = false;
    this.scaledWidth = this.width;
    this.scaledHeight = this.height;
    const reflectionScale = (this.mobile ? 0.28 : 0.38) * (this.profile?.reflectionScale ?? 1);
    const bloomScale = (this.mobile ? 0.2 : 0.26) * (this.profile?.bloomScale ?? 1);
    this.reflectionWidth = Math.max(1, Math.round(this.scaledWidth * reflectionScale));
    this.reflectionHeight = Math.max(1, Math.round(this.scaledHeight * reflectionScale));
    this.bloomWidth = Math.max(1, Math.round(this.scaledWidth * bloomScale));
    this.bloomHeight = Math.max(1, Math.round(this.scaledHeight * bloomScale));

    this.sceneTarget.setSize(this.scaledWidth, this.scaledHeight);
    this.reflectionRaw.setSize(this.reflectionWidth, this.reflectionHeight);
    this.reflectionBlurA.setSize(this.reflectionWidth, this.reflectionHeight);
    this.reflectionBlurB.setSize(this.reflectionWidth, this.reflectionHeight);
    this.bloomRaw.setSize(this.bloomWidth, this.bloomHeight);
    this.bloomBlurA.setSize(this.bloomWidth, this.bloomHeight);
    this.bloomBlurB.setSize(this.bloomWidth, this.bloomHeight);
    this.compositeTempTarget?.setSize(this.scaledWidth, this.scaledHeight);
    this.foregroundTarget?.setSize(this.scaledWidth, this.scaledHeight);
    this.compositeMaterial.uniforms.uResolution.value.set(this.scaledWidth, this.scaledHeight);
    this.foregroundMergeMaterial.uniforms.uOpticalResolution.value.set(this.scaledWidth, this.scaledHeight);
  }

  setOpticalState(state: OpticalShaderUniformState = ZERO_OPTICAL_UNIFORM_STATE) {
    if (!state.active && !this.opticalActive) {
      return;
    }
    this.opticalActive = state.active && state.qualityTier > 0;
    applyOpticalUniformState(this.compositeMaterial.uniforms, state);
    applyOpticalUniformState(this.foregroundMergeMaterial.uniforms, state);
  }

  addCleanForeground(object: THREE.Object3D) {
    if (this.cleanForeground.includes(object)) return;
    this.cleanForeground.push(object);
    const bounds = new THREE.Box3().setFromObject(object);
    if (!bounds.isEmpty()) {
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      sphere.radius += 0.9;
      this.foregroundBounds.set(object, sphere);
    }
  }

  removeCleanForeground(object: THREE.Object3D) {
    const index = this.cleanForeground.indexOf(object);
    if (index >= 0) this.cleanForeground.splice(index, 1);
    this.foregroundBounds.delete(object);
  }

  getDimensions() {
    return { width: this.width, height: this.height };
  }

  setEffectScales(options: {
    bloomScale?: number;
    vignetteScale?: number;
    distortionScale?: number;
    grainScale?: number;
  }) {
    if (options.bloomScale !== undefined) {
      this.compositeMaterial.uniforms.uBloomStrength.value = 0.92 * options.bloomScale;
    }
    if (options.vignetteScale !== undefined) {
      this.compositeMaterial.uniforms.uVignetteStrength.value = 0.22 * options.vignetteScale;
    }
    if (options.distortionScale !== undefined) {
      this.compositeMaterial.uniforms.uDistortion.value = 0.006 * options.distortionScale;
    }
    if (options.grainScale !== undefined) {
      this.compositeMaterial.uniforms.uGrain.value = 0.006 * options.grainScale;
    }
  }

  resize(width: number, height: number, pixelRatio: number) {
    const nextWidth = Math.max(1, Math.round(width * pixelRatio));
    const nextHeight = Math.max(1, Math.round(height * pixelRatio));
    if (!this.qualityChanged && this.width === nextWidth && this.height === nextHeight) return;
    this.qualityChanged = false;

    this.width = nextWidth;
    this.height = nextHeight;
    this.applyInternalTargetSizes();
  }

  private renderPass(material: THREE.Material, target: THREE.WebGLRenderTarget | null) {
    this.passQuad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(this.passScene, this.passCamera);
  }

  private blur(
    source: THREE.Texture,
    first: THREE.WebGLRenderTarget,
    second: THREE.WebGLRenderTarget,
    width: number,
    height: number,
    radius: number,
  ) {
    this.blurMaterial.uniforms.uTexel.value.set(radius / width, radius / height);
    this.blurMaterial.uniforms.uInput.value = source;
    this.blurMaterial.uniforms.uDirection.value.set(1, 0);
    this.renderPass(this.blurMaterial, first);
    this.blurMaterial.uniforms.uInput.value = first.texture;
    this.blurMaterial.uniforms.uDirection.value.set(0, 1);
    this.renderPass(this.blurMaterial, second);
  }

  private updateMirrorCamera(camera: THREE.PerspectiveCamera) {
    this.reflectorPosition.set(0, this.floorY, 0);
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    this.reflectionView
      .subVectors(this.reflectorPosition, this.cameraPosition)
      .reflect(this.reflectorNormal)
      .negate()
      .add(this.reflectorPosition);

    this.cameraRotation.extractRotation(camera.matrixWorld);
    this.reflectionLookAt
      .set(0, 0, -1)
      .applyMatrix4(this.cameraRotation)
      .add(this.cameraPosition);
    this.reflectionTarget
      .subVectors(this.reflectorPosition, this.reflectionLookAt)
      .reflect(this.reflectorNormal)
      .negate()
      .add(this.reflectorPosition);

    this.mirrorCamera.copy(camera, false);
    this.mirrorCamera.position.copy(this.reflectionView);
    this.mirrorCamera.up
      .set(0, 1, 0)
      .applyMatrix4(this.cameraRotation)
      .reflect(this.reflectorNormal);
    this.mirrorCamera.lookAt(this.reflectionTarget);
    this.mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
    this.mirrorCamera.updateMatrixWorld(true);
    this.reflectionMatrix
      .copy(this.reflectionBias)
      .multiply(this.mirrorCamera.projectionMatrix)
      .multiply(this.mirrorCamera.matrixWorldInverse);
  }

  render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    elapsed: number,
    outputTarget: THREE.WebGLRenderTarget | null = null,
    options: { updateReflection?: boolean; forceRefresh?: boolean; moving?: boolean; heroOverlay?: { height: number; seam: number; reducedMotion: boolean } } = {},
  ) {
    const previousTarget = this.renderer.getRenderTarget();
    const previousAutoClear = this.renderer.autoClear;
    const previousScissorTest = this.renderer.getScissorTest();
    const previousToneMapping = this.renderer.toneMapping;
    const previousExposure = this.renderer.toneMappingExposure;
    const previousShadowEnabled = this.renderer.shadowMap.enabled;
    this.renderer.getClearColor(this.savedClearColor);
    const previousClearAlpha = this.renderer.getClearAlpha();
    this.renderer.getViewport(this.savedViewport);
    this.renderer.getScissor(this.savedScissor);

    let passCount = 0;
    let totalCalls = 0;
    let totalTriangles = 0;
    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    try {
      this.renderer.setScissorTest(false);
      this.renderer.autoClear = true;
      this.renderer.shadowMap.enabled = false;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1;

      const foregroundVisibility = this.foregroundVisibilityScratch;
      const visibleForeground = this.visibleForegroundScratch;
      foregroundVisibility.length = this.cleanForeground.length;
      visibleForeground.length = 0;
      if (this.cleanForeground.length) {
        this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this.viewFrustum.setFromProjectionMatrix(this.viewProjection);
      }
      for (let i = 0; i < this.cleanForeground.length; i += 1) {
        const object = this.cleanForeground[i];
        foregroundVisibility[i] = object.visible;
        const bounds = this.foregroundBounds.get(object);
        if (object.visible && (!bounds || this.viewFrustum.intersectsSphere(bounds))) visibleForeground.push(object);
        object.visible = false;
      }

      const frame = this.renderIndex++;
      const refresh = options.forceRefresh || options.moving;
      const shouldUpdateReflection = !this.hasReflectionTexture || refresh ||
        (options.updateReflection ?? frame % (this.profile?.reflectionInterval ?? 1) === 0);
      if (shouldUpdateReflection) {
        this.updateMirrorCamera(camera);
        const visibility = this.reflectionVisibilityScratch;
        visibility.length = this.reflectionExclusions.length;
        for (let i = 0; i < this.reflectionExclusions.length; i += 1) {
          const object = this.reflectionExclusions[i];
          visibility[i] = object.visible;
          object.visible = false;
        }

        this.renderer.setRenderTarget(this.reflectionRaw);
        this.renderer.clear();
        this.renderer.render(scene, this.mirrorCamera);
        passCount += 1;
        this.blur(
          this.reflectionRaw.texture,
          this.reflectionBlurA,
          this.reflectionBlurB,
          this.reflectionWidth,
          this.reflectionHeight,
          (this.mobile ? 1.8 : 2.2) * (this.profile?.reflectionScale ?? 1),
        );
        passCount += 2;
        this.hasReflectionTexture = true;
        for (let i = 0; i < this.reflectionExclusions.length; i += 1) {
          this.reflectionExclusions[i].visible = visibility[i];
        }
      }

      this.reflectionMaterial.setReflection(this.reflectionBlurB.texture);
      this.reflectionMaterial.setReflectionMatrix(this.reflectionMatrix);
      this.renderer.setRenderTarget(this.sceneTarget);
      this.renderer.clear();
      this.renderer.render(scene, camera);
      passCount += 1;

      if (this.compositeMaterial.uniforms.uBloomStrength.value > 0) {
        this.bloomMaterial.uniforms.uInput.value = this.sceneTarget.texture;
        this.renderPass(this.bloomMaterial, this.bloomRaw);
        passCount += 1;
        this.blur(
          this.bloomRaw.texture,
          this.bloomBlurA,
          this.bloomBlurB,
          this.bloomWidth,
          this.bloomHeight,
          (this.mobile ? 2.6 : 3.8) * (this.profile?.bloomScale ?? 1),
        );
        passCount += 2;
      }

      for (let i = 0; i < this.cleanForeground.length; i += 1) {
        this.cleanForeground[i].visible = foregroundVisibility[i];
      }

      this.compositeMaterial.uniforms.uScene.value = this.sceneTarget.texture;
      this.compositeMaterial.uniforms.uBloom.value = this.bloomBlurB.texture;
      this.compositeMaterial.uniforms.uTime.value = elapsed;

      const heroOverlay = options.heroOverlay;
      const merge = visibleForeground.length > 0 && (outputTarget !== null || this.opticalActive || heroOverlay);
      const overlay = this.compositeMaterial.uniforms.uStudioHeroOverlay.value as THREE.Vector4;
      overlay.set(heroOverlay?.seam ?? 0, heroOverlay?.height ?? 0,
        Math.max(560, heroOverlay?.height ?? 0), Number(heroOverlay?.reducedMotion ?? false));
      this.foregroundMergeMaterial.uniforms.uStudioHeroOverlay.value.copy(overlay);
      if (merge) {
        overlay.x = 0;
        // Off-screen or optical-active pass: composite base to temp, encode clean foreground
        // with identical ACESFilmic + sRGB output, and apply unified optical warp before merge.
        this.compositeMaterial.uniforms.uOpticalApplyInComposite.value = 0;
        this.ensureForegroundMergeTargets();
        this.renderPass(this.compositeMaterial, this.compositeTempTarget);
        passCount += 1;

        const childVisibility = this.sceneVisibilityScratch;
        childVisibility.length = scene.children.length;
        for (let i = 0; i < scene.children.length; i += 1) {
          childVisibility[i] = scene.children[i].visible;
        }
        const background = scene.background;
        scene.background = null;
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.setRenderTarget(this.foregroundTarget);
        this.renderer.clear(true, true, false);
        this.renderer.autoClear = false;
        for (let foregroundIndex = 0; foregroundIndex < visibleForeground.length; foregroundIndex += 1) {
          const foreground = visibleForeground[foregroundIndex];
          for (let childIndex = 0; childIndex < scene.children.length; childIndex += 1) {
            scene.children[childIndex].visible = scene.children[childIndex] === foreground;
          }
          this.renderer.render(scene, camera);
          passCount += 1;
        }
        scene.background = background;
        for (let i = 0; i < scene.children.length; i += 1) {
          scene.children[i].visible = childVisibility[i];
        }

        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1;
        this.foregroundMergeMaterial.uniforms.uBase.value = this.compositeTempTarget!.texture;
        this.foregroundMergeMaterial.uniforms.uForeground.value = this.foregroundTarget!.texture;
        // Off-screen render targets disable Three.js sRGBTransferOETF in <colorspace_fragment>;
        // force sRGB transfer so portal/approach foreground luminance matches screen output 1:1.
        this.foregroundMergeMaterial.uniforms.uForceSrgbEncode.value = outputTarget !== null ? 1 : 0;
        this.renderPass(this.foregroundMergeMaterial, outputTarget);
        passCount += 1;
      } else {
        this.compositeMaterial.uniforms.uOpticalApplyInComposite.value = 1;
        this.renderPass(this.compositeMaterial, outputTarget);
        passCount += 1;

        if (visibleForeground.length > 0) {
          const childVisibility = this.sceneVisibilityScratch;
          childVisibility.length = scene.children.length;
          for (let i = 0; i < scene.children.length; i += 1) {
            childVisibility[i] = scene.children[i].visible;
          }
          const background = scene.background;
          scene.background = null;
          this.renderer.autoClear = false;
          this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
          this.renderer.toneMappingExposure = 1;
          this.renderer.setRenderTarget(outputTarget);
          this.renderer.clearDepth();
          for (let foregroundIndex = 0; foregroundIndex < visibleForeground.length; foregroundIndex += 1) {
            const foreground = visibleForeground[foregroundIndex];
            for (let childIndex = 0; childIndex < scene.children.length; childIndex += 1) {
              scene.children[childIndex].visible = scene.children[childIndex] === foreground;
            }
            this.renderer.render(scene, camera);
            passCount += 1;
          }
          scene.background = background;
          for (let i = 0; i < scene.children.length; i += 1) {
            scene.children[i].visible = childVisibility[i];
          }
        }
      }
      this.lastPassCount = passCount;
      totalCalls = this.renderer.info.render.calls;
      totalTriangles = this.renderer.info.render.triangles;
      this.lastDrawCalls = totalCalls;
      this.lastTriangles = totalTriangles;
    } finally {
      this.renderer.info.autoReset = prevAutoReset;
      this.renderer.shadowMap.enabled = previousShadowEnabled;
      this.renderer.toneMapping = previousToneMapping;
      this.renderer.toneMappingExposure = previousExposure;
      this.renderer.autoClear = previousAutoClear;
      this.renderer.setClearColor(this.savedClearColor, previousClearAlpha);
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.setViewport(this.savedViewport);
      this.renderer.setScissor(this.savedScissor);
      this.renderer.setScissorTest(previousScissorTest);
    }
  }

  dispose() {
    this.untrackCallbacks.forEach(untrack => untrack());
    this.untrackCallbacks.length = 0;
    this.reflectionMaterial.uniforms.uReflection.value = null;
    this.sceneTarget.dispose();
    this.reflectionRaw.dispose();
    this.reflectionBlurA.dispose();
    this.reflectionBlurB.dispose();
    this.bloomRaw.dispose();
    this.bloomBlurA.dispose();
    this.bloomBlurB.dispose();
    this.compositeTempTarget?.dispose();
    this.foregroundTarget?.dispose();
    this.passQuad.geometry.dispose();
    this.blurMaterial.dispose();
    this.bloomMaterial.dispose();
    this.compositeMaterial.dispose();
    this.foregroundMergeMaterial.dispose();
    this.passScene.clear();
  }
}
