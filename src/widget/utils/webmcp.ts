// WebMCP support: lets an in-browser AI agent discover and use the booking widget through
// `document.modelContext` (Chrome's WebMCP imperative API: https://developer.chrome.com/docs/ai/webmcp/imperative-api).
// The earlier `navigator.modelContext` shape is still used when `document.modelContext` is absent.
// Browsers without either are unaffected.
//
// Safety model:
//   * get_business_info, list_services and get_availability are read-only and use the same public worker
//     endpoints the widget already calls.
//   * There is deliberately NO tool that creates an appointment. prepare_booking only selects a slot and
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

const ok = (data: unknown): ToolResult => ({ text: JSON.stringify(data, null, 2) });
const fail = (message: string): ToolResult => ({ text: message, isError: true });

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Accept "9:30 AM", "9:30am", "09:30 pm" and return the slot label format used by the widget ("9:30 AM"). */
function normalizeTime(input: string): string | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)\s*$/i.exec(input ?? '');
  if (!m) return null;
  return `${parseInt(m[1], 10)}:${m[2]} ${m[3].toUpperCase()}`;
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
            description: s.description,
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
              description: s.description,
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
        `List the open appointment times for the bookable service, per date. Look at up to ${MAX_RANGE_DAYS} days at a time. ` +
        'Times are in the business time zone, formatted like "9:30 AM".',
      inputSchema: {
        type: 'object',
        properties: {
          startDate: { type: 'string', description: 'First date to check, YYYY-MM-DD. Defaults to today.' },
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
          const open = Object.fromEntries(
            Object.entries(dates).filter(([, s]) => s.length).map(([date, s]) => [date, s.map(x => x.time)]),
          );
          return ok({ timeZone: timeZone(), availableTimesByDate: open, note: Object.keys(open).length ? undefined : 'No open times in this range.' });
        } catch (e) {
          return fail(`Could not load availability: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
      },
    },
    {
      name: 'prepare_booking',
      description:
        'Select an open time and pre-fill the booking form on the page. This does NOT book anything: the customer must review the ' +
        'details and press "Confirm booking" themselves. After calling it, tell the customer to check the form and confirm. ' +
        'Only fill in details the customer has given you.',
      inputSchema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD, from get_availability.' },
          time: { type: 'string', description: 'Slot time exactly as returned by get_availability, e.g. "9:30 AM".' },
          name: { type: 'string', maxLength: 100 },
          phone: { type: 'string', description: '10-digit US phone number.' },
          email: { type: 'string', maxLength: 254 },
          notes: { type: 'string', maxLength: 929, description: 'Optional note about the job, e.g. vehicle and damage.' },
        },
        required: ['date', 'time'],
      },
      annotations: { readOnlyHint: false, consequentialHint: false }, // fills a form only; never books
      async execute(input: { date: string; time: string; name?: string; phone?: string; email?: string; notes?: string }) {
        await card.whenReady();
        if (!card.selectedService) return fail('Booking information is not available right now.');
        if (card.showConfirmation) return fail('A booking was just completed on this page. Reload the page to book another.');
        if (!DATE_RE.test(input?.date ?? '')) return fail('date must look like 2026-03-14.');
        const time = normalizeTime(input?.time);
        if (!time) return fail('time must look like "9:30 AM".');

        const [y, m, d] = input.date.split('-').map(Number);
        const day = new Date(y, m - 1, d);
        let slot: { time: string; staffIds: string[] } | undefined;
        try {
          slot = (await slotsForRange(day, 1))[input.date]?.find(s => s.time === time);
        } catch (e) {
          return fail(`Could not check availability: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
        if (!slot) return fail(`${time} on ${input.date} is not available. Call get_availability and pick one of the listed times.`);

        card.selectedDate = input.date;
        card.handleTimeSelected(
          new CustomEvent('time-selected', {
            detail: { time, date: input.date, timestamp: slotToDate(input.date, time).toISOString(), staffIds: slot.staffIds },
          }),
        );
        await card.updateComplete;
        const form = card.shadowRoot?.querySelector('booking-form') as BookingForm | null;
        if (!form) return fail('The booking form could not be opened.');
        form.prefill({ name: input.name?.trim(), phone: input.phone, email: input.email?.trim(), notes: input.notes?.trim() });
        await form.updateComplete;
        return ok({
          status: 'form_ready_awaiting_customer',
          message:
            `The form for ${input.date} at ${time} is open on the page. Nothing has been booked. ` +
            'Ask the customer to check the details, fill in anything missing, and press "Confirm booking".',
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
  for (const tool of tools) {
    const warn = (e: unknown) => console.warn(`WebMCP: could not register ${tool.name}:`, e);
    try {
      // E.g. another <booking-card> on the page already registered this name: not fatal.
      const result = chrome ? ctx.registerTool(adapt(tool), { signal: controller.signal }) : ctx.registerTool(adapt(tool));
      Promise.resolve(result).catch(warn);
      registered.push(tool.name);
    } catch (e) {
      warn(e);
    }
  }
  return () => {
    controller.abort();
    if (!chrome) registered.forEach(name => { try { ctx.unregisterTool?.(name); } catch { /* ignore */ } });
  };
}
