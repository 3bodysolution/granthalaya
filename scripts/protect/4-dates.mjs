// 4. Nothing is finished before it was started: said under the dates, refused by the server, and no quick button gets stuck.
import { ASHA, TITLE, KINDS, browse, small, today } from './harness.mjs';

const MSG = 'The finish date is before the start date';
const bad = { started: '2020-12-20', finished: '2020-01-02' };

export default async function dates(site, t) {
  for (const kind of KINDS) {
    const title = TITLE[kind];
    await t.group(`${kind}: the server`, async () => {
      site.reset();
      const r = await site.call(ASHA, 'POST', '/api/log', { title: title.id, status: 'done', ...bad });
      t.check(`${kind}: a new save with the dates the wrong way round is refused`, r.status === 400 && r.json?.error === MSG && !site.logs().length, `${r.status} ${r.json?.error}`);
      site.reset([{ title_id: title.id, status: 'want', started_on: '2020-12-20' }]);
      const u = await site.call(ASHA, 'POST', '/api/log', { title: title.id, status: 'done', finished: '2020-01-02' });
      t.check(`${kind}: also against the start date already saved`, u.status === 400 && site.logs()[0].status === 'want', `${u.status}`);
      site.reset([{ title_id: title.id, status: 'done', started_on: '2020-01-01', finished_on: '2020-02-01' }]);
      const id = site.logs()[0].id;
      const p = await site.call(ASHA, 'PATCH', '/api/log', { id, full: true, status: 'done', ...bad });
      t.check(`${kind}: and when editing`, p.status === 400 && p.json?.error === MSG && site.logs()[0].finished_on === '2020-02-01', `${p.status}`);
      const same = await site.call(ASHA, 'PATCH', '/api/log', { id, full: true, status: 'done', started: '2020-02-01', finished: '2020-02-01' });
      t.check(`${kind}: the same day is fine`, same.status === 200, `${same.status}`);
    });
    await t.group(`${kind}: quick buttons on an old entry with wrong dates`, async () => {
      const wrong = { title_id: title.id, status: 'done', started_on: '2020-12-20', finished_on: '2020-01-02', notes: 'Kept' };
      site.reset([wrong]);
      const id = site.logs()[0].id;
      const s = await site.call(ASHA, 'PATCH', '/api/log', { id, status: 'want' });
      const back = await site.call(ASHA, 'PATCH', '/api/log', { id, restore: s.json?.undo ?? {} });
      t.check(`${kind}: a status tap and its Undo still work`, s.status === 200 && back.status === 200 && site.logs()[0].finished_on === '2020-01-02', `${s.status}, ${back.status}`);
      if (kind !== 'essay') { const r = await site.call(ASHA, 'PATCH', '/api/log', { id, rating: 3 }); t.check(`${kind}: a star rating still works`, r.status === 200 && site.logs()[0].rating === 3, `${r.status}`); }
    });
  }

  await t.group('season dates', async () => {
    site.reset([{ title_id: TITLE.tv.id, status: 'done', started_on: '2020-03-01', finished_on: '2020-04-01' }]);
    const id = site.logs()[0].id;
    const r = await site.call(ASHA, 'PATCH', '/api/log', { id, notes: 'x', finished: '2020-02-01' });
    t.check('a season can’t be finished before it was started', r.status === 400 && r.json?.error === MSG && site.logs()[0].finished_on === '2020-04-01', `${r.status}`);
    site.logs()[0].finished_on = '2020-01-01';   // an old wrong date
    const k = await site.call(ASHA, 'PATCH', '/api/log', { id, notes: 'still saves', finished: '2020-01-01' });
    t.check('the review of an old season with wrong dates can still be saved', k.status === 200 && site.logs()[0].notes === 'still saves', `${k.status}`);
    const fix = await site.call(ASHA, 'PATCH', '/api/log', { id, notes: 'still saves', finished: '2020-05-01' });
    t.check('and the date corrected', fix.status === 200 && site.logs()[0].finished_on === '2020-05-01', `${fix.status}`);
  });

  for (const screen of ['desktop', 'pixel7']) {
    await t.group(`${screen}: the Add and edit pages`, async () => {
      site.reset();
      const b = await browse(site, { screen });
      await b.go(`/add/?title=${TITLE.book.id}`);
      await b.page.fill('input[name="started"]', '2020-12-20');
      await b.page.fill('input[name="finished"]', '2020-01-02');
      t.check(`${screen}: it says so under the dates, and the fields point to it`, (await b.page.textContent('#dateerr')) === MSG && (await b.page.getAttribute('input[name="finished"]', 'aria-describedby')) === 'dateerr');
      let sent = 0; b.page.on('request', (r) => { if (r.url().includes('/api/log')) sent++; });
      await b.page.click('#savebtn'); await b.page.waitForTimeout(500);
      t.check(`${screen}: and nothing is sent`, !sent && !site.logs().length);
      await b.page.fill('input[name="finished"]', '2020-12-21');
      t.check(`${screen}: corrected, the message goes`, await b.page.isHidden('#dateerr'));
      await b.page.fill('input[name="started"]', '');
      await b.page.click('#statuses [data-st="reading"]');        // the page fills today as the start
      await b.page.click('#statuses [data-st="done"]');
      await b.page.click('[data-day="1"]');
      t.check(`${screen}: "Yesterday" never gets stuck on a start date the page filled in`, await b.page.isHidden('#dateerr'));
      await b.close();

      site.reset([{ title_id: TITLE.film.id, status: 'done', started_on: '2020-12-20', finished_on: '2020-01-02' }]);
      const c = await browse(site, { screen });
      await c.go(`/add/?log=${site.logs()[0].id}`);
      t.check(`${screen}: an old entry with wrong dates opens, shows them and says so`, (await c.page.inputValue('input[name="finished"]')) === '2020-01-02' && (await c.page.textContent('#dateerr')) === MSG);
      await c.page.fill('input[name="finished"]', '2020-12-31');
      await c.page.click('#savebtn');
      await c.page.waitForURL(/library/);
      t.check(`${screen}: and can be corrected`, site.logs()[0].finished_on === '2020-12-31');
      await c.close();
    });
    await t.group(`${screen}: a season on your show page`, async () => {
      site.reset([{ title_id: TITLE.tv.id, status: 'done', started_on: '2020-03-01', finished_on: '2020-04-01' }]);
      const b = await browse(site, { screen });
      await b.go(`/@asha/library/${TITLE.show.slug}/`);
      await b.page.fill('#s1 input[name="day"]', '2020-02-01');
      await b.page.click('#s1 .sl-edit button[type="submit"]');
      await b.page.waitForSelector('#s1 .sl-derr:not([hidden])');
      t.check(`${screen}: it says so under the season's date`, (await b.page.textContent('#s1 .sl-derr')) === MSG && site.logs()[0].finished_on === '2020-04-01');
      t.check(`${screen}: no script errors`, !b.errors.length, b.errors[0]);
      await b.close();
    });
  }
}
