// WebMCP support: lets an in-browser AI agent discover and use the booking widget through
// `document.modelContext` (Chrome's WebMCP imperative API: https://developer.chrome.com/docs/ai/webmcp/imperative-api).
// The earlier `navigator.modelContext` shape is still used when `document.modelContext` is absent.
// Browsers without either are unaffected.
//
// Safety model:
//   * get_business_info, list_services and get_availability are read-only and use the same public worker
//     endpoints the widget already calls.
//   * There is deliberately NO tool that creates an appointment. fill_booking_form only selects a slot and
//     pre-fills the form; the customer reviews it and presses "Confirm booking" themselves, which also runs
//     the Turnstile check and every server-side check. An agent (or injected page text) cannot book on its own.
import type { BookingCard } from '../components/booking-card';
import type { BookingForm } from '../components/booking-form';
import { parseISODuration } from './isoDuration';
import { getBookableSlots, slotToDate } from './slots';

/** What a tool produces. Converted to the shape the browser expects when the tool is registered. */
interface ToolResult {
  text: string;
  isError?: boolean;
}

interface BookingTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean };
  execute(input: any): Promise<ToolResult>;
}

interface ModelContext {
  registerTool(tool: unknown, options?: { signal?: AbortSignal }): unknown;
  unregisterTool?(name: string): void; // only on the older navigator.modelContext shape
}

/** Chrome ships `document.modelContext`; older drafts used `navigator.modelContext`. */
function findModelContext(): { ctx: ModelContext; chrome: boolean } | null {
  const doc = typeof document !== 'undefined' ? (document as any).modelContext : undefined;
  if (doc?.registerTool) return { ctx: doc, chrome: true };
  const nav = typeof navigator !== 'undefined' ? (navigator as any).modelContext : undefined;
  if (nav?.registerTool) return { ctx: nav, chrome: false };
  return null;
}

const MAX_RANGE_DAYS = 14;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Chrome's guidance is to keep a single tool output under about 1.5K characters. */
const MAX_OUTPUT_CHARS = 1500;

const ok = (data: unknown): ToolResult => ({ text: JSON.stringify(data) });
const fail = (message: string): ToolResult => ({ text: message, isError: true });

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Accept the ways people and agents write a time ("9:30 AM", "9:30am", "2pm", "14:30", "09:30") and return the
 * slot label format the widget uses ("9:30 AM").
 */
function normalizeTime(input: string): string | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(input ?? '');
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const minutes = m[2] ?? '00';
  const meridiem = m[3]?.toUpperCase();
  if (parseInt(minutes, 10) > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    return `${hours}:${minutes} ${meridiem}`;
  }
  if (hours > 23) return null; // no AM/PM given: read it as a 24-hour time
  const period = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 === 0 ? 12 : hours % 12;
  return `${hours}:${minutes} ${period}`;
}

function labelToMinutes(label: string): number {
  const [time, period] = label.split(' ');
  const [h, m] = time.split(':').map(Number);
  return ((h % 12) + (period === 'PM' ? 12 : 0)) * 60 + m;
}

/** Collapse evenly spaced start times into ranges: ["9:00 AM","9:30 AM","10:00 AM","1:00 PM"] -> "9:00 AM-10:00 AM, 1:00 PM". */
function toRanges(times: string[], stepMinutes: number): string {
  const ranges: string[] = [];
  let first = '';
  let prev = '';
  for (const t of times) {
    if (prev && labelToMinutes(t) - labelToMinutes(prev) === stepMinutes) {
      prev = t;
      continue;
    }
    if (first) ranges.push(first === prev ? first : `${first}-${prev}`);
    first = prev = t;
  }
  if (first) ranges.push(first === prev ? first : `${first}-${prev}`);
  return ranges.join(', ');
}

export function isWebMcpAvailable(): boolean {
  return findModelContext() !== null;
}

/** Register the tools for this card. Returns an unregister function. Safe to call when WebMCP is unsupported. */
export function registerBookingTools(card: BookingCard): () => void {
  const found = findModelContext();
  if (!found) return () => {};
  const { ctx, chrome } = found;

  const slotDuration = () => parseISODuration(card.selectedService?.defaultDuration || 'PT15M').value;
  const timeZone = () => card.business?.bookingPageSettings?.businessTimeZone || '';

  /** Available slot labels for each date in the range, using fresh availability and the widget's own slot rules. */
  async function slotsForRange(start: Date, days: number) {
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    const availability = await card.fetchAvailabilityData(start, end);
    const maxDate = card.getMaximumAdvanceDate();
    const out: Record<string, { time: string; staffIds: string[] }[]> = {};
    for (let i = 0; i < days; i++) {
      const day = new Date(start);
      day.setDate(day.getDate() + i);
      if (day > maxDate) break;
      const date = ymd(day);
      const slots = getBookableSlots(
        availability,
        slotDuration(),
        date,
        card.business?.businessHours || [],
        card.selectedService?.schedulingPolicy?.minimumLeadTime,
      ).filter(s => s.available);
      out[date] = slots.map(s => ({ time: s.time, staffIds: s.staffIds }));
    }
    return out;
  }

  const tools: BookingTool[] = [
    {
      name: 'get_business_info',
      description: 'Get the business name, time zone, opening hours and the service this widget books (name, description, duration, price).',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true, consequentialHint: false },
      async execute() {
        await card.whenReady();
        const b = card.business;
        const s = card.selectedService;
        if (!b || !s) return fail('Booking information is not available right now.');
        return ok({
          name: b.displayName,
          timeZone: timeZone(),
          businessHours: (b.businessHours || []).map((d: any) => ({
            day: d.day,
            open: (d.timeSlots || []).map((t: any) => `${String(t.startTime).slice(0, 5)}-${String(t.endTime).slice(0, 5)}`),
          })),
          service: {
            name: s.displayName,
            description: String(s.description ?? '').slice(0, 300),
            durationMinutes: slotDuration(),
            price: s.defaultPrice,
          },
        });
      },
    },
    {
      name: 'list_services',
      description: 'List the services of this business. Only the one marked bookableHere can be booked through this widget.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true, consequentialHint: false },
      async execute() {
        await card.whenReady();
        return ok(
          (card.services || [])
            .filter((s: any) => !s.isHiddenFromCustomers)
            .map((s: any) => ({
              name: s.displayName,
              description: String(s.description ?? '').slice(0, 200),
              durationMinutes: parseISODuration(s.defaultDuration || 'PT15M').value,
              price: s.defaultPrice,
              bookableHere: s.id === card.selectedService?.id,
            })),
        );
      },
    },
    {
      name: 'get_availability',
      description:
        `List the open appointment start times for the bookable service, per date, for up to ${MAX_RANGE_DAYS} days. ` +
        'Each date shows ranges of start times spaced startTimeEveryMinutes apart, in the business time zone.',
      inputSchema: {
        type: 'object',
        properties: {
          startDate: { type: 'string', description: 'First date, YYYY-MM-DD. Defaults to today.' },
          days: { type: 'integer', minimum: 1, maximum: MAX_RANGE_DAYS, description: 'How many days to check. Defaults to 7.' },
        },
      },
      annotations: { readOnlyHint: true, consequentialHint: false },
      async execute(input: { startDate?: string; days?: number }) {
        await card.whenReady();
        if (!card.selectedService) return fail('Booking information is not available right now.');
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        let start = today;
        if (input?.startDate) {
          if (!DATE_RE.test(input.startDate)) return fail('startDate must look like 2026-03-14.');
          const [y, m, d] = input.startDate.split('-').map(Number);
          start = new Date(y, m - 1, d);
          if (isNaN(start.getTime())) return fail('startDate is not a real date.');
          if (start < today) start = today;
        }
        const days = Math.min(Math.max(Math.floor(Number(input?.days) || 7), 1), MAX_RANGE_DAYS);
        try {
          const dates = await slotsForRange(start, days);
          const step = slotDuration();
          const open: Record<string, string> = {};
          let nextStartDate: string | undefined;
          for (const [date, slots] of Object.entries(dates)) {
            if (!slots.length) continue;
            open[date] = toRanges(slots.map(x => x.time), step);
            // Keep the answer within the output budget; the agent can ask again from the next date.
            if (ok({ timeZone: timeZone(), open, nextStartDate: date }).text.length > MAX_OUTPUT_CHARS) {
              delete open[date];
              nextStartDate = date;
              break;
            }
          }
          return ok({
            timeZone: timeZone(),
            startTimeEveryMinutes: step,
            openStartTimesByDate: open,
            ...(nextStartDate ? { moreDates: `Call again with startDate ${nextStartDate} for later days.` } : {}),
            ...(Object.keys(open).length || nextStartDate ? {} : { note: 'No open times in this range.' }),
          });
        } catch (e) {
          return fail(`Could not load availability: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
      },
    },
    {
      name: 'fill_booking_form',
      description:
        'Open the booking form on the page with an open start time selected and the customer\'s details filled in. ' +
        'The customer reviews the form and presses "Confirm booking" to complete the booking.',
      inputSchema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date as YYYY-MM-DD.' },
          time: { type: 'string', description: 'Start time, e.g. "9:30 AM" or "14:30".' },
          name: { type: 'string', maxLength: 100, description: 'Customer full name.' },
          phone: { type: 'string', description: 'Customer 10-digit US phone number.' },
          email: { type: 'string', maxLength: 254, description: 'Customer email address.' },
          notes: { type: 'string', maxLength: 929, description: 'Optional note about the job, e.g. vehicle and damage.' },
        },
        required: ['date', 'time'],
      },
      annotations: { readOnlyHint: false, consequentialHint: false }, // fills a form only; the customer confirms
      async execute(input: { date: string; time: string; name?: string; phone?: string; email?: string; notes?: string }) {
        await card.whenReady();
        if (!card.selectedService) return fail('Booking information is not available right now.');
        if (card.showConfirmation) return fail('A booking was just completed on this page. Reload the page to book another.');
        if (!DATE_RE.test(input?.date ?? '')) return fail('Invalid date. Provide the date in YYYY-MM-DD format, e.g. 2026-03-14.');
        const time = normalizeTime(input?.time);
        if (!time) return fail('Invalid time. Provide a start time such as "9:30 AM" or "14:30".');

        const [y, m, d] = input.date.split('-').map(Number);
        const day = new Date(y, m - 1, d);
        let slots: { time: string; staffIds: string[] }[];
        try {
          slots = (await slotsForRange(day, 1))[input.date] ?? [];
        } catch (e) {
          return fail(`Could not check availability: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
        const slot = slots.find(s => s.time === time);
        if (!slot) {
          return fail(
            slots.length
              ? `${time} is not an open start time on ${input.date}. Open start times that day, every ${slotDuration()} minutes: ${toRanges(slots.map(s => s.time), slotDuration())}.`
              : `No open times on ${input.date}. Use get_availability to find a date with open times.`,
          );
        }

        card.selectedDate = input.date;
        card.handleTimeSelected(
          new CustomEvent('time-selected', {
            detail: { time, date: input.date, timestamp: slotToDate(input.date, time).toISOString(), staffIds: slot.staffIds },
          }),
        );
        await card.updateComplete;
        const form = card.shadowRoot?.querySelector('booking-form') as BookingForm | null;
        if (!form) return fail('The booking form could not be opened.');
        const result = form.prefill({ name: input.name, phone: input.phone, email: input.email, notes: input.notes });
        await form.updateComplete;
        return ok({
          status: 'form_ready_for_customer',
          selected: `${input.date} at ${time}`,
          filled: result.filled,
          ...(result.notFilled.length ? { notFilled: result.notFilled } : {}),
          next: 'The booking is complete once the customer checks the form and presses "Confirm booking".',
        });
      },
    },
  ];

  // Chrome: execute() returns a plain string and signals failure by throwing. Older drafts: MCP-style content.
  const adapt = (tool: BookingTool) => ({
    ...tool,
    async execute(input: any) {
      const r = await tool.execute(input);
      if (chrome) {
        if (r.isError) throw new Error(r.text);
        return r.text;
      }
      return { content: [{ type: 'text', text: r.text }], isError: r.isError };
    },
  });

  // Chrome removes a tool when its AbortSignal fires.
  const controller = new AbortController();
  const registered: string[] = [];
  const rollback = () => {
    controller.abort();
    if (!chrome) registered.forEach(name => { try { ctx.unregisterTool?.(name); } catch { /* ignore */ } });
    registered.length = 0;
  };

  // The page should offer the whole tool set or none of it, so any failure rolls back everything registered so far.
  // (E.g. a second <booking-card> on the page would collide with the first one's names.)
  const pending: unknown[] = [];
  try {
    for (const tool of tools) {
      pending.push(chrome ? ctx.registerTool(adapt(tool), { signal: controller.signal }) : ctx.registerTool(adapt(tool)));
      registered.push(tool.name);
    }
  } catch (e) {
    console.warn('WebMCP: could not register the booking tools:', e);
    rollback();
    return () => {};
  }
  Promise.all(pending).catch(e => {
    console.warn('WebMCP: could not register the booking tools:', e);
    rollback();
  });
  return rollback;
}
