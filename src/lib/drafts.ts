// What you typed on the Add or edit page and haven't saved yet, kept in this browser only (never sent anywhere).
// One draft per account and title. It goes when it is saved, when you sign out, when the account is deleted, and after 30 days.
// Every read and write is inside try: with browser storage blocked, saving works as it always did.

export interface DraftFields {
  status: string; rating: number; loved: boolean; started: string; finished: string; auto: string[];
  notes: string; where: string; spoiler: boolean; again: boolean;
  /** only when filled in by hand */
  kind?: string; title?: string; creator?: string; year?: string; pages?: string; runtime?: string; season?: string; link?: string;
}
export interface Draft {
  at: number;
  f: DraftFields;
  /** the saved entry as it was when this was typed (null: it was not on the shelf, or the page did not know) */
  base: string | null;
  /** the title as found by search (null for a catalogue title, an entry or one filled in by hand) */
  pick?: Record<string, unknown> | null;
  manual?: boolean;
}

const P = 'draft:v1:';
const WHO = 'draft:who';   // the account last signed in here: a page left open by someone else can't write over it
const KEEP = 30 * 86_400_000;
const name = (uid: string, key: string) => `${P}${uid}:${key}`;

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
/** the same title has the same key, whether it came from search or from our catalogue */
export function titleKey(t: Record<string, any>): string {
  const season = t.kind === 'tv' ? `:${t.season ?? ''}` : '';
  const tmdb = t.tmdbId ?? t.tmdb_id, ol = t.olKey ?? t.ol_key;
  if (tmdb) return `${t.kind}-tmdb-${tmdb}${season.replace(':', '-s')}`;
  if (ol) return `${t.kind}-ol-${ol}`;
  if (t.kind === 'essay' && t.link) return `essay-link-${hash(String(t.link))}`;
  return `${t.kind}-name-${hash(`${String(t.title).toLowerCase()}|${t.year ?? ''}|${season}`)}`;
}

export function signedIn(uid: string) { try { localStorage.setItem(WHO, uid); } catch { /* blocked */ } }

export function readDraft(uid: string, key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(name(uid, key)) || 'null') as Draft | null;
    return d && d.f && Date.now() - d.at < KEEP ? d : null;
  } catch { return null; }
}
/** false when it could not be kept */
export function writeDraft(uid: string, key: string, d: Omit<Draft, 'at'>): boolean {
  try {
    const who = localStorage.getItem(WHO);
    if (who !== null && who !== uid) return false;
    localStorage.setItem(name(uid, key), JSON.stringify({ ...d, at: Date.now() }));
    return true;
  } catch { return false; }
}
export function removeDraft(uid: string, key: string) { try { localStorage.removeItem(name(uid, key)); } catch { /* blocked */ } }

const every = (test: (k: string) => boolean) => {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(P) && test(k)) localStorage.removeItem(k); } catch { /* blocked */ }
};
/** signing out, or deleting the account: its drafts go, and nothing more is written for it */
export function clearDrafts(uid: string) {
  every((k) => k.startsWith(`${P}${uid}:`));
  try { localStorage.setItem(WHO, ''); } catch { /* blocked */ }
}
export function removeOldDrafts() {
  every((k) => { try { return !(Date.now() - JSON.parse(localStorage.getItem(k)!).at < KEEP); } catch { return true; } });
}
