// The paper plane (browser only): after a save on the Add page the cover folds into a paper plane in the title's colour, flies along
// one smooth curve to "My shelf" (the top bar, or the bottom bar's tab on a phone), the link bumps with a "+1", and a small card says
// the title landed, for about three and a half seconds. With reduced motion only the card shows.

type Landing = { from: HTMLElement | null; title: string; cover?: string | null; color?: string | null; href: string; onAnother: () => void; onGone?: () => void };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hexOk = (c?: string | null) => !!c && /^#[0-9a-f]{6}$/i.test(c);
/** the colour mixed toward black (amount < 0) or white (amount > 0) */
function mix(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}
/** the "My shelf" link that can be seen right now (the top bar's on a computer, the bottom bar's tab on a phone) */
function shelfLink(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>('.nav-shelf')].find((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

async function fly(from: HTMLElement, to: HTMLElement, color: string) {
  // the cover and the link both have to be on screen: back to the top of the page first (the top bar scrolls away on a computer)
  const seen = (el: HTMLElement) => { const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; };
  if (!seen(from) || !seen(to)) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    for (let n = 0; n < 20 && scrollY > 0; n++) await wait(50);
  }
  const r = from.getBoundingClientRect();
  // 1. the cover folds
  const fold = from.animate([
    { transform: 'none', clipPath: 'polygon(0 0,100% 0,100% 100%,0 100%)', opacity: 1 },
    { transform: 'perspective(600px) rotateY(55deg) scale(.85)', clipPath: 'polygon(0 0,100% 0,100% 100%,0 100%)', opacity: 1, offset: 0.4 },
    { transform: 'perspective(600px) rotateY(0) rotate(-25deg) scale(.55)', clipPath: 'polygon(0 50%,100% 0,70% 50%,100% 100%)', opacity: 1, offset: 0.75 },
    { transform: 'rotate(-25deg) scale(.4)', clipPath: 'polygon(0 50%,100% 0,70% 50%,100% 100%)', opacity: 0 },
  ], { duration: 600, easing: 'cubic-bezier(.6,0,.4,1)', fill: 'forwards' });
  await fold.finished.catch(() => {});
  from.classList.add('flown');
  fold.cancel();

  // 2. the plane flies along one curve, turning with it and growing smaller as it goes
  const size = innerWidth <= 780 ? 72 : 96;
  const plane = document.createElement('div');
  plane.className = 'plane';
  plane.setAttribute('aria-hidden', 'true');
  plane.style.cssText = `width:${size}px;height:${size}px`;
  plane.innerHTML = `<svg viewBox="0 0 64 64"><path d="M4 30 60 6 44 56 30 38z" fill="${color}"/><path d="M30 38 60 6 22 34z" fill="${mix(color, -0.28)}"/><path d="M30 38 28 52 36 44z" fill="${mix(color, -0.5)}"/><path d="M4 30 60 6 44 56 30 38z" fill="none" stroke="${mix(color, 0.55)}" stroke-width="1" stroke-linejoin="round" opacity=".6"/></svg>`;
  document.body.appendChild(plane);
  const t = to.getBoundingClientRect();
  const sx = r.left + r.width / 2, sy = r.top + r.height / 2, tx = t.left + t.width / 2, ty = t.top + t.height / 2;
  const dx = tx - sx, dy = ty - sy;
  // a cubic curve: it sets off sideways and comes into the link from below (or from above, on a phone's bottom bar)
  const p1 = [sx + dx * 0.7, sy + dy * 0.05], p2 = [tx - dx * 0.05, ty - dy * 0.45];
  const at = (u: number, a: number, b: number, c: number, d: number) => { const v = 1 - u; return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d; };
  const slope = (u: number, a: number, b: number, c: number, d: number) => { const v = 1 - u; return 3 * v * v * (b - a) + 6 * v * u * (c - b) + 3 * u * u * (d - c); };
  const frames: Keyframe[] = [];
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const u = ease(i / N);
    const x = at(u, sx, p1[0], p2[0], tx), y = at(u, sy, p1[1], p2[1], ty);
    const ang = Math.atan2(slope(u, sy, p1[1], p2[1], ty), slope(u, sx, p1[0], p2[0], tx)) * 180 / Math.PI + 45;   // the nose points up and right
    const scale = 1 - 0.72 * u;
    frames.push({ transform: `translate(${(x - size / 2).toFixed(1)}px,${(y - size / 2).toFixed(1)}px) rotate(${ang.toFixed(1)}deg) scale(${scale.toFixed(3)})`, opacity: i / N > 0.85 ? 1 - (i / N - 0.85) / 0.15 * 0.8 : 1 });
  }
  const flight = plane.animate(frames, { duration: 1300, easing: 'linear', fill: 'forwards' });
  await flight.finished.catch(() => {});
  plane.remove();

  // 3. the link bumps, with a +1
  to.classList.remove('plane-hit');
  void to.offsetWidth;
  to.classList.add('plane-hit');
  const badge = document.createElement('span');
  badge.className = 'plane-badge'; badge.setAttribute('aria-hidden', 'true'); badge.textContent = '+1';
  to.appendChild(badge);
  setTimeout(() => { to.classList.remove('plane-hit'); badge.remove(); }, 2200);
}

/** the small card: "{title} just landed on your shelf", See it / Add another. It stays while pointed at or focused. */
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
  acts.append(see, again);
  body.append(eb, line, acts);
  el.append(c, body);
  document.body.appendChild(el);
  let held = false, due = false, left = false;
  const leave = () => { if (left) return; if (held) { due = true; return; } left = true; el.classList.add('leave'); setTimeout(() => { el.remove(); o.onGone?.(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450); };
  el.addEventListener('pointerenter', () => (held = true));
  el.addEventListener('pointerleave', () => { held = el.contains(document.activeElement); if (due && !held) leave(); });
  el.addEventListener('focusin', () => (held = true));
  el.addEventListener('focusout', (ev) => { if (!el.contains(ev.relatedTarget as Node)) { held = el.matches(':hover'); if (due && !held) leave(); } });
  setTimeout(leave, 3500);
}

export async function land(o: Landing) {
  const color = hexOk(o.color) ? o.color! : '#7A604B';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const to = shelfLink();
  if (!still && o.from && to) { try { await fly(o.from, to, color); } catch { /* the card still shows */ } }
  card(o, color);
}
