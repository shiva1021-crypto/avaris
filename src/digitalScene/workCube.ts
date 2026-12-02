import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { digitalSceneConfig } from './config';

export interface WorkCubeHandle {
  root: THREE.Group;
  loadTextures(): Promise<void>;
  update(delta: number): void;
  setMotionEnabled(enabled: boolean): void;
  dispose(): void;
}

export function createWorkCube(mobile: boolean): WorkCubeHandle {
  const config = digitalSceneConfig.workCube;
  const root = new THREE.Group();
  root.name = 'OurWorkPortfolioCubeRoom';
  root.position.set(...config.position);
  root.rotation.y = config.rotationY;

  const presentation = new THREE.Group();
  presentation.name = 'PortfolioCubePresentation';
  presentation.position.y = config.floatHeight;
  presentation.rotation.set(config.rotationX, config.rotationYLocal, config.rotationZ);
  root.add(presentation);

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const edgeMeshes: THREE.InstancedMesh[] = [];
  let disposed = false;
  let motionEnabled = true;

  const coreMaterial = new THREE.MeshStandardMaterial({
    color: 0x17191c,
    metalness: 0.4,
    roughness: 0.38,
    envMapIntensity: 0.6,
  });
  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: 0x9a9da0,
    metalness: 0.78,
    roughness: 0.3,
    envMapIntensity: 0.8,
  });
  materials.add(coreMaterial);
  materials.add(edgeMaterial);

  const size = config.size;
  const half = size / 2;
  const edgeThickness = config.edgeThickness;
  const edgeOffset = half + edgeThickness * 0.08;

  const coreGeometry = new RoundedBoxGeometry(size, size, size, 6, config.coreRadius);
  geometries.add(coreGeometry);
  const core = new THREE.Mesh(coreGeometry, coreMaterial);
  core.name = 'GraphiteCubeCore';
  core.castShadow = true;
  core.receiveShadow = true;
  presentation.add(core);

  function addEdgeInstances(axis: 'X' | 'Y' | 'Z', width: number, height: number, depth: number) {
    const geometry = new RoundedBoxGeometry(width, height, depth, 4, edgeThickness * 0.42);
    geometries.add(geometry);
    const edges = new THREE.InstancedMesh(geometry, edgeMaterial, 4);
    edges.name = 'MetalFrameEdge' + axis;
    edges.castShadow = true;
    edges.receiveShadow = true;
    const transform = new THREE.Matrix4();
    let index = 0;
    for (const a of [-edgeOffset, edgeOffset]) {
      for (const b of [-edgeOffset, edgeOffset]) {
        transform.makeTranslation(axis === 'X' ? 0 : a, axis === 'Y' ? 0 : axis === 'X' ? a : b, axis === 'Z' ? 0 : b);
        edges.setMatrixAt(index++, transform);
      }
    }
    edges.instanceMatrix.needsUpdate = true;
    edgeMeshes.push(edges);
    presentation.add(edges);
  }

  addEdgeInstances('X', size + edgeThickness, edgeThickness, edgeThickness);
  addEdgeInstances('Y', edgeThickness, size + edgeThickness, edgeThickness);
  addEdgeInstances('Z', edgeThickness, edgeThickness, size + edgeThickness);

  // Phase B: six independent photographic panels sit above the graphite core.
  // They are deliberately separate meshes so later phases can focus, animate,
  // or replace one project face without rebuilding the cube.
  const panelGeometry = new THREE.PlaneGeometry(
    size - edgeThickness * 2.7,
    size - edgeThickness * 2.7,
  );
  geometries.add(panelGeometry);

  const panelOffset = half + edgeThickness * 0.16;
  const panelFaces = [
    {
      name: 'FashionCampaignPanel',
      url: '/assets/digital-marketing/work/beauty-editorial.jpg',
      position: [0, 0, panelOffset] as const,
      rotation: [0, 0, 0] as const,
    },
    {
      name: 'AutomotiveFilmPanel',
      url: '/assets/digital-marketing/work/automotive-film.jpg',
      position: [panelOffset, 0, 0] as const,
      rotation: [0, Math.PI / 2, 0] as const,
    },
    {
      name: 'ProductFilmPanel',
      url: '/assets/digital-marketing/work/product-film.jpg',
      position: [0, -panelOffset, 0] as const,
      rotation: [Math.PI / 2, 0, 0] as const,
    },
    {
      name: 'WeddingFilmPanel',
      url: '/assets/digital-marketing/work/wedding-film.jpg',
      position: [-panelOffset, 0, 0] as const,
      rotation: [0, -Math.PI / 2, 0] as const,
    },
    {
      name: 'CommercialCampaignPanel',
      url: '/assets/digital-marketing/work/commercial-campaign.jpg',
      position: [0, panelOffset, 0] as const,
      rotation: [-Math.PI / 2, 0, 0] as const,
    },
    {
      name: 'BrandIdentityPanel',
      url: '/assets/digital-marketing/work/brand-identity.png',
      position: [0, 0, -panelOffset] as const,
      rotation: [0, Math.PI, 0] as const,
    },
  ];

  const textureLoader = new THREE.TextureLoader();
  let textureTask: Promise<void> | undefined;
  const panelMaterials = panelFaces.map(face => {
    const material = new THREE.MeshBasicMaterial({
      color: 0x17191c,
      toneMapped: false,
    });
    materials.add(material);

    const panel = new THREE.Mesh(panelGeometry, material);
    panel.name = face.name;
    panel.position.set(face.position[0], face.position[1], face.position[2]);
    panel.rotation.set(face.rotation[0], face.rotation[1], face.rotation[2]);
    panel.renderOrder = 1;
    presentation.add(panel);

    return material;
  });

  function loadTextures() {
    textureTask ??= Promise.all(panelFaces.map(async ({ url }, index) => {
      const texture = await textureLoader.loadAsync(url).catch(() => null);
      if (!texture) return;
      if (disposed) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      textures.add(texture);
      const material = panelMaterials[index];
      material.map = texture;
      material.color.setHex(0xffffff);
      material.needsUpdate = true;
    })).then(() => {});
    return textureTask;
  }

  const keyLight = new THREE.PointLight(0xffffff, mobile ? 7 : 10, 8, 1.8);
  keyLight.position.set(-2.6, 3.4, 3.2);
  const fillLight = new THREE.HemisphereLight(0xe7edf2, 0x111317, mobile ? 0.8 : 1.2);
  const rimLight = new THREE.PointLight(0xd8e2ea, mobile ? 6 : 8, 7, 1.8);
  rimLight.position.set(2.8, 2.4, -2.4);
  root.add(keyLight, fillLight, rimLight);

  return {
    root,
    loadTextures,
    update(delta) {
      if (motionEnabled && delta > 0) {
        presentation.rotation.y += delta * 0.12;
      }
    },
    setMotionEnabled(enabled) {
      motionEnabled = enabled;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      edgeMeshes.forEach(mesh => mesh.dispose());
      textures.forEach(texture => texture.dispose());
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      root.clear();
    },
  };
}
