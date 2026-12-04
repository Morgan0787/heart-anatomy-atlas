import * as THREE from 'three';

const duration = [1700, 330, 1040, 430];
export const cycleDuration = duration.reduce((total, value) => total + value, 0);

export const rhythms = {
  sinus: {
    name: 'Нормальный синусовый ритм', min: 60, max: 100, bpm: 60,
    summary: 'У большинства взрослых в покое частота составляет 60–100 уд/мин.',
  },
  slow: {
    name: 'Синусовая брадикардия', min: 35, max: 59, bpm: 45,
    summary: 'Равномерный ритм ниже 60 уд/мин. В модели доступно 35–59 уд/мин.',
  },
  fast: {
    name: 'Синусовая тахикардия', min: 101, max: 150, bpm: 120,
    summary: 'Равномерный ритм выше 100 уд/мин. В модели доступно 101–150 уд/мин.',
  },
  respiratory: {
    name: 'Дыхательная синусовая аритмия', min: 60, max: 85,
    summary: 'На вдохе ритм ускоряется, на выдохе замедляется. 60–85 уд/мин — пример в модели.',
  },
  fibrillation: {
    name: 'Фибрилляция предсердий', min: 70, max: 150,
    summary: 'Предсердия сокращаются несогласованно, интервалы между ударами желудочков нерегулярны. 70–150 уд/мин — пример в модели.',
  },
};

const fibrillationRates = [88, 129, 73, 150, 96, 70, 112, 83, 138, 77, 107];

export function beatDuration(id, beat, bpm = rhythms[id].bpm) {
  const { min, max } = rhythms[id];
  if (id === 'respiratory') {
    const breathing = (1 + Math.sin(beat * Math.PI / 4)) / 2;
    return 60000 / THREE.MathUtils.lerp(min, max, breathing);
  }
  if (id === 'fibrillation') return 60000 / fibrillationRates[beat % fibrillationRates.length];
  return 60000 / THREE.MathUtils.clamp(bpm, min, max);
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
    const twist = .105 * base * base;
    const xFromAxis = x - .20, zFromAxis = z - .08;
    const dx = (Math.cos(twist) - 1) * xFromAxis - Math.sin(twist) * zFromAxis;
    const dz = Math.sin(twist) * xFromAxis + (Math.cos(twist) - 1) * zFromAxis;
    ventricular[a] = (.27 - x) * base * (isCavity ? .22 : .098) + dx;
    ventricular[a + 1] = (.10 - y) * base * (isCavity ? .19 : .072);
    ventricular[a + 2] = (.07 - z) * base * (isCavity ? .22 : .10) + dz;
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

