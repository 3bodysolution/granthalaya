// Your shelf: add something (POST), change it (PATCH), or remove it (DELETE).
import type { APIRoute, APIContext } from 'astro';
import { json, oops, body, str, isoDate, needMe, sameOrigin } from '../../lib/http';
import { dbMessage } from '../../lib/supabase';
import { cleanHit, titleFor } from '../../lib/titles';
import { ensureFactsLater } from '../../lib/cards/tagline';
import { statusFits, type Kind, type Status } from '../../lib/kinds';
import { isPlainSave, isBareEntry } from '../../lib/saved';
import { warmCover } from '../../lib/cards/covers';
import { todayIST as today, paletteFor } from '../../lib/data';
export const prerender = false;

const rating = (v: unknown) => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0.5 || n > 5 ? null : Math.round(n * 2) / 2;
};

/** the fields a person can set on an entry, checked */
function fields(b: Record<string, any>, kind: Kind, status: Status) {
  const started = isoDate(b.started), finished = isoDate(b.finished);
  return {
    status,
    rating: status === 'done' && kind !== 'essay' ? rating(b.rating) : null,
    loved: kind === 'essay' && status === 'done' ? b.loved === true : false,
    started_on: status === 'want' ? null : started,
    finished_on: status === 'done' ? finished ?? today() : null,
    again: b.again === true,
    notes: str(b.notes, 10000) ?? '',
    spoiler: b.spoiler === true,
    where_seen: str(b.where, 80) ?? '',
  };
}

/** finished before it was started. Checked only when a person sends a date, never on a quick tap, so no button gets stuck on an old wrong date. */
const backwards = (v: { status?: unknown; started_on?: unknown; finished_on?: unknown }) => v.status === 'done' && !!v.started_on && !!v.finished_on && String(v.finished_on) < String(v.started_on);
const sentDates = (b: Record<string, any>) => 'started' in b || 'finished' in b;
const datesWrong = () => json({ error: 'The finish date is before the start date', dates: true }, 400);

/** "Want to watch" on a whole show goes once a season is logged, but only if it holds nothing except the save: no review, line, place,
 *  date, like or comment. If any of that can't be read, it stays. */
async function dropPlainShowSave(sb: APIContext['locals']['supabase'], userId: string, showId: string) {
  const { data } = await sb.from('logs').select('*').eq('user_id', userId).eq('title_id', showId);
  for (const l of data ?? []) {
    if (l.status !== 'want' || l.rating != null || l.loved || l.notes || l.tagline || l.where_seen || l.started_on || l.finished_on || l.admin_hidden) continue;
    const [likes, comments] = await Promise.all(['review_likes', 'review_comments'].map((t) => sb.from(t).select('log_id').eq('log_id', l.id).limit(1)));
    if (likes.error || comments.error || likes.data?.length || comments.data?.length) continue;
    await sb.from('logs').delete().eq('id', l.id).eq('user_id', userId);
  }
}

type TitleBits = { kind: Kind; slug: string; season: number | null; show_id: string | null; cover_url?: string | null };
async function kindOf(ctx: APIContext, titleId: string): Promise<TitleBits | null> {
  const { data } = await ctx.locals.supabase.from('titles').select('kind, slug, season, show_id, cover_url').eq('id', titleId).maybeSingle();
  return (data as TitleBits | null) ?? null;
}
/** a TV show's own row (no season): it only takes "want to watch" */
const wholeShow = (t: Pick<TitleBits, 'kind' | 'season'>) => t.kind === 'tv' && t.season == null;
/** the colour behind the cover on the Add page's "just landed" card: the cover's own stored colour, else its painted one ('*' so a database
 *  without the cover colour column still answers) */
async function planeColor(ctx: APIContext, titleId: string): Promise<string | null> {
  const { data } = await ctx.locals.supabase.from('titles').select('*').eq('id', titleId).maybeSingle<any>();
  if (!data) return null;
  if (typeof data.cover_color === 'string' && /^#[0-9a-f]{6}$/i.test(data.cover_color)) return data.cover_color;
  return paletteFor(data.title ?? '', data.color).bg;
}
type Visit = { id: string; status: Status; rating: number | null; loved: boolean; started_on: string | null; finished_on: string | null; notes: string; spoiler: boolean; where_seen: string; again: boolean; created_at: string; updated_at: string };
const VISIT = 'id, status, rating, loved, started_on, finished_on, notes, spoiler, where_seen, again, created_at, updated_at';

/** what a second save changes on a visit that is already there. Nothing written is ever replaced by nothing: an empty review,
 *  date or place leaves what was there, and a different review is added under the old one instead of over it. `auto` names the
 *  dates the page filled in by itself (today), which never replace a date that was saved before. */
function merged(cur: Visit, row: ReturnType<typeof fields>, b: Record<string, any>) {
  const auto: string[] = Array.isArray(b.auto) ? b.auto : [];
  const date = (name: 'started' | 'finished', saved: string | null, sent: string | null) => (saved && (auto.includes(name) || !sent) ? saved : sent);
  const had = cur.notes?.trim() ?? '', sent = row.notes.trim();
  const notes = !sent || had.includes(sent) ? cur.notes : sent.includes(had) ? row.notes : `${cur.notes}\n\n${row.notes}`;
  return {
    status: row.status,
    rating: row.rating ?? cur.rating,
    loved: row.loved || cur.loved,
    started_on: date('started', cur.started_on, row.started_on),
    // (fields() puts today when no finish date was sent: the saved one comes first)
    finished_on: row.status === 'done' ? date('finished', cur.finished_on, isoDate(b.finished)) ?? row.finished_on : cur.finished_on,
    notes,
    spoiler: !sent ? cur.spoiler : notes === row.notes ? row.spoiler : cur.spoiler || row.spoiler,
    where_seen: row.where_seen || cur.where_seen,
  };
}

/** what Undo puts back after a tap changed a status (never the review) */
const before = (v: Pick<Visit, 'status' | 'rating' | 'loved' | 'started_on' | 'finished_on'>) => ({ status: v.status, rating: v.rating == null ? null : Number(v.rating), loved: v.loved === true, started_on: v.started_on, finished_on: v.finished_on });

/** where an entry lives: a season is a part of its show's page */
async function entryHref(ctx: APIContext, username: string, t: TitleBits) {
  if (t.kind === 'tv' && t.season != null && t.show_id) {
    const { data } = await ctx.locals.supabase.from('titles').select('slug').eq('id', t.show_id).maybeSingle();
    if (data) return `/@${username}/library/${data.slug}/#s${t.season}`;
  }
  return `/@${username}/library/${t.slug}/`;
}

export const POST: APIRoute = async (ctx) => {
  if (!sameOrigin(ctx)) return oops('Please try again from the site.', 403);
  const { me, res } = needMe(ctx);
  if (res) return res;
  const b = await body<Record<string, any>>(ctx.request);
  if (!b) return oops('Nothing to save.');
  // the Add page says whose page it is: words typed by one account never land on another's shelf
  if (typeof b.as === 'string' && b.as !== me.id) return oops('You’re signed in to another account now. Reload the page.', 409);

  // which title: one already in the catalogue, or something just found
  let titleId: string | undefined = typeof b.title === 'string' && /^[0-9a-f-]{36}$/i.test(b.title) ? b.title : undefined;
  if (!titleId) {
    const hit = cleanHit(b.hit);
    if (!hit) return oops('A title is needed.');
    const t = await titleFor(hit, me.id);
    if ('error' in t) return oops(t.error);
    titleId = t.id;
  }
  const t = await kindOf(ctx, titleId);
  if (!t) return oops('Couldn’t find that title.', 404);
  ensureFactsLater(titleId);   // its card line and painting are written in the background, so they are ready before anyone shares
  warmCover(ctx.url.origin, t.cover_url);   // and its cover is fetched into the CDN, so the first card doesn't wait on Open Library
  const status = String(b.status ?? 'done');
  if (!statusFits(t.kind, status)) return oops('Say where you are with it.');
  if (wholeShow(t) && status !== 'want') return oops('Pick a season first.');

  const sb = ctx.locals.supabase;
  const row = { user_id: me.id, title_id: titleId, ...fields(b, t.kind, status) };
  if (sentDates(b) && backwards(row)) return datesWrong();
  // every visit of yours to this title, newest first. If this can't be read, nothing is saved: saving blind makes second copies.
  const { data: visits, error: readError } = await sb.from('logs').select(VISIT).eq('user_id', me.id).eq('title_id', titleId)
    .order('logged_on', { ascending: false }).order('created_at', { ascending: false });
  if (readError) return oops(dbMessage(readError));
  const list = (visits ?? []) as Visit[];
  // a second save of the same title, in the same status, within 30 seconds is the first one again (a double tap, or a rating and a
  // review sent one after the other). "Watch it again" counts only against another "again".
  const lately = (t: string) => Date.parse(t) >= Date.now() - 30_000;
  const double = list.find((v) => v.status === row.status && v.again === row.again && (lately(v.created_at) || lately(v.updated_at)));
  // otherwise a title that isn't finished is updated where it is (the newest unfinished visit); only "again" makes a new one
  const target = double ?? (row.again ? undefined : list.find((v) => v.status !== 'done'));
  const answer = async (id: string, more: Record<string, unknown> = {}) => {
    const [href, color] = await Promise.all([entryHref(ctx, me.username, t), planeColor(ctx, titleId!)]);
    return json({ ok: true, id, href, color, ...more });
  };
  if (target) {
    // a bookmark tap (nothing but "want") never changes what is already there
    const tapOnly = status === 'want' && !('notes' in b) && !('rating' in b);
    if (!tapOnly) {
      const change = merged(target, row, b);
      if (sentDates(b) && backwards(change)) return datesWrong();   // (a new finish date against the start date already saved)
      const { error } = await sb.from('logs').update(change).eq('id', target.id).eq('user_id', me.id);
      if (error) return oops(dbMessage(error));
    }
    // a tap that moved an entry from one status to another can be undone
    const changed = !tapOnly && target.status !== row.status ? { undo: before(target), status: row.status, kind: t.kind } : {};
    return answer(target.id, { merged: true, ...changed });
  }
  if (!row.again && list.length) {
    return json({ error: 'This is already on your shelf', already: true, href: await entryHref(ctx, me.username, t), verb: t.kind === 'film' || t.kind === 'tv' ? 'Watch it again' : 'Read it again' }, 409);
  }
  const { data, error } = await sb.from('logs').insert(row).select('id').single();
  if (error || !data) return oops(dbMessage(error));
  // the first season logged replaces "want to watch" on the whole show (only now that the season is saved)
  if (t.kind === 'tv' && t.season != null && t.show_id) await dropPlainShowSave(sb, me.id, t.show_id);
  return answer(data.id);
};

export const PATCH: APIRoute = async (ctx) => {
  if (!sameOrigin(ctx)) return oops('Please try again from the site.', 403);
  const { me, res } = needMe(ctx);
  if (res) return res;
  const b = await body<Record<string, any>>(ctx.request);
  if (!b || typeof b.id !== 'string') return oops('Nothing to change.');
  if (typeof b.as === 'string' && b.as !== me.id) return oops('You’re signed in to another account now. Reload the page.', 409);
  const sb = ctx.locals.supabase;
  const { data: cur } = await sb.from('logs').select('id, user_id, status, rating, loved, started_on, finished_on, title:titles(kind, slug, season, show_id)').eq('id', b.id).eq('user_id', me.id).maybeSingle<any>();
  if (!cur) return oops('Couldn’t find that.', 404);
  const kind = cur.title.kind as Kind;
  const whole = wholeShow(cur.title);

  let change: Record<string, unknown>;
  if (b.restore && typeof b.restore === 'object') {
    // Undo: the status, rating, heart and dates exactly as they were. The review is not touched.
    const was = b.restore as Record<string, unknown>;
    const status = String(was.status ?? '');
    if (!statusFits(kind, status) || (whole && status !== 'want')) return oops('That doesn’t fit this one.');
    change = { status, rating: rating(was.rating), loved: was.loved === true, started_on: isoDate(was.started_on), finished_on: isoDate(was.finished_on) };
  } else if (b.full === true) {
    // the whole entry, from the edit screen
    const status = String(b.status ?? cur.status);
    if (!statusFits(kind, status) || (whole && status !== 'want')) return oops('Say where you are with it.');
    change = fields(b, kind, status);
    if (backwards(change)) return datesWrong();
  } else if ('rating' in b) {
    // a quick rating from a title page: rating something means you've finished it
    if (kind === 'essay') return oops('Essays get a heart, not stars.');
    if (whole) return oops('Rate a season.');
    const r = rating(b.rating);
    change = r == null ? { rating: null } : { rating: r, status: 'done', finished_on: cur.finished_on ?? today() };
  } else if ('notes' in b || 'finished' in b) {
    // a season's review or date, edited in place on the show's entry page
    change = {};
    if ('notes' in b) change.notes = str(b.notes, 10000) ?? '';
    if ('spoiler' in b) change.spoiler = b.spoiler === true;
    if ('finished' in b) {
      const day = isoDate(b.finished);
      if (!day) return oops('That date doesn’t look right.');
      if (cur.status === 'done') change.finished_on = day; else if (cur.status === 'want') change.logged_on = day; else change.started_on = day;
      // only a date that is being changed: the review of an old entry with wrong dates can still be saved
      const changed = day !== (cur.status === 'done' ? cur.finished_on : cur.started_on);
      if (cur.status !== 'want' && changed) {
        const next = { status: 'done', started_on: cur.started_on, finished_on: cur.finished_on, ...change };
        if (backwards(next)) return datesWrong();
      }
    }
  } else {
    // a quick status change from the entry page
    const status = String(b.status ?? '');
    if (!statusFits(kind, status) || (whole && status !== 'want')) return oops('That doesn’t fit this one.');
    change = { status };
    if (status === 'done') change.finished_on = cur.finished_on ?? today();
    else change.finished_on = null;
    if ((status === 'reading' || status === 'watching') && !cur.started_on) change.started_on = today();
    if (status === 'want') { change.started_on = null; change.rating = null; change.loved = false; }
    if (status !== 'done') { change.rating = null; change.loved = false; }
  }
  const { error } = await sb.from('logs').update(change).eq('id', cur.id).eq('user_id', me.id);
  if (error) return oops(dbMessage(error));
  // rating something that wasn't finished marks it finished: the page says so
  const statusChanged = change.status && change.status !== cur.status ? change.status : undefined;
  const tapped = b.full !== true && !b.restore && statusChanged;
  return json({ ok: true, id: cur.id, href: await entryHref(ctx, me.username, cur.title), statusChanged, kind, ...(tapped ? { undo: before(cur), status: statusChanged } : {}) });
};

export const DELETE: APIRoute = async (ctx) => {
  if (!sameOrigin(ctx)) return oops('Please try again from the site.', 403);
  const { me, res } = needMe(ctx);
  if (res) return res;
  const b = await body<Record<string, any>>(ctx.request);
  if (!b || typeof b.id !== 'string') return oops('Nothing to remove.');
  // a bookmark tap takes back a plain save only; anything with more on it stays
  if (b.onlySaved === true && !(await isPlainSave(ctx.locals.supabase, me.id, b.id))) return oops('That has more than a save on it, so it stays on your shelf.', 409);
  // a status tapped off again: no confirmation was asked, so the server makes sure there was nothing else on it
  if (b.onlyBare === true && !(await isBareEntry(ctx.locals.supabase, me.id, b.id))) return oops('That has more than a save on it, so it stays on your shelf.', 409);
  const { error, count } = await ctx.locals.supabase.from('logs').delete({ count: 'exact' }).eq('id', b.id).eq('user_id', me.id);
  if (error) return oops(dbMessage(error));
  if (!count) return oops('Couldn’t find that.', 404);
  return json({ ok: true, href: `/@${me.username}/` });
};
