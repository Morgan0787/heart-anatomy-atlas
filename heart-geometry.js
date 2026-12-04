import * as THREE from 'three';

// One curved subdivision pass for the low-polygon vessel surfaces.
// Boundary vertices and edges stay in place so adjacent vessel segments still meet.
export function refineVessel(geometry) {
  const index = geometry.getIndex();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  if (!index || !normals) return geometry;

  const vertices = [], directions = [];
  for (let i = 0; i < positions.count; i++) {
    vertices.push(positions.getX(i), positions.getY(i), positions.getZ(i));
    directions.push(normals.getX(i), normals.getY(i), normals.getZ(i));
  }
  const edges = new Map(), triangles = [];
  const key = (a, b) => a < b ? a + ':' + b : b + ':' + a;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    for (const pair of [[a, b], [b, c], [c, a]]) {
      const id = key(...pair);
      if (edges.has(id)) edges.get(id).uses++;
      else edges.set(id, { uses: 1, vertex: -1 });
    }
  }

  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), na = new THREE.Vector3(), nb = new THREE.Vector3();
  const middle = new THREE.Vector3(), offset = new THREE.Vector3(), delta = new THREE.Vector3();
  function midpoint(a, b) {
    const edge = edges.get(key(a, b));
    if (edge.vertex >= 0) return edge.vertex;
    pa.fromBufferAttribute(positions, a);
    pb.fromBufferAttribute(positions, b);
    na.fromBufferAttribute(normals, a);
    nb.fromBufferAttribute(normals, b);
    middle.copy(pa).lerp(pb, .5);
    if (edge.uses > 1 && na.dot(nb) > .24) {
      offset.copy(na).multiplyScalar(na.dot(delta.subVectors(middle, pa)));
      offset.addScaledVector(nb, nb.dot(delta.subVectors(middle, pb)));
      middle.add(offset.multiplyScalar(-.34).clampLength(0, .026));
    }
    edge.vertex = vertices.length / 3;
    vertices.push(...middle);
    directions.push(...na.add(nb).normalize());
    return edge.vertex;
  }

  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
    triangles.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(directions, 3));
  geometry.setIndex(triangles);
  return geometry;
}


const outerWalls = new Set(['right-atrium', 'left-atrium', 'ventricular-wall']);
const cellSize = .115;

export function sampleCoronarySurface(model) {
  const cells = new Map();
  const gridKey = (x, y, z) => x + '/' + y + '/' + z;
  for (const name of ['left-coronary', 'right-coronary']) {
    const positions = model.getObjectByName(name)?.geometry.getAttribute('position');
    if (!positions) continue;
    for (let i = 0; i < positions.count; i += 3) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      const key = gridKey(Math.floor(x / cellSize), Math.floor(y / cellSize), Math.floor(z / cellSize));
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(x, y, z);
    }
  }

  const reach = cellSize * cellSize;
  return (id, geometry) => {
    if (!outerWalls.has(id)) return;
    const positions = geometry.getAttribute('position');
    const weights = new Float32Array(positions.count);
    for (let i = 0; i < weights.length; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      const cx = Math.floor(x / cellSize), cy = Math.floor(y / cellSize), cz = Math.floor(z / cellSize);
      let minimum = reach;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const points = cells.get(gridKey(cx + dx, cy + dy, cz + dz));
            if (!points) continue;
            for (let k = 0; k < points.length; k += 3) {
              const d = (x - points[k]) ** 2 + (y - points[k + 1]) ** 2 + (z - points[k + 2]) ** 2;
              minimum = Math.min(minimum, d);
            }
          }
        }
      }
      weights[i] = 1 - Math.sqrt(minimum) / cellSize;
    }
    geometry.setAttribute('coronaryProximity', new THREE.BufferAttribute(weights, 1));
  };
}
