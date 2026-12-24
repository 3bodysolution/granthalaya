// Sounds (browser only). One setting, on at first, kept in this browser and nowhere else: the speaker button on the "just landed" card
// and the Sounds switch in Settings both change it. The only sound is the paper plane's (src/lib/plane.ts), made here from noise and
// two soft notes: no files to load. Whatever goes wrong with sound, the save and the plane carry on without it.
const KEY = 'sounds';
let here: boolean | null = null;   // this page's own memory, only for browsers that refuse to keep it

export function soundsOn(): boolean {
  if (here !== null) return here;
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setSounds(on: boolean) {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'off'); here = null; } catch { here = on; }
  if (!on) hush();
}

const VOLUME = 0.55, LEAD = 0.06;   // LEAD: seconds between asking for the sound and its first moment, so nothing is cut off
let ctx: AudioContext | null = null, out: GainNode | null = null, rest = 0;
let made: Promise<AudioBuffer | null> | null = null;   // the finished sound, made while the save is on its way so the plane never waits for it

/** Phones only allow sound that starts from a tap: call this straight from the tap on Save. Nothing is heard yet. */
export function readySound() {
  if (!soundsOn()) return;
  try {
    const A = window.AudioContext || (window as any).webkitAudioContext;
    if (!A) return;
    const session = (navigator as any).audioSession;
    if (session) session.type = 'ambient';   // iPhones: don't stop the music someone is listening to
    clearTimeout(rest);
    ctx = ctx || new A();
    ctx.resume().catch(() => { /* not allowed: no sound */ });
    const s = ctx.createBufferSource();   // one silent moment, played inside the tap, is what unlocks older iPhones
    s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); s.connect(ctx.destination); s.start();
    made = make(ctx.sampleRate).catch(() => null);
  } catch { ctx = null; }
}
async function make(rate: number): Promise<AudioBuffer> {
  await new Promise((r) => setTimeout(r, 40));   // the button says "Saving…" first
  const off = new OfflineAudioContext(2, Math.ceil(3.2 * rate), rate);
  planeSound(off, off.destination, 0);
  return off.startRendering();
}
/** Plays the plane's sound. Answers when it starts, as a performance.now() time, so the plane can start with it; null means no sound. */
export async function playPlane(): Promise<number | null> {
  if (!ctx || !soundsOn()) return null;
  try {
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 250))]).catch(() => {});
    if (ctx.state !== 'running') return null;
    const sound = await Promise.race([made, new Promise<null>((r) => setTimeout(() => r(null), 600))]);
    if (!sound || !soundsOn()) return null;
    hush();
    clearTimeout(rest);
    out = ctx.createGain(); out.gain.value = VOLUME; out.connect(ctx.destination);
    const at = ctx.currentTime + LEAD, t0 = performance.now() + LEAD * 1000;
    const src = ctx.createBufferSource(); src.buffer = sound; src.connect(out); src.start(at);
    restSoon(4500);
    return t0;
  } catch { hush(); return null; }
}
/** stops whatever is sounding, at once */
export function hush() { try { out?.disconnect(); } catch { /* already gone */ } out = null; }
/** lets the phone's audio sleep when it isn't needed */
export function restSoon(ms = 0) { clearTimeout(rest); rest = window.setTimeout(() => { hush(); ctx?.suspend().catch(() => {}); }, ms); }

// From the approved design (poster-plane). ctx: the audio context, out: where to play, at: start time in seconds, rate: 1 is normal speed
function planeSound(ctx: BaseAudioContext, out: AudioNode, at: number, rate = 1) {
  const R = ctx.sampleRate, S = 1 / rate, sec = (ms: number) => at + ms / 1000 * S;
  const play = (buf: AudioBuffer, when: number, gain: number, filters: [BiquadFilterType, number, number?][], pan: number) => {
    const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = buf; g.gain.value = gain;
    let n: AudioNode = src; filters.forEach(([type, freq, q]) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = freq; b.Q.value = q || .7; n.connect(b); n = b; });
    n.connect(g); n = g;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan || 0; n.connect(p); n = p; }
    n.connect(out); src.start(when); return g;
  };
  // a fold: a soft brush of paper with small dry crackles in it, ending in the press of a crease
  const fold = (ms: number, len: number, gain: number, tone: number, pan: number) => {
    const L = len / 1000 * S, N = Math.ceil((L + .08) * R), buf = ctx.createBuffer(1, N, R), d = buf.getChannelData(0);
    let low = 0;
    for (let i = 0; i < N; i++) { const x = i / R / L, e = x < 1 ? Math.pow(Math.sin(Math.PI * Math.min(1, x)), 1.5) : 0; low += .35 * ((Math.random() * 2 - 1) - low); d[i] = low * e * .32; }
    for (let j = 0; j < 26; j++) {
      const c = Math.floor((.08 + .84 * Math.random()) * L * R), w = Math.floor((.0012 + .004 * Math.random()) * R), a = .15 + .5 * Math.pow(Math.random(), 2.5);
      for (let i = 0; i < w && c + i < N; i++) d[c + i] += (Math.random() * 2 - 1) * a * Math.exp(-5 * i / w);
    }
    const c = Math.floor(L * .9 * R); for (let i = 0; i < .03 * R && c + i < N; i++) d[c + i] += (Math.random() * 2 - 1) * .55 * Math.exp(-i / (.006 * R));
    play(buf, sec(ms), gain, [['highpass', 500], ['peaking', tone, 1], ['lowpass', 6500]], pan);
  };
  fold(20, 320, .85, 2600, -.25); fold(290, 350, .95, 2200, -.2); fold(600, 290, 1.1, 1700, -.15);
  // the flight: air that swells, rises and passes from left to right
  const T = 1.35 * S, N = Math.ceil((T + .1) * R), air = ctx.createBuffer(1, N, R), d = air.getChannelData(0);
  for (let i = 0; i < N; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(), band = ctx.createBiquadFilter(), top = ctx.createBiquadFilter(), g = ctx.createGain(), t0 = sec(880);
  src.buffer = air; band.type = 'bandpass'; band.Q.value = 1.1; top.type = 'lowpass'; top.frequency.value = 3200;
  band.frequency.setValueAtTime(260, t0); band.frequency.exponentialRampToValueAtTime(1150, t0 + T * .5); band.frequency.exponentialRampToValueAtTime(520, t0 + T);
  g.gain.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, i) => .5 * Math.pow(Math.sin(Math.PI * Math.pow(i / 63, .85)), 1.6)), t0, T);
  src.connect(band); band.connect(top); top.connect(g);
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.setValueAtTime(-.35, t0); p.pan.linearRampToValueAtTime(.4, t0 + T); g.connect(p); p.connect(out); } else g.connect(out);
  src.start(t0);
  // the landing: a light tap on wood, then two quiet notes
  const land = sec(2235);
  const note = (freq: number, when: number, gain: number, len: number, slide?: number) => {
    const o = ctx.createOscillator(), e = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(freq, when); if (slide) o.frequency.exponentialRampToValueAtTime(slide, when + len);
    e.gain.setValueAtTime(.0001, when); e.gain.exponentialRampToValueAtTime(gain, when + .006); e.gain.exponentialRampToValueAtTime(.0001, when + len);
    o.connect(e); e.connect(out); o.start(when); o.stop(when + len + .02);
  };
  note(230, land, .4, .13, 120);
  const tap = ctx.createBuffer(1, Math.ceil(.03 * R), R), q = tap.getChannelData(0); for (let i = 0; i < q.length; i++) q[i] = (Math.random() * 2 - 1) * Math.exp(-i / (.004 * R));
  play(tap, land, .3, [['bandpass', 1400, .8]], .25);
  [[659.26, .07, .13], [987.77, .17, .1]].forEach(([fq, dt, v]) => { note(fq, land + dt, v, .7); note(fq * 2.01, land + dt, v * .18, .3); });
}
