// A picture of every new message, on desktop, Pixel 7, iPhone 13 and 360px, light and dark, in .shots/protect/.
// Each screen is also measured: nothing may be wider than it. Pretend accounts and a pretend database.
//   node scripts/protect/pictures.mjs                             every message
//   node scripts/protect/pictures.mjs --only already-title-page   one of them
import { measure } from '../lib/widthcheck.mjs';
import { start, browse, byHand, closeBrowsers, shots, SCREENS, ASHA, TITLE, ago, DAY } from './harness.mjs';

const site = await start();
const problems = [];
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const done = (title, extra = {}) => ({ user_id: ASHA.id, title_id: title.id, status: 'done', created_at: ago(DAY), updated_at: ago(DAY), logged_on: ago(DAY).slice(0, 10), ...extra });
const typed = async (b, words) => { await b.page.fill('textarea[name="notes"]', words); await b.page.waitForTimeout(1100); };

const scenes = {
  'already-add': async (b) => {
    site.reset([done(TITLE.film)]);
    await byHand(b, TITLE.film); await typed(b, 'Better the second time.');
    await b.page.click('#savebtn'); await b.page.waitForSelector('#already:not([hidden])');
    return '#already';
  },
  'already-title-page': async (b) => {
    site.reset();
    await b.go(TITLE.film.page);
    site.fake.seed({ logs: [done(TITLE.film)] });
    await b.page.click('.logpanel .tg:has-text("Watched")'); await b.page.waitForSelector('#already-box[open]');
    return '#already-box';
  },
  undo: async (b) => {
    site.reset([done(TITLE.film, { rating: 4 })]);
    await b.go(`/@asha/library/${TITLE.film.slug}/`);
    await b.page.click('.logpanel .tg:has-text("Want to watch")'); await b.page.waitForSelector('.toast button');
    return null;
  },
  'draft-kept': async (b) => {
    site.reset();
    await b.go(`/add/?title=${TITLE.book.id}`); await typed(b, 'The middle chapters are the best.');
    await b.page.reload({ waitUntil: 'load' }); await b.page.waitForFunction(() => document.getElementById('draft-h')?.textContent);
    return '#draftnote';
  },
  'draft-changed': async (b) => {
    site.reset([done(TITLE.book, { notes: 'Saved words' })]);
    const id = site.logs()[0].id;
    await b.go(`/add/?log=${id}`); await typed(b, 'A change I had not saved.');
    site.logs()[0].notes = 'Changed somewhere else';
    await b.page.reload({ waitUntil: 'load' }); await b.page.waitForFunction(() => document.getElementById('draft-h')?.textContent);
    return '#draftnote';
  },
  'sign-in': async (b) => {
    site.reset();
    await b.go(`/add/?title=${TITLE.film.id}`); await typed(b, 'Words to keep.');
    await b.signOut(); await b.page.click('#savebtn'); await b.page.waitForSelector('#saveerr a');
    return '#saveerr';
  },
  'other-account': async (b) => {
    site.reset();
    await b.go(`/add/?title=${TITLE.film.id}`);
    await b.signIn({ id: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'bela@example.test', name: 'Bela' });
    await b.page.click('#savebtn'); await b.page.waitForSelector('#saveerr:not([hidden])');
    return '#saveerr';
  },
  dates: async (b) => {
    site.reset();
    await b.go(`/add/?title=${TITLE.book.id}`);
    await b.page.fill('input[name="started"]', '2020-12-20'); await b.page.fill('input[name="finished"]', '2020-01-02');
    return '#dateerr';
  },
  'season-dates': async (b) => {
    site.reset([done(TITLE.tv, { started_on: '2020-03-01', finished_on: '2020-04-01' })]);
    await b.go(`/@asha/library/${TITLE.show.slug}/`);
    await b.page.fill('#s1 input[name="day"]', '2020-02-01'); await b.page.click('#s1 .sl-edit button[type="submit"]');
    await b.page.waitForSelector('#s1 .sl-derr:not([hidden])');
    return '#s1 .sl-derr';
  },
  'show-review': async (b) => {
    site.reset([done(TITLE.show, { status: 'want', notes: 'I have wanted to watch this for years.' }), done(TITLE.tv)]);
    await b.go(`/@asha/library/${TITLE.show.slug}/`);
    return '#show-review';
  },
};

try {
  for (const screen of SCREENS) for (const theme of ['light', 'dark']) {
    for (const [name, scene] of Object.entries(scenes).filter(([n]) => !only || n === only)) {
      const b = await browse(site, { screen, theme, fonts: true });
      try {
        const sel = await scene(b);
        if (sel) await b.page.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await b.page.waitForTimeout(500);
        await b.page.screenshot({ path: shots(`${name}-${screen}-${theme}`) });
        if (screen !== 'desktop') {
          const m = await measure(b.page, screen === 'w360' ? 360 : 390);
          if (m.over) problems.push(`${name} ${screen} ${theme}: wider than the screen (${m.scrollWidth}px, ${m.offenders.map((o) => o.el).join()})`);
        }
        if (b.errors.length) problems.push(`${name} ${screen} ${theme}: ${b.errors[0]}`);
      } catch (e) { problems.push(`${name} ${screen} ${theme}: ${String(e.message).split('\n')[0]}`); }
      await b.close();
    }
    console.log(`${screen} ${theme} done`);
  }
} finally { await closeBrowsers(); await site.stop(); }
console.log(problems.length ? `\n${problems.length} problem(s):\n${problems.join('\n')}` : '\nAll pictures taken, nothing wider than its screen.');
process.exit(problems.length ? 1 : 0);
