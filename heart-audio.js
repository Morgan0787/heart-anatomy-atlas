export function cycleSoundCues(previous, current, wrapped, markers) {
  return markers.filter(({ at }) => wrapped ? at > previous || at <= current : at > previous && at <= current);
}

export function createHeartAudio() {
  let context, master, noise;
  let mode = 'off';
  const active = new Set();

  function silence() {
    for (const source of active) source.stop();
    active.clear();
  }

  async function setMode(next) {
    mode = next;
    silence();
    if (next === 'off') return;
    if (!context) {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) throw new Error('AudioContext unavailable');
      context = new Audio();
      master = context.createGain();
      master.gain.value = .42;
      master.connect(context.destination);
      noise = context.createBuffer(1, Math.ceil(context.sampleRate * .65), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    await context.resume();
  }

  function connect(source, filter, envelope, at, duration) {
    source.connect(filter).connect(envelope).connect(master);
    active.add(source);
    source.onended = () => {
      active.delete(source);
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
    source.start(at);
    source.stop(at + duration);
  }

  function play(cue, beatSeconds) {
    if (mode === 'off' || context?.state !== 'running') return;
    const isFlow = cue === 'ejection' || cue === 'filling';
    if (isFlow && mode !== 'flow') return;
    const at = context.currentTime + .008;
    const source = isFlow ? context.createBufferSource() : context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    filter.type = isFlow ? 'bandpass' : 'lowpass';
    const first = cue === 's1';
    const peak = isFlow ? .12 : first ? .72 : .52;
    const duration = isFlow ? Math.min(.58, Math.max(.075, beatSeconds * (cue === 'ejection' ? .23 : .18))) : first ? .105 : .074;
    if (isFlow) {
      source.buffer = noise;
      const pitch = cue === 'ejection' ? 760 : 465;
      filter.frequency.setValueAtTime(pitch, at);
      filter.frequency.exponentialRampToValueAtTime(pitch * .60, at + duration);
      filter.Q.value = .8;
    } else {
      source.type = 'triangle';
      source.frequency.setValueAtTime(first ? 95 : 142, at);
      source.frequency.exponentialRampToValueAtTime(first ? 47 : 72, at + duration);
      filter.frequency.value = first ? 220 : 320;
    }
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.linearRampToValueAtTime(peak, at + (isFlow ? duration * .24 : .012));
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    connect(source, filter, envelope, at, duration);
  }

  return { setMode, play, silence };
}
