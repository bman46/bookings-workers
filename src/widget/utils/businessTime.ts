import { toIanaTimeZone } from './timezone';

/**
 * Time handling for the booking widget.
 *
 * Business hours, availability and lead times are all expressed in the *business's* time zone, and
 * the UI says "Times shown in <business zone>". So the widget works in business wall-clock time:
 *
 *  - A "wall" value is a plain `Date` whose *local* getters (getFullYear/getHours/...) hold the
 *    business's wall-clock fields. It is only a calendar/clock carrier, never a real instant, so it
 *    must be formatted with local getters (`formatDate`), never `toISOString()`.
 *  - Real instants are only produced at the booking boundary (`wallToInstant`).
 *
 * Using `toISOString()` on a local-midnight Date shifts the day for visitors east of UTC, and
 * `new Date()` makes "now"/"today" depend on the visitor's zone instead of the business's.
 */

/** YYYY-MM-DD from a Date's local fields. */
export function formatDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function wallParts(instant: Date, ianaTz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ianaTz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') };
}

/** The current wall-clock time in the business's zone, as a local-field Date. */
export function businessNow(businessTz: string, now: Date = new Date()): Date {
  const p = wallParts(now, toIanaTimeZone(businessTz || 'UTC'));
  return new Date(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
}

/** Today's date (midnight) in the business's zone, as a local-field Date. */
export function businessToday(businessTz: string, now: Date = new Date()): Date {
  const n = businessNow(businessTz, now);
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

/** The real instant at which the wall clock in `businessTz` reads `dateStr` `hours`:`minutes`. */
export function wallToInstant(dateStr: string, hours: number, minutes: number, businessTz: string): Date {
  const tz = toIanaTimeZone(businessTz || 'UTC');
  const [y, mo, d] = dateStr.split('-').map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, hours, minutes);
  // Find the zone offset at that moment; re-check once so DST transitions land on the right side.
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = wallParts(new Date(guess), tz);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    guess += asUtc - shown;
  }
  return new Date(guess);
}
