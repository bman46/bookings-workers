// Drives the widget in real Chromium at several viewport sizes and saves screenshots of each state.
// Usage: node test/ui/shots.mjs <outDir> [baseUrl]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // resolves via NODE_PATH or a local install
import fs from 'node:fs';
const out = process.argv[2] || 'shots'; const base = process.argv[3] || 'http://localhost:8799';
fs.mkdirSync(out, { recursive: true });
const sizes = { '320': [320, 640], '375': [375, 740], '768': [768, 900], '1280': [1280, 900] };
const browser = await chromium.launch();
let problems = 0;
for (const [name, [width, height]] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: width < 800, timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { problems++; console.log('PAGEERROR', e.message); });
  await page.goto(base + '/test.html');
  const card = page.locator('booking-card');
  await page.locator('booking-card >> booking-time-slot button.slot').first().waitFor();
  const overflow = async (label) => {
    const o = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (o) { problems++; console.log(`H-SCROLL at ${name} in ${label}`); }
  };
  await page.screenshot({ path: `${out}/${name}-1-pick.png`, fullPage: true }); await overflow('pick');
  await page.locator('booking-time-slot button.slot').nth(3).click();
  await page.locator('booking-form form').waitFor();
  await page.screenshot({ path: `${out}/${name}-2-form.png`, fullPage: true }); await overflow('form');
  await page.locator('button.submit-button').click();
  await page.screenshot({ path: `${out}/${name}-3-errors.png`, fullPage: true });
  await page.fill('#name', 'Jane Doe'); await page.fill('#phone', '2155551234'); await page.fill('#email', 'jane@example.com');
  await page.locator('button.add-notes-button').click();
  await page.fill('#notes', 'Rear bumper dent.');
  await page.screenshot({ path: `${out}/${name}-4-filled.png`, fullPage: true });
  await page.locator('button.submit-button').click();
  await page.locator('booking-confirmation .done-button').waitFor();
  await page.screenshot({ path: `${out}/${name}-5-confirm.png`, fullPage: true }); await overflow('confirm');
  await ctx.close();
}
await browser.close();
console.log('done, problems:', problems);
