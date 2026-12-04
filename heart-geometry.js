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

