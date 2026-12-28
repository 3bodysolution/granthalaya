// A stand-in for Supabase (and a little of TMDB), kept in memory on this computer, so checks can save, change and remove
// things with pretend accounts and never touch the real database. Only what the site's own queries use is here.
// The site is pointed at it by starting a second dev server with these addresses in its environment (see protect.mjs).
import http from 'node:http';
import crypto from 'node:crypto';

const uid = () => crypto.randomUUID();
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

// which column of a row points at which table, for embeds like title:titles(*)
const ONE = { titles: 'title_id', profiles: 'user_id', logs: 'log_id', threads: 'thread_id' };
const MANY = { thread_items: 'thread_id', review_comments: 'log_id', review_likes: 'log_id' };
const STATUSES = { book: ['want', 'reading', 'done', 'paused', 'dnf'], film: ['want', 'done', 'dnf'], tv: ['want', 'watching', 'done', 'paused', 'dropped'], essay: ['want', 'done'] };

// splits "a, b:c(d, e(f)), g" at the commas that aren't inside brackets
function parts(s) {
  const out = []; let depth = 0, cur = '';
  for (const c of s) {
    if (c === '(') depth++; if (c === ')') depth--;
    if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function fakeBackend() {
  const db = {};
  const tokens = new Map();   // token → user id
  const state = { failInsert: new Set(), seq: 0 };
  const table = (t) => (db[t] ??= []);

  function withEmbeds(t, row, select) {
    if (!select) return row;
    const out = { ...row };
    for (const p of parts(select)) {
      const m = p.match(/^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/s);
      if (!m) continue;
      const [, alias, other, inner] = m, name = alias ?? other;
      if (t === 'threads' && MANY[other]) out[name] = table(other).filter((r) => r.thread_id === row.id).map((r) => withEmbeds(other, r, inner));
      else {
        const found = table(other).find((r) => r.id === row[ONE[other]]);
        out[name] = found ? withEmbeds(other, found, inner) : null;
      }
    }
    return out;
  }

  function matches(row, key, expr) {
    let [op, ...rest] = expr.split('.'), v = rest.join('.'), not = false;
    if (op === 'not') { not = true; [op, ...rest] = v.split('.'); v = rest.join('.'); }
    const x = row[key];
    const s = x === null || x === undefined ? null : String(x);
    let r = true;
    if (op === 'eq') r = s === v;
    else if (op === 'neq') r = s !== v;
    else if (op === 'gt') r = s !== null && s > v;
    else if (op === 'gte') r = s !== null && s >= v;
    else if (op === 'lt') r = s !== null && s < v;
    else if (op === 'lte') r = s !== null && s <= v;
    else if (op === 'is') r = v === 'null' ? s === null : s === v;
    else if (op === 'in') r = v.replace(/^\(|\)$/g, '').split(',').map((y) => y.replace(/^"|"$/g, '')).includes(s);
    else if (op === 'ilike') r = s !== null && new RegExp(`^${v.replace(/[.+?^${}()|[\]]/g, '\\$&').replace(/\\\\([%_])/g, '$1').replace(/[%*]/g, '.*')}$`, 'i').test(s);
    return not ? !r : r;
  }

  function query(t, params) {
    let rows = table(t).slice();
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k) || k.includes('.') || k === 'or' || k === 'and') continue;
      rows = rows.filter((r) => matches(r, k, v));
    }
    const order = params.get('order');
    if (order) {
      const by = order.split(',').map((o) => { const [c, dir] = o.split('.'); return [c, dir === 'desc' ? -1 : 1]; });
      rows.sort((a, b) => { for (const [c, d] of by) { const x = String(a[c] ?? ''), y = String(b[c] ?? ''); if (x !== y) return x < y ? -d : d; } return (a._seq - b._seq) * (by[0]?.[1] ?? 1); });
    }
    return rows;
  }

  // the database's own rules about an entry, as in supabase/schema.sql (check_log)
  function logProblem(row, inserting) {
    const t = table('titles').find((x) => x.id === row.title_id);
    if (!t) return 'Unknown title.';
    const ok = t.kind === 'tv' && t.season == null ? row.status === 'want' : STATUSES[t.kind].includes(row.status);
    if (!ok) return 'That status doesn’t fit.';
    if (inserting && !row.again && table('logs').some((l) => l.user_id === row.user_id && l.title_id === row.title_id && l.status === row.status && !l.again && Date.now() - Date.parse(l.created_at) < 30_000)) return 'That was just saved.';
    return null;
  }

  const now = () => new Date().toISOString();
  function fill(t, row) {
    const base = { id: uid(), created_at: now(), updated_at: now(), _seq: ++state.seq };
    if (t === 'logs') Object.assign(base, { rating: null, loved: false, started_on: null, finished_on: null, logged_on: now().slice(0, 10), again: false, notes: '', tagline: '', spoiler: false, where_seen: '', only_me: false });
    if (t === 'titles') Object.assign(base, { creator: '', year: null, season: null, show_id: null, seasons: null, episodes: null, runtime: null, pages: null, words: null, cover_url: null, link: null, source: null, tmdb_id: null, ol_key: null, trivia: [], color: null, language: null, tagline: null });
    return Object.assign(base, row);
  }

  function seed(data) {
    for (const [t, rows] of Object.entries(data)) for (const r of rows) table(t).push(fill(t, r));
  }
  function reset() { for (const k of Object.keys(db)) delete db[k]; state.failInsert.clear(); }   // (who is signed in stays signed in)

  /** a signed-in session for a pretend account: the cookie the site expects, and a way to end it */
  function signIn(user, origin) {
    const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
    const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email, exp, jti: uid(), user_metadata: { full_name: user.name } })}.c2ln`;
    tokens.set(token, user.id);
    const session = { access_token: token, refresh_token: uid(), expires_at: exp, expires_in: 86400, token_type: 'bearer', user: { id: user.id, email: user.email, user_metadata: { full_name: user.name }, aud: 'authenticated', role: 'authenticated' } };
    const name = `sb-${new URL(origin).hostname.split('.')[0]}-auth-token`;
    return { token, name, value: `base64-${b64(session)}` };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    let raw = ''; for await (const c of req) raw += c;
    let body; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const me = tokens.get(bearer);
    const path = url.pathname;

    if (path.startsWith('/auth/v1/user')) return me ? send(200, { id: me, aud: 'authenticated', role: 'authenticated' }) : send(401, { msg: 'invalid token', code: 401 });
    if (path.startsWith('/auth/v1/logout')) { tokens.delete(bearer); return send(204); }
    if (path.startsWith('/auth/v1/admin/users/')) { const id = path.split('/').pop(); for (const t of ['logs', 'profiles']) db[t] = table(t).filter((r) => (r.user_id ?? r.id) !== id); return send(200, {}); }
    if (path.startsWith('/auth/')) return send(401, { msg: 'no' });
    if (path.startsWith('/storage/')) return send(200, []);

    if (path.startsWith('/tmdb/')) return send(...tmdb(path.slice(5)));

    const object = String(req.headers.accept ?? '').includes('vnd.pgrst.object');
    const one = (rows, headers) => object
      ? (rows.length === 1 ? send(200, rows[0], headers) : send(406, { code: 'PGRST116', details: `Results contain ${rows.length} rows`, message: 'JSON object requested, multiple (or no) rows returned' }))
      : send(200, rows, headers);

    const rpc = path.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) return rpc[1] === 'my_profile' ? one(table('profiles').filter((p) => p.id === me)) : send(200, []);

    const m = path.match(/^\/rest\/v1\/(\w+)$/);
    if (!m) return send(404, { message: 'not here' });
    const t = m[1], params = url.searchParams, select = params.get('select');
    const prefer = String(req.headers.prefer ?? '');
    const out = (rows) => rows.map((r) => { const { _seq, ...rest } = withEmbeds(t, r, select); return rest; });

    if (req.method === 'GET' || req.method === 'HEAD') {
      let rows = query(t, params);
      const total = rows.length;
      const from = Number(params.get('offset') ?? 0), lim = params.has('limit') ? Number(params.get('limit')) : Infinity;
      rows = rows.slice(from, from + lim);
      const headers = prefer.includes('count=') ? { 'Content-Range': `${rows.length ? `${from}-${from + rows.length - 1}` : '*'}/${total}` } : {};
      if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
      return one(out(rows), headers);
    }
    if (req.method === 'POST') {
      if (state.failInsert.has(t)) return send(400, { code: 'P0001', message: 'The pretend database refused this.' });
      const added = [];
      for (const r of [body].flat()) {
        const conflict = prefer.includes('merge-duplicates') && table(t).find((x) => x.id === r.id);
        if (conflict) { Object.assign(conflict, r, { updated_at: now() }); added.push(conflict); continue; }
        const row = fill(t, r);
        if (t === 'logs') { const why = logProblem(row, true); if (why) return send(400, { code: 'P0001', message: why }); }
        if (t === 'titles' && table(t).some((x) => x.slug === row.slug)) return send(409, { code: '23505', message: 'taken' });
        table(t).push(row); added.push(row);
      }
      return prefer.includes('return=representation') ? one(out(added)) : send(201);
    }
    if (req.method === 'PATCH') {
      const rows = query(t, params);
      for (const r of rows) {
        if (t === 'logs' && body.status !== undefined) { const why = logProblem({ ...r, ...body }, false); if (why) return send(400, { code: 'P0001', message: why }); }
        Object.assign(r, body, { updated_at: now() });
      }
      return prefer.includes('return=representation') ? one(out(rows)) : send(204);
    }
    if (req.method === 'DELETE') {
      const gone = new Set(query(t, params));
      db[t] = table(t).filter((r) => !gone.has(r));
      return prefer.includes('return=representation') ? one(out([...gone])) : send(204, undefined, { 'Content-Range': `*/${gone.size}` });
    }
    return send(405, {});
  });

  // just enough of TMDB for the film and show pages
  function tmdb(path) {
    const show = path.match(/^\/tv\/(\d+)(?:\/season\/(\d+))?$/), film = path.match(/^\/movie\/(\d+)$/);
    const row = table('titles').find((x) => x.tmdb_id === Number((show ?? film)?.[1]) && x.kind === (show ? 'tv' : 'film') && x.season == null);
    if (!row) return [200, { results: [], cast: [], crew: [] }];
    if (film) return [200, { id: row.tmdb_id, title: row.title, release_date: `${row.year}-01-01`, runtime: 100, overview: 'A pretend film.', credits: { cast: [], crew: [] } }];
    const season = (n) => ({ season_number: n, name: `Season ${n}`, episode_count: 6, air_date: `${row.year}-0${n}-01`, overview: '' });
    if (show[2]) return [200, { ...season(Number(show[2])), episodes: [] }];
    return [200, { id: row.tmdb_id, name: row.title, first_air_date: `${row.year}-01-01`, overview: 'A pretend show.', seasons: [season(1), season(2)], created_by: [], aggregate_credits: { cast: [], crew: [] } }];
  }

  return {
    db, table, seed, reset, signIn, state,
    revoke: (token) => tokens.delete(token),
    known: (token) => tokens.has(token),
    listen: () => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  };
}
