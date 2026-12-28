// The checks that nothing on a shelf is doubled or lost, with pretend accounts and a pretend database (never the real one).
//   node scripts/check-protect.mjs              all of them
//   node scripts/check-protect.mjs --only 1,3   some of them
//   node scripts/check-protect.mjs --all        on every screen (desktop, Pixel 7, iPhone 13, 360px)
//   node scripts/check-protect.mjs --root ../old-copy   against another copy of the site (to see that they catch the old problems)
// npm run check:site runs it too.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { start, closeBrowsers, reporter } from './protect/harness.mjs';

const dir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), 'protect');

export async function runProtect({ only, root = process.cwd() } = {}) {
  const t = reporter();
  const files = fs.readdirSync(dir).filter((f) => /^\d-.+\.mjs$/.test(f) && (!only || only.includes(f[0])));
  const site = await start(path.resolve(root));
  try {
    for (const f of files) {
      console.log(`\n${f.replace('.mjs', '')}`);
      await t.group(f, async () => (await import(url.pathToFileURL(path.join(dir, f)).href)).default(site, t));
    }
  } finally {
    await closeBrowsers();
    await site.stop();
  }
  return t;
}

if (process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
  const opt = (f) => { const i = process.argv.indexOf(f); return i < 0 ? undefined : process.argv[i + 1]; };
  if (process.argv.includes('--all')) process.env.PROTECT_ALL = '1';
  const t = await runProtect({ only: opt('--only')?.split(','), root: opt('--root') });
  console.log(`\n${t.passed} passed, ${t.failed.length} failed.`);
  for (const f of t.failed) console.log(`  - ${f}`);
  process.exit(t.failed.length ? 1 : 0);
}
