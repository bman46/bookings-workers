// Runs the booking flow under several visitor time zones (business is US Eastern in the mock) and prints
// what the widget shows and what it sends to the API.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:8799';
const browser = await chromium.launch();
let failures = 0;
for (const [clock, expectStart] of [['2026-11-30T12:00:00Z', '2026-11-30T09:00:00'], ['2026-11-30T20:00:00Z', '2026-11-30T16:00:00']])
for (const tz of ['America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland']) {
  // Pin "now": 12:00 UTC is 07:00 in the business (first slot 9:00 AM); 20:00 UTC is already Dec 1 in Sydney/Auckland/Tokyo
  // while the business is still on Nov 30 at 15:00 (lead time 1h, so the first bookable slot is 4:00 PM).
  const ctx = await browser.newContext({ timezoneId: tz, viewport: { width: 800, height: 900 } });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date(clock) });
  let posted, avail = [];
  await page.route('**/appointments', async r => { posted = JSON.parse(r.request().postData()); await r.fulfill({ contentType: 'application/json', body: '{"id":"x"}' }); });
  await page.route('**/staffAvailability', async r => { avail.push(JSON.parse(r.request().postData())); await r.continue(); });
  await page.goto(base + '/test.html');
  await page.locator('booking-time-slot button.slot').first().waitFor();
  const heading = await page.locator('booking-time-picker .date-heading').innerText();
  const label = await page.locator('booking-date-picker button.day[aria-pressed=true]').getAttribute('aria-label');
  const first = await page.locator('booking-time-slot button.slot:not([disabled])').first().innerText();
  await page.locator('booking-time-slot button.slot:not([disabled])').first().click();
  await page.fill('#name', 'T'); await page.fill('#phone', '2155551234'); await page.fill('#email', 'a@b.co');
  await page.locator('button.submit-button').click();
  await page.locator('booking-confirmation').waitFor();
  const start = posted.startDateTime.dateTime;
  const ok = heading.startsWith(label.split(',')[0]) && start === expectStart;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${clock.slice(11,16)} ${tz.padEnd(20)} heading="${heading}" dayBtn="${label}" firstSlot=${first} posted=${start}`);
  console.log(`       availability window: ${avail[0].startDateTime.dateTime} -> ${avail[0].endDateTime.dateTime}`);
  await ctx.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
