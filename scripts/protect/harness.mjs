// What the protection checks share: a second copy of the site pointed at a pretend database (scripts/lib/fakebackend.mjs),
// pretend accounts with pretend shelves, and a browser signed in as one of them. The real database is never asked anything.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright';
import { fakeBackend } from '../lib/fakebackend.mjs';

export const ASHA = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'asha@example.test', name: 'Asha', username: 'asha' };
export const BELA = { id: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'bela@example.test', name: 'Bela', username: 'bela' };
const T = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
export const TITLE = {
  film: { id: T(1), kind: 'film', slug: 'pretend-film', title: 'Pretend Film', year: 2001, creator: 'A Director', tmdb_id: 1001, page: '/film/1001-pretend-film/' },
  book: { id: T(2), kind: 'book', slug: 'pretend-book', title: 'Pretend Book', year: 1999, creator: 'A Writer', source: 'Granthalaya lists', page: '/book/pretend-book/' },
  show: { id: T(3), kind: 'tv', slug: 'pretend-show', title: 'Pretend Show', year: 2010, creator: 'A Maker', tmdb_id: 2002, seasons: 2, page: '/tv/2002-pretend-show/' },
  tv: { id: T(4), kind: 'tv', slug: 'pretend-show-season-1', title: 'Pretend Show', year: 2010, creator: 'A Maker', tmdb_id: 2002, season: 1, show_id: T(3), page: '/tv/2002-pretend-show/' },
  tv2: { id: T(5), kind: 'tv', slug: 'pretend-show-season-2', title: 'Pretend Show', year: 2010, creator: 'A Maker', tmdb_id: 2002, season: 2, show_id: T(3), page: '/tv/2002-pretend-show/' },
  essay: { id: T(6), kind: 'essay', slug: 'pretend-essay', title: 'Pretend Essay', creator: 'An Essayist', link: 'https://example.test/essay', source: 'example.test' },
};
export const KINDS = ['film', 'book', 'tv', 'essay'];
export const ago = (ms) => new Date(Date.now() - ms).toISOString();
export const DAY = 86_400_000;
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => done(p)); }); });

/** start the pretend database and a copy of the site that only knows about it */
export async function start(root = process.cwd()) {
  const fake = fakeBackend();
  const api = await fake.listen();
  const port = await freePort();
  const base = `http://localhost:${port}`;
  let log = '';
  const env = {
    ...process.env,
    PUBLIC_SUPABASE_URL: api, PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pretend-public', SUPABASE_SECRET_KEY: 'pretend-secret', SUPABASE_DB_URL: '',
    TMDB_API_BASE: `${api}/tmdb`, TMDB_API_KEY: 'pretend', OPENLIBRARY_BASE: `${api}/tmdb`, GOOGLE_BOOKS_BASE: `${api}/tmdb`, GOOGLE_BOOKS_API_KEY: '',
    GEMINI_API_KEY: '', GROQ_API_KEY: '',
  };
  const child = spawn(process.execPath, [path.join(root, 'node_modules/astro/bin/astro.mjs'), 'dev', '--ignore-lock', '--port', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const stop = async () => { child.kill(); await fake.close(); };

  const sessions = new Map();
  // (a new one if that account has logged out since)
  const session = (user) => (fake.known(sessions.get(user.id)?.token) ? sessions : sessions.set(user.id, fake.signIn(user, api))).get(user.id);

  /** a fresh shelf: two accounts and the pretend catalogue; `logs` are what is already saved */
  function reset(logs = []) {
    fake.reset();
    const person = (u) => ({ id: u.id, username: u.username, display_name: u.name, avatar_url: null, is_private: false, featured: false, is_admin: false, username_changed_at: null });
    fake.seed({
      profiles: [person(ASHA), person(BELA)],
      titles: Object.values(TITLE).map(({ page, ...t }) => ({ ...t })),
      logs: logs.map((l) => ({ user_id: ASHA.id, created_at: ago(2 * DAY), updated_at: ago(2 * DAY), logged_on: ago(2 * DAY).slice(0, 10), ...l })),
    });
  }
  const logs = (title, user = ASHA) => fake.table('logs').filter((l) => l.user_id === user.id && (!title || l.title_id === (title.id ?? title)));

  async function call(user, method, p, body) {
    const s = user && session(user);
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(s ? { Cookie: `${s.name}=${s.value}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
    return { status: r.status, json, text, location: r.headers.get('location') };
  }

  // wait for the server, then make sure it is really talking to the pretend database before anything is saved
  reset();
  const until = Date.now() + 90_000;
  let seen = false;
  while (Date.now() < until && child.exitCode === null) {
    try { const r = await call(ASHA, 'GET', '/add/'); if (r.status === 200) { seen = r.text.includes('data-me="asha"'); break; } } catch { /* not up yet */ }
    await new Promise((x) => setTimeout(x, 700));
  }
  if (!seen) { await stop(); throw new Error(`The pretend copy of the site did not start.\n${log.slice(-1500)}`); }

  return { base, api, fake, reset, logs, call, session, stop, serverLog: () => log };
}

/* ——— browsers ——— */
export const SCREENS = ['desktop', 'pixel7', 'iphone13', 'w360'];
// the behaviour checks use a computer and a phone; --all (check-protect.mjs) runs them on every screen
export const screens = () => (process.env.PROTECT_ALL ? SCREENS : ['desktop', 'pixel7']);
const open = new Map();
async function engine(kind) {
  if (!open.has(kind)) open.set(kind, kind === 'webkit' ? webkit.launch().catch(() => null) : chromium.launch());
  return open.get(kind);
}
export async function closeBrowsers() { for (const b of open.values()) await (await b)?.close().catch(() => {}); open.clear(); }

// The one message left out of "no script errors", on the iPhone browser only: the share window getting an entry's share picture (story.png and the
// text that goes with it, /api/share), cut off because the page moved on. ShareDialog.astro handles that; WebKit reports it all the same.
// The whole message must match, so any other error, or the same words about any other address, still fails the check.
export const SHARE_CUT_OFF = /^\/localhost:\d+\/(@[\w-]+\/library\/[\w-]+\/story\.png\?w=540|api\/share\?entry=[\w-]+\/[\w-]+) due to access control checks\.$/;

/** a page signed in as a pretend account, on a screen and theme. Nothing outside this computer is loaded (but the fonts). */
export async function browse(site, { user = ASHA, screen = 'desktop', theme = 'light', fonts = false } = {}) {
  const d = screen === 'iphone13' ? devices['iPhone 13'] : devices['Pixel 7'];
  let browser = await engine(screen === 'iphone13' ? 'webkit' : 'chromium');
  const fallback = !browser;
  if (fallback) browser = await engine('chromium');
  const width = screen === 'w360' ? 360 : 390;
  const opts = screen === 'desktop' ? { viewport: { width: 1280, height: 900 } } : { ...d, ...(fallback ? { defaultBrowserType: undefined } : {}), viewport: { width, height: 800 }, screen: { width, height: 800 } };
  const ctx = await browser.newContext({ ...opts, colorScheme: theme, reducedMotion: 'reduce' });
  await ctx.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch { /* blocked */ } }, theme);
  await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => (fonts && /fonts\.(googleapis|gstatic)/.test(r.request().url()) ? r.continue() : r.abort()));
  const signIn = async (u) => { const s = site.session(u); await ctx.addCookies([{ name: s.name, value: s.value, url: site.base }]); };
  const signOut = () => ctx.clearCookies();
  if (user) await signIn(user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => { if (!(browser.browserType().name() === 'webkit' && SHARE_CUT_OFF.test(e.message))) errors.push(String(e.message)); });
  const go = async (p) => { await page.goto(site.base + p, { waitUntil: 'load' }); await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); };
  return { ctx, page, go, signIn, signOut, errors, screen, theme, close: () => ctx.close() };
}

/** "Fill it in by hand" on the Add page, for a title already in the pretend catalogue */
export async function byHand(b, t) {
  await b.go(`/add/?type=${t.kind}`);
  await b.page.click('#manual');
  await b.page.click(`#mkinds [data-kind="${t.kind}"]`);
  await b.page.fill('input[name="title"]', t.title);
  await b.page.fill('input[name="creator"]', t.creator);
  if (t.year) await b.page.fill('input[name="year"]', String(t.year));
  if (t.link) await b.page.fill('input[name="link"]', t.link);
}

/** every check is named; a failing one says what was seen */
export function reporter(log = console.log) {
  const failed = [];
  let passed = 0;
  return {
    check(name, pass, saw = '') { if (pass) { passed++; log(`  ok    ${name}`); } else { failed.push(`${name}${saw ? ` (${saw})` : ''}`); log(`  FAIL  ${name}${saw ? ` (${saw})` : ''}`); } return !!pass; },
    async group(name, fn) { log(`  — ${name}`); try { await fn(); } catch (e) { failed.push(`${name}: ${String(e.message).split('\n')[0]}`); log(`  FAIL  ${name}: ${String(e.message).split('\n')[0]}`); } },
    failed, get passed() { return passed; },
  };
}

/** buttons and links in a part of the page that are smaller than 40px to tap */
export const small = (page, sel) => page.$$eval(sel, (els) => els.filter((e) => e.offsetParent !== null || e.getClientRects().length).map((e) => ({ t: (e.textContent || '').trim(), h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width })).filter((r) => r.h < 39.5 || r.w < 39.5));

export const shots = (name) => { fs.mkdirSync('.shots/protect', { recursive: true }); return `.shots/protect/${name}.png`; };
