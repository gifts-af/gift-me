// Takes the phone-size screenshots for `run.mjs screens` (ALL-42).
// Usage: node spikes/ai/screens.mjs
// The two real product pages are git-ignored (the repo is public; their images
// aren't ours to republish), so run this to recreate them. The mock post is committed.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium, devices } = require('@playwright/test');
const out = fileURLToPath(new URL('./fixtures/screens/', import.meta.url));

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
const page = await ctx.newPage();

// Two real product pages, as someone would screenshot them on a phone.
for (const [file, url] of [
  ['onyx-product.png', 'https://onyxcoffeelab.com/products/tropical-weather'],
  ['ciele-product.png', 'https://cieleathletics.com/collections/gocap'],
]) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: out + file });
    console.log('ok', file, await page.title());
  } catch (e) {
    console.log('fail', file, e.message.split('\n')[0]);
  }
}

// A mock social post built from the dad-1 text fixture (no real account involved).
const caps = JSON.parse(readFileSync(new URL('./fixtures/captures.json', import.meta.url), 'utf8'));
const dad = caps.find((c) => c.id === 'dad-1');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
await page.setContent(`<body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#fff">
  <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #eee">
    <div style="width:32px;height:32px;border-radius:50%;background:#c7a17a"></div><b>dave.on.the.fly</b>
  </div>
  <div style="height:300px;background:linear-gradient(135deg,#6b8e5a,#2f4a2a);display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px">[photo: fly-tying desk, a dozen dry flies]</div>
  <p style="padding:12px;font-size:15px;line-height:1.4;white-space:pre-wrap">${esc(dad.text_excerpt)}</p>
</body>`);
await page.screenshot({ path: out + 'dad-post-mock.png', fullPage: true });
console.log('ok dad-post-mock.png');

// A made-up profile grid (ALL-205): a family account like the one that came back with only
// "Already has: sunglasses". Every name and handle is invented; each photo is a written
// description, never a real person's picture (the repo is public). Saved with the app's fixtures.
const grid = JSON.parse(readFileSync(new URL('../../apps/web/lib/ai/fixtures/screens/profile-grid-mock.json', import.meta.url), 'utf8'));
const tile = (t) => `<div style="aspect-ratio:1;background:${t.bg};color:#fff;padding:6px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;font-size:10px;line-height:1.25">
  <div style="font-size:30px">${t.emoji}</div>
  ${t.sign ? `<div style="background:#f4ecd8;color:#111;font:bold 13px/1.1 'Comic Sans MS',cursive;padding:4px;transform:rotate(-3deg);text-align:center">${esc(t.sign)}</div>` : ''}
  <div>${esc(t.photo)}</div></div>`;
await page.setContent(`<body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#fff">
  <div style="padding:12px;display:flex;gap:16px;align-items:center">
    <div style="width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#f9d976,#f39f86)"></div>
    <div style="font-size:13px"><b style="font-size:16px">${esc(grid.handle)}</b><br>${esc(grid.counts)}</div>
  </div>
  <p style="margin:0 12px 10px;font-size:13px;white-space:pre-wrap">${esc(grid.bio)}</p>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:2px">${grid.tiles.map(tile).join('')}</div>
</body>`);
await page.screenshot({
  path: fileURLToPath(new URL('../../apps/web/lib/ai/fixtures/screens/profile-grid-mock.png', import.meta.url)),
  fullPage: true,
});
console.log('ok profile-grid-mock.png');
await browser.close();
