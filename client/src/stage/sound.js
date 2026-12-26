/*
 * Every sound is made here from noise and simple tones, so there are no files
 * to load or license. Off until a fan turns it on. Any failure is silent.
 */
let ctx;
let hiss;

function start() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  if (!hiss) {
    hiss = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
}

function burst({ at = 0, length, freq, q = 1, gain, type = 'bandpass', attack = 0.002 }) {
  const t = ctx.currentTime + at;
  const [src, filter, amp] = [ctx.createBufferSource(), ctx.createBiquadFilter(), ctx.createGain()];
  src.buffer = hiss;
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
  src.connect(filter).connect(amp).connect(ctx.destination);
  src.start(t, Math.random(), length + 0.05);
}
function knock({ at = 0, freq, length, gain }) {
  const t = ctx.currentTime + at;
  const [osc, amp] = [ctx.createOscillator(), ctx.createGain()];
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.6, t + length);
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length);
}

const SOUNDS = {
  bat() { burst({ length: 0.06, freq: 1900, q: 0.8, gain: 0.5 }); knock({ freq: 420, length: 0.09, gain: 0.32 }); },
  pad() { burst({ length: 0.08, freq: 420, q: 0.7, gain: 0.4 }); knock({ freq: 150, length: 0.1, gain: 0.25 }); },
  gloves() { burst({ length: 0.05, freq: 700, q: 0.8, gain: 0.25 }); },
  stumps() {
    [[0, 1150], [0.035, 1480], [0.08, 980], [0.15, 1320]].forEach(([at, freq], i) => {
      knock({ at, freq, length: 0.07, gain: 0.3 / (1 + i * 0.6) });
      burst({ at, length: 0.035, freq: freq * 2, gain: 0.26 / (1 + i) });
    });
  },
  appeal() { burst({ length: 0.7, freq: 850, q: 1.4, gain: 0.07, attack: 0.12 }); },
  cheer() {
    burst({ length: 2.4, freq: 900, q: 0.5, gain: 0.12, attack: 0.35 });
    burst({ at: 0.1, length: 2, freq: 1700, q: 0.8, gain: 0.05, attack: 0.5 });
  },
};

/** Must be called from a click the first time, as browsers require. */
export function wakeSound() {
  try { start(); } catch { /* no audio on this device */ }
}
export function playSound(name) {
  try { start(); SOUNDS[name]?.(); } catch { /* sound is never worth an error */ }
}
