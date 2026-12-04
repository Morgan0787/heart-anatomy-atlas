import * as THREE from 'three';

const oxygenLow = 0x8cc7ff;
const oxygenHigh = 0xff9a87;

// Centerlines are authored in the same coordinate system as the atlas GLB.
const filling = [
  { color: oxygenLow, points: [[-.72,1.13,0],[-.72,.58,.04],[-.73,.22,.20],[-.52,-.13,.40],[-.35,-.44,.61],[-.24,-.78,.64]] },
  { color: oxygenHigh, points: [[.08,.10,-.38],[.27,-.12,-.28],[.36,-.37,-.04],[.40,-.69,.10],[.48,-.97,.20]] },
];
const ejection = [
  { color: oxygenLow, points: [[-.30,-.63,.60],[-.14,-.31,.64],[.07,.10,.59],[.14,.36,.53],[.18,.66,.32],[.15,.87,.24]] },
  { color: oxygenHigh, points: [[.44,-.82,.12],[.28,-.49,.10],[.03,-.16,.12],[-.20,.19,.21],[-.34,.60,.24],[-.32,.92,.18],[-.20,1.18,-.15]] },
];

export function flowForPhase(phase) {
  if (phase === 0) return 'filling';
  if (phase === 2) return 'ejection';
  return 'closed';
}

export function createCirculation(center, scale) {
  const group = new THREE.Group();
  const positions = { filling, ejection };
  const geometry = new THREE.SphereGeometry(1, 10, 7);
  const routes = Object.entries(positions).flatMap(([phase, list]) => list.map(({color, points}) => {
    const curve = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point).sub(center).multiplyScalar(scale)));
    const guide = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(36)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: .34, depthWrite: false }),
    );
    guide.renderOrder = 3;
    const particles = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ color }), 16);
    particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    particles.frustumCulled = false;
    group.add(guide, particles);
    return { phase, guide, particles, samples: curve.getSpacedPoints(96) };
  }));
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3(), size = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();

  function update(visible, phase, progress) {
    group.visible = visible;
    if (!visible) return;
    const current = flowForPhase(phase);
    for (const route of routes) {
      const { guide, particles, samples } = route;
      const active = route.phase === current;
      guide.visible = particles.visible = active;
      if (!active) continue;
      for (let i = 0; i < particles.count; i++) {
        const t = (progress * (current === 'ejection' ? 1.40 : 1.10) + i / particles.count) % 1;
        const index = t * (samples.length - 1);
        const low = Math.floor(index);
        point.copy(samples[low]).lerp(samples[low + 1], index - low);
        const fade = Math.min(1, t * 12, (1 - t) * 12);
        size.setScalar((.022 + (i % 3) * .004) * fade);
        particles.setMatrixAt(i, matrix.compose(point, quaternion, size));
      }
      particles.instanceMatrix.needsUpdate = true;
    }
  }

  group.visible = false;
  return { group, update };
}
