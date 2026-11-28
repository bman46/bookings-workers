/**
 * Where did this visitor come from? Returns a raw hint; the worker maps it to a canonical name (and drops
 * anything it does not know), so nothing here needs to be trusted or validated.
 *
 * Priority: the `source` attribute on <booking-card>, then `?source=`, then `?utm_source=` on the host page's
 * URL. A found value is remembered for the browser session, so it survives navigating the site before booking.
 */
const STORAGE_KEY = 'booking-widget:source';
const URL_PARAMS = ['source', 'utm_source'];
const MAX_LENGTH = 100;

function readStored(): string {
  try {
    return sessionStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return ''; // storage can be blocked
  }
}

function writeStored(value: string) {
  try {
    sessionStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* ignore */
  }
}

export function detectSource(attribute = ''): string {
  const explicit = attribute.trim();
  if (explicit) return explicit.slice(0, MAX_LENGTH);

  try {
    const params = new URLSearchParams(window.location.search);
    for (const name of URL_PARAMS) {
      const value = (params.get(name) || '').trim();
      if (value) {
        const trimmed = value.slice(0, MAX_LENGTH);
        writeStored(trimmed);
        return trimmed;
      }
    }
  } catch {
    /* no window.location (unlikely) */
  }
  return readStored();
}
