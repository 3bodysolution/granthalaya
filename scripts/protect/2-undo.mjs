// 2. A tap that changes a status shows Undo, and Undo puts back exactly what was there. The review is never touched.
import { ASHA, TITLE, browse, small, ago, today } from './harness.mjs';

const full = { status: 'done', rating: 4.5, loved: false, started_on: '2020-02-01', finished_on: '2020-03-04', notes: 'My words', where_seen: 'at home' };
const kept = (l) => JSON.stringify({ status: l.status, rating: l.rating, loved: l.loved, started_on: l.started_on, finished_on: l.finished_on, notes: l.notes });
const entry = (title) => `/@asha/library/${title.slug}/`;

export default async function undo(site, t) {
  const cases = [
    // [name, the log, the page, the button to tap, the new status]
    ['film, entry page', { title_id: TITLE.film.id, ...full }, entry(TITLE.film), '.logpanel .tg:has-text("Want to watch")', 'want'],
    ['book, entry page', { title_id: TITLE.book.id, ...full }, entry(TITLE.book), '.logpanel .tg:has-text("Want to read")', 'want'],
    ['essay, entry page', { title_id: TITLE.essay.id, ...full, rating: null, loved: true }, entry(TITLE.essay), '.essay-page .chip:has-text("Saved for later")', 'want'],
    ['TV season, show entry page', { title_id: TITLE.tv.id, ...full }, `${entry(TITLE.show)}`, '#s1 .sl-chip:has-text("Paused")', 'paused'],
    ['film, title page', { title_id: TITLE.film.id, ...full }, TITLE.film.page, '.logpanel .tg:has-text("Want to watch")', 'want'],
    ['book, title page', { title_id: TITLE.book.id, ...full }, TITLE.book.page, '.logpanel .tg:has-text("Reading")', 'reading'],
    ['TV season, title page', { title_id: TITLE.tv.id, ...full }, TITLE.tv.page, '.logpanel #s1 .sl-chip:has-text("Watching")', 'watching'],
  ];
  for (const screen of ['desktop', 'pixel7']) {
    const b = await browse(site, { screen });
    for (const [name, log, page, button, status] of cases) {
      await t.group(`${screen}: ${name}`, async () => {
        site.reset([log]);
        const was = kept(site.logs()[0]);
        await b.go(page);
        await b.page.click(button);
        await b.page.waitForSelector('.toast button:has-text("Undo")');
        t.check(`${screen} ${name}: the tap changes it and offers Undo`, site.logs()[0].status === status && site.logs()[0].notes === 'My words', site.logs()[0].status);
        t.check(`${screen} ${name}: Undo is at least 40px`, !(await small(b.page, '.toast button')).length, JSON.stringify(await small(b.page, '.toast button')));
        await b.page.click('.toast button');
        await b.page.waitForSelector('.toast:has-text("Put back")');
        t.check(`${screen} ${name}: Undo puts back the status, rating, heart and dates, and leaves the review`, kept(site.logs()[0]) === was, `${kept(site.logs()[0])} instead of ${was}`);
      });
    }
    await t.group(`${screen}: reload, keyboard and screen reader`, async () => {
      site.reset([{ title_id: TITLE.film.id, ...full }]);
      const was = kept(site.logs()[0]);
      await b.go(entry(TITLE.film));
      await b.page.click('.logpanel .tg:has-text("Want to watch")');
      await b.page.waitForSelector('.toast button');
      await b.page.reload({ waitUntil: 'load' });
      await b.page.waitForSelector('.toast button:has-text("Undo")');
      t.check(`${screen}: Undo is still offered after the page reloads`, true);
      await b.page.waitForFunction(() => /Undo is available/.test(document.getElementById('say')?.textContent ?? ''));
      t.check(`${screen}: a screen reader is told about it`, true);
      await b.page.keyboard.press('Tab');
      t.check(`${screen}: the first Tab goes to Undo`, await b.page.evaluate(() => document.activeElement?.textContent === 'Undo'));
      await b.page.keyboard.press('Enter');
      await b.page.waitForSelector('.toast:has-text("Put back")');
      t.check(`${screen}: Enter undoes`, kept(site.logs()[0]) === was, kept(site.logs()[0]));
    });
    await t.group(`${screen}: a rating that finishes something`, async () => {
      site.reset([{ title_id: TITLE.book.id, status: 'reading', started_on: '2020-02-01', notes: 'My words' }]);
      const was = kept(site.logs()[0]);
      await b.go(TITLE.book.page);
      await b.page.click('.logpanel button[aria-label="4 stars"]');
      await b.page.waitForSelector('.toast button:has-text("Undo")');
      t.check(`${screen}: rating it says it is now read, with Undo`, (await b.page.textContent('.toast')).includes('marked as read') && site.logs()[0].finished_on === today());
      await b.page.click('.toast button');
      await b.page.waitForSelector('.toast:has-text("Put back")');
      t.check(`${screen}: Undo takes the rating and finish date back off`, kept(site.logs()[0]) === was, kept(site.logs()[0]));
    });
    t.check(`${screen}: no script errors`, !b.errors.length, b.errors[0]);
    await b.close();
  }
}
