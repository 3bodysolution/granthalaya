// 3. A typed review is never lost: kept in this browser until it is saved, per account and title.
import { ASHA, BELA, TITLE, KINDS, browse, byHand, small, screens, DAY, ago } from './harness.mjs';

const WORDS = 'Words I have not saved yet';
const stored = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('draft:v1:')).map((k) => [k, JSON.parse(localStorage.getItem(k))]));
const said = async (b, text) => { await b.page.waitForFunction((x) => document.getElementById('draft-h')?.textContent?.includes(x), text); };
const notes = (b) => b.page.inputValue('textarea[name="notes"]');
const type = async (b, words = WORDS) => { await b.page.fill('textarea[name="notes"]', words); await b.page.waitForTimeout(1100); };
const save = (b) => b.page.click('#savebtn');
const saved = (b) => b.page.waitForFunction(() => document.getElementById('savebtn')?.textContent === 'Saved');
const addPage = (title) => `/add/?title=${title.id}`;

export default async function drafts(site, t) {
  for (const screen of screens()) {
    for (const kind of KINDS) {
      const title = TITLE[kind];
      await t.group(`${screen} ${kind}: refresh halfway, then save`, async () => {
        site.reset();
        const b = await browse(site, { screen });
        await b.go(addPage(title));
        await type(b);
        if (kind !== 'essay') { await b.page.click('#stars button[data-n="4"]'); await b.page.waitForTimeout(1100); }
        await b.page.reload({ waitUntil: 'load' });
        await said(b, 'We kept what you hadn’t saved');
        t.check(`${screen} ${kind}: after a refresh the words are back, and it says so`, (await notes(b)) === WORDS);
        if (kind !== 'essay') t.check(`${screen} ${kind}: the rating is back too`, (await b.page.locator('#stars button.on').count()) === 4);
        t.check(`${screen} ${kind}: Discard is at least 40px`, !(await small(b.page, '#draftnote button:not([hidden])')).length);
        await save(b); await saved(b);
        t.check(`${screen} ${kind}: saved, and the draft is gone`, site.logs(title)[0]?.notes === WORDS && !(await stored(b.page)).length);
        await b.close();
      });
    }

    await t.group(`${screen}: Discard`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(addPage(TITLE.book));
      await type(b);
      await b.page.reload({ waitUntil: 'load' });
      await said(b, 'We kept');
      await b.page.focus('#draft-discard'); await b.page.keyboard.press('Enter');
      t.check(`${screen}: Discard empties it, by keyboard`, (await notes(b)) === '' && !(await stored(b.page)).length && (await b.page.isHidden('#draftnote')));
      await b.close();
    });

    await t.group(`${screen}: not on every key press`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.page.addInitScript(() => { const set = Storage.prototype.setItem; window.__writes = 0; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('draft:v1:')) window.__writes++; return set.call(this, k, v); }; });
      await b.go(addPage(TITLE.book));
      await b.page.locator('textarea[name="notes"]').pressSequentially('a sentence typed one key at a time', { delay: 40 });
      await b.page.waitForTimeout(1100);
      const n = await b.page.evaluate(() => window.__writes);
      t.check(`${screen}: typing writes a few times, not once a key`, n >= 1 && n <= 4, `${n} writes`);
      await b.close();
    });

    await t.group(`${screen}: searched title and by hand come back`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await byHand(b, TITLE.film);
      await type(b);
      await b.page.reload({ waitUntil: 'load' });
      await said(b, 'We kept');
      t.check(`${screen}: filled in by hand, refreshed: title and words are back`, (await notes(b)) === WORDS && (await b.page.inputValue('input[name="title"]')) === TITLE.film.title);
      await b.close();
    });

    await t.group(`${screen}: expired sign-in`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(addPage(TITLE.film));
      await type(b);
      await b.signOut();                                 // the sign-in runs out
      await save(b);
      await b.page.waitForSelector('#saveerr a');
      const href = await b.page.getAttribute('#saveerr a', 'href');
      t.check(`${screen}: it says to sign in, with a "Sign in" link back to this title`, (await b.page.textContent('#saveerr')).includes('Please sign in again.') && decodeURIComponent(href) === `/join/?next=${addPage(TITLE.film)}`, href);
      t.check(`${screen}: the link is at least 40px, and the keyboard is on it`, !(await small(b.page, '#saveerr a')).length && (await b.page.evaluate(() => document.activeElement?.textContent === 'Sign in')));
      await b.page.click('#saveerr a');
      await b.page.waitForURL(/\/join\//);
      await b.signIn(ASHA);                               // (signing in with Google is not something a check can do)
      await b.go(new URL(href, site.base).searchParams.get('next'));
      await said(b, 'We kept');
      t.check(`${screen}: after signing in, the same title with the words`, (await notes(b)) === WORDS);
      await b.close();
    });

    await t.group(`${screen}: no internet, and a slow connection`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(addPage(TITLE.book));
      await type(b);
      await b.ctx.setOffline(true);
      await save(b);
      await b.page.waitForSelector('#saveerr:not([hidden])');
      t.check(`${screen}: offline it says so, and keeps the words`, (await b.page.textContent('#saveerr')).includes('Couldn’t reach the site') && (await notes(b)) === WORDS && (await stored(b.page)).length === 1);
      await b.ctx.setOffline(false);
      await b.page.route('**/api/log', async (r) => { await new Promise((x) => setTimeout(x, 2500)); await r.continue(); });
      await b.page.dblclick('#savebtn');
      await saved(b);
      t.check(`${screen}: slow, and tapped twice: saved once, draft gone`, site.logs(TITLE.book).length === 1 && site.logs(TITLE.book)[0].notes === WORDS && !(await stored(b.page)).length);
      await b.close();
    });

    await t.group(`${screen}: two accounts in one browser`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(addPage(TITLE.book));
      await type(b, 'Asha’s private words');
      await b.signOut(); await b.signIn(BELA);           // another account, without signing out (the sign-in ran out)
      await b.go(addPage(TITLE.book));
      t.check(`${screen}: the other account sees nothing of them`, (await notes(b)) === '' && (await b.page.isHidden('#draftnote')));
      await b.signIn(ASHA);
      await b.go(addPage(TITLE.book));
      await said(b, 'We kept');
      t.check(`${screen}: the first account still has its own`, (await notes(b)) === 'Asha’s private words');
      // a page left open by Asha while Bela signs in elsewhere must not save onto Bela's shelf
      await b.signIn(BELA);
      await save(b);
      await b.page.waitForSelector('#saveerr:not([hidden])');
      t.check(`${screen}: a page left open never saves onto the other account`, site.logs(TITLE.book, BELA).length === 0 && (await b.page.textContent('#saveerr')).includes('another account'));
      await b.signIn(ASHA);
      await b.go('/settings/');
      await b.page.click('header summary.avatar');
      await b.page.click('header button:has-text("Log out")');
      await b.page.waitForURL((u) => !u.pathname.startsWith('/settings'));   // logged out for real, or the next check starts with a sign-in about to end
      t.check(`${screen}: signing out clears that account's drafts`, !(await stored(b.page)).length);
      await b.close();
    });

    await t.group(`${screen}: the saved entry changed since`, async () => {
      site.reset([{ title_id: TITLE.film.id, status: 'done', notes: 'Saved words', finished_on: '2020-03-04' }]);
      const id = site.logs(TITLE.film)[0].id;
      const b = await browse(site, { screen });
      await b.go(`/add/?log=${id}`);
      await type(b, 'My half-typed change');
      site.logs(TITLE.film)[0].notes = 'Changed on another phone';
      await b.page.reload({ waitUntil: 'load' });
      await said(b, 'has changed since');
      t.check(`${screen}: it asks before replacing anything`, (await notes(b)) === 'Changed on another phone' && (await b.page.isDisabled('#savebtn')));
      t.check(`${screen}: both choices are at least 40px`, !(await small(b.page, '#draftnote button')).length);
      await b.page.click('#draft-use');
      t.check(`${screen}: "Use what I typed" puts it back`, (await notes(b)) === 'My half-typed change' && !(await b.page.isDisabled('#savebtn')));
      await b.close();
    });

    await t.group(`${screen}: typed before it was on the shelf`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(addPage(TITLE.book));
      await type(b);
      site.fake.seed({ logs: [{ user_id: ASHA.id, title_id: TITLE.book.id, status: 'want', created_at: ago(DAY), updated_at: ago(DAY), logged_on: ago(DAY).slice(0, 10) }] });
      await b.go(addPage(TITLE.book));                   // now opens the entry to edit
      await said(b, 'has changed since');
      await b.page.click('#draft-use');
      t.check(`${screen}: the words follow the title to its entry`, (await notes(b)) === WORDS);
      await b.close();
    });

    await t.group(`${screen}: 30 days, and account deletion`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go('/add/');
      await b.page.evaluate(([uid]) => { localStorage.setItem(`draft:v1:${uid}:old`, JSON.stringify({ at: Date.now() - 31 * 86400000, f: {} })); localStorage.setItem(`draft:v1:${uid}:new`, JSON.stringify({ at: Date.now(), f: {} })); }, [ASHA.id]);
      await b.go('/add/');
      t.check(`${screen}: a draft older than 30 days is removed`, (await stored(b.page)).map(([k]) => k.split(':').pop()).join() === 'new');
      await b.go('/settings/#account');
      await b.page.fill('#confirmname', 'asha');
      await b.page.click('#deleteme');
      await b.page.waitForURL(/deleted=1/);
      t.check(`${screen}: deleting the account clears its drafts`, !(await stored(b.page)).length);
      await b.close();
    });

    await t.group(`${screen}: storage blocked`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
      let asked = 0;
      b.page.on('dialog', async (d) => { asked++; await d.dismiss(); });
      await b.go(addPage(TITLE.book));
      await type(b);
      await b.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await b.page.waitForTimeout(600);
      t.check(`${screen}: with nothing to keep them in, leaving asks first`, asked >= 1 && (await notes(b)) === WORDS, `${asked} warnings`);
      const before = asked;
      await b.page.click('header a[href="/films/"], nav a[href="/films/"]').catch(() => {});
      await b.page.waitForTimeout(800);
      t.check(`${screen}: a link inside the site asks first too`, asked > before && b.page.url().includes('/add/'), `${asked - before} warnings, at ${b.page.url()}`);
      await save(b); await saved(b);
      t.check(`${screen}: and saving works as before`, site.logs(TITLE.book)[0]?.notes === WORDS);
      t.check(`${screen}: no script errors`, !b.errors.length, b.errors[0]);
      await b.close();
    });

    await t.group(`${screen}: kept words leave quietly`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      let asked = 0;
      b.page.on('dialog', async (d) => { asked++; await d.accept(); });
      await b.go(addPage(TITLE.book));
      await type(b);
      await b.page.reload({ waitUntil: 'load' });
      t.check(`${screen}: no warning when the words are kept`, asked === 0, `${asked}`);
      await b.close();
    });
  }
}
