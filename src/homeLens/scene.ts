import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  decodeBlobToImage,
  HOME_LENS_PREVIEW_SOURCES,
  preloadHomeLensAssets,
  reportHomeLensStage,
  type PreviewId,
} from './assets';
import { homeLensConfig } from './config';

const ENABLE_LENS_INTERACTION = true;
const HOVER_INTENT_MS = 180;
const BUTTON_PRESS_DEPTH = 0.012;
const BASE_EXPOSURE = 1.28;

const navNodeIds: Record<string, PreviewId> = {
  Nav_Business: 'business-marketing',
  Nav_Brand: 'shop-brand-films',
  Nav_Wedding: 'weddings-events',
  Nav_Work: 'our-work',
};

interface NavButtonState {
  id: PreviewId;
  mesh: THREE.Mesh;
  baseZ: number;
  press: number;
}

function createNavigationTexture(labelRadius: number, navigationRadius: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 1536;
  const context = canvas.getContext('2d');

  if (!context) throw new Error('Unable to create the lens navigation texture');

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#e5e4e2';
  context.font = '500 38px "DM Sans", Arial, sans-serif';
  context.shadowColor = 'rgba(0, 0, 0, 0.9)';
  context.shadowBlur = 12;

  const drawCurvedLabel = (lines: string[], angle: number) => {
    const center = canvas.width / 2;
    const radius = (labelRadius / navigationRadius) * center;
    lines.forEach((line, lineIndex) => {
      const chars = line.split('');
      const charWidths = chars.map(char => context.measureText(char).width);
      const totalWidth = charWidths.reduce((sum, width) => sum + width, 0);
      const radialOffset = (lineIndex - (lines.length - 1) / 2) * 42;
      const span = totalWidth / Math.max(radius + radialOffset, 1);
      chars.forEach((char, charIndex) => {
        const previousWidth = charWidths.slice(0, charIndex).reduce((sum, width) => sum + width, 0);
        const theta = angle - span / 2 + (previousWidth + charWidths[charIndex] / 2) / Math.max(radius + radialOffset, 1);
        context.save();
        context.translate(
          center + Math.cos(theta) * (radius + radialOffset),
          center - Math.sin(theta) * (radius + radialOffset),
        );
        context.rotate(-theta + Math.PI / 2);
        context.fillText(char, 0, 0);
        context.restore();
      });
    });
  };

  drawCurvedLabel(['BUSINESS', 'MARKETING'], 135 * Math.PI / 180);
  drawCurvedLabel(['SHOP &', 'BRAND FILMS'], 45 * Math.PI / 180);
  drawCurvedLabel(['WEDDINGS', '& EVENTS'], -45 * Math.PI / 180);
  drawCurvedLabel(['OUR WORK'], -135 * Math.PI / 180);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function abortError() {
  return new DOMException('Homepage lens mount aborted', 'AbortError');
}

function normalizeAnimationClip(source: THREE.AnimationClip) {
  const clip = source.clone();
  let firstKeyframe = Number.POSITIVE_INFINITY;

  clip.tracks.forEach(track => {
    if (track.times.length > 0) firstKeyframe = Math.min(firstKeyframe, track.times[0]);
  });

  if (Number.isFinite(firstKeyframe) && firstKeyframe !== 0) {
    clip.tracks.forEach(track => {
      for (let index = 0; index < track.times.length; index += 1) {
        track.times[index] -= firstKeyframe;
      }
    });
  }

  clip.resetDuration();
  return clip;
}

function disposeModel(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
      materials.add(material);
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) textures.add(value);
      });
    });
  });

  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

export interface HomeLensMountOptions {
  deferReveal?: boolean;
}

export async function mountHomeLensScene(
  host: HTMLElement,
  signal: AbortSignal,
  options: HomeLensMountOptions = {},
) {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
  const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shouldReveal = !(options.deferReveal && !prefersReducedMotion);
  let disposed = false;

  const canvas = document.createElement('canvas');
  canvas.className = 'home-lens-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x121212, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = shouldReveal ? BASE_EXPOSURE : 0.28;
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x121212);

  // Reflections are used only by the model materials. The environment itself
  // is never drawn, keeping the homepage background clean #121212 studio dark.
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentTarget = pmrem.fromScene(environment, 0.04);
  environment.dispose();
  pmrem.dispose();
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.72;

  const camera = new THREE.PerspectiveCamera(
    mobile ? homeLensConfig.camera.mobileFov : homeLensConfig.camera.desktopFov,
    1,
    homeLensConfig.camera.near,
    homeLensConfig.camera.far,
  );
  camera.position.set(0, 1.22, 7.08);
  camera.lookAt(0, 1.62, 0);

  const loader = new GLTFLoader();
  const previewIds = Object.keys(HOME_LENS_PREVIEW_SOURCES) as PreviewId[];
  const { modelBuffer, previewBlobs } = await preloadHomeLensAssets();
  if (signal.aborted) {
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw abortError();
  }

  reportHomeLensStage('parsing', 0.84);
  const [gltf, ...decodedImages] = await Promise.all([
    loader.parseAsync(modelBuffer, '/assets/models/'),
    ...previewIds.map(id => decodeBlobToImage(previewBlobs[id])),
  ]);
  const previewTextures = Object.fromEntries(
    previewIds.map((id, index) => {
      const texture = new THREE.Texture(decodedImages[index]);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = maxAnisotropy;
      texture.needsUpdate = true;
      return [id, texture];
    }),
  ) as Record<PreviewId, THREE.Texture>;
  if (signal.aborted) {
    disposeModel(gltf.scene);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw abortError();
  }

  const model = gltf.scene;
  model.name = 'MYBIInteractiveLensGLB';
  const irisBlades: THREE.Mesh[] = [];
  const navButtons = new Map<PreviewId, NavButtonState>();

  // Centre the Blender export inside a neutral holder so future interaction
  // can move the lens without changing its original mesh transforms.
  const sourceModelBounds = new THREE.Box3().setFromObject(model);
  const modelCentre = sourceModelBounds.getCenter(new THREE.Vector3());
  model.position.sub(modelCentre);

  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.frustumCulled = true;
    object.castShadow = false;
    object.receiveShadow = false;

    if (object.name.startsWith('Iris_Blade_')) {
      irisBlades.push(object);
      // Each exported blade owns one Aperture_Close morph target. Weight 0 is
      // the authored, fully open state and must not obstruct the optical seat.
      if (object.morphTargetInfluences) object.morphTargetInfluences[0] = 0;
      // Hide only while the preview stack is assembled. This verifies that no
      // procedural aperture geometry is involved in rendering the preview.
      object.visible = false;
    }
    const navId = navNodeIds[object.name];
    if (navId) {
      object.visible = true;
      navButtons.set(navId, { id: navId, mesh: object, baseZ: object.position.z, press: 0 });
    }

    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) {
          value.anisotropy = Math.max(value.anisotropy, maxAnisotropy);
          value.needsUpdate = true;
        }
      });

      if (material instanceof THREE.MeshStandardMaterial) {
        material.envMapIntensity = 0.9;

        if (object.name.startsWith('Iris_Blade_')) {
          material.color.set(0x161a20);
          material.metalness = 0.62;
          material.roughness = 0.46;
          material.emissive.set(0x07090d);
          material.emissiveIntensity = 0.32;
          material.side = THREE.DoubleSide;
        }

        material.needsUpdate = true;
      }
    });
  });

  const normalizedClips = new Map(
    gltf.animations.map(source => [source.name, normalizeAnimationClip(source)]),
  );
  const openClip = normalizedClips.get('Lens_Open');
  const closeClip = normalizedClips.get('Lens_Close');
  if (!openClip || !closeClip) {
    disposeModel(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    environmentTarget.dispose();
    renderer.dispose();
    canvas.remove();
    throw new Error('The animated lens requires Lens_Open and Lens_Close clips.');
  }

  const mixer = new THREE.AnimationMixer(model);
  const openAction = mixer.clipAction(openClip);
  const closeAction = mixer.clipAction(closeClip);
  openAction.setLoop(THREE.LoopOnce, 1);
  openAction.clampWhenFinished = true;
  closeAction.setLoop(THREE.LoopOnce, 1);
  closeAction.clampWhenFinished = true;

  // Apply the final authored frame of Lens_Close immediately. The closed pose
  // uses the Aperture_Shut morph target rather than rotating blade objects.
  closeAction.reset();
  closeAction.play();
  closeAction.time = closeClip.duration;
  closeAction.paused = true;
  mixer.update(0);
  irisBlades.forEach(blade => {
    if (!blade.morphTargetInfluences) return;
    blade.morphTargetInfluences[0] = 0;
    blade.morphTargetInfluences[1] = 1;
  });

  const lensHolder = new THREE.Group();
  lensHolder.name = 'MYBIInteractiveLensHolder';
  lensHolder.add(model);
  lensHolder.position.set(
    mobile ? homeLensConfig.composition.mobileX : homeLensConfig.composition.desktopX,
    homeLensConfig.composition.y,
    homeLensConfig.composition.z,
  );
  const baseLensScale = mobile ? homeLensConfig.composition.mobileScale : homeLensConfig.composition.desktopScale;
  lensHolder.scale.setScalar(baseLensScale);
  // Step 1 deliberately uses a perfectly straight front-facing orientation.
  lensHolder.rotation.set(0, 0, 0);
  scene.add(lensHolder);

  model.updateMatrixWorld(true);
  const outerRing = model.getObjectByName('Outer_Focus_Ring_Precision_Knurl');
  const opticalSeat = model.getObjectByName('Glass_Seat_Trim');
  const innerRetaining = model.getObjectByName('Inner_Retaining_Rings');
  const outerRim = model.getObjectByName('Outer_Rim_Trim');
  const measuredOuterSize = outerRing
    ? new THREE.Box3().setFromObject(outerRing).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(1.285312, 1.285312, 0);
  const measuredOpticalSize = opticalSeat
    ? new THREE.Box3().setFromObject(opticalSeat).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(0.707925, 0.707963, 0);
  const measuredInnerRetainingSize = innerRetaining
    ? new THREE.Box3().setFromObject(innerRetaining).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(0.850, 0.850, 0);
  const measuredOuterRimSize = outerRim
    ? new THREE.Box3().setFromObject(outerRim).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(1.250, 1.250, 0);
  const opticalRadius = Math.min(measuredOpticalSize.x, measuredOpticalSize.y) * 0.5 * 0.98;
  const navigationInnerRadius = Math.min(measuredInnerRetainingSize.x, measuredInnerRetainingSize.y) * 0.5;
  const navigationOuterRadius = Math.min(measuredOuterRimSize.x, measuredOuterRimSize.y) * 0.5;
  const navigationLabelRadius = (navigationInnerRadius + navigationOuterRadius) * 0.5;
  const normalizedModelBounds = new THREE.Box3().setFromObject(model);
  const frontZ = (normalizedModelBounds.max.z - lensHolder.position.z) / lensHolder.scale.z;
  const depthStep = measuredOuterSize.z > 0 ? measuredOuterSize.z * 0.12 : 0.003;
  const bladeBackZ = irisBlades.reduce((backZ, blade) => {
    const bounds = new THREE.Box3().setFromObject(blade);
    const localBackZ = (bounds.min.z - lensHolder.position.z) / lensHolder.scale.z;
    return Math.min(backZ, localBackZ);
  }, Number.POSITIVE_INFINITY);
  const previewZ = Number.isFinite(bladeBackZ) ? bladeBackZ - Math.max(depthStep * 0.5, 0.001) : frontZ;

  Object.values(previewTextures).forEach(texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
  });
  const opticalStack = new THREE.Group();
  opticalStack.name = 'MYBIOpticalPreviewStack';

  const previewGeometry = new THREE.CircleGeometry(opticalRadius, 128);
  const previewMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      previewMap: { value: previewTextures['business-marketing'] },
      exposure: { value: 0.68 },
      previewOpacity: { value: 0 },
      previewTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D previewMap;
      uniform float exposure;
      uniform float previewOpacity;
      uniform float previewTime;
      varying vec2 vUv;
      void main() {
        vec2 movingUv = (vUv - 0.5) * 0.94 + 0.5;
        movingUv.x += sin(previewTime * 0.24) * 0.018;
        movingUv.y += cos(previewTime * 0.17) * 0.008;
        vec2 centered = movingUv - 0.5;
        float distanceFromCenter = length(centered) * 2.0;
        float vignette = smoothstep(1.05, 0.28, distanceFromCenter);
        vec3 image = texture2D(previewMap, movingUv).rgb;
        vec3 cool = vec3(0.76, 0.88, 1.0);
        vec3 burgundy = vec3(0.48, 0.08, 0.18);
        float sideMix = smoothstep(0.1, 0.94, movingUv.x);
        vec3 coating = mix(cool, burgundy, sideMix);
        image = mix(image, image * coating, 0.20);
        image *= exposure * (0.40 + vignette * 0.60);
        gl_FragColor = vec4(image, previewOpacity);
      }
    `,
    toneMapped: true,
  });
  const previewDisc = new THREE.Mesh(previewGeometry, previewMaterial);
  previewDisc.name = 'BusinessMarketingPreview';
  // The image is physically behind every authored iris blade. Depth testing,
  // rather than a masking trick, lets the real GLB aperture reveal it.
  previewDisc.position.z = previewZ;
  previewDisc.renderOrder = 1;
  previewDisc.visible = true;
  opticalStack.add(previewDisc);

  const glassGeometry = new THREE.CircleGeometry(opticalRadius, 128);
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x162533,
    metalness: 0,
    roughness: 0.08,
    transmission: 0.62,
    transparent: true,
    opacity: 0.19,
    thickness: 0.09,
    ior: 1.48,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.15,
    depthWrite: false,
  });
  const glass = new THREE.Mesh(glassGeometry, glassMaterial);
  glass.name = 'OpticalGlass';
  glass.position.z = frontZ + depthStep * 2;
  glass.renderOrder = 3;
  glass.visible = true;
  opticalStack.add(glass);

  const coatingGeometry = new THREE.CircleGeometry(opticalRadius * 0.99, 128);
  const coatingMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vec2 p = vUv - 0.5;
        float edge = smoothstep(0.18, 0.72, length(p) * 2.0);
        float leftSweep = smoothstep(0.58, 0.02, vUv.x) * smoothstep(0.02, 0.50, vUv.y);
        float rightSweep = smoothstep(0.42, 0.98, vUv.x) * smoothstep(0.95, 0.34, vUv.y);
        vec3 blue = vec3(0.10, 0.52, 0.84) * leftSweep;
        vec3 wine = vec3(0.62, 0.04, 0.22) * rightSweep;
        float alpha = (leftSweep + rightSweep) * edge * 0.10;
        gl_FragColor = vec4(blue + wine, alpha);
      }
    `,
    toneMapped: false,
  });
  const coating = new THREE.Mesh(coatingGeometry, coatingMaterial);
  coating.name = 'OpticalCoating';
  coating.position.z = frontZ + depthStep * 3;
  coating.renderOrder = 4;
  coating.visible = true;
  opticalStack.add(coating);

  const highlightGeometry = new THREE.TorusGeometry(opticalRadius * 0.92, 0.0045, 8, 96, 1.02);
  const highlightMaterial = new THREE.MeshBasicMaterial({
    color: 0xdce9f1,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    toneMapped: false,
  });
  const highlight = new THREE.Mesh(highlightGeometry, highlightMaterial);
  highlight.name = 'GlassHighlight';
  highlight.position.z = frontZ + depthStep * 4;
  highlight.rotation.z = 1.94;
  highlight.renderOrder = 5;
  highlight.visible = true;
  opticalStack.add(highlight);

  let navigationTexture = createNavigationTexture(navigationLabelRadius, navigationOuterRadius);
  const navigationGeometry = new THREE.CircleGeometry(navigationOuterRadius, 128);
  const navigationMaterial = new THREE.MeshBasicMaterial({
    map: navigationTexture,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.02,
    toneMapped: false,
  });
  const navigationOverlay = new THREE.Mesh(navigationGeometry, navigationMaterial);
  navigationOverlay.name = 'LensNavigationLabels';
  navigationOverlay.position.z = frontZ + depthStep * 5;
  navigationOverlay.renderOrder = 6;
  navigationOverlay.visible = false;
  opticalStack.add(navigationOverlay);

  const segmentDefinitions: Array<{ id: PreviewId; centerAngle: number }> = [
    { id: 'business-marketing', centerAngle: 135 * Math.PI / 180 },
    { id: 'shop-brand-films', centerAngle: 45 * Math.PI / 180 },
    { id: 'weddings-events', centerAngle: -45 * Math.PI / 180 },
    { id: 'our-work', centerAngle: -135 * Math.PI / 180 },
  ];
  const navigationHitMeshes: THREE.Mesh[] = [];
  const quadrantArc = Math.PI * 0.5;
  const sectorGap = quadrantArc * 0.08;
  segmentDefinitions.forEach(({ id, centerAngle }) => {
    const sectorStart = centerAngle - quadrantArc * 0.5 + sectorGap * 0.5;
    const sectorLength = quadrantArc - sectorGap;
    const hitGeometry = new THREE.RingGeometry(
      navigationInnerRadius,
      navigationOuterRadius,
      64,
      1,
      sectorStart,
      sectorLength,
    );
    const hitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });
    const hitMesh = new THREE.Mesh(hitGeometry, hitMaterial);
    hitMesh.name = `NavigationHit-${id}`;
    hitMesh.position.z = frontZ + depthStep * 6;
    hitMesh.renderOrder = 7;
    hitMesh.userData.previewId = id;
    navigationHitMeshes.push(hitMesh);
    opticalStack.add(hitMesh);
  });

  const selectionArcs = new Map<PreviewId, THREE.Mesh>();
  segmentDefinitions.forEach(({ id, centerAngle }) => {
    const selectionArc = new THREE.TorusGeometry(
      navigationLabelRadius,
      (navigationOuterRadius - navigationInnerRadius) * 0.04,
      8,
      96,
      quadrantArc * 0.72,
    );
    selectionArc.rotateZ(centerAngle - quadrantArc * 0.36);
    const selectionMaterial = new THREE.MeshBasicMaterial({
      color: 0x9b2946,
      transparent: true,
      opacity: id === 'business-marketing' ? 0.95 : 0,
      depthWrite: false,
      toneMapped: false,
    });
    const selection = new THREE.Mesh(selectionArc, selectionMaterial);
    selection.name = `NavigationSelection-${id}`;
    selection.position.z = frontZ + depthStep * 7;
    selection.renderOrder = 8;
    selectionArcs.set(id, selection);
    opticalStack.add(selection);
  });

  lensHolder.add(opticalStack);
  // Part 3 enables only the optical preview layers. Navigation typography and
  // generated hit geometry remain disabled; interaction uses the real GLB
  // Nav_* meshes introduced in Part 2.
  opticalStack.visible = true;
  navigationOverlay.visible = false;
  navigationHitMeshes.forEach(mesh => { mesh.visible = false; });
  selectionArcs.forEach(mesh => { mesh.visible = false; });
  irisBlades.forEach(blade => { blade.visible = true; });

  const ambient = new THREE.AmbientLight(0x536878, 0.12);
  const key = new THREE.DirectionalLight(0xe5e4e2, 2.15);
  key.position.set(-4.8, 6.2, 7.2);
  const coolRim = new THREE.DirectionalLight(0x7892a3, 1.35);
  coolRim.position.set(5.2, 1.8, 4.8);
  const burgundyRim = new THREE.PointLight(0x7b1d36, 7.5, 10, 2);
  burgundyRim.position.set(-3.8, -1.8, 3.2);
  const topGlint = new THREE.PointLight(0xffffff, 4.5, 8, 2);
  topGlint.position.set(-1.4, 4.7, 4.4);
  scene.add(ambient, key, coolRim, burgundyRim, topGlint);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(2, 2);
  const navRaycastTargets = Array.from(navButtons.values(), button => button.mesh);
  let revealActive = shouldReveal;
  let revealProgress = shouldReveal ? 1 : 0;
  if (!shouldReveal) {
    lensHolder.scale.setScalar(baseLensScale * 0.955);
  }
  let candidateButton: PreviewId | null = null;
  let candidateSince = 0;
  let activeButton: PreviewId | null = null;
  let displayedPreview: PreviewId = 'business-marketing';
  let pendingPreview: PreviewId | null = null;
  let previewOpacity = 0;
  let previewOpacityTarget = 0;
  let previousFrame = performance.now();
  let animationFrame = 0;
  type LensMotion = 'closed' | 'opening' | 'open' | 'closing';
  let lensMotion: LensMotion = 'closed';
  let queuedOpen = false;
  let queuedClose = false;

  function playOpenAnimation() {
    if (lensMotion === 'opening' || lensMotion === 'open') return;
    if (lensMotion === 'closing') {
      queuedOpen = true;
      return;
    }
    queuedOpen = false;
    queuedClose = false;
    closeAction.stop();
    openAction.reset();
    openAction.paused = false;
    openAction.timeScale = prefersReducedMotion ? 4 : 1;
    openAction.play();
    lensMotion = 'opening';
  }

  function playCloseAnimation() {
    if (lensMotion === 'closing' || lensMotion === 'closed') return;
    if (lensMotion === 'opening') {
      queuedClose = true;
      return;
    }
    queuedClose = false;
    queuedOpen = false;
    openAction.stop();
    closeAction.reset();
    closeAction.paused = false;
    closeAction.timeScale = prefersReducedMotion ? 4 : 1;
    closeAction.play();
    lensMotion = 'closing';
  }

  function onMixerFinished(event: { action: THREE.AnimationAction }) {
    if (event.action === openAction) {
      lensMotion = 'open';
      if (queuedClose || activeButton === null) playCloseAnimation();
      return;
    }
    if (event.action === closeAction) {
      lensMotion = 'closed';
      if (queuedOpen || activeButton !== null) playOpenAnimation();
    }
  }
  mixer.addEventListener('finished', onMixerFinished);

  function setCandidate(id: PreviewId | null, now = performance.now()) {
    if (id === candidateButton) return;
    candidateButton = id;
    candidateSince = now;
    canvas.style.cursor = id ? 'pointer' : '';
    if (id === null) {
      activeButton = null;
      pendingPreview = null;
      previewOpacityTarget = 0;
      queuedOpen = false;
      playCloseAnimation();
    }
  }

  function findPreviewAtPointer(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(navRaycastTargets, false)[0];
    setCandidate(hit ? navNodeIds[hit.object.name] : null);
  }

  function closePreview() {
    setCandidate(null);
  }

  function render(now = performance.now()) {
    if (disposed) return;
    const delta = Math.min(0.05, Math.max(0.001, (now - previousFrame) / 1000));
    previousFrame = now;

    if (candidateButton !== null && candidateButton !== activeButton &&
        now - candidateSince >= HOVER_INTENT_MS) {
      activeButton = candidateButton;
      if (candidateButton !== displayedPreview) {
        pendingPreview = candidateButton;
        previewOpacityTarget = 0;
      }
      queuedClose = false;
      playOpenAnimation();
    }

    const buttonEase = prefersReducedMotion ? 1 : 1 - Math.exp(-delta * 15);
    navButtons.forEach(button => {
      const targetPress = button.id === activeButton ? 1 : 0;
      button.press += (targetPress - button.press) * buttonEase;
      button.mesh.position.z = button.baseZ - BUTTON_PRESS_DEPTH * button.press;
      const materials = Array.isArray(button.mesh.material)
        ? button.mesh.material
        : [button.mesh.material];
      materials.forEach(material => {
        if (!(material instanceof THREE.MeshStandardMaterial)) return;
        material.emissive.set(0x7b1d36);
        material.emissiveIntensity = button.press * 0.52;
      });
    });

    mixer.update(delta);

    const openDuration = openAction.getClip().duration;
    const openingProgress = openDuration > 0 ? openAction.time / openDuration : 0;
    const apertureHasRevealedPreview = lensMotion === 'open' ||
      (lensMotion === 'opening' && openingProgress >= 0.35);

    // A destination change first fades the current image down, swaps the map
    // near black, then fades the new destination back through the open iris.
    if (pendingPreview !== null && previewOpacity <= 0.035) {
      displayedPreview = pendingPreview;
      previewMaterial.uniforms.previewMap.value = previewTextures[displayedPreview];
      previewDisc.name = `${displayedPreview}-preview`;
      pendingPreview = null;
    }

    if (activeButton !== null && apertureHasRevealedPreview && pendingPreview === null) {
      previewOpacityTarget = 1;
    } else if (lensMotion === 'closing' || lensMotion === 'closed' || activeButton === null) {
      previewOpacityTarget = 0;
    }

    const previewEase = prefersReducedMotion ? 1 : 1 - Math.exp(-delta * 9);
    previewOpacity += (previewOpacityTarget - previewOpacity) * previewEase;
    previewMaterial.uniforms.previewOpacity.value = previewOpacity;
    previewMaterial.uniforms.previewTime.value = now / 1000;

    if (revealActive && revealProgress < 1) {
      revealProgress = Math.min(1, revealProgress + delta / 0.85);
      const easedReveal = 1 - Math.pow(1 - revealProgress, 3);
      lensHolder.scale.setScalar(baseLensScale * (0.955 + 0.045 * easedReveal));
      renderer.toneMappingExposure = 0.28 + (BASE_EXPOSURE - 0.28) * easedReveal;
    }

    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(render);
  }

  function reveal() {
    if (disposed || revealActive) return;
    revealActive = true;
    if (prefersReducedMotion) {
      revealProgress = 1;
      lensHolder.scale.setScalar(baseLensScale);
      renderer.toneMappingExposure = BASE_EXPOSURE;
    }
  }

  function fit() {
    if (disposed) return;
    const bounds = host.getBoundingClientRect();
    const width = Math.max(1, Math.round(bounds.width));
    const height = Math.max(1, Math.round(bounds.height));
    const narrow = width < 768;
    camera.fov = narrow ? homeLensConfig.camera.mobileFov : homeLensConfig.camera.desktopFov;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resizeObserver.disconnect();
    cancelAnimationFrame(animationFrame);
    if (ENABLE_LENS_INTERACTION) {
      canvas.removeEventListener('pointermove', findPreviewAtPointer);
      canvas.removeEventListener('pointerleave', closePreview);
    }
    signal.removeEventListener('abort', dispose);
    mixer.removeEventListener('finished', onMixerFinished);
    disposeModel(model);
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    navigationTexture.dispose();
    previewGeometry.dispose();
    previewMaterial.dispose();
    glassGeometry.dispose();
    glassMaterial.dispose();
    coatingGeometry.dispose();
    coatingMaterial.dispose();
    highlightGeometry.dispose();
    highlightMaterial.dispose();
    navigationGeometry.dispose();
    navigationMaterial.dispose();
    scene.clear();
    environmentTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }

  reportHomeLensStage('compiling', 0.94);
  Object.values(previewTextures).forEach(texture => renderer.initTexture(texture));
  await renderer.compileAsync(scene, camera);
  if (signal.aborted) {
    dispose();
    throw abortError();
  }

  const resizeObserver = new ResizeObserver(fit);
  signal.addEventListener('abort', dispose, { once: true });
  if (ENABLE_LENS_INTERACTION) {
    canvas.addEventListener('pointermove', findPreviewAtPointer, { passive: true });
    canvas.addEventListener('pointerleave', closePreview, { passive: true });
  }
  resizeObserver.observe(host);
  fit();
  reportHomeLensStage('ready', 1);
  animationFrame = requestAnimationFrame(render);

  return { dispose, render, reveal };
}
