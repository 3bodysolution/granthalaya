// 1. No accidental second copies: whichever way a title is saved again, the server decides what happens to it.
import { ASHA, TITLE, KINDS, DAY, ago, today, browse, byHand, small, screens } from './harness.mjs';

const want = { status: 'want' };
const doneStatus = 'done';
const goingOn = { book: 'reading', tv: 'watching', film: 'dnf', essay: 'want' };

export default async function copies(site, t) {
  for (const k of KINDS) {
    const title = TITLE[k];
    const post = (body) => site.call(ASHA, 'POST', '/api/log', { title: title.id, ...body });
    await t.group(`${k}: new, and a double tap`, async () => {
      site.reset();
      const a = await post({ status: doneStatus, notes: '' });
      const b = await post({ status: doneStatus, notes: '' });
      t.check(`${k}: a new save makes one entry, and tapping twice keeps one`, a.status === 200 && b.status === 200 && site.logs(title).length === 1, `${a.status}, ${b.status}, ${site.logs(title).length} entries`);
    });
    await t.group(`${k}: already wanted`, async () => {
      site.reset([{ title_id: title.id, ...want, notes: 'Kept words', where_seen: 'at home', started_on: '2020-01-02' }]);
      const r = await post({ status: doneStatus, notes: '', where: '', started: null, finished: today() });
      const [l, ...more] = site.logs(title);
      t.check(`${k}: saving a wanted title updates that entry`, r.status === 200 && !more.length && l.status === 'done', `${r.status}, ${more.length + 1} entries, ${l?.status}`);
      t.check(`${k}: an empty review, place or date never replaces a saved one`, l.notes === 'Kept words' && l.where_seen === 'at home' && l.started_on === '2020-01-02', `notes "${l.notes}", where "${l.where_seen}", started ${l.started_on}`);
    });
    await t.group(`${k}: a second review is added, not written over the first`, async () => {
      site.reset([{ title_id: title.id, ...want, notes: 'First words' }]);
      await post({ status: doneStatus, notes: 'Later words' });
      const l = site.logs(title)[0];
      t.check(`${k}: both reviews are kept`, site.logs(title).length === 1 && l.notes.includes('First words') && l.notes.includes('Later words'), l.notes);
    });
    await t.group(`${k}: already finished`, async () => {
      site.reset([{ title_id: title.id, status: 'done', notes: 'Old words', finished_on: '2020-03-04' }]);
      const r = await post({ status: doneStatus, notes: 'New words' });
      t.check(`${k}: a finished title is not saved again`, r.status === 409 && r.json?.already === true && site.logs(title).length === 1 && site.logs(title)[0].notes === 'Old words', `${r.status}, ${site.logs(title).length} entries`);
      t.check(`${k}: the answer says so and where it is`, r.json?.error === 'This is already on your shelf' && /^\/@asha\/library\//.test(r.json?.href ?? '') && r.json?.verb === (k === 'film' || k === 'tv' ? 'Watch it again' : 'Read it again'), JSON.stringify(r.json));
      const q = await post({ status: 'want' });
      t.check(`${k}: a bookmark tap doesn't add a copy either`, q.status === 409 && site.logs(title).length === 1, `${q.status}`);
    });
    await t.group(`${k}: watch or read it again`, async () => {
      site.reset([{ title_id: title.id, status: 'done', notes: 'Old words', finished_on: '2020-03-04' }]);
      const a = await post({ status: 'done', again: true, finished: today(), notes: '' });
      const b = await post({ status: 'done', again: true, finished: today(), notes: '' });
      const rows = site.logs(title);
      t.check(`${k}: again saves one new visit dated today, even tapped twice`, a.status === 200 && b.status === 200 && rows.length === 2 && rows.some((l) => l.again && l.finished_on === today()) && rows.some((l) => l.notes === 'Old words' && l.finished_on === '2020-03-04'), `${rows.length} entries`);
    });
    await t.group(`${k}: several visits`, async () => {
      const g = goingOn[k];
      site.reset([
        { title_id: title.id, status: 'done', finished_on: '2019-01-01', logged_on: '2019-01-01', notes: 'oldest, finished' },
        { title_id: title.id, status: g, logged_on: '2020-01-01', notes: 'older, unfinished' },
        { title_id: title.id, status: 'want', logged_on: '2021-01-01', notes: 'newest, unfinished' },
      ]);
      await post({ status: 'done', notes: '' });
      const by = (n) => site.logs(title).find((l) => l.notes === n);
      t.check(`${k}: the newest unfinished visit is the one updated`, site.logs(title).length === 3 && by('newest, unfinished')?.status === 'done' && by('older, unfinished')?.status === g, site.logs(title).map((l) => l.status).join());
    });
  }

  await t.group('bookmarks, stars and the Add page', async () => {
    site.reset([{ title_id: TITLE.book.id, status: 'reading', started_on: '2020-01-02' }]);
    const q = await site.call(ASHA, 'POST', '/api/log', { title: TITLE.book.id, status: 'want' });
    t.check('a bookmark tap leaves a book you are reading as it is', q.status === 200 && site.logs(TITLE.book).length === 1 && site.logs(TITLE.book)[0].status === 'reading', site.logs(TITLE.book).map((l) => l.status).join());
    const r = await site.call(ASHA, 'POST', '/api/log', { title: TITLE.book.id, status: 'done', rating: 4 });
    t.check('rating it from a title page finishes that entry', r.status === 200 && site.logs(TITLE.book).length === 1 && site.logs(TITLE.book)[0].rating === 4, `${r.status}`);
    site.reset([
      { title_id: TITLE.film.id, status: 'dnf', logged_on: '2020-01-01' },
      { title_id: TITLE.film.id, status: 'done', logged_on: '2021-01-01' },
    ]);
    const p = await site.call(ASHA, 'GET', `/add/?title=${TITLE.film.id}`);
    t.check('the Add page opens the newest unfinished visit', p.location === `/add/?log=${site.logs(TITLE.film).find((l) => l.status === 'dnf').id}`, p.location);
  });

  for (const screen of screens()) {
    await t.group(`${screen}: "already on your shelf" on the Add page`, async () => {
      site.reset([{ title_id: TITLE.film.id, status: 'done', notes: 'Old words', finished_on: '2020-03-04' }]);
      const b = await browse(site, { screen });
      await byHand(b, TITLE.film);
      await b.page.fill('textarea[name="notes"]', 'What I typed');
      await b.page.click('#savebtn');
      await b.page.waitForSelector('#already:not([hidden])');
      t.check(`${screen}: it says so, with "Open it" and "Watch it again"`, (await b.page.textContent('#already-h')) === 'This is already on your shelf' && (await b.page.textContent('#already-open')) === 'Open it' && (await b.page.textContent('#already-again')) === 'Watch it again');
      t.check(`${screen}: everything typed is still there, nothing was saved`, (await b.page.inputValue('textarea[name="notes"]')) === 'What I typed' && site.logs(TITLE.film).length === 1);
      t.check(`${screen}: both are at least 40px to tap`, !(await small(b.page, '#already .btn')).length, JSON.stringify(await small(b.page, '#already .btn')));
      t.check(`${screen}: the keyboard is on "Watch it again"`, await b.page.evaluate(() => document.activeElement?.id === 'already-again'));
      await b.page.keyboard.press('Enter');
      await b.page.waitForFunction(() => document.getElementById('savebtn')?.textContent === 'Saved');
      const rows = site.logs(TITLE.film);
      t.check(`${screen}: "Watch it again" saves a new visit today, with the typed words`, rows.length === 2 && rows.some((l) => l.again && l.finished_on === today() && l.notes === 'What I typed'), `${rows.length}`);
      await b.close();
    });
    await t.group(`${screen}: the same message on a title page`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(TITLE.film.page);
      // saved on another phone meanwhile: the page does not know yet
      site.fake.seed({ logs: [{ user_id: ASHA.id, title_id: TITLE.film.id, status: 'done', created_at: ago(DAY), updated_at: ago(DAY), logged_on: ago(DAY).slice(0, 10) }] });
      await b.page.click('.logpanel .tg:has-text("Watched")');
      await b.page.waitForSelector('#already-box[open]');
      t.check(`${screen}: a title page says it too`, (await b.page.textContent('#already-box-h')) === 'This is already on your shelf' && site.logs(TITLE.film).length === 1);
      t.check(`${screen}: its buttons are at least 40px`, !(await small(b.page, '#already-box .btn')).length);
      const seen = () => b.page.$$eval('#already-box .btn', (els) => els.filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) }; }));
      const btns = await seen(), order = btns.map((x) => x.t).join();
      if (screen === 'desktop') t.check('desktop: Close, Open it, Watch it again on one row', order === 'Close,Open it,Watch it again' && new Set(btns.map((x) => x.y)).size === 1, JSON.stringify(btns));
      else {
        const [o, a, c] = btns;
        t.check(`${screen}: Open it and Watch it again side by side at equal width, Close below at full width`, order === 'Open it,Watch it again,Close' && o.y === a.y && Math.abs(o.w - a.w) <= 1 && c.y > o.y && c.x === o.x && Math.abs(c.w - (a.x + a.w - o.x)) <= 1, JSON.stringify(btns));
        await b.page.$eval('#already-box-again', (e) => { e.textContent = 'A label much too long for half'; });
        const long = await seen();
        t.check(`${screen}: a label that does not fit stacks all three at full width`, new Set(long.map((x) => x.y)).size === 3 && new Set(long.map((x) => x.w)).size === 1 && !(await b.page.$eval('#already-box', (e) => e.scrollWidth > e.clientWidth)), JSON.stringify(long));
        await b.page.$eval('#already-box-again', (e) => { e.textContent = 'Watch it again'; });
      }
      await b.page.click('#already-box-again');
      await b.page.waitForSelector('#already-box[open]', { state: 'detached' }).catch(() => {});
      await b.page.waitForTimeout(800);
      t.check(`${screen}: "Watch it again" there saves one new visit`, site.logs(TITLE.film).length === 2, `${site.logs(TITLE.film).length}`);
      t.check(`${screen}: no script errors`, !b.errors.length, b.errors[0]);
      await b.close();
    });
  }
}
