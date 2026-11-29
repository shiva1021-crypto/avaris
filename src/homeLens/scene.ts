import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { homeLensConfig } from './config';

const MODEL_URL = '/assets/models/MYBI_Interactive_Lens_Final.glb';

const previewSources = {
  'business-marketing': '/assets/digital-marketing/reference/digital-marketing-final-visual-v1.png',
  'shop-brand-films': '/assets/digital-marketing/brand-films/screen-coastal-drive.webp',
  'weddings-events': '/assets/digital-marketing/work/wedding-film.webp',
  'our-work': '/assets/digital-marketing/work/product-film.webp',
} as const;

type PreviewId = keyof typeof previewSources;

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

export async function mountHomeLensScene(host: HTMLElement, signal: AbortSignal) {
  if (signal.aborted) throw abortError();

  const mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
  let disposed = false;

  const canvas = document.createElement('canvas');
  canvas.className = 'home-lens-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: !mobile,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  // Reflections are used only by the model materials. The environment itself
  // is never drawn, keeping the visible homepage a true black void.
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
  const textureLoader = new THREE.TextureLoader();
  const [gltf, ...loadedPreviewTextures] = await Promise.all([
    loader.loadAsync(MODEL_URL),
    ...Object.values(previewSources).map(source => textureLoader.loadAsync(source)),
  ]);
  const previewTextures = Object.fromEntries(
    (Object.keys(previewSources) as PreviewId[]).map((id, index) => [id, loadedPreviewTextures[index]]),
  ) as Record<PreviewId, THREE.Texture>;
  if (signal.aborted) {
    disposeModel(gltf.scene);
    Object.values(previewTextures).forEach(texture => texture.dispose());
    renderer.dispose();
    canvas.remove();
    throw abortError();
  }

  const model = gltf.scene;
  model.name = 'MYBIInteractiveLensGLB';
  const irisBlades: THREE.Mesh[] = [];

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
    if (object.name.startsWith('Nav_')) object.visible = false;

    const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
    meshMaterials.forEach(material => {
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

  const lensHolder = new THREE.Group();
  lensHolder.name = 'MYBIInteractiveLensHolder';
  lensHolder.add(model);
  lensHolder.position.set(
    mobile ? homeLensConfig.composition.mobileX : homeLensConfig.composition.desktopX,
    homeLensConfig.composition.y,
    homeLensConfig.composition.z,
  );
  lensHolder.scale.setScalar(
    mobile ? homeLensConfig.composition.mobileScale : homeLensConfig.composition.desktopScale,
  );
  // Step 1 deliberately uses a perfectly straight front-facing orientation.
  lensHolder.rotation.set(0, 0, 0);
  scene.add(lensHolder);

  model.updateMatrixWorld(true);
  const outerRing = model.getObjectByName('Outer_Focus_Ring_Precision_Knurl');
  const opticalSeat = model.getObjectByName('Glass_Seat_Trim');
  const innerRetaining = model.getObjectByName('Inner_Retaining_Rings');
  const outerRim = model.getObjectByName('Outer_Rim_Trim');
  const measuredOuterSize = outerRing
    ? new THREE.Box3().setFromObject(outerRing).getSize(new THREE.Vector3())
    : new THREE.Vector3(1.285312, 1.285312, 0);
  const measuredOpticalSize = opticalSeat
    ? new THREE.Box3().setFromObject(opticalSeat).getSize(new THREE.Vector3())
    : new THREE.Vector3(0.707925, 0.707963, 0);
  const measuredInnerRetainingSize = innerRetaining
    ? new THREE.Box3().setFromObject(innerRetaining).getSize(new THREE.Vector3())
    : new THREE.Vector3(0.850, 0.850, 0);
  const measuredOuterRimSize = outerRim
    ? new THREE.Box3().setFromObject(outerRim).getSize(new THREE.Vector3())
    : new THREE.Vector3(1.250, 1.250, 0);
  const opticalRadius = Math.min(measuredOpticalSize.x, measuredOpticalSize.y) * 0.5 * 0.98;
  const navigationInnerRadius = Math.min(measuredInnerRetainingSize.x, measuredInnerRetainingSize.y) * 0.5;
  const navigationOuterRadius = Math.min(measuredOuterRimSize.x, measuredOuterRimSize.y) * 0.5;
  const navigationLabelRadius = (navigationInnerRadius + navigationOuterRadius) * 0.5;
  const normalizedModelBounds = new THREE.Box3().setFromObject(model);
  const frontZ = normalizedModelBounds.max.z;
  const depthStep = measuredOuterSize.z > 0 ? measuredOuterSize.z * 0.12 : 0.003;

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
      previewOpacity: { value: 1 },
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
  previewDisc.position.z = frontZ + depthStep;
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
  // Aperture blades remain hidden; the real destination preview and optical
  // glass occupy the measured inner opening.
  irisBlades.forEach(blade => { blade.visible = false; });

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
  const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let hoveredPreview: PreviewId | null = null;
  let activePreview: PreviewId = 'business-marketing';
  let pendingPreview: PreviewId | null = null;
  let swapAt = 0;
  let previewOpacity = 1;
  let previewOpacityTarget = 1;
  let previousFrame = performance.now();
  let animationFrame = 0;

  function schedulePreview(id: PreviewId | null) {
    if (id === null) {
      hoveredPreview = null;
      canvas.style.cursor = '';
      return;
    }
    if (id === hoveredPreview || id === activePreview) return;
    hoveredPreview = id;
    previewOpacityTarget = 0;
    pendingPreview = id;
    swapAt = performance.now() + (prefersReducedMotion ? 0 : 130);
    canvas.style.cursor = 'pointer';
  }

  function findPreviewAtPointer(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(navigationHitMeshes, false)[0];
    schedulePreview(hit ? hit.object.userData.previewId as PreviewId : null);
  }

  function closePreview() {
    schedulePreview(null);
  }

  function render(now = performance.now()) {
    if (disposed) return;
    const delta = Math.min(0.05, Math.max(0.001, (now - previousFrame) / 1000));
    previousFrame = now;

    if (pendingPreview !== null && now >= swapAt) {
      previewMaterial.uniforms.previewMap.value = previewTextures[pendingPreview];
      activePreview = pendingPreview;
      const previousNavigationTexture = navigationTexture;
      navigationTexture = createNavigationTexture(navigationLabelRadius, navigationOuterRadius);
      navigationMaterial.map = navigationTexture;
      navigationMaterial.needsUpdate = true;
      previousNavigationTexture.dispose();
      selectionArcs.forEach((selection, id) => {
        const material = selection.material as THREE.MeshBasicMaterial;
        material.opacity = id === activePreview ? 0.95 : 0;
        material.needsUpdate = true;
      });
      pendingPreview = null;
      previewOpacityTarget = 1;
    }

    const previewEase = prefersReducedMotion ? 1 : 1 - Math.exp(-delta * 9);
    previewOpacity += (previewOpacityTarget - previewOpacity) * previewEase;
    previewMaterial.uniforms.previewOpacity.value = previewOpacity;
    previewMaterial.uniforms.previewTime.value = now / 1000;

    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(render);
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, narrow ? 1.35 : 1.7));
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resizeObserver.disconnect();
    cancelAnimationFrame(animationFrame);
    canvas.removeEventListener('pointermove', findPreviewAtPointer);
    canvas.removeEventListener('pointerleave', closePreview);
    signal.removeEventListener('abort', dispose);
    disposeModel(model);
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

  const resizeObserver = new ResizeObserver(fit);
  signal.addEventListener('abort', dispose, { once: true });
  canvas.addEventListener('pointermove', findPreviewAtPointer, { passive: true });
  canvas.addEventListener('pointerleave', closePreview, { passive: true });
  resizeObserver.observe(host);
  fit();
  animationFrame = requestAnimationFrame(render);

  return { dispose, render };
}
