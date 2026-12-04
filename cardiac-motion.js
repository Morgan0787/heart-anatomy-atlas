import * as THREE from 'three';

const duration = [1700, 330, 1040, 430];
export const cycleDuration = duration.reduce((total, value) => total + value, 0);

export const rhythms = {
  sinus: { name: 'Синусовый ритм', bpm: 72, summary: '72 уд/мин · равномерные интервалы.' },
  slow: { name: 'Синусовая брадикардия', bpm: 48, summary: '48 уд/мин · равномерные, более длинные интервалы.' },
  fast: { name: 'Синусовая тахикардия', bpm: 120, summary: '120 уд/мин · равномерные, более короткие интервалы.' },
  respiratory: { name: 'Дыхательная аритмия', bpm: 72, summary: 'При вдохе интервалы короче, при выдохе — длиннее.' },
  fibrillation: { name: 'Фибрилляция предсердий', bpm: 95, summary: 'Желудочки бьются нерегулярно. Предсердия теряют согласованное сокращение.' },
};

export function beatDuration(id, beat) {
  const base = 60000 / rhythms[id].bpm;
  if (id === 'respiratory') return base * (1 - .22 * Math.sin(beat * Math.PI / 3));
  if (id === 'fibrillation') {
    const variation = Math.sin((beat + 1) * 127.1) * 43758.5453;
    return base * (.62 + .81 * (variation - Math.floor(variation)));
  }
  return base;
}

export function phaseOffset(index) {
  return duration.slice(0, index).reduce((total, value) => total + value, 0);
}

export function sampleCycle(time) {
  let elapsed = time;
  let index = 0;
  while (index < duration.length - 1 && elapsed >= duration[index]) elapsed -= duration[index++];
  return { index, progress: THREE.MathUtils.clamp(elapsed / duration[index], 0, 1) };
}

export function phasePose(index, progress) {
  const ease = (a, b) => THREE.MathUtils.smoothstep(progress, a, b);
  return {
    atrial: index === 0 ? ease(.73, .97) : index === 1 ? 1 - ease(0, .8) : 0,
    ventricular: [0, .23 * ease(0, 1), .23 + .77 * ease(0, .83), 1 - ease(0, 1)][index],
    arterial: index === 2 ? Math.sin(Math.PI * (.06 + .76 * ease(0, 1))) : index === 3 ? .54 * (1 - ease(0, 1)) : 0,
  };
}

export function addMotionTargets(geometry, id) {
  const positions = geometry.getAttribute('position');
  const atrial = new Float32Array(positions.count * 3);
  const ventricular = new Float32Array(atrial.length);
  const arterial = new Float32Array(atrial.length);
  const smooth = THREE.MathUtils.smoothstep;
  const isVein = id === 'superior-vena-cava';
  const isOutlet = ['ascending-aorta', 'aortic-arch', 'pulmonary-trunk'].includes(id);
  const isCavity = ['left-ventricle', 'right-ventricle'].includes(id);
  const isAtrium = id.endsWith('-atrium');
  const bounds = new THREE.Box3().setFromBufferAttribute(positions);
  const center = bounds.getCenter(new THREE.Vector3());
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const base = 1 - smooth(y, -.8, .36);
    const upperWall = smooth(y, -.47, .04) * (1 - smooth(y, .40, .89));
    const atrialWeight = upperWall * (isAtrium ? 1 : .2);
    const a = 3 * i;
    atrial[a] = (center.x - x) * .074 * atrialWeight;
    atrial[a + 1] = (-.21 - y) * .075 * atrialWeight;
    atrial[a + 2] = (center.z - z) * .09 * atrialWeight;
    ventricular[a] = (.27 - x) * base * (isCavity ? .22 : .098);
    ventricular[a + 1] = (.10 - y) * base * (isCavity ? .19 : .072);
    ventricular[a + 2] = (.07 - z) * base * (isCavity ? .22 : .10);
    if (isOutlet) {
      const pulse = smooth(y, .16, .67);
      arterial[a] = (x - center.x) * pulse * .065;
      arterial[a + 1] = pulse * .021;
      arterial[a + 2] = (z - center.z) * pulse * .058;
    } else if (isVein) {
      atrial[a] += (x - center.x) * .025;
      atrial[a + 2] += (z - center.z) * .025;
    }
  }
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [atrial, ventricular, arterial]
    .map(array => new THREE.BufferAttribute(array, 3));
}
