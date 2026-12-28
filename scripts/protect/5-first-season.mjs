// 5. Logging the first season keeps what was written on the show: only a plain "want to watch" is taken away, and only after the season is saved.
import { ASHA, TITLE, browse, small, today } from './harness.mjs';

const show = TITLE.show.id, one = TITLE.tv.id;

export default async function firstSeason(site, t) {
  const post = () => site.call(ASHA, 'POST', '/api/log', { title: one, status: 'done', finished: today() });
  await t.group('a plain save on the show', async () => {
    site.reset([{ title_id: show, status: 'want' }]);
    const r = await post();
    t.check('is replaced by the season', r.status === 200 && site.logs(show).length === 0 && site.logs(one).length === 1, `${r.status}, ${site.logs(show).length} on the show`);
    site.reset();
    const n = await post(); const again = await post();
    t.check('a first season with nothing on the show, tapped twice, makes one entry', n.status === 200 && again.status === 200 && site.logs().length === 1, `${site.logs().length}`);
  });
  for (const [what, extra] of [['a review', { notes: 'Words on the show' }], ['a line', { tagline: 'One line' }], ['a place', { where_seen: 'at home' }]]) {
    await t.group(`${what} on the show`, async () => {
      site.reset([{ title_id: show, status: 'want', ...extra }]);
      const r = await post();
      t.check(`${what} on the show is kept`, r.status === 200 && site.logs(show).length === 1 && site.logs(one).length === 1, `${r.status}, ${site.logs(show).length} on the show`);
    });
  }
  await t.group('a comment on the save', async () => {
    site.reset([{ id: 'cccccccc-0000-4000-8000-000000000001', title_id: show, status: 'want' }]);
    site.fake.seed({ review_comments: [{ log_id: 'cccccccc-0000-4000-8000-000000000001', user_id: ASHA.id, body: 'hello' }] });
    await post();
    t.check('a save somebody commented on is kept', site.logs(show).length === 1);
  });
  await t.group('the season is not saved', async () => {
    site.reset([{ title_id: show, status: 'want' }]);
    site.fake.state.failInsert.add('logs');
    const r = await post();
    site.fake.state.failInsert.clear();
    t.check('if saving the season fails, the show stays saved', r.status === 400 && site.logs(show).length === 1 && !site.logs(one).length, `${r.status}`);
    const b = await site.call(ASHA, 'POST', '/api/log', { title: one, status: 'done', started: '2020-02-02', finished: '2020-01-01' });
    t.check('and also when its dates are refused', b.status === 400 && site.logs(show).length === 1, `${b.status}`);
  });
  for (const screen of ['desktop', 'pixel7']) {
    await t.group(`${screen}: the words stay in sight`, async () => {
      site.reset([{ title_id: show, status: 'want', notes: 'Words on the show' }]);
      const b = await browse(site, { screen });
      await b.go(TITLE.tv.page);
      await b.page.click('.logpanel #s1 .sl-chip:has-text("Watched")');
      await b.page.waitForTimeout(1200);
      t.check(`${screen}: the first season is logged from the title page`, site.logs(one).length === 1 && site.logs(show).length === 1);
      await b.go(`/@asha/library/${TITLE.show.slug}/`);
      t.check(`${screen}: the words on the show are on its entry page`, (await b.page.textContent('#show-review')).includes('Words on the show'));
      t.check(`${screen}: with an Edit link at least 40px`, !(await small(b.page, '#show-review .note-edit')).length);
      await b.go('/@asha/reviews/');
      t.check(`${screen}: and among your reviews`, (await b.page.textContent('main')).includes('Words on the show'));
      t.check(`${screen}: no script errors`, !b.errors.length, b.errors[0]);
      await b.close();
    });
  }
}
