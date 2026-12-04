import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { groups, parts } from './anatomy.js';
import { addTissueDetail, tissueMaterial } from './tissue.js';
import { addMotionTargets, cycleDuration, phaseOffset, phasePose, sampleCycle } from './cardiac-motion.js';
import './heart.css';

const stage = document.querySelector('#stage');
const status = document.querySelector('#status');
const details = document.querySelector('#details');
const catalog = document.querySelector('#parts');
const buttons = [...document.querySelectorAll('[data-mode]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const objects = new Map();
const flowBead = new THREE.SphereGeometry(.026, 12, 8);
const play = document.querySelector('#play');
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
    cycleTime = phaseOffset(index);
    progress = [.18, .65, .67, .55][index];
    showPhase(index);
  });
  return button;
});
document.querySelector('#phases').replaceChildren(...phaseButtons);
let phase = 0;
let cycleStarted = null;
let cycleTime = 0;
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
const rimLight = new THREE.DirectionalLight(0xc9c8ed, 2.3);
rimLight.position.set(4, 2, -3);
const fillLight = new THREE.DirectionalLight(0xf1ccd3, .48);
fillLight.position.set(3, -2, 4);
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
    addTissueDetail(mesh.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partId = part.id;
    meshes.push(mesh);
  });
  const size = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
  objects.set(part.id, { holder, home: center, goal: center.clone(), meshes, diameter: Math.max(...size.toArray()) });
}

function makeValve(part, index) {
  const object = new THREE.Group();
  const material = tissueMaterial(part);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(.47, .045, 16, 64), material);
  object.add(rim);
  const cusps = part.id === 'mitral' ? 2 : 3;
  for (let c = 0; c < cusps; c++) {
    const positions = [], openPositions = [], indices = [];
    for (let row = 0; row <= 12; row++) {
      const r = .019 + row / 12 * .446;
      for (let col = 0; col <= 20; col++) {
        const u = col / 20;
        const angle = (c + .025 + u * .95) * 2 * Math.PI / cusps;
        const fullness = Math.sin(u * Math.PI);
        const leaflet = Math.sin(row / 12 * Math.PI);
        positions.push(r * Math.cos(angle), r * Math.sin(angle), fullness * leaflet * .12);
        const fold = (1 - row / 12) * (.72 + .22 * fullness);
        const openingRadius = r + (.465 - r) * fold;
        const openingDepth = (part.id.endsWith('-valve') ? .21 : -.36) * fold + fullness * leaflet * .08;
        openPositions.push(openingRadius * Math.cos(angle), openingRadius * Math.sin(angle), openingDepth);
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
  object.position.set(index % 2 ? .64 : -.64, index < 2 ? .65 : -.65, 0);
  register(part, object, scene);
  const flow = new THREE.Group();
  const color = ['mitral', 'aortic-valve'].includes(part.id) ? '#ff706b' : '#84a6f4';
  const tracer = new THREE.MeshBasicMaterial({ color });
  const beads = new THREE.InstancedMesh(flowBead, tracer, 12);
  beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beads.frustumCulled = false;
  flow.add(beads);
  flow.visible = false;
  object.add(flow);
  objects.get(part.id).flow = flow;
}

function showDetails() {
  const part = parts.find(item => item.id === selected);
  const [phaseName, phaseText, avOpen, outflowOpen] = phases[phase];
  if (!part && mode === 'valves') {
    details.innerHTML = '<h2>' + phaseName + '</h2><p>' + phaseText +
      '</p><p class="note">Клапаны показаны увеличенными. При запуске цикла точки показывают направление тока крови через открытые клапаны.</p>';
    return;
  }
  if (!part) {
    const heading = mode === 'outer' ? 'Выберите часть сердца' : groups[mode];
    const copy = {
      outer: 'Нажмите на модель или выберите структуру из списка. Она отделится от сердца и приблизится.',
      inner: 'Наружные стенки скрыты, чтобы можно было рассмотреть внутреннее пространство обоих желудочков.',
      valves: 'Четыре схематические модели показывают форму и число створок. Выберите клапан, чтобы рассмотреть его строение.',
    };
    details.innerHTML = '<h2>' + heading + '</h2><p>' + copy[mode] + '</p>';
    return;
  }
  details.innerHTML = '<h2>' + part.name + '</h2><dl><dt>Расположение</dt><dd>' + part.location +
    '</dd><dt>Функция и строение</dt><dd>' + part.functionText + '</dd><dt>Путь крови</dt><dd>' + part.flow +
    '</dd></dl>' + (part.note ? '<p class="note">' + part.note + '</p>' : '');
  if (mode === 'valves') {
    const state = (part.id.endsWith('-valve') ? outflowOpen : avOpen) ? 'открыт' : 'закрыт';
    const line = document.createElement('p');
    line.className = 'note';
    line.textContent = phaseName + ' · клапан ' + state;
    details.append(line);
  }
}

function showPhase(index) {
  phase = index;
  if (cycleStarted !== null) return;
  phaseButtons.forEach((button, i) => {
    button.disabled = false;
    button.setAttribute('aria-pressed', String(i === phase));
  });
  phaseSummary.textContent = phases[phase][1];
  showDetails();
  shadowDirty = true;
  requestDraw();
}

function stopCycle() {
  cycleStarted = null;
  play.setAttribute('aria-pressed', 'false');
  play.textContent = '▶ Запустить цикл';
  setDrawingScale();
  showPhase(phase);
}

play.addEventListener('click', () => {
  if (cycleStarted !== null) return stopCycle();
  play.setAttribute('aria-pressed', 'true');
  play.textContent = 'Ⅱ Пауза';
  cycleStarted = performance.now() - cycleTime;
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
    const ghost = Boolean(selected) && !active;
    holder.visible = part.mode === mode;
    goal.copy(home);
    if (active) goal.addScaledVector(mode === 'valves' ? front : direction, mode === 'valves' ? .65 : 1.5);
    for (const mesh of meshes) {
      mesh.material.transparent = ghost;
      mesh.material.opacity = ghost ? .16 : 1;
      mesh.material.depthWrite = !ghost;
      mesh.castShadow = !ghost;
      mesh.renderOrder = active ? 2 : 0;
    }
    if (active && reframe) {
      const distance = Math.max(1.25, object.diameter * (camera.aspect < .8 ? 2.55 : 2.05));
      cameraTo(goal.clone(), distance, mode === 'valves' ? front : direction);
      controls.minDistance = Math.max(.3, distance * .35);
      controls.maxDistance = 17;
    }
  }
  if (!selected && reframe) {
    const distance = (mode === 'valves' ? 4.5 : 5.4) * Math.max(1, .85 / camera.aspect);
    cameraTo(new THREE.Vector3(), distance, front);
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
  document.querySelector('#count').textContent = shown.length + ' / ' + parts.length;
  catalog.replaceChildren(...shown.map(part => {
    const button = document.createElement('button');
    button.dataset.part = part.id;
    button.setAttribute('aria-pressed', String(part.id === selected));
    const dot = document.createElement('i');
    dot.style.setProperty('--color', part.color);
    button.append(dot, part.name);
    return button;
  }));
  document.querySelector('#hint').textContent = selected
    ? 'Перетаскивайте для вращения · Esc — вернуть деталь'
    : 'Перетаскивайте для вращения · нажмите на часть';
}

function select(id, fromCatalog = false) {
  selected = selected === id ? null : id;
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
  const bounds = new THREE.Box3().setFromObject(model.scene);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 2.8 / Math.max(...size.toArray());
  for (const part of parts.filter(item => item.mode !== 'valves')) {
    const mesh = model.scene.getObjectByName(part.id);
    if (!mesh) throw new Error('Missing ' + part.id);
    mesh.geometry = mesh.geometry.clone();
    mesh.geometry.translate(-center.x, -center.y, -center.z);
    mesh.geometry.scale(scale, scale, scale);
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
    const candidates = [...objects.values()].filter(object => object.holder.visible).flatMap(object => object.meshes);
    const hit = ray.intersectObjects(candidates, false)[0];
    if (hit) select(hit.object.userData.partId);
  });
  let last = 0;
  const beadMatrix = new THREE.Matrix4();
  const resumeDrawing = () => {
    if (cycleStarted !== null) cycleStarted = performance.now() - cycleTime;
    requestDraw();
  };
  document.addEventListener('visibilitychange', resumeDrawing);
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (onScreen) resumeDrawing();
  }).observe(stage);
  drawFrame = now => {
    frame = 0;
    if (!onScreen || document.hidden) return;
    const frameTime = now - last;
    const speed = reduced.matches ? 1 : 1 - Math.exp(-Math.min(Math.max(frameTime, 1), 70) / 75);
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
      cycleTime = Math.max(0, now - cycleStarted) % cycleDuration;
      const sample = sampleCycle(cycleTime);
      progress = sample.progress;
      phase = sample.index;
    }
    const pose = phasePose(phase, progress);
    for (const [id, { holder, goal, meshes, flow }] of objects) {
      holder.position.lerp(goal, speed);
      if (!holder.visible) continue;
      settling ||= holder.position.distanceToSquared(goal) > .000004;
      const open = Number(phases[phase][id.endsWith('-valve') ? 3 : 2]);
      for (const mesh of meshes) {
        const morphs = mesh.morphTargetInfluences;
        if (!morphs) continue;
        if (morphs.length === 1) {
          morphs[0] = THREE.MathUtils.lerp(morphs[0], open, speed);
          settling ||= Math.abs(morphs[0] - open) > .006;
        } else {
          morphs[0] = THREE.MathUtils.lerp(morphs[0], pose.atrial, speed);
          morphs[1] = THREE.MathUtils.lerp(morphs[1], pose.ventricular, speed);
          morphs[2] = THREE.MathUtils.lerp(morphs[2], pose.arterial, speed);
          settling ||= Math.max(Math.abs(morphs[0] - pose.atrial),
            Math.abs(morphs[1] - pose.ventricular), Math.abs(morphs[2] - pose.arterial)) > .006;
        }
      }
      if (flow) {
        flow.visible = Boolean(open) && cycleStarted !== null && !reduced.matches && (!selected || id === selected);
        if (flow.visible) {
          const direction = id.endsWith('-valve') ? 1 : -1;
          const beads = flow.children[0];
          for (let i = 0; i < beads.count; i++) {
            const radius = .09 + .16 * ((i % 5) / 4);
            const z = direction * (((cycleTime / 540 + i / 12) % 1) * 1.12 - .56);
            beadMatrix.makeTranslation(radius * Math.cos(i * 2.4), radius * Math.sin(i * 2.4), z);
            beads.setMatrixAt(i, beadMatrix);
          }
          beads.instanceMatrix.needsUpdate = true;
        }
      }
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
