import * as THREE from 'three';
import { homeLensConfig, homeLensSegments } from './config';
import { createHomeLensMaterials } from './materials';

export interface HomeLensGeometryHandle {
  root: THREE.Group;
  segments: Map<string, THREE.Group>;
  dispose(): void;
}

function createArcGeometry(radius: number, tube: number, start: number, arc: number) {
  const geometry = new THREE.TorusGeometry(radius, tube, 10, 64, arc);
  geometry.rotateZ(start);
  return geometry;
}

export function createHomeLensGeometry(): HomeLensGeometryHandle {
  const root = new THREE.Group();
  root.name = 'MYBIProceduralCameraLens';

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const segments = new Map<string, THREE.Group>();
  const lensMaterials = createHomeLensMaterials();
  lensMaterials.all.forEach(material => materials.add(material));

  const track = <T extends THREE.BufferGeometry>(geometry: T) => {
    geometries.add(geometry);
    return geometry;
  };

  // Deep cylindrical lens body. This is intentionally camera hardware rather
  // than a filled navigation wheel.
  const barrel = new THREE.Mesh(
    track(new THREE.CylinderGeometry(3.12, 3.28, 0.82, 160)),
    lensMaterials.recess,
  );
  barrel.name = 'DeepLensBarrel';
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = -0.52;
  root.add(barrel);

  const barrelFace = new THREE.Mesh(
    track(new THREE.CircleGeometry(3.08, 160)),
    lensMaterials.body,
  );
  barrelFace.name = 'LensBarrelFace';
  barrelFace.position.z = -0.08;
  root.add(barrelFace);

  // Knurled focus grip around the outer circumference.
  const knurlGeometry = track(new THREE.BoxGeometry(0.038, 0.19, 0.12));
  const knurling = new THREE.InstancedMesh(knurlGeometry, lensMaterials.groove, 144);
  knurling.name = 'FocusGripKnurling';
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const zAxis = new THREE.Vector3(0, 0, 1);
  for (let index = 0; index < 144; index += 1) {
    const angle = index / 144 * Math.PI * 2;
    position.set(Math.cos(angle) * 3.095, Math.sin(angle) * 3.095, -0.015);
    quaternion.setFromAxisAngle(zAxis, angle - Math.PI / 2);
    matrix.compose(position, quaternion, scale);
    knurling.setMatrixAt(index, matrix);
  }
  knurling.instanceMatrix.needsUpdate = true;
  root.add(knurling);

  const bezelRings: Array<[number, number, THREE.Material, number]> = [
    [3.08, 0.045, lensMaterials.silver, 0.09],
    [2.94, 0.09, lensMaterials.body, 0.105],
    [2.72, 0.027, lensMaterials.groove, 0.12],
    [2.2, 0.11, lensMaterials.recess, 0.15],
    [2.03, 0.027, lensMaterials.silver, 0.175],
    [1.92, 0.065, lensMaterials.body, 0.19],
  ];
  bezelRings.forEach(([radius, tube, material, z], index) => {
    const ring = new THREE.Mesh(
      track(new THREE.TorusGeometry(radius, tube, 18, 160)),
      material,
    );
    ring.name = `CameraBezelRing-${index}`;
    ring.position.z = z;
    root.add(ring);
  });

  // Four short lens-control arcs. Each remains an independent group for later
  // hover/click animation, but they do not form Steven.com's ring structure.
  const arcLength = Math.PI * 0.31;
  const arcCenters = [Math.PI * 0.75, Math.PI * 0.25, -Math.PI * 0.25, -Math.PI * 0.75];
  homeLensSegments.forEach((definition, index) => {
    const segment = new THREE.Group();
    segment.name = `LensControl-${definition.id}`;
    segment.userData.id = definition.id;
    segment.userData.path = definition.path;

    const active = definition.id === homeLensConfig.activeSegmentId;
    const start = arcCenters[index] - arcLength / 2;
    const controlArc = new THREE.Mesh(
      track(createArcGeometry(2.49, active ? 0.035 : 0.022, start, arcLength)),
      active ? lensMaterials.activeEdge : lensMaterials.groove,
    );
    controlArc.name = `${definition.id}-ControlArc`;
    controlArc.position.z = 0.17;
    segment.add(controlArc);

    const indexMark = new THREE.Mesh(
      track(new THREE.BoxGeometry(active ? 0.16 : 0.11, 0.025, 0.038)),
      active ? lensMaterials.activeEdge : lensMaterials.silver,
    );
    const centre = arcCenters[index];
    indexMark.position.set(Math.cos(centre) * 2.49, Math.sin(centre) * 2.49, 0.175);
    indexMark.rotation.z = centre;
    segment.add(indexMark);

    segments.set(definition.id, segment);
    root.add(segment);
  });

  const rearOptic = new THREE.Mesh(
    track(new THREE.CircleGeometry(1.82, 160)),
    lensMaterials.glassDepth,
  );
  rearOptic.name = 'RearOpticalElement';
  rearOptic.position.z = 0.198;
  root.add(rearOptic);

  const frontOptic = new THREE.Mesh(
    track(new THREE.CircleGeometry(1.78, 160)),
    lensMaterials.glass,
  );
  frontOptic.name = 'FrontOpticalElement';
  frontOptic.position.z = 0.225;
  root.add(frontOptic);

  const coating = new THREE.Mesh(
    track(new THREE.CircleGeometry(1.76, 160)),
    lensMaterials.glassCoating,
  );
  coating.name = 'MultiCoatedOpticalSurface';
  coating.position.z = 0.231;
  coating.renderOrder = 2;
  root.add(coating);

  const glassHighlight = new THREE.Mesh(
    track(new THREE.TorusGeometry(1.14, 0.043, 10, 80, Math.PI * 0.5)),
    lensMaterials.glassHighlight,
  );
  glassHighlight.name = 'OpticalGlassHighlight';
  glassHighlight.rotation.z = Math.PI * 0.58;
  glassHighlight.scale.y = 0.68;
  glassHighlight.position.set(-0.31, 0.34, 0.247);
  glassHighlight.renderOrder = 3;
  root.add(glassHighlight);

  return {
    root,
    segments,
    dispose() {
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      root.clear();
    },
  };
}
