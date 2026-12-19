// Sons gerados na hora com Web Audio (sem arquivos de áudio).
let ctx = null;
export let soundOn = true;
export const setSound = (v) => { soundOn = v; };

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume(); // parado até o primeiro toque, ou por uma ligação no celular
  return ctx;
}

// "Toc" de madeira: ruído curto filtrado + um tom grave
function knock(vol = 0.5, freq = 900, body = 160, len = 0.08) {
  const a = ac(), t = a.currentTime;
  const buf = a.createBuffer(1, a.sampleRate * len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 4);
  const src = a.createBufferSource(); src.buffer = buf;
  const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.2;
  const g = a.createGain(); g.gain.value = vol;
  src.connect(bp).connect(g).connect(a.destination);
  src.start(t);

  const o = a.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(body, t); o.frequency.exponentialRampToValueAtTime(body * 0.6, t + len * 1.1);
  const og = a.createGain();
  og.gain.setValueAtTime(vol * 0.6, t); og.gain.exponentialRampToValueAtTime(0.001, t + len * 1.5);
  o.connect(og).connect(a.destination); o.start(t); o.stop(t + len * 1.6);
}

function tone(freq, start, dur, vol = 0.12, type = 'sine') {
  const a = ac(), t = a.currentTime + start;
  const o = a.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = a.createGain();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  move()    { if (soundOn) knock(0.45, 1100, 170); },
  capture() { if (soundOn) { knock(0.7, 700, 120); setTimeout(() => knock(0.25, 1600, 220), 35); } },
  check()   { if (soundOn) { knock(0.45, 1100, 170); tone(880, 0.02, 0.35, 0.08, 'triangle'); tone(1320, 0.1, 0.4, 0.05, 'triangle'); } },
  boom()    { if (soundOn) { knock(1, 240, 75, 0.45); knock(0.5, 900, 110); } },
  click()   { if (soundOn) tone(1400, 0, 0.06, 0.03, 'triangle'); },
  start()   { if (soundOn) [392, 523, 659].forEach((f, i) => tone(f, i * 0.08, 0.5, 0.07, 'triangle')); },
  win()     { if (soundOn) [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.8, 0.08, 'triangle')); },
  lose()    { if (soundOn) [392, 330, 262].forEach((f, i) => tone(f, i * 0.16, 0.8, 0.07, 'sine')); },
  /** Seu tempo está acabando. */
  low()     { if (soundOn) [0, 0.16].forEach((t) => tone(740, t, 0.14, 0.09, 'triangle')); },
  power()   { if (soundOn) { tone(660, 0, 0.3, 0.06, 'sine'); tone(990, 0.06, 0.4, 0.05, 'sine'); } },
  /** Modo Draft: chegou a hora de escolher um poder. */
  draft()   { if (soundOn) [523, 698, 880].forEach((f, i) => tone(f, 0.16 + i * 0.07, 0.35, 0.05, 'triangle')); },
  /** Modo Chaos, logo depois do som do lance: sobe quando a peça ganhou algo bom e desce quando foi algo ruim. */
  luck(good) { if (soundOn) (good ? [784, 1175] : [415, 294]).forEach((f, i) => tone(f, 0.16 + i * 0.08, 0.28, 0.04, 'triangle')); },
};
