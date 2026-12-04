import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { circulationRoutes, groups, parts, studyNotes } from './anatomy.js';
import { addTissueDetail, tissueMaterial } from './tissue.js';
import { addMotionTargets, beatDuration, cycleDuration, phaseOffset, phasePose, rhythms, sampleCycle } from './cardiac-motion.js';
import { createHeartAudio, cycleSoundCues } from './heart-audio.js';
import { refineVessel, sampleCoronarySurface } from './heart-geometry.js';
import { createCirculation, createValveJet, flowForPhase } from './circulation-3d.js';
import './heart.css';

const audio = createHeartAudio();
const sound = document.querySelector('#sound');
const soundNote = document.querySelector('#sound-note');
const soundMarkers = [
  { cue: 'filling', at: phaseOffset(0) },
  { cue: 's1', at: phaseOffset(1) },
  { cue: 'ejection', at: phaseOffset(2) },
  { cue: 's2', at: phaseOffset(3) },
];
sound.addEventListener('change', async () => {
  const mode = sound.value;
  soundNote.hidden = mode === 'off';
  soundNote.textContent = mode === 'flow'
    ? 'S1 и S2 — тоны закрытия клапанов. Шорох — учебная имитация доплеровского сигнала потока.'
    : 'S1 — закрываются митральный и трёхстворчатый клапаны. S2 — закрываются аортальный и лёгочный.';
  try {
    await audio.setMode(mode);
  } catch {
    if (sound.value !== mode) return;
    sound.value = 'off';
    await audio.setMode('off');
    soundNote.hidden = false;
    soundNote.textContent = 'Звук недоступен в этом браузере. Модель можно продолжать изучать без звука.';
  }
});

const stage = document.querySelector('#stage');
const status = document.querySelector('#status');
const details = document.querySelector('#details');
const catalog = document.querySelector('#parts');
const catalogTitle = document.querySelector('#catalog-title');
const detailLink = document.querySelector('#jump-detail');
const flowLegend = document.querySelector('#flow-legend');
const flowPhaseLabel = document.querySelector('#flow-phase');
let circulation;
let displayedFlowPhase = '';
const buttons = [...document.querySelectorAll('[data-mode]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const objects = new Map();
const meshMaterials = new WeakMap();
const play = document.querySelector('#play');
const slow = document.querySelector('#slow');
const rhythmGroup = document.querySelector('#rhythms');
const rhythmName = document.querySelector('#rhythm-name');
const rhythmSummary = document.querySelector('#rhythm-summary');
const rateControl = document.querySelector('#rate-control');
const rateSlider = document.querySelector('#rate');
const rateValue = document.querySelector('#rate-value');
const phaseSummary = document.querySelector('#phase-summary');
const phases = [
  ['Наполнение', 'Предсердно-желудочковые клапаны открыты. Кровь поступает из предсердий в желудочки. В конце наполнения предсердия сокращаются.', true, false],
  ['Начало сокращения', 'Желудочки начинают сокращаться. Давление закрывает митральный и трёхстворчатый клапаны. Все четыре клапана на короткое время закрыты.', false, false],
  ['Выброс', 'Давление в желудочках открывает полулунные клапаны. Правый желудочек направляет кровь в лёгочный ствол, левый — в аорту.', false, true],
  ['Начало расслабления', 'Давление в желудочках падает. Полулунные клапаны закрываются. Все клапаны ненадолго закрыты, затем начинается новое наполнение.', false, false],
];
const phaseButtons = phases.map(([name], index) => {
  const button = document.createElement('button');
  button.textContent = name;
  button.addEventListener('click', () => {
    stopCycle();
    previewPhase(index);
  });
  return button;
});
document.querySelector('#phases').replaceChildren(...phaseButtons);
let phase = 0;
let cycleStarted = null;
let cycleTime = 0;
let beat = 0;
let rhythm = 'sinus';
let slowed = false;
let progress = .12;
let mode = 'outer';
let selected = null;
let cameraGoal = null;
let renderer;
let controls;
let frame = 0;
let ready = false;
let onScreen = true;
let shadowDirty = true;
let drawFrame;
let playbackScale = 1.05;
let slowFrames = 0;

function requestDraw() {
  if (ready && onScreen && !document.hidden && !frame) frame = requestAnimationFrame(drawFrame);
}

function setDrawingScale() {
  if (!renderer) return;
  const ceiling = cycleStarted === null ? 1.35 : playbackScale;
  renderer.setPixelRatio(Math.min(devicePixelRatio, ceiling));
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, .05, 100);
const anatomy = new THREE.Group();
const traceGeometry = new THREE.BufferGeometry();
traceGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
const trace = new THREE.Line(traceGeometry, new THREE.LineDashedMaterial({
  color: 0xf4baaa, transparent: true, opacity: .52, depthWrite: false, dashSize: .04, gapSize: .045,
}));
trace.visible = false;
trace.frustumCulled = false;
scene.add(trace);
scene.add(anatomy, new THREE.HemisphereLight(0xffe4d8, 0x6c4f58, 1.45));
const keyLight = new THREE.DirectionalLight(0xffe4d7, 3.05);
keyLight.position.set(-3, 5, 4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(768, 768);
Object.assign(keyLight.shadow.camera, { left: -3.3, right: 3.3, top: 3.3, bottom: -3.3, near: .5, far: 13 });
keyLight.shadow.camera.updateProjectionMatrix();
keyLight.shadow.bias = -.0002;
keyLight.shadow.normalBias = .024;
keyLight.shadow.radius = 3;
keyLight.shadow.intensity = .58;
const rimLight = new THREE.DirectionalLight(0xc9c8ed, 2.3);
rimLight.position.set(4, 2, -3);
const fillLight = new THREE.DirectionalLight(0xf2dcdb, 1.12);
fillLight.position.set(1, -4, 4);
scene.add(keyLight, rimLight, fillLight);

function register(part, object, parent) {
  object.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  holder.position.copy(center);
  parent.add(holder);
  object.position.sub(center);
  holder.add(object);
  const meshes = [];
  object.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.material = mesh.material.clone();
    addTissueDetail(mesh.material, mesh.geometry.hasAttribute('coronaryProximity'));
    const ghost = new THREE.MeshLambertMaterial({
      color: mesh.material.color.clone().lerp(new THREE.Color('#847989'), .64),
      transparent: true,
      depthWrite: false,
      opacity: .22,
    });
    meshMaterials.set(mesh, { solid: mesh.material, ghost });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partId = part.id;
    meshes.push(mesh);
  });
  const size = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
  objects.set(part.id, { holder, home: center, goal: center.clone(), meshes, diameter: Math.max(...size.toArray()) });
}

const valvePlacement = {
  tricuspid: [-.54, -.13, .38, -1.13, -.24],
  mitral: [.33, -.13, -.41, -1.03, .28],
  'pulmonary-valve': [.13, .25, .48, -1.12, 0],
  'aortic-valve': [-.17, .05, .12, -1.05, -.3],
};

function makeValve(part) {
  const object = new THREE.Group();
  const material = tissueMaterial(part);
  const av = !part.id.endsWith('-valve');
  const widths = part.id === 'mitral' ? [.40,.60] : part.id === 'tricuspid' ? [.29,.35,.36] : [1/3,1/3,1/3];
  const aspect = part.id === 'mitral' ? .78 : av ? .90 : .96;
  const saddle = angle => (av ? .068 : .037) * Math.cos(angle * (av ? 2 : 3));
  const ring = new THREE.TorusGeometry(.47, av ? .038 : .044, 16, 80);
  const rimPositions = ring.getAttribute('position');
  for (let i = 0; i < rimPositions.count; i++) {
    const x = rimPositions.getX(i), y = rimPositions.getY(i);
    rimPositions.setXYZ(i, x, y * aspect, rimPositions.getZ(i) + saddle(Math.atan2(y, x)));
  }
  ring.computeVertexNormals();
  object.add(new THREE.Mesh(ring, material));
  const cusps = widths.length;
  for (let c = 0; c < cusps; c++) {
    const positions = [], openPositions = [], indices = [];
    const start = widths.slice(0, c).reduce((sum, width) => sum + width, 0);
    const belly = av ? (.14 + widths[c] * .093) : .20;
    for (let row = 0; row <= 12; row++) {
      const r = .019 + row / 12 * .446;
      for (let col = 0; col <= 20; col++) {
        const u = col / 20;
        const angle = (start + (.009 + u * .982) * widths[c]) * 2 * Math.PI;
        const fullness = Math.sin(u * Math.PI);
        const leaflet = Math.sin(row / 12 * Math.PI);
        const root = saddle(angle) * (row / 12);
        positions.push(r * Math.cos(angle), aspect * r * Math.sin(angle), root + fullness * leaflet * belly);
        const fold = (1 - row / 12) * (.72 + .22 * fullness);
        const openingRadius = r + (.465 - r) * fold;
        const openingDepth = (part.id.endsWith('-valve') ? .21 : -.36) * fold + fullness * leaflet * .08;
        openPositions.push(openingRadius * Math.cos(angle), aspect * openingRadius * Math.sin(angle), root + openingDepth);
        if (row && col) {
          const i = row * 21 + col;
          indices.push(i, i - 1, i - 22, i, i - 22, i - 21);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(openPositions, 3)];
    const openGeometry = geometry.clone();
    openGeometry.setAttribute('position', geometry.morphAttributes.position[0]);
    openGeometry.computeVertexNormals();
    geometry.morphAttributes.normal = [openGeometry.getAttribute('normal')];
    openGeometry.dispose();
    object.add(new THREE.Mesh(geometry, material));
  }
  const [x, y, z, tilt, turn] = valvePlacement[part.id];
  object.position.set(x, y, z);
  object.rotation.set(tilt, turn, 0);
  object.scale.setScalar(.46);
  register(part, object, scene);
  const jet = createValveJet(part.id);
  object.add(jet);
  objects.get(part.id).jet = jet;
}

function showDetails() {
  const part = parts.find(item => item.id === selected);
  const [phaseName, phaseText, avOpen, outflowOpen] = phases[phase];
  if (!part) {
    const overview = {
      outer: ['Выберите структуру', 'Нажмите на сердце или выберите название из списка. Вы увидите, где находится деталь и как она работает.', 'На переднем виде правая сторона сердца будет слева от вас.'],
      inner: ['Полости желудочков', 'Цветные объёмы показывают пространство внутри желудочков. Их можно сравнить через полупрозрачную стенку сердца.', 'Правый желудочек отправляет кровь в лёгкие, левый — в аорту.'],
      flow: ['Кровоток внутри сердца', 'Запустите цикл, чтобы увидеть движение крови. На паузе выберите «Наполнение» или «Выброс», чтобы сравнить пути.', 'Цвета показывают, сколько кислорода несёт кровь. Ширина струи меняется в течение фазы. Цвета условные.'],
      valves: ['Клапаны сердца', 'Выберите клапан, чтобы рассмотреть его створки. Запустите цикл, чтобы увидеть, когда клапан открывается.', 'Клапаны показаны схематически. Струи показывают, через какие створки проходит кровь.'],
    };
    const [heading, intro, key] = overview[mode];
    details.innerHTML = '<h2>' + heading + '</h2><p>' + intro + '</p><p class="note">' + key + '</p>';
    return;
  }
  const [latin, observation] = studyNotes[part.id];
  details.innerHTML = '<h2>' + part.name + '</h2><p class="term" lang="la">' + latin +
    '</p><dl><dt>Где находится</dt><dd>' + part.location +
    '</dd><dt>Как работает</dt><dd>' + part.functionText + '</dd><dt>Путь крови</dt><dd>' + part.flow +
    '</dd><dt>Что найти на модели</dt><dd>' + observation + '</dd></dl>' +
    (part.note ? '<p class="note">' + part.note + '</p>' : '');
  if (mode === 'valves') {
    const state = (part.id.endsWith('-valve') ? outflowOpen : avOpen) ? 'открыт' : 'закрыт';
    const line = document.createElement('p');
    line.className = 'valve-state';
    line.textContent = phaseName + ' · клапан ' + state;
    details.append(line);
  }
}

function previewPhase(index) {
  cycleTime = phaseOffset(index);
  progress = [.18, .65, .67, .55][index];
  showPhase(index);
}

function showPhase(index) {
  phase = index;
  if (cycleStarted !== null) return;
  phaseButtons.forEach((button, i) => {
    button.disabled = false;
    button.setAttribute('aria-pressed', String(i === phase));
  });
  phaseSummary.textContent = rhythm === 'fibrillation' && phase === 0
    ? 'Желудочки наполняются при открытых клапанах. Согласованного сокращения предсердий нет.'
    : phases[phase][1];
  showDetails();
  shadowDirty = true;
  requestDraw();
}

function stopCycle() {
  audio.silence();
  cycleStarted = null;
  play.setAttribute('aria-pressed', 'false');
  play.textContent = 'Запустить цикл';
  setDrawingScale();
  showPhase(phase);
}

const rhythmIcons = {
  sinus: 'M1 12h4l2-8 3 14 2-6h6l2-8 3 14 2-6h6',
  slow: 'M1 12h11l2-3 2 5 2-11 3 15 2-6h8',
  fast: 'M1 12h3l2-2 2 4 2-10 3 14 2-6h3l2-2 2 4 2-10 3 14 2-6h2',
  respiratory: 'M1 12h3l2-7 3 12 2-5h2l2-6 3 10 2-4h5l2-5 2 9 2-4',
  fibrillation: 'M1 12l2-2 2 3 2-4 2 6 3-12 3 15 3-7 2 2 2-4 2 6 3-11 3 13 1-5',
};
const rates = new Map();
const rhythmButtons = new Map();
for (const [id, config] of Object.entries(rhythms)) {
  if (config.bpm !== undefined) rates.set(id, config.bpm);
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.rhythm = id;
  button.innerHTML = '<svg viewBox="0 0 32 20" aria-hidden="true"><path d="' + rhythmIcons[id] +
    '"/></svg><span>' + config.name + '</span><span class="rhythm-range">' +
    config.min + '–' + config.max + ' уд/мин</span>';
  rhythmButtons.set(id, button);
  rhythmGroup.append(button);
}

function showRhythm() {
  const config = rhythms[rhythm];
  rhythmButtons.forEach((button, id) => button.setAttribute('aria-pressed', String(id === rhythm)));
  rhythmName.textContent = config.name;
  rhythmSummary.textContent = config.summary;
  rateControl.hidden = !rates.has(rhythm);
  if (rateControl.hidden) return;
  rateSlider.min = config.min;
  rateSlider.max = config.max;
  rateSlider.value = rates.get(rhythm);
  renderRate();
}

function renderRate() {
  const label = rates.get(rhythm) + ' уд/мин';
  rateValue.value = label;
  rateSlider.setAttribute('aria-valuetext', label);
}

rateSlider.addEventListener('input', () => {
  rates.set(rhythm, rateSlider.valueAsNumber);
  renderRate();
});

showRhythm();
rhythmGroup.addEventListener('click', event => {
  const button = event.target.closest('[data-rhythm]');
  if (!button || button.dataset.rhythm === rhythm) return;
  audio.silence();
  rhythm = button.dataset.rhythm;
  showRhythm();
  beat = 0;
  if (cycleStarted !== null) {
    cycleTime = 0;
    cycleStarted = performance.now();
  } else showPhase(phase);
  requestDraw();
});
slow.addEventListener('click', () => {
  slowed = !slowed;
  slow.setAttribute('aria-pressed', String(slowed));
});

play.addEventListener('click', () => {
  if (cycleStarted !== null) return stopCycle();
  if (mode === 'outer' && !selected) reset('flow');
  play.setAttribute('aria-pressed', 'true');
  play.textContent = 'Пауза';
  cycleStarted = performance.now();
  playbackScale = Math.min(devicePixelRatio, 1.05);
  slowFrames = 0;
  phaseButtons.forEach(button => { button.disabled = true; });
  phaseSummary.textContent = 'Цикл запущен. Нажмите «Пауза», чтобы выбрать отдельную фазу.';
  setDrawingScale();
  requestDraw();
});

function cameraTo(target, distance, direction) {
  cameraGoal = { target, position: target.clone().addScaledVector(direction, distance) };
}

function updateScene(reframe = true) {
  if (!renderer) return;
  const direction = camera.position.clone().sub(controls.target).normalize();
  const front = new THREE.Vector3(.09, .09, 1).normalize();
  for (const part of parts) {
    const object = objects.get(part.id);
    if (!object) continue;
    const { holder, home, goal, meshes } = object;
    const active = part.id === selected;
    const context = mode !== 'outer' && part.mode === 'outer';
    const transparentFocus = active && part.mode !== 'valves';
    const ghost = context || (Boolean(selected) && !active) || transparentFocus;
    holder.visible = part.mode === mode || context;
    goal.copy(home);
    if (active) {
      goal.addScaledVector(direction, mode === 'valves' ? 1.03 : 1.16);
      goal.x += home.x < 0 ? -.31 : .31;
    }
    for (const mesh of meshes) {
      const materials = meshMaterials.get(mesh);
      mesh.material = ghost ? materials.ghost : materials.solid;
      if (ghost) mesh.material.opacity = transparentFocus ? .46 : mode === 'flow' ? .20 : context ? (selected ? .17 : .24) : .30;
      mesh.castShadow = !ghost;
      mesh.receiveShadow = !ghost;
      mesh.renderOrder = active ? 2 : 0;
    }
    if (active && reframe) {
      const distance = 4.8 * Math.max(1, .83 / camera.aspect);
      const focus = goal.clone().multiplyScalar(.30);
      const angle = mode === 'valves' ? new THREE.Vector3(.12, .50, 1).normalize() : direction;
      cameraTo(focus, distance, angle);
      controls.minDistance = Math.max(.3, distance * .35);
      controls.maxDistance = 17;
    }
  }
  if (!selected && reframe) {
    const distance = 5.4 * Math.max(1, .85 / camera.aspect);
    const angle = mode === 'valves' ? new THREE.Vector3(.12, .35, 1).normalize() : front;
    cameraTo(new THREE.Vector3(), distance, angle);
    controls.minDistance = 1.1;
    controls.maxDistance = Math.max(15, distance * 2);
  }
  shadowDirty = true;
  requestDraw();
}

function updateInterface() {
  if (cycleStarted === null) showPhase(phase);
  else showDetails();
  buttons.forEach(button => button.setAttribute('aria-pressed', String(mode === button.dataset.mode)));
  const shown = parts.filter(part => part.mode === mode);
  flowLegend.hidden = mode !== 'flow' && !selected;
  catalog.closest('.catalog').hidden = mode === 'flow';
  if (mode !== 'flow') catalogTitle.textContent = groups[mode];
  document.querySelector('#count').textContent = String(shown.length);
  catalog.replaceChildren(...shown.map(part => {
    const button = document.createElement('button');
    button.dataset.part = part.id;
    button.setAttribute('aria-pressed', String(part.id === selected));
    const dot = document.createElement('i');
    dot.style.setProperty('--color', part.color);
    button.append(dot, part.name);
    return button;
  }));
  document.querySelector('#hint').textContent = mode === 'flow' ? 'Поворачивайте сердце · нажмите на сосуд или стенку' : selected
    ? 'Перетаскивайте для вращения · Esc — вернуть'
    : 'Перетаскивайте для вращения · нажмите на деталь';
  detailLink.hidden = !selected;
}

const outflowParts = new Set(['aortic-valve', 'pulmonary-valve', 'ascending-aorta', 'aortic-arch', 'pulmonary-trunk']);
const inflowParts = new Set(['mitral', 'tricuspid', 'left-atrium', 'right-atrium']);

function previewSelectedFlow(id) {
  if (cycleStarted !== null) return;
  if (outflowParts.has(id) && phase !== 2) previewPhase(2);
  else if (inflowParts.has(id) && phase !== 0) previewPhase(0);
  else if (id && flowForPhase(phase) === 'closed') previewPhase(0);
}

function select(id, fromCatalog = false) {
  if (mode === 'flow') mode = parts.find(part => part.id === id).mode;
  selected = selected === id ? null : id;
  previewSelectedFlow(selected);
  updateInterface();
  updateScene();
  if (fromCatalog) catalog.querySelector('[data-part="' + id + '"]').focus({ preventScroll: true });
}

function reset(nextMode = mode) {
  mode = nextMode;
  selected = null;
  updateInterface();
  updateScene();
}

const routes = document.querySelector('#routes');
for (const route of circulationRoutes) {
  const panel = document.createElement('article');
  panel.className = 'route';
  panel.style.setProperty('--route', route.color);
  const heading = document.createElement('h3');
  heading.textContent = route.heading;
  const intro = document.createElement('p');
  intro.textContent = route.description;
  const list = document.createElement('ol');
  for (const [id, label] of route.steps) {
    const step = document.createElement('li');
    if (id) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.routePart = id;
      button.textContent = label;
      step.append(button);
    } else step.textContent = label;
    list.append(step);
  }
  panel.append(heading, intro, list);
  routes.append(panel);
}
routes.addEventListener('click', event => {
  const button = event.target.closest('[data-route-part]');
  if (!button) return;
  const part = parts.find(item => item.id === button.dataset.routePart);
  mode = part.mode;
  selected = part.id;
  previewSelectedFlow(selected);
  updateInterface();
  updateScene();
  if (matchMedia('(max-width: 840px)').matches) {
    stage.scrollIntoView({ block: 'start' });
    detailLink.focus({ preventScroll: true });
  } else {
    details.scrollIntoView({ block: 'nearest' });
    details.focus({ preventScroll: true });
  }
});

buttons.forEach(button => button.addEventListener('click', () => reset(button.dataset.mode)));
document.querySelector('#reset').addEventListener('click', () => reset());
catalog.addEventListener('click', event => {
  const button = event.target.closest('[data-part]');
  if (button) select(button.dataset.part, true);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && selected) reset();
});
updateInterface();

async function start() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  setDrawingScale();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .94;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.setAttribute('aria-label', 'Вращаемая анатомическая модель');
  stage.prepend(renderer.domElement);
  camera.position.set(.4, .4, 5.4);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = !reduced.matches;
  controls.addEventListener('start', () => { cameraGoal = null; });
  controls.addEventListener('change', requestDraw);

  const resize = () => {
    camera.aspect = stage.clientWidth / Math.max(1, stage.clientHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    updateScene();
  };
  new ResizeObserver(resize).observe(stage);
  resize();

  const loader = new GLTFLoader();
  let model;
  if (globalThis.embeddedHeart || !globalThis.DecompressionStream) {
    model = await loader.loadAsync(globalThis.embeddedHeart || './heart.glb');
  } else {
    try {
      const response = await fetch('./heart.glb.pack');
      if (!response.ok || !response.body) throw new Error('Model transfer failed');
      const data = response.body.pipeThrough(new DecompressionStream('gzip'));
      model = await loader.parseAsync(await new Response(data).arrayBuffer(), '');
    } catch {
      model = await loader.loadAsync('./heart.glb');
    }
  }
  const applyCoronarySurface = sampleCoronarySurface(model.scene);
  const bounds = new THREE.Box3().setFromObject(model.scene);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 2.8 / Math.max(...size.toArray());
  circulation = createCirculation(model.scene, center, scale);
  scene.add(circulation.group);
  for (const part of parts.filter(item => item.mode !== 'valves')) {
    const mesh = model.scene.getObjectByName(part.id);
    if (!mesh) throw new Error('Missing ' + part.id);
    mesh.geometry = mesh.geometry.clone();
    applyCoronarySurface(part.id, mesh.geometry);
    mesh.geometry.translate(-center.x, -center.y, -center.z);
    mesh.geometry.scale(scale, scale, scale);
    if (['superior-vena-cava', 'ascending-aorta', 'aortic-arch', 'pulmonary-trunk'].includes(part.id)) refineVessel(mesh.geometry);
    mesh.material = tissueMaterial(part);
    addMotionTargets(mesh.geometry, part.id);
    mesh.updateMorphTargets();
    register(part, mesh, anatomy);
  }
  parts.filter(item => item.mode === 'valves').forEach(makeValve);
  updateScene();
  const ray = new THREE.Raycaster();
  let down = null;
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', event => { down = [event.clientX, event.clientY, event.pointerId]; });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', event => {
    if (!down || down[2] !== event.pointerId) return;
    const travel = Math.hypot(down[0] - event.clientX, down[1] - event.clientY);
    down = null;
    if (travel > 5 || event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const point = new THREE.Vector2(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
    ray.setFromCamera(point, camera);
    const candidates = parts.filter(part => part.mode === (mode === 'flow' ? 'outer' : mode)).flatMap(part => objects.get(part.id).meshes);
    const hit = ray.intersectObjects(candidates, false)[0];
    if (hit) select(hit.object.userData.partId);
  });
  let last = 0;
  const sectionOffset = new THREE.Vector3();
  const resumeDrawing = () => {
    audio.silence();
    if (cycleStarted !== null) cycleStarted = performance.now();
    requestDraw();
  };
  document.addEventListener('visibilitychange', resumeDrawing);
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (!onScreen) audio.silence();
    if (onScreen) resumeDrawing();
  }).observe(stage);
  drawFrame = now => {
    frame = 0;
    if (!onScreen || document.hidden) return;
    const frameTime = now - last;
    const dt = Math.min(Math.max(frameTime, 1), 70);
    const speed = reduced.matches ? 1 : 1 - Math.exp(-dt / 75);
    const motionSpeed = reduced.matches || cycleStarted === null ? speed : 1 - Math.exp(-dt / 22);
    last = now;
    let settling = false;
    if (cycleStarted !== null) {
      if (frameTime > 39) slowFrames++;
      else slowFrames = 0;
      if (slowFrames >= 5 && playbackScale > .65) {
        playbackScale = Math.max(.65, playbackScale * .82);
        slowFrames = 0;
        setDrawingScale();
      }
      const previousTime = cycleTime, previousBeat = beat;
      let elapsed = Math.min(1200, Math.max(0, now - cycleStarted)) / (slowed ? 4 : 1);
      cycleStarted = now;
      let period = beatDuration(rhythm, beat, rates.get(rhythm));
      while (elapsed >= (1 - cycleTime / cycleDuration) * period) {
        elapsed -= (1 - cycleTime / cycleDuration) * period;
        cycleTime = 0;
        period = beatDuration(rhythm, ++beat, rates.get(rhythm));
      }
      cycleTime += elapsed / period * cycleDuration;
      if (sound.value !== 'off') {
        const cues = cycleSoundCues(previousTime, cycleTime, beat !== previousBeat, soundMarkers);
        const lastCue = sound.value === 'tones' ? cues.findLast(({ cue }) => cue === 's1' || cue === 's2') : cues.at(-1);
        if (lastCue) audio.play(lastCue.cue, period * (slowed ? 4 : 1) / 1000);
      }
      const sample = sampleCycle(cycleTime);
      progress = sample.progress;
      phase = sample.index;
    }
    const pose = phasePose(phase, progress);
    if (rhythm === 'fibrillation') pose.atrial = 0;
    for (const [id, { holder, goal, meshes, jet }] of objects) {
      holder.position.lerp(goal, speed);
      if (!holder.visible) continue;
      settling ||= holder.position.distanceToSquared(goal) > .000004;
      const open = Number(phases[phase][id.endsWith('-valve') ? 3 : 2]);
      for (const mesh of meshes) {
        const morphs = mesh.morphTargetInfluences;
        if (!morphs) continue;
        if (morphs.length === 1) {
          morphs[0] = THREE.MathUtils.lerp(morphs[0], open, motionSpeed);
          settling ||= Math.abs(morphs[0] - open) > .006;
        } else {
          morphs[0] = THREE.MathUtils.lerp(morphs[0], pose.atrial, motionSpeed);
          morphs[1] = THREE.MathUtils.lerp(morphs[1], pose.ventricular, motionSpeed);
          morphs[2] = THREE.MathUtils.lerp(morphs[2], pose.arterial, motionSpeed);
          settling ||= Math.max(Math.abs(morphs[0] - pose.atrial),
            Math.abs(morphs[1] - pose.ventricular), Math.abs(morphs[2] - pose.arterial)) > .006;
        }
      }
      if (jet) {
        jet.visible = Boolean(open) && (!selected || selected === id);
        const uniforms = jet.material.uniforms;
        uniforms.motion.value = progress;
        uniforms.pressure.value = .56 + .44 * Math.sin(Math.PI * progress);
      }
    }
    const focusedPart = objects.get(selected);
    if (focusedPart) sectionOffset.subVectors(focusedPart.holder.position, focusedPart.home);
    circulation.update(mode === 'flow', phase, progress, selected, focusedPart ? sectionOffset : null,
      beat + cycleTime / cycleDuration);
    if (mode === 'flow' || focusedPart) {
      const current = flowForPhase(phase);
      const caption = {
        filling: focusedPart ? 'Наполнение желудочков' : 'Из предсердий в желудочки',
        ejection: focusedPart ? 'Выброс из желудочков' : 'Из желудочков в аорту и лёгочный ствол',
        closed: 'Все клапаны закрыты · кровь поступает в предсердия',
      }[current];
      const text = focusedPart && selected.endsWith('-coronary')
        ? 'Из аорты к сердечной мышце'
        : focusedPart && selected === 'superior-vena-cava' ? 'Из полой вены в правое предсердие' : caption;
      if (displayedFlowPhase !== text) {
        displayedFlowPhase = text;
        flowPhaseLabel.textContent = text;
      }
    }
    trace.visible = Boolean(focusedPart);
    if (focusedPart && (settling || shadowDirty || cameraGoal)) {
      const line = traceGeometry.getAttribute('position');
      line.setXYZ(0, ...focusedPart.home);
      line.setXYZ(1, ...focusedPart.holder.position);
      line.needsUpdate = true;
      const distance = focusedPart.home.distanceTo(focusedPart.holder.position);
      const values = traceGeometry.getAttribute('lineDistance');
      if (values) {
        values.setX(1, distance);
        values.needsUpdate = true;
      } else trace.computeLineDistances();
    }
    if (cameraGoal) {
      camera.position.lerp(cameraGoal.position, speed);
      controls.target.lerp(cameraGoal.target, speed);
      if (camera.position.distanceToSquared(cameraGoal.position) < .000001) cameraGoal = null;
    }
    const orbiting = controls.update();
    if (shadowDirty || (cycleStarted === null && settling)) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = settling && cycleStarted === null;
    }
    renderer.render(scene, camera);
    if (!status.hidden) {
      status.hidden = true;
      stage.dataset.ready = 'true';
    }
    if (cycleStarted !== null || settling || cameraGoal || orbiting) requestDraw();
  };
  ready = true;
  requestDraw();
}

start().catch(error => {
  console.error(error);
  status.textContent = 'Не удалось открыть 3D-модель. Описания доступны в списке структур.';
});







