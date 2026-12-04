import * as THREE from 'three';

const oxygenLow = 0x8cc7ff;
const oxygenHigh = 0xff9a87;

// Centerlines in the atlas model coordinates.
const rightFilling = [[-.73,.23,.20],[-.54,-.12,.40],[-.36,-.45,.61],[-.24,-.78,.64]];
const leftFilling = [[.08,.10,-.38],[.26,-.12,-.28],[.36,-.37,-.04],[.40,-.69,.10],[.48,-.97,.20]];
const rightEjection = [[-.30,-.63,.60],[-.14,-.31,.64],[.07,.10,.59],[.14,.36,.53],[.18,.66,.32],[.15,.87,.24]];
const leftEjection = [[.44,-.82,.12],[.28,-.49,.10],[.03,-.16,.12],[-.20,.19,.21],[-.34,.60,.24],[-.32,.92,.18],[-.20,1.18,-.15]];
const venaCava = [[-.72,1.13,0],[-.72,.82,.02],[-.72,.58,.04],[-.73,.24,.20]];
const leftReturn = [[-.20,.09,-.63],[-.07,.01,-.52],[.08,.10,-.38]];
const fillShape = [.080,.056,.105,.140];
const ejectShape = [.132,.079,.055,.106];
const arteryShape = [.075,.092,.103];
const veinShape = [.086,.085,.107];

const wholeHeart = [
  ['return', oxygenLow, venaCava, veinShape],
  ['return', oxygenHigh, leftReturn, veinShape],
  ['filling', oxygenLow, rightFilling, fillShape],
  ['filling', oxygenHigh, leftFilling, fillShape],
  ['ejection', oxygenLow, rightEjection, ejectShape],
  ['ejection', oxygenHigh, leftEjection, ejectShape],
];

const focusedRoutes = {
  'superior-vena-cava': [wholeHeart[0]],
  'right-atrium': [wholeHeart[0], ['filling', oxygenLow, rightFilling.slice(0, 3), fillShape]],
  'left-atrium': [wholeHeart[1], ['filling', oxygenHigh, leftFilling.slice(0, 3), fillShape]],
  'right-ventricle': [
    ['filling', oxygenLow, rightFilling.slice(1), fillShape],
    ['ejection', oxygenLow, rightEjection.slice(0, 4), ejectShape],
  ],
  'left-ventricle': [
    ['filling', oxygenHigh, leftFilling.slice(2), fillShape],
    ['ejection', oxygenHigh, leftEjection.slice(0, 4), ejectShape],
  ],
  'ventricular-wall': wholeHeart.slice(2),
  'ascending-aorta': [['ejection', oxygenHigh, leftEjection.slice(2, 6), arteryShape]],
  'aortic-arch': [['ejection', oxygenHigh, [[-.32,.78,.22],[-.31,1.03,.13],[-.21,1.22,-.15],[-.10,1.23,-.48],[.01,1.04,-.78],[.04,.78,-.94]], arteryShape]],
  'pulmonary-trunk': [['ejection', oxygenLow, rightEjection.slice(2), arteryShape]],
};

export function flowForPhase(phase) {
  if (phase === 0) return 'filling';
  if (phase === 2) return 'ejection';
  return 'closed';
}

function makeJet(points, widths, color) {
  const steps = 32;
  const sides = 12;
  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, steps, 1, sides, false);
  const positions = geometry.getAttribute('position');
  const spine = [];
  const vertex = new THREE.Vector3();
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    const section = t * (widths.length - 1);
    const segment = Math.min(widths.length - 2, Math.floor(section));
    const radius = THREE.MathUtils.lerp(widths[segment], widths[segment + 1], section - segment);
    const core = curve.getPointAt(t);
    for (let side = 0; side <= sides; side++) {
      const i = step * (sides + 1) + side;
      vertex.fromBufferAttribute(positions, i).sub(core).multiplyScalar(radius).add(core);
      positions.setXYZ(i, ...vertex);
      spine.push(...core);
    }
  }
  geometry.setAttribute('spine', new THREE.Float32BufferAttribute(spine, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      dye: { value: new THREE.Color(color) },
      motion: { value: 0 },
      pressure: { value: 1 },
    },
    vertexShader: `
      attribute vec3 spine;
      uniform float motion;
      uniform float pressure;
      varying vec2 stream;
      varying vec3 viewNormal;
      void main() {
        stream = uv;
        float taper = mix(.40, 1.0, smoothstep(0.0,.13,uv.x) * (1.0-smoothstep(.81,1.0,uv.x)));
        float wake = .94 + .06 * sin(uv.x*18.0-motion*12.0);
        vec3 p = spine + (position-spine) * taper * wake * pressure;
        viewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
      }`,
    fragmentShader: `
      uniform vec3 dye;
      uniform float motion;
      varying vec2 stream;
      varying vec3 viewNormal;
      void main() {
        float envelope = smoothstep(0.0,.12,stream.x) * (1.0-smoothstep(.75,1.0,stream.x));
        float diffuse = .56 + .44 * max(0.0,dot(normalize(viewNormal), normalize(vec3(-.25,.42,1.0))));
        float filament = .5 + .5*sin(stream.x*21.0-motion*17.0+sin(stream.y*18.85+stream.x*10.0)*.90);
        vec3 tint = mix(dye*.64,dye, diffuse);
        tint += vec3(.15,.13,.12)*filament*diffuse;
        gl_FragColor = vec4(tint,envelope*(.62+.25*filament));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const jet = new THREE.Mesh(geometry, material);
  jet.renderOrder = 4;
  jet.visible = false;
  return jet;
}

function coronaryRoute(model, id) {
  const positions = model.getObjectByName(id).geometry.getAttribute('position');
  // Trace one visible surface branch using local vertex centroids. Walking
  // from the upper root keeps the guide on a connected-looking branch.
  const bins = Array.from({length: 7}, () => []);
  const bounds = new THREE.Box3().setFromBufferAttribute(positions);
  const height = bounds.max.y - bounds.min.y;
  for (let i = 0; i < positions.count; i += 2) {
    const y = positions.getY(i);
    const slice = Math.min(6, Math.max(0, Math.floor(7 * (bounds.max.y - y) / height)));
    bins[slice].push(new THREE.Vector3(positions.getX(i), y, positions.getZ(i)));
  }
  const points = [];
  let anchor = new THREE.Vector3(-.15, bounds.max.y, .30);
  for (const candidates of bins) {
    const closest = candidates.sort((a, b) => a.distanceToSquared(anchor) - b.distanceToSquared(anchor)).slice(0, 8);
    if (!closest.length) continue;
    anchor = closest.reduce((center, p) => center.add(p), new THREE.Vector3()).multiplyScalar(1 / closest.length);
    points.push(anchor.toArray());
  }
  return ['coronary', oxygenHigh, points, [.019,.026,.021]];
}

export function createCirculation(model, center, scale) {
  const group = new THREE.Group();
  const focus = new THREE.Group();
  group.add(focus);
  const toPoints = points => points.map(point => new THREE.Vector3(...point).sub(center).multiplyScalar(scale));
  const makeRoute = ([kind, color, points, widths], parent) => {
    const mesh = makeJet(toPoints(points), widths.map(width => width * scale), color);
    parent.add(mesh);
    return { kind, mesh };
  };
  const main = wholeHeart.map(route => makeRoute(route, group));
  const local = new Map(Object.entries({
    ...focusedRoutes,
    'left-coronary': [coronaryRoute(model, 'left-coronary')],
    'right-coronary': [coronaryRoute(model, 'right-coronary')],
  }).map(([id, routes]) => [id, routes.map(route => makeRoute(route, focus))]));

  function update(visible, phase, progress, selected, offset, time) {
    const current = flowForPhase(phase);
    group.visible = visible || Boolean(selected && local.has(selected));
    if (!group.visible) return;
    if (offset) focus.position.copy(offset);
    const pulse = .56 + .44 * Math.sin(Math.PI * THREE.MathUtils.clamp(progress, 0, 1));
    const updateRoutes = (routes, show) => {
      for (const { kind, mesh } of routes) {
        mesh.visible = show && (kind === current || kind === 'return' || kind === 'coronary');
        if (!mesh.visible) continue;
        mesh.material.uniforms.motion.value = kind === 'return' || kind === 'coronary' ? time : progress;
        mesh.material.uniforms.pressure.value = kind === 'return' ? .78 : kind === 'coronary' ? (phase === 2 ? .52 : .87) : pulse;
      }
    };
    updateRoutes(main, visible);
    for (const [id, routes] of local) updateRoutes(routes, id === selected);
  }
  group.visible = false;
  return { group, update };
}

export function createValveJet(partId) {
  const outflow = partId.endsWith('-valve');
  const direction = outflow ? 1 : -1;
  const color = ['mitral','aortic-valve'].includes(partId) ? oxygenHigh : oxygenLow;
  const points = [-.60,-.30,0,.27,.63].map((z,i) => new THREE.Vector3(i > 2 ? (i-2)*.05 : 0, 0, direction*z));
  return makeJet(points, [.16,.20,.14,.24,.30], color);
}

