import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  decodeBlobToImage,
  HOME_LENS_PREVIEW_SOURCES,
  preloadHomeLensAssets,
  reportHomeLensStage,
  warmBackgroundStudioAssets,
  type PreviewId,
} from './assets';
import { homeLensConfig } from './config';
import { createLiveStudioPortal, type LiveStudioPortal } from './livePortal';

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

const segmentSpecs: ReadonlyArray<{
  id: PreviewId;
  lines: string[];
  centerAngle: number;
  path: string;
}> = [
  { id: 'business-marketing', lines: ['BUSINESS', 'MARKETING'], centerAngle: (135 * Math.PI) / 180, path: '/services/' },
  { id: 'shop-brand-films', lines: ['SHOP &', 'BRAND FILMS'], centerAngle: (45 * Math.PI) / 180, path: '/brand-films/' },
  { id: 'weddings-events', lines: ['WEDDINGS', '& EVENTS'], centerAngle: (-45 * Math.PI) / 180, path: '/weddings-events/' },
  { id: 'our-work', lines: ['OUR WORK'], centerAngle: (-135 * Math.PI) / 180, path: '/work/' },
];

const segmentPaths = Object.fromEntries(
  segmentSpecs.map(spec => [spec.id, spec.path]),
) as Record<PreviewId, string>;

interface NavButtonState {
  id: PreviewId;
  mesh: THREE.Mesh;
  baseZ: number;
  press: number;
  labelMaterial?: THREE.MeshBasicMaterial;
  accentMaterial?: THREE.MeshBasicMaterial;
}

function createQuadrantLabelTexture(
  lines: string[],
  angle: number,
  labelRadius: number,
  outerRadius: number,
  maxAnisotropy: number,
) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const context = canvas.getContext('2d');

  if (!context) throw new Error('Unable to create the lens navigation texture');

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#e5e4e2';
  const fontSize = lines.length > 1 ? 29 : 34;
  context.font = `600 ${fontSize}px "Host Grotesk", "DM Sans", Arial, sans-serif`;
  context.shadowColor = 'rgba(0, 0, 0, 0.9)';
  context.shadowBlur = 7;

  const center = canvas.width / 2;
  const baseRadius = (labelRadius / outerRadius) * center;
  const lineStep = 36;
  const letterSpacing = 2.0;
  const isBottomHalf = Math.sin(angle) < 0;

  lines.forEach((line, lineIndex) => {
    const chars = line.split('');
    const charWidths = chars.map(char => context.measureText(char).width + letterSpacing);
    const totalWidth = Math.max(0, charWidths.reduce((sum, width) => sum + width, 0) - letterSpacing);
    // Keep line 0 visually above line 1 on both top and bottom halves of the bezel.
    const radialOffset = isBottomHalf
      ? (lineIndex - (lines.length - 1) / 2) * lineStep
      : ((lines.length - 1) / 2 - lineIndex) * lineStep;
    const radius = Math.max(baseRadius + radialOffset, 1);
    let cursor = 0;

    chars.forEach((char, charIndex) => {
      const charAdvance = charWidths[charIndex];
      const charCenterOffset = cursor + (charAdvance - letterSpacing) / 2;
      cursor += charAdvance;

      const arcOffset = (charCenterOffset - totalWidth / 2) / radius;
      const theta = isBottomHalf ? angle + arcOffset : angle - arcOffset;

      context.save();
      context.translate(
        center + Math.cos(theta) * radius,
        center - Math.sin(theta) * radius,
      );
      context.rotate(isBottomHalf ? -Math.PI / 2 - theta : Math.PI / 2 - theta);
      context.fillText(char, 0, 0);
      context.restore();
    });
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = maxAnisotropy;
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
  onNavigate?: (path: string) => void;
  onActiveChange?: (id: PreviewId | null) => void;
  onTransitionStart?: (path: string) => Promise<void> | void;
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
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x121212, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = shouldReveal ? BASE_EXPOSURE : 0.28;
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = null;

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
  model.name = 'MYBICinemaLensFinalGLB';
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

  lensHolder.updateMatrixWorld(true);
  const outerRing = model.getObjectByName('MYBI_V5_Static_Outer_Rim')
    ?? model.getObjectByName('Outer_Focus_Ring_Precision_Knurl')
    ?? model.getObjectByName('Outer_Focus_Ring');
  const opticalSeat = model.getObjectByName('Glass_Seat_Trim');
  const innerRetaining = model.getObjectByName('Inner_Retaining_Rings');
  const outerRim = model.getObjectByName('Outer_Rim_Trim');
  const measuredOuterSize = outerRing
    ? new THREE.Box3().setFromObject(outerRing).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(1.2913, 1.2913, 0.0193);
  const measuredOpticalSize = opticalSeat
    ? new THREE.Box3().setFromObject(opticalSeat).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(0.707925, 0.707963, 0);
  const measuredInnerRetainingSize = innerRetaining
    ? new THREE.Box3().setFromObject(innerRetaining).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(0.850, 0.850, 0);
  const measuredOuterRimSize = outerRim
    ? new THREE.Box3().setFromObject(outerRim).getSize(new THREE.Vector3()).divideScalar(lensHolder.scale.x)
    : new THREE.Vector3(1.250, 1.250, 0);
  const opticalRadius = Math.min(measuredOpticalSize.x, measuredOpticalSize.y) * 0.5 * 0.955;
  const navigationInnerRadius = Math.min(measuredInnerRetainingSize.x, measuredInnerRetainingSize.y) * 0.5;
  const navigationOuterRadius = Math.min(measuredOuterRimSize.x, measuredOuterRimSize.y) * 0.5;
  const measuredNavOuterRadius = Array.from(navButtons.values()).reduce((maxR, button) => {
    button.mesh.geometry.computeBoundingBox();
    const box = button.mesh.geometry.boundingBox;
    if (!box) return maxR;
    return Math.max(
      maxR,
      Math.abs(box.min.x),
      Math.abs(box.max.x),
      Math.abs(box.min.y),
      Math.abs(box.max.y),
    );
  }, 0);
  const buttonBezelOuterRadius = measuredNavOuterRadius > navigationInnerRadius
    ? Math.min(measuredNavOuterRadius, navigationOuterRadius)
    : navigationOuterRadius;
  const navigationLabelRadius = (navigationInnerRadius + buttonBezelOuterRadius) * 0.5;
  const normalizedModelBounds = new THREE.Box3().setFromObject(model);
  const frontZ = (normalizedModelBounds.max.z - lensHolder.position.z) / lensHolder.scale.z;
  const depthStep = measuredOuterSize.z > 0 ? measuredOuterSize.z * 0.12 : 0.003;
  const bladeBackZ = irisBlades.reduce((backZ, blade) => {
    const bounds = new THREE.Box3().setFromObject(blade);
    const localBackZ = (bounds.min.z - lensHolder.position.z) / lensHolder.scale.z;
    return Math.min(backZ, localBackZ);
  }, Number.POSITIVE_INFINITY);
  const previewZ = Number.isFinite(bladeBackZ) ? bladeBackZ - Math.max(depthStep * 0.5, 0.007) : frontZ;

  Object.values(previewTextures).forEach(texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
  });
  const opticalStack = new THREE.Group();
  opticalStack.name = 'MYBIOpticalPreviewStack';

  const domeScaleZ = 0.14;
  const previewGeometry = new THREE.SphereGeometry(opticalRadius, 96, 48, 0, Math.PI * 2, 0, Math.PI * 0.5);
  previewGeometry.rotateX(Math.PI * 0.5);
  const previewMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      previewMap: { value: previewTextures['business-marketing'] },
      exposure: { value: 1.52 },
      previewOpacity: { value: 0 },
      previewTime: { value: 0 },
      previewZoom: { value: 1 },
      detailZoom: { value: 0 },
      domeRadius: { value: opticalRadius },
    },
    vertexShader: /* glsl */ `
      uniform float domeRadius;
      varying vec2 vUv;
      varying vec3 vDomeNormal;
      void main() {
        vec2 normXY = position.xy / max(domeRadius, 0.0001);
        float zSq = max(0.0, 1.0 - dot(normXY, normXY));
        vDomeNormal = normalize(vec3(normXY, sqrt(zSq)));
        vUv = normXY * 0.5 + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D previewMap;
      uniform float exposure;
      uniform float previewOpacity;
      uniform float previewTime;
      uniform float previewZoom;
      uniform float detailZoom;
      varying vec2 vUv;
      varying vec3 vDomeNormal;

      void main() {
        vec3 normal = normalize(vDomeNormal);
        float curvature = 1.0 - clamp(detailZoom, 0.0, 1.0);

        // Convex water-drop optical refraction (un-warps smoothly during page zoom)
        vec3 refracted = refract(vec3(0.0, 0.0, -1.0), normal, 0.42 * curvature);
        vec2 baseUv = (vUv - 0.5) / max(previewZoom, 0.5) + 0.5;
        vec2 refractedUv = baseUv - refracted.xy * (0.28 * curvature);
        refractedUv = clamp(refractedUv, 0.002, 0.998);

        vec3 image = texture2D(previewMap, refractedUv).rgb;
        image *= exposure;

        float dist = length(vUv - 0.5) * 2.0;
        float edgeShade = mix(1.0, 0.58 + 0.42 * (1.0 - pow(clamp(dist, 0.0, 1.0), 2.4)), curvature);
        vec3 finalColor = image * edgeShade;

        gl_FragColor = vec4(finalColor, previewOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    toneMapped: true,
  });
  const previewDisc = new THREE.Mesh(previewGeometry, previewMaterial);
  previewDisc.name = 'BusinessMarketingPreview';
  // Position the convex droplet dome so its front apex sits at previewZ,
  // physically behind every authored iris blade.
  previewDisc.scale.set(1, 1, domeScaleZ);
  previewDisc.position.z = previewZ - opticalRadius * domeScaleZ - 0.001;
  previewDisc.renderOrder = 1;
  previewDisc.visible = true;
  opticalStack.add(previewDisc);

  const glassGeometry = new THREE.CircleGeometry(opticalRadius, 128);
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x141414,
    metalness: 0,
    roughness: 0.08,
    transmission: 0,
    transparent: true,
    opacity: 0.06,
    ior: 1.48,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 0.75,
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
        vec3 silverLeft = vec3(0.75, 0.75, 0.75) * leftSweep;
        vec3 silverRight = vec3(0.68, 0.68, 0.68) * rightSweep;
        float alpha = (leftSweep + rightSweep) * edge * 0.018;
        gl_FragColor = vec4(silverLeft + silverRight, alpha);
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
    color: 0xe5e4e2,
    transparent: true,
    opacity: 0.12,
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

  const quadrantArc = Math.PI * 0.5;
  const sectorGap = quadrantArc * 0.08;
  const labelAlabaster = new THREE.Color(0xdad9d6);
  const labelActiveTint = new THREE.Color(0xffffff);

  segmentSpecs.forEach(({ id, lines, centerAngle }) => {
    const button = navButtons.get(id);
    if (!button) return;

    button.mesh.geometry.computeBoundingBox();
    const buttonFrontZ = button.mesh.geometry.boundingBox?.max.z ?? 0.142;

    const sectorStart = centerAngle - quadrantArc * 0.5 + sectorGap * 0.5;
    const sectorLength = quadrantArc - sectorGap;
    const labelTexture = createQuadrantLabelTexture(
      lines,
      centerAngle,
      navigationLabelRadius,
      buttonBezelOuterRadius,
      maxAnisotropy,
    );
    const labelGeometry = new THREE.RingGeometry(
      navigationInnerRadius,
      buttonBezelOuterRadius,
      64,
      1,
      sectorStart,
      sectorLength,
    );
    const labelMaterial = new THREE.MeshBasicMaterial({
      map: labelTexture,
      color: labelAlabaster.clone(),
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      toneMapped: false,
    });
    const labelMesh = new THREE.Mesh(labelGeometry, labelMaterial);
    labelMesh.name = `BezelLabel-${id}`;
    labelMesh.position.z = buttonFrontZ + 0.0014;
    labelMesh.renderOrder = 6;
    labelMesh.raycast = () => {};
    button.mesh.add(labelMesh);
    button.labelMaterial = labelMaterial;

    const accentArcRadius = navigationInnerRadius + (buttonBezelOuterRadius - navigationInnerRadius) * 0.08;
    const accentGeometry = new THREE.TorusGeometry(
      accentArcRadius,
      (buttonBezelOuterRadius - navigationInnerRadius) * 0.022,
      8,
      72,
      quadrantArc * 0.56,
    );
    accentGeometry.rotateZ(centerAngle - quadrantArc * 0.28);
    const accentMaterial = new THREE.MeshBasicMaterial({
      color: 0xe5e4e2,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    const accentMesh = new THREE.Mesh(accentGeometry, accentMaterial);
    accentMesh.name = `BezelAccent-${id}`;
    accentMesh.position.z = buttonFrontZ + 0.002;
    accentMesh.renderOrder = 7;
    accentMesh.raycast = () => {};
    button.mesh.add(accentMesh);
    button.accentMaterial = accentMaterial;
  });

  lensHolder.add(opticalStack);
  opticalStack.visible = true;
  irisBlades.forEach(blade => { blade.visible = true; });

  const ambient = new THREE.AmbientLight(0xd8d8d8, 0.14);
  const key = new THREE.DirectionalLight(0xf0f0f0, 2.15);
  key.position.set(-4.8, 6.2, 7.2);
  const rim = new THREE.DirectionalLight(0xdcdcdc, 1.35);
  rim.position.set(5.2, 1.8, 4.8);
  const accentRim = new THREE.PointLight(0xc8c8c8, 5.2, 10, 2);
  accentRim.position.set(-3.8, -1.8, 3.2);
  const topGlint = new THREE.PointLight(0xffffff, 4.5, 8, 2);
  topGlint.position.set(-1.4, 4.7, 4.4);
  scene.add(ambient, key, rim, accentRim, topGlint);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(2, 2);
  const navRaycastTargets = Array.from(navButtons.values(), button => button.mesh);
  let revealActive = shouldReveal;
  let revealProgress = shouldReveal ? 1 : 0;
  if (!shouldReveal) {
    lensHolder.scale.setScalar(baseLensScale * 0.955);
  }
  let livePortal: LiveStudioPortal | undefined;
  let candidateButton: PreviewId | null = null;
  let candidateSince = 0;
  let activeButton: PreviewId | null = null;
  let lastReportedActive: PreviewId | null = null;
  let externalHoverId: PreviewId | null = null;
  let pointerHoverId: PreviewId | null = null;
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

  function setActiveButton(id: PreviewId | null) {
    if (id === activeButton) return;
    activeButton = id;
    if (id === null) {
      pendingPreview = null;
      previewOpacityTarget = 0;
      queuedOpen = false;
      playCloseAnimation();
    } else {
      if (id !== displayedPreview) {
        pendingPreview = id;
        previewOpacityTarget = 0;
      }
      queuedClose = false;
      playOpenAnimation();
    }
    if (lastReportedActive !== activeButton) {
      lastReportedActive = activeButton;
      options.onActiveChange?.(activeButton);
    }
  }

  function syncCandidate(now = performance.now(), immediate = false) {
    const nextCandidate = externalHoverId ?? pointerHoverId;
    if (nextCandidate !== candidateButton) {
      candidateButton = nextCandidate;
      candidateSince = now;
      canvas.style.cursor = pointerHoverId ? 'pointer' : '';
    }
    if (nextCandidate === null) {
      setActiveButton(null);
      return;
    }
    if (immediate) {
      setActiveButton(nextCandidate);
    }
  }

  function setHoveredId(id: PreviewId | null) {
    if (disposed) return;
    externalHoverId = id;
    syncCandidate(performance.now(), true);
  }

  let downHit: { id: PreviewId | null; x: number; y: number } | null = null;
  let isTransitioning = false;
  let transitionTargetId: PreviewId | null = null;
  let transitionDelayRemaining = 0;
  let transitionProgress = 0;
  let transitionPreloadReady = true;
  let transitionCompleted = false;
  const cameraRestPos = new THREE.Vector3(0, 1.22, 7.08);
  const cameraRestLook = new THREE.Vector3(0, 1.62, 0);
  const cameraZoomPos = new THREE.Vector3(
    lensHolder.position.x,
    lensHolder.position.y,
    lensHolder.position.z + previewZ * baseLensScale + (camera.fov > 46 ? 0.54 : 0.44),
  );
  const cameraZoomLook = new THREE.Vector3(
    lensHolder.position.x,
    lensHolder.position.y,
    lensHolder.position.z,
  );
  const currentLookAt = cameraRestLook.clone();

  function hitTestClient(clientX: number, clientY: number): PreviewId | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    lensHolder.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(navRaycastTargets, false)[0];
    return hit ? navNodeIds[hit.object.name] : null;
  }

  function finishTransition() {
    if (transitionCompleted || !transitionTargetId || disposed) return;
    transitionCompleted = true;
    const path = segmentPaths[transitionTargetId];
    if (options.onNavigate) {
      options.onNavigate(path);
    } else {
      window.location.assign(path);
    }
  }

  function navigateToButton(id: PreviewId) {
    if (isTransitioning || disposed) return;
    isTransitioning = true;
    transitionTargetId = id;
    transitionCompleted = false;
    transitionProgress = 0;
    canvas.style.cursor = 'default';

    // Ensure the selected button presses, its iris opens, and its preview is active.
    externalHoverId = id;
    candidateButton = id;
    candidateSince = performance.now() - HOVER_INTENT_MS;
    setActiveButton(id);

    const openDuration = openAction.getClip().duration;
    const openingProgress = openDuration > 0 ? openAction.time / openDuration : 0;
    const alreadyOpen = lensMotion === 'open' || (lensMotion === 'opening' && openingProgress >= 0.42);
    transitionDelayRemaining = prefersReducedMotion ? 0 : alreadyOpen ? 0.08 : 0.44;

    const path = segmentPaths[id];
    const preload = options.onTransitionStart?.(path);
    if (preload && typeof (preload as Promise<void>).then === 'function') {
      transitionPreloadReady = false;
      Promise.resolve(preload)
        .catch(() => {})
        .finally(() => {
          transitionPreloadReady = true;
          if (transitionProgress >= 1) finishTransition();
        });
    } else {
      transitionPreloadReady = true;
    }
  }

  function findPreviewAtPointer(event: PointerEvent) {
    if (isTransitioning) return;
    if (event.pointerType === 'touch' && event.buttons === 0) return;
    pointerHoverId = hitTestClient(event.clientX, event.clientY);
    syncCandidate(performance.now(), false);
  }

  function onPointerDown(event: PointerEvent) {
    if (isTransitioning) return;
    const hitId = hitTestClient(event.clientX, event.clientY);
    downHit = { id: hitId, x: event.clientX, y: event.clientY };
    if (event.pointerType !== 'mouse' && hitId) {
      pointerHoverId = hitId;
      syncCandidate(performance.now(), true);
    }
  }

  function onPointerUp(event: PointerEvent) {
    if (isTransitioning || event.pointerType === 'mouse' || !downHit) return;
    const moved = Math.hypot(event.clientX - downHit.x, event.clientY - downHit.y);
    if (moved >= 20) return;
    const hitId = hitTestClient(event.clientX, event.clientY) ?? downHit.id;
    downHit = null;
    if (hitId) navigateToButton(hitId);
  }

  function onClick(event: MouseEvent) {
    if (isTransitioning) return;
    const fallbackId = downHit && Math.hypot(event.clientX - downHit.x, event.clientY - downHit.y) < 20
      ? downHit.id
      : null;
    const hitId = hitTestClient(event.clientX, event.clientY) ?? fallbackId;
    downHit = null;
    if (hitId) navigateToButton(hitId);
  }

  function closePreview() {
    if (isTransitioning) return;
    downHit = null;
    pointerHoverId = null;
    syncCandidate(performance.now(), false);
  }

  function render(now = performance.now()) {
    if (disposed) return;
    const delta = Math.min(0.05, Math.max(0.001, (now - previousFrame) / 1000));
    previousFrame = now;

    if (candidateButton !== null && candidateButton !== activeButton &&
        now - candidateSince >= HOVER_INTENT_MS) {
      setActiveButton(candidateButton);
    }

    const buttonEase = prefersReducedMotion ? 1 : 1 - Math.exp(-delta * 15);
    navButtons.forEach(button => {
      const targetPress = button.id === activeButton ? 1 : 0;
      button.press += (targetPress - button.press) * buttonEase;
      button.mesh.position.z = button.baseZ - BUTTON_PRESS_DEPTH * button.press;
      if (button.labelMaterial) {
        button.labelMaterial.opacity = 0.84 + 0.16 * button.press;
        button.labelMaterial.color.lerpColors(labelAlabaster, labelActiveTint, button.press);
      }
      if (button.accentMaterial) {
        button.accentMaterial.opacity = button.press * 0.92;
      }
      const materials = Array.isArray(button.mesh.material)
        ? button.mesh.material
        : [button.mesh.material];
      materials.forEach(material => {
        if (!(material instanceof THREE.MeshStandardMaterial)) return;
        material.emissive.set(0x464646);
        material.emissiveIntensity = button.press * 0.42;
      });
    });

    mixer.update(delta);

    const openDuration = openAction.getClip().duration;
    const openingProgress = openDuration > 0 ? openAction.time / openDuration : 0;
    const apertureHasRevealedPreview = lensMotion === 'open' ||
      (lensMotion === 'opening' && openingProgress >= 0.35);

    // A destination change first fades the current portal down, switches room
    // near black, then fades the new live destination back through the open iris.
    if (pendingPreview !== null && previewOpacity <= 0.035) {
      displayedPreview = pendingPreview;
      livePortal?.setRoom(displayedPreview);
      if (!livePortal?.isReady()) {
        previewMaterial.uniforms.previewMap.value = previewTextures[displayedPreview];
      }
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
    previewMaterial.uniforms.previewTime.value = now / 1000;

    if (revealActive && revealProgress < 1) {
      revealProgress = Math.min(1, revealProgress + delta / 0.85);
      const easedReveal = 1 - Math.pow(1 - revealProgress, 3);
      lensHolder.scale.setScalar(baseLensScale * (0.955 + 0.045 * easedReveal));
      renderer.toneMappingExposure = 0.28 + (BASE_EXPOSURE - 0.28) * easedReveal;
    }

    let handoff = 0;
    if (isTransitioning) {
      if (transitionDelayRemaining > 0) {
        transitionDelayRemaining = Math.max(0, transitionDelayRemaining - delta);
      } else {
        const zoomDuration = prefersReducedMotion ? 0.16 : 0.92;
        const nextProgress = Math.min(1, transitionProgress + delta / zoomDuration);
        // Never crossfade onto the live destination before its first WebGL frame is painted.
        transitionProgress = transitionPreloadReady ? nextProgress : Math.min(0.62, nextProgress);

        // power3.inOut curve matching the smooth optical push-in
        const t = transitionProgress;
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        camera.position.lerpVectors(cameraRestPos, cameraZoomPos, eased);
        currentLookAt.lerpVectors(cameraRestLook, cameraZoomLook, eased);
        camera.lookAt(currentLookAt);

        const detailMix = Math.min(1, eased / 0.62);
        previewMaterial.uniforms.detailZoom.value = detailMix;
        previewMaterial.uniforms.previewZoom.value = 1 + 0.18 * eased;
        previewMaterial.uniforms.exposure.value = 1.52 + 0.08 * eased;
        glassMaterial.opacity = 0.06 * Math.max(0, 1 - eased * 1.8);
        highlightMaterial.opacity = 0.12 * Math.max(0, 1 - eased * 1.8);

        if (transitionPreloadReady && transitionProgress > 0.56) {
          const handoffLinear = Math.min(1, (transitionProgress - 0.56) / 0.44);
          handoff = handoffLinear * handoffLinear * (3 - 2 * handoffLinear);
          renderer.setClearColor(0x121212, 1 - handoff);
          canvas.style.opacity = String(Math.max(0, 1 - Math.pow(handoff, 1.35)));
        }

        if (transitionProgress >= 1 && transitionPreloadReady) {
          finishTransition();
        }
      }
    }

    const activePreviewOpacity = previewOpacity * (1 - handoff);
    previewMaterial.uniforms.previewOpacity.value = activePreviewOpacity;

    if (activePreviewOpacity > 0.004 && handoff < 0.75 && livePortal?.isReady()) {
      livePortal.setRoom(displayedPreview);
      livePortal.updateAndRender(delta, now / 1000, isTransitioning);
      previewMaterial.uniforms.previewMap.value = livePortal.texture;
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
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', closePreview);
      canvas.removeEventListener('pointerleave', closePreview);
      canvas.removeEventListener('click', onClick);
    }
    signal.removeEventListener('abort', dispose);
    mixer.removeEventListener('finished', onMixerFinished);
    disposeModel(model);
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    livePortal?.dispose();
    previewGeometry.dispose();
    previewMaterial.dispose();
    glassGeometry.dispose();
    glassMaterial.dispose();
    coatingGeometry.dispose();
    coatingMaterial.dispose();
    highlightGeometry.dispose();
    highlightMaterial.dispose();
    scene.clear();
    environmentTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    host.parentElement?.style.removeProperty('--lens-veil-opacity');
    canvas.remove();
  }

  reportHomeLensStage('compiling', 0.94);
  try {
    livePortal = await createLiveStudioPortal(renderer, environmentTarget.texture, mobile, signal);
    livePortal.setRoom(displayedPreview);
    livePortal.updateAndRender(0, 0);
    if (livePortal.isReady()) {
      previewMaterial.uniforms.previewMap.value = livePortal.texture;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      dispose();
      throw error;
    }
    console.warn('Live studio portal unavailable; falling back to static preview.', error);
  }
  if (signal.aborted) {
    dispose();
    throw abortError();
  }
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
    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointerup', onPointerUp, { passive: true });
    canvas.addEventListener('pointercancel', closePreview, { passive: true });
    canvas.addEventListener('pointerleave', closePreview, { passive: true });
    canvas.addEventListener('click', onClick);
  }
  resizeObserver.observe(host);
  fit();
  reportHomeLensStage('ready', 1);
  warmBackgroundStudioAssets();
  animationFrame = requestAnimationFrame(render);

  return { dispose, render, reveal, setHoveredId, selectSegment: navigateToButton };
}
