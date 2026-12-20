// Regression checks for the WebMCP tools, against the mock server and a stubbed browser API.
// Usage: NODE_ENV=development npx rollup -c && node test/ui/mock-server.mjs 8799 & node test/ui/webmcp.mjs [baseUrl]
// The stubs follow Chrome's docs (https://developer.chrome.com/docs/ai/webmcp): document.modelContext.registerTool(tool, { signal }).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:8799';
let failures = 0;
const check = (label, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '  ' + detail}`); };

const stubs = {
  // Chrome: async registerTool, removal by AbortSignal, duplicate names reject.
  chrome: () => {
    window.__tools = {};
    document.modelContext = {
      async registerTool(t, o) {
        if (window.__tools[t.name]) throw new Error('duplicate tool name');
        if (window.__failOn === t.name) throw new Error('forced failure');
        window.__tools[t.name] = t;
        o?.signal?.addEventListener('abort', () => delete window.__tools[t.name]);
      },
    };
  },
  // Older navigator.modelContext shape.
  legacy: () => {
    window.__tools = {};
    navigator.modelContext = { registerTool(t) { window.__tools[t.name] = t; }, unregisterTool(n) { delete window.__tools[n]; } };
  },
  none: () => { window.__tools = {}; },
};

const browser = await chromium.launch();
async function open(mode, { failOn } = {}) {
  const page = await (await browser.newContext({ timezoneId: 'America/New_York' })).newPage();
  page.on('pageerror', e => { failures++; console.log('FAIL  page error', e.message); });
  const posted = [];
  await page.route('**/appointments', r => { posted.push(r.request().postData()); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"id":"a"}' }); });
  await page.addInitScript(`(${stubs[mode]})(); window.__failOn = ${JSON.stringify(failOn || null)};`);
  await page.goto(base + '/');
  await page.locator('booking-card >> booking-time-slot button.slot').first().waitFor();
  return { page, posted };
}
const call = (page, name, input) => page.evaluate(async ([n, i]) => {
  try { const r = await window.__tools[n].execute(i, { signal: new AbortController().signal }); return { text: typeof r === 'string' ? r : r.content[0].text, isError: !!r.isError }; }
  catch (e) { return { text: e.message, isError: true }; }
}, [name, input]);
const formValues = page => page.evaluate(() => { const f = document.querySelector('booking-card').shadowRoot.querySelector('booking-form')?.shadowRoot; return f ? ['name', 'phone', 'email', 'notes'].map(i => f.querySelector('#' + i)?.value ?? '') : null; });

for (const mode of ['chrome', 'legacy']) {
  console.log(`\n== ${mode} API shape`);
  const { page, posted } = await open(mode);
  const names = await page.evaluate(() => Object.keys(window.__tools).sort());
  check('registers the four tools', names.join() === 'fill_booking_form,get_availability,get_business_info,list_services', names.join());

  const budgets = await page.evaluate(() => Object.values(window.__tools).map(t => ({ n: t.name, name: t.name.length, desc: t.description.length, params: Object.entries(t.inputSchema.properties || {}).map(([k, v]) => [k.length, (v.description || '').length]) })));
  check('names <= 30, descriptions <= 500, parameter descriptions <= 150', budgets.every(b => b.name <= 30 && b.desc <= 500 && b.params.every(([k, d]) => k <= 30 && d <= 150)), JSON.stringify(budgets));

  for (const days of [1, 7, 14]) {
    const r = await call(page, 'get_availability', { days });
    check(`get_availability days=${days} stays within 1500 characters (${r.text.length})`, !r.isError && r.text.length <= 1500);
  }
  for (const n of ['get_business_info', 'list_services']) { const r = await call(page, n, {}); check(`${n} within 1500 characters (${r.text.length})`, !r.isError && r.text.length <= 1500); }

  const av = JSON.parse((await call(page, 'get_availability', { days: 5 })).text);
  const date = Object.keys(av.openStartTimesByDate)[0];
  check('availability uses ranges', /^\d{1,2}:\d{2} [AP]M-\d{1,2}:\d{2} [AP]M/.test(av.openStartTimesByDate[date]), av.openStartTimesByDate[date]);

  let r = await call(page, 'fill_booking_form', { date: '2020-01-01', time: '9:00 AM' });
  check('past date is rejected with guidance', r.isError && /Use get_availability|open/.test(r.text), r.text);
  r = await call(page, 'fill_booking_form', { date, time: 'sometime' });
  check('unparseable time is rejected with guidance', r.isError && /Invalid time/.test(r.text), r.text);
  r = await call(page, 'fill_booking_form', { date, time: '9:10 AM' });
  check('off-grid time lists the open start times', r.isError && /Open start times/.test(r.text), r.text);

  r = await call(page, 'fill_booking_form', { date, time: '14:30', name: 'Test Agent', phone: '215-555', email: 'test@example.com' });
  const out = r.isError ? {} : JSON.parse(r.text);
  check('24-hour time accepted, form opened', !r.isError && /2:30 PM/.test(out.selected || ''), r.text);
  check('invalid phone reported, not entered', (out.notFilled || []).some(n => n.field === 'phone'), r.text);
  let v = await formValues(page);
  check('name and email filled, phone left empty', v && v[0] === 'Test Agent' && v[1] === '' && v[2] === 'test@example.com', JSON.stringify(v));

  await page.evaluate(() => { const f = document.querySelector('booking-card').shadowRoot.querySelector('booking-form'); f.customerName = 'Typed By Customer'; });
  r = await call(page, 'fill_booking_form', { date, time: '2pm', name: 'Agent Override', phone: '(215) 555-0100' });
  v = await formValues(page);
  check('keeps what the customer already typed', v[0] === 'Typed By Customer' && v[1] === '(215) 555-0100', JSON.stringify(v));
  check('nothing was booked by the tools', posted.length === 0, String(posted.length));

  await page.evaluate(() => document.querySelector('booking-card').remove());
  await page.waitForTimeout(100);
  check('tools removed with the card', (await page.evaluate(() => Object.keys(window.__tools).length)) === 0);
}

console.log('\n== all-or-nothing registration');
{
  const { page } = await open('chrome', { failOn: 'get_availability' });
  await page.waitForTimeout(200);
  check('a failed registration leaves no tools behind', (await page.evaluate(() => Object.keys(window.__tools).length)) === 0);
}

console.log('\n== no WebMCP');
{
  const { page } = await open('none');
  check('widget works and registers nothing', (await page.evaluate(() => Object.keys(window.__tools).length)) === 0);
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
