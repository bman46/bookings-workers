// Behavioural checks in real Chromium (desktop + touch/mobile contexts). Exits non-zero on failure.
// Usage: node test/ui/states.mjs [baseUrl]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:8799';
const browser = await chromium.launch();
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

const contexts = {
  'desktop-1280': { viewport: { width: 1280, height: 800 } },
  'tablet-768': { viewport: { width: 768, height: 1024 }, hasTouch: true },
  'phone-320': { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true },
  'iPhone 13': devices['iPhone 13'],
  'Pixel 7': devices['Pixel 7'],
};
const hOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

for (const [name, opts] of Object.entries(contexts)) {
  console.log('---', name);
  const ctx = await browser.newContext({ ...opts, timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.goto(base + '/test.html');
  await page.locator('booking-time-slot button.slot').first().waitFor();

  // Layout
  check(!(await hOverflow(page)), 'no horizontal page scroll on picker');
  const days = await page.locator('booking-date-picker button.day').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return [r.left, r.right]; }));
  const cardBox = await page.locator('booking-card .card, booking-card').first().boundingBox();
  check(days.length === 7 && days.every(([l, r]) => l >= 0 && r <= (cardBox.x + cardBox.width + 1)), 'all 7 days visible inside the card');
  const small = await page.locator('booking-time-slot button.slot, booking-date-picker button.nav-btn, booking-date-picker button.day').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.height < 40 || r.width < 32; }).length);
  check(small === 0, 'tap targets >= 40px');

  // Selection state
  const dayPressed = await page.locator('booking-date-picker button.day[aria-pressed="true"]').count();
  check(dayPressed === 1, 'exactly one day is selected');
  const heading = await page.locator('booking-time-picker .date-heading').innerText();
  check(/\w+day, \w+ \d+/.test(heading), `time list is headed by the chosen date ("${heading}")`);

  // Choosing another day updates heading
  const enabled = page.locator('booking-date-picker button.day:not([disabled]):not([aria-pressed="true"])');
  await enabled.first().click();
  const h2 = await page.locator('booking-time-picker .date-heading').innerText();
  check(h2 !== heading, 'heading follows day selection');

  // Next-week navigation
  const range1 = await page.locator('booking-date-picker .week-range').innerText();
  await page.locator('booking-date-picker button[aria-label="Next week"]').click();
  await page.waitForFunction((r) => document.querySelector('booking-card').shadowRoot.querySelector('booking-date-picker').shadowRoot.querySelector('.week-range').textContent.trim() !== r, range1);
  check(true, 'week navigation changes range');

  // Pick a slot -> form
  await page.locator('booking-time-slot button.slot:not([disabled])').first().click();
  await page.locator('booking-form form').waitFor();
  const cardTop = await page.locator('booking-card').evaluate(el => el.getBoundingClientRect().top);
  await page.waitForTimeout(700);
  const cardTop2 = await page.locator('booking-card').evaluate(el => el.getBoundingClientRect().top);
  check(cardTop2 >= -2 && cardTop2 < 400, `card scrolled into view after step change (top=${Math.round(cardTop2)})`);
  check(!(await hOverflow(page)), 'no horizontal scroll on form');

  // Validation: bad input, focus management, custom messages (novalidate)
  await page.fill('#name', 'Jane'); await page.fill('#phone', '12'); await page.fill('#email', 'nope');
  await page.locator('button.submit-button').click();
  const focused = await page.evaluate(() => document.querySelector('booking-card').shadowRoot.querySelector('booking-form').shadowRoot.activeElement?.id);
  check(focused === 'phone', `first invalid field is focused (got ${focused})`);
  const msgs = await page.locator('booking-form .error-message').allInnerTexts();
  check(msgs.length === 2 && /10-digit phone/.test(msgs[0]) && /valid email/.test(msgs[1]), `inline validation messages: ${JSON.stringify(msgs)}`);
  const describedby = await page.locator('#phone').getAttribute('aria-describedby');
  check(describedby === 'phone-error', 'invalid input is linked to its message');

  // Back to times
  await page.locator('button.change-button').click();
  await page.locator('booking-time-slot button.slot').first().waitFor();
  check(true, 'Change returns to the time picker');
  await ctx.close();
}

// ---- Failure & edge states ----
{
  console.log('--- error / empty / retry states');
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, timezoneId: 'America/New_York' });
  // API down
  let page = await ctx.newPage();
  await page.route('**/api/tasks/**', r => r.fulfill({ status: 500, body: 'x' }));
  await page.goto(base + '/test.html');
  await page.locator('booking-card error-display .retry-button').waitFor({ timeout: 30000 });
  check(await page.locator('booking-card error-display [role=alert]').count() === 1, 'load failure shows an accessible error with Try Again');
  check(!(await hOverflow(page)), 'no horizontal scroll on error');
  await page.close();

  // Loading skeleton (slow API)
  page = await ctx.newPage();
  await page.route('**/api/tasks/**', async r => { await new Promise(res => setTimeout(res, 1500)); r.continue(); });
  await page.goto(base + '/test.html');
  await page.locator('booking-card .skeleton').first().waitFor({ timeout: 3000 });
  check(await page.locator('booking-card [role=status][aria-busy=true]').count() === 1, 'loading state is a skeleton with status role');
  await page.locator('booking-time-slot button.slot').first().waitFor({ timeout: 15000 });
  await page.close();

  // Booking submit fails -> retry dialog, Escape closes
  page = await ctx.newPage();
  await page.route('**/appointments', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server exploded"}' }));
  await page.goto(base + '/test.html');
  await page.locator('booking-time-slot button.slot').first().waitFor();
  await page.locator('booking-time-slot button.slot').first().click();
  await page.fill('#name', 'Jane Doe'); await page.fill('#phone', '2155551234'); await page.fill('#email', 'jane@example.com');
  await page.locator('button.submit-button').click();
  await page.locator('booking-form [role=dialog]').waitFor({ timeout: 30000 });
  check(true, 'retry dialog appears with role=dialog');
  await page.keyboard.press('Escape');
  await page.locator('booking-form .submit-error').waitFor();
  check(await page.locator('booking-form [role=dialog]').count() === 0, 'Escape dismisses the dialog and shows the inline error');
  await page.close();

  // Empty day: no availability at all
  page = await ctx.newPage();
  await page.route('**/staffAvailability', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [{ staffId: 'staff1', availabilityItems: [] }] }) }));
  await page.goto(base + '/test.html');
  await page.locator('booking-card error-display, booking-time-picker .empty').first().waitFor({ timeout: 60000 });
  check(true, 'no-availability case renders a message (not a blank card)');
  await ctx.close();
}
{
  console.log('--- week switch loading state');
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.goto(base + '/test.html');
  await page.locator('booking-time-slot button.slot').first().waitFor();
  await page.route('**/staffAvailability', async r => { await new Promise(res => setTimeout(res, 1200)); r.continue(); });
  await page.locator('booking-date-picker button[aria-label="Next week"]').click();
  await page.locator('booking-time-picker .sk').first().waitFor({ timeout: 2000 });
  check(true, 'skeleton times shown while the next week loads');
  check(await page.locator('booking-date-picker button[aria-label="Next week"]').isDisabled(), 'week nav disabled during load (prevents racing requests)');
  await page.locator('booking-time-slot button.slot').first().waitFor({ timeout: 10000 });
  check(await page.locator('booking-time-picker .sk').count() === 0, 'skeleton replaced by real times');
  await ctx.close();
}
await browser.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
