// Minimal stand-in for the worker API + static widget host, so the UI can be exercised in real browsers.
// Usage: node test/ui/mock-server.mjs [port]   (run `NODE_ENV=development npx rollup -c` first)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
const port = Number(process.argv[2] || 8799);

const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const business = {
  id: 'Test@example.com', displayName: 'Test Auto Body',
  bookingPageSettings: { businessTimeZone: 'Eastern Standard Time' },
  businessHours: days.map(d => ({ day: d, timeSlots: ['saturday','sunday'].includes(d) ? [] : [{ startTime: '09:00:00.0000000', endTime: '17:00:00.0000000' }] })),
};
const service = {
  id: 'svc1', displayName: 'Repair Estimate', description: 'A free, no-obligation estimate for collision repair. Bring your vehicle and insurance info.',
  defaultDuration: 'PT30M', defaultPrice: 0, staffMemberIds: ['staff1'],
  schedulingPolicy: { minimumLeadTime: 'PT1H', maximumAdvance: 'P60D' },
};
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(body)); };
const types = { '.js': 'text/javascript', '.html': 'text/html', '.map': 'application/json', '.png': 'image/png' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }); return res.end(); }
  if (url.pathname.endsWith('/services')) return json(res, { results: [service] });
  if (url.pathname.endsWith('/staffAvailability')) {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const { startDateTime, endDateTime } = JSON.parse(body || '{}');
      const items = [];
      const end = new Date(endDateTime.dateTime);
      for (let d = new Date(startDateTime.dateTime); d <= end; d.setDate(d.getDate() + 1)) {
        const ds = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        if ([0,6].includes(d.getDay())) continue;
        // Make Wednesday unavailable so the disabled state is visible.
        if (d.getDay() === 3) continue;
        items.push({ status: 'available', startDateTime: { dateTime: `${ds}T09:00:00.0000000` }, endDateTime: { dateTime: `${ds}T17:00:00.0000000` } });
      }
      json(res, { results: [{ staffId: 'staff1', availabilityItems: items }] });
    });
    return;
  }
  if (url.pathname.endsWith('/appointments')) { req.resume(); return json(res, { id: 'appt1' }); }
  if (url.pathname.startsWith('/api/tasks/')) return json(res, { result: { task: business } });
  let f = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(root, f);
  if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404); res.end('nf');
}).listen(port, () => console.log('mock on', port));
