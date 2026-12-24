// The paper plane (browser only): after a save on the Add page the title's own cover folds into a paper plane, flies along one smooth
// curve to "My shelf" (the top bar, or the bottom bar's tab on a phone), the link bumps with a "+1", and a small card says the title
// landed, for about three and a half seconds. With reduced motion only the card shows, without a sound.
// The cover is cut along its fold lines into flat pieces that all carry the same picture, each moved by one 2D matrix worked out here
// (no browser 3D), so it looks the same everywhere. Folds, timing and paper edge: the approved design, poster-plane.
import { playPlane, hush, soundsOn, setSounds } from './sounds';

type Landing = { from: HTMLElement | null; title: string; cover?: string | null; color?: string | null; href: string; onAnother: () => void; onGone?: () => void };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hexOk = (c?: string | null) => !!c && /^#[0-9a-f]{6}$/i.test(c);
/** the "My shelf" link that can be seen right now (the top bar's on a computer, the bottom bar's tab on a phone) */
function shelfLink(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>('.nav-shelf')].find((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
}
const FOLD = 900, FLIGHT = 1350, W = 160, H = 240;
const EDGE = 1.7;   // the cream paper edge is never thinner than 1.5 pixels (a little over, for the soft rim of the wing)
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => { v = clamp(v); return v * v * (3 - 2 * v); };
type V = [number, number, number];
const part = (ms: number, a: number, b: number) => ease((ms - a) / (b - a));
const RAD = Math.PI / 180;
// turn a point round an axis through the origin
const spin = (v: V, ax: V, deg: number): V => {
  const n = Math.hypot(ax[0], ax[1], ax[2]), x = ax[0] / n, y = ax[1] / n, z = ax[2] / n, c = Math.cos(deg * RAD), s = Math.sin(deg * RAD), d = (x * v[0] + y * v[1] + z * v[2]) * (1 - c);
  return [v[0] * c + (y * v[2] - z * v[1]) * s + x * d, v[1] * c + (z * v[0] - x * v[2]) * s + y * d, v[2] * c + (x * v[1] - y * v[0]) * s + z * d];
};
const shade = (el: HTMLElement, v: number) => { (el.lastElementChild as HTMLElement).style.opacity = String(v); };
type P = [number, number];
/** The curve from the cover to My shelf (its two middle points): it only ever turns one way, so there is no zigzag. `up`: how hard it climbs first. */
function curve(to: P, up: number): [P, P] {
  // My shelf above (the top bar): the design's curve, up out of the card, then over
  if (to[1] < 0) return [[to[0] * .03, to[1] * .72], [to[0] * .52, to[1]]];
  // My shelf below (a phone's bottom bar): up out of the card, over in one wide, even turn, and down into the tab
  return [[to[0] * .06, -up], [to[0] * 1.2, -up * 1.3]];
}
// ms: time since the start. to: where My shelf is, measured from the middle of the cover. k: the pieces.
// view: how big the cover is on this screen (z, against the 160 by 240 sheet) and how much of its size the plane loses on the way
function pose(root: HTMLElement, k: Record<string, HTMLElement>, ms: number, to: P, [c1, c2]: [P, P], view: { z: number; shrink: number }) {
  const corner = part(ms, 0, 340), side = part(ms, 260, 650), crease = part(ms, 580, 900);
  const p = clamp((ms - FOLD) / FLIGHT), t = ease(p), u = 1 - t;
  const at = (i: 0 | 1) => 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * to[i];
  const go = (i: 0 | 1) => 3 * u * u * c1[i] + 6 * u * t * (c2[i] - c1[i]) + 3 * t * t * (to[i] - c2[i]);
  const cam = 40 * crease, head = (Math.atan2(go(1) / Math.cos(cam * RAD), go(0)) / RAD + 90) * crease;
  const size = (1 - .15 * crease) * (1 - view.shrink * t);
  const roll = 15 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * crease, lift = 17 * crease;
  // the paper's own point (measured from the nose) to the screen
  const air = (v: V) => { v = spin([v[0], v[1] - 130, v[2]], [0, 1, 0], roll); v = spin(v, [0, 0, 1], head); return spin(v, [1, 0, 0], cam); };
  const place = (el: HTMLElement, turn: (v: V) => V, mid: V, order: number) => {
    const o = air(turn([-80, 0, 0])), x = air(turn([-79, 0, 0])), y = air(turn([-80, 1, 0])), m = air(turn(mid));
    const ax = x[0] - o[0], ay = x[1] - o[1], bx = y[0] - o[0], by = y[1] - o[1];
    el.style.transform = 'matrix(' + [ax, ay, bx, by, o[0] + 80, o[1] + 130].map((n) => n.toFixed(5)).join(',') + ')';
    el.style.zIndex = String(Math.round(m[2] * 10) + order + 5000);
    el.classList.toggle('back', ax * by - ay * bx < 0);
    return [ax, ay, bx, by];
  };
  // the cream edge along a wing: wide enough on the sheet that it is still EDGE pixels wide on the screen, however small and tilted the wing is
  const edge = (el: HTMLElement, g: number, [ax, ay, bx, by]: number[]) => {
    const dx = g * 80 / 253, dy = 240 / 253, big = size * view.z;
    const e = Math.min(30, Math.max(2.3, EDGE / big * Math.hypot(ax * dx + bx * dy, ay * dx + by * dy) / Math.max(.05, Math.abs(ax * by - ay * bx))));
    const x = (v: number) => (80 + g * v).toFixed(2) + 'px', top = (-1.2 * e).toFixed(2) + 'px';
    el.style.clipPath = `polygon(${x(-1)} ${top}, ${x(.654 * e)} ${top}, ${x(80 + 1.054 * e)} 240px, ${x(-1)} 240px)`;
  };
  const wing = (g: number) => (v: V) => spin(v, [0, 1, 0], -g * lift);
  ([['L', -1], ['R', 1]] as [string, number][]).forEach(([d, g]) => {
    const w = wing(g), fl = (v: V) => w(spin(v, [g * 80, 240, 0], g * 178 * side)), co = (v: V) => fl(spin(v, [g, 1, 0], g * 178 * corner));
    place(k['wing' + d], w, [g * 27, 160, 0], 3);
    edge(k['eg' + d], g, place(k['eg' + d], w, [g * 27, 160, 0], 2));
    place(k['flap' + d], fl, [g * 53, 107, 0], 1);
    place(k['corn' + d], co, [g * 53, 27, 0], 0);
    k['corn' + d].style.display = corner >= 1 ? 'none' : 'block';
    k['flap' + d].style.display = side >= 1 ? 'none' : 'block';
    k['eg' + d].style.opacity = String(part(ms, 520, 800));
    // light comes from the left: the turning paper darkens as it goes over
    shade(k['flap' + d], .45 * side);
    shade(k['corn' + d], .45 * corner);
  });
  shade(k.wingL, 0);
  shade(k.wingR, .3 * crease);
  place(k.keel, (v: V) => spin(v, [0, 1, 0], 90), [11, 160, 0], -60);
  k.keel.classList.remove('back');
  shade(k.keel, .5);
  k.keel.style.display = crease > .1 ? 'block' : 'none';
  root.style.transform = 'translate(' + at(0) + 'px,' + (at(1) - 10 * crease * u) + 'px) scale(' + size + ')';
  root.style.opacity = String(p > .93 ? 1 - (p - .93) / .07 : 1);
}

/** the painted cover shown for a title without a picture, as one picture: its colour with the watercolour wash over it (.wash in global.css) */
async function painted(from: HTMLElement): Promise<string> {
  const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
  const g = c.getContext('2d')!;
  g.fillStyle = getComputedStyle(from).backgroundColor; g.fillRect(0, 0, c.width, c.height);
  try {
    const w = new Image(); w.src = '/img/wash.webp'; await soon(w.decode(), 800);
    if (w.naturalWidth) {
      const z = Math.max(c.width / w.naturalWidth, c.height / w.naturalHeight), ww = w.naturalWidth * z, wh = w.naturalHeight * z;
      g.globalAlpha = .7; g.globalCompositeOperation = 'multiply'; g.drawImage(w, (c.width - ww) / 2, (c.height - wh) / 2, ww, wh);
    }
  } catch { /* the colour alone */ }
  return c.toDataURL();
}
const soon = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), ms))]);

const PIECES = [['kl', 'keel'], ['eg aL', 'egL'], ['eg aR', 'egR'], ['aL', 'wingL'], ['bL', 'flapL'], ['cL', 'cornL'], ['aR', 'wingR'], ['bR', 'flapR'], ['cR', 'cornR']];
/** the cover in pieces, with its picture loaded and ready to draw in every one of them */
async function cut(from: HTMLElement): Promise<HTMLElement> {
  const make = async (src: string, ms: number) => {
    const fly = document.createElement('div'); fly.className = 'pp-fly';
    const pics: HTMLImageElement[] = [];
    for (const [cls, key] of PIECES) {
      const el = document.createElement('div'); el.className = `pp ${cls}`; el.dataset.k = key;
      if (!cls.startsWith('eg')) { const im = new Image(); im.alt = ''; im.referrerPolicy = 'no-referrer'; im.src = src; pics.push(im); el.append(im, document.createElement('i')); }
      fly.appendChild(el);
    }
    await soon(Promise.all(pics.map((im) => im.decode())), ms);
    return fly;
  };
  const im = from.querySelector('img');
  // the picture on the page is hidden when there is none, or when it failed to load
  if (im && !im.hidden && im.src) { try { return await make(im.src, 2500); } catch { im.hidden = true; /* too slow or broken: the painted cover shows, and folds */ } }
  return make(await painted(from), 1500);
}

async function fly(from: HTMLElement, to: HTMLElement) {
  const pieces = await cut(from);
  // the cover and the link both have to be on screen: back to the top of the page first (the top bar scrolls away on a computer)
  const seen = (el: HTMLElement) => { const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; };
  if (!seen(from) || !seen(to)) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    for (let n = 0; n < 30 && scrollY > 0; n++) await wait(50);
  }
  if (!from.isConnected) return;
  // the sky is as big as the screen and cuts off what leaves it, so the page can never get wider
  const sky = document.createElement('div'); sky.className = 'pp-sky'; sky.setAttribute('aria-hidden', 'true');
  const r = from.getBoundingClientRect(), t = to.getBoundingClientRect(), z = r.width / W;
  const spot = document.createElement('div'); spot.className = 'pp-spot'; spot.style.transform = `translate(${r.left}px,${r.top}px) scale(${z})`;
  const cy = r.top + r.height / 2;
  const goal: P = [(t.left + t.width / 2 - r.left - r.width / 2) / z, (t.top + t.height / 2 - cy) / z];
  const path = curve(goal, Math.max(60, Math.min(110, cy - 80)) / z);
  const k: Record<string, HTMLElement> = {};
  pieces.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => { k[el.dataset.k!] = el; });
  // a computer: down to about a quarter of the cover's width. A phone: only to about 45%, so it can still be followed
  const view = { z, shrink: innerWidth <= 780 ? .47 : .72 };
  pose(pieces, k, 0, goal, path, view);
  spot.appendChild(pieces); sky.appendChild(spot); document.body.appendChild(sky);
  from.classList.add('flown');
  // drawn once while it still looks just like the cover, so the fold starts without a hitch on a slow phone
  await Promise.race([new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))), wait(300)]);
  const t0 = (await playPlane()) ?? performance.now();
  await new Promise<void>((done) => {
    const step = () => {
      const ms = performance.now() - t0;
      if (ms >= FOLD + FLIGHT || !from.isConnected) { done(); return; }
      if (ms >= FOLD) from.classList.add('lifted');   // the paper has left: now its empty place shows
      pose(pieces, k, Math.max(0, ms), goal, path, view); requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }).finally(() => { sky.remove(); from.classList.add('lifted'); });
  if (!from.isConnected) return;

  // the link bumps, with a +1
  to.classList.remove('plane-hit');
  void to.offsetWidth;
  to.classList.add('plane-hit');
  const badge = document.createElement('span');
  badge.className = 'plane-badge'; badge.setAttribute('aria-hidden', 'true'); badge.textContent = '+1';
  to.appendChild(badge);
  setTimeout(() => { to.classList.remove('plane-hit'); badge.remove(); }, 2200);
}

const icon = (d: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/>${d}</svg>`;
const SPEAKER = { on: icon('<path d="M15 8a5 5 0 0 1 0 8"/><path d="M17.7 5a9 9 0 0 1 0 14"/>'), off: icon('<path d="M16 10l4 4m0 -4l-4 4"/>') };

/** the small card: "{title} just landed on your shelf", See it / Add another, and the speaker. It stays while pointed at or focused. */
function card(o: Landing, color: string) {
  document.querySelectorAll('.landed').forEach((x) => x.remove());
  const el = document.createElement('div');
  el.className = 'landed'; el.setAttribute('role', 'status');
  const c = document.createElement('span'); c.className = 'landed-c'; c.style.background = color;
  if (o.cover && /^(https?:\/\/|\/)[^\s"'()\\]+$/.test(o.cover)) { const im = document.createElement('img'); im.alt = ''; im.referrerPolicy = 'no-referrer'; im.src = o.cover; im.onerror = () => im.remove(); c.appendChild(im); }
  const body = document.createElement('div'); body.className = 'landed-b';
  const eb = document.createElement('p'); eb.className = 'landed-e'; eb.textContent = 'On your shelf';
  const line = document.createElement('p'); line.className = 'landed-t';
  const em = document.createElement('em'); em.textContent = o.title;
  line.append(em, ' just landed on your shelf.');
  const acts = document.createElement('div'); acts.className = 'landed-a';
  const see = document.createElement('a'); see.href = o.href; see.textContent = 'See it';
  const again = document.createElement('button'); again.type = 'button'; again.textContent = 'Add another';
  again.addEventListener('click', o.onAnother);
  // the speaker: the same setting as the Sounds switch in Settings
  const snd = document.createElement('button'); snd.type = 'button'; snd.className = 'landed-s';
  const say = () => { const on = soundsOn(); snd.innerHTML = SPEAKER[on ? 'on' : 'off']; snd.setAttribute('aria-label', on ? 'Turn sounds off' : 'Turn sounds on'); snd.title = snd.getAttribute('aria-label')!; };
  snd.addEventListener('click', (ev) => { setSounds(!soundsOn()); say(); if (ev.detail) snd.blur(); });   // (after a tap the card may leave again; the keyboard keeps its place)
  say();
  acts.append(see, again, snd);
  body.append(eb, line, acts);
  el.append(c, body);
  document.body.appendChild(el);
  let over = false, inside = false, due = false, left = false;   // over: pointed at, inside: the keyboard is in it
  const leave = () => { if (left) return; if (over || inside) { due = true; return; } left = true; el.classList.add('leave'); setTimeout(() => { el.remove(); o.onGone?.(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450); };
  const maybe = () => { if (due && !over && !inside) leave(); };
  el.addEventListener('pointerenter', () => (over = true));
  el.addEventListener('pointerleave', () => { over = false; maybe(); });
  el.addEventListener('focusin', () => (inside = true));
  el.addEventListener('focusout', (ev) => { if (!el.contains(ev.relatedTarget as Node)) { inside = false; maybe(); } });
  setTimeout(leave, 3500);
}

export async function land(o: Landing) {
  const color = hexOk(o.color) ? o.color! : '#7A604B';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const to = shelfLink();
  if (!still && o.from && to) { try { await fly(o.from, to); } catch { hush(); /* the card still shows */ } }
  if (o.from && !o.from.isConnected) { hush(); return; }   // they went to another page meanwhile
  card(o, color);
}
