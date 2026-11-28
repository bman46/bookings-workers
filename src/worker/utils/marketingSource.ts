/**
 * Marketing source ("where did this customer come from?") handling.
 *
 * Downstream (Shop Billing) reads a marker at the end of the appointment's `customerNotes`:
 *
 *     Please call before 9am.
 *     [source: Facebook]
 *
 * Contract: the name is 1-60 characters of letters, digits, spaces and `& . , ' / + _ -`, and it should come
 * from a fixed list so reports group consistently. The widget only sends a raw hint (a `source` attribute or
 * a URL parameter); the worker maps it to a canonical name here, so the allowed names, the format and the
 * length budget live in one place and a page cannot inject arbitrary text.
 */

/**
 * Maximum length of the customerNotes we send. Conservative on purpose: it is our own budget, not a verified
 * Microsoft Graph limit. The user's own notes are truncated to make room for the marker, never the reverse.
 */
export const CUSTOMER_NOTES_LIMIT = 1000;

/** Longest marker the contract allows: "[source: " + 60 + "]". */
export const MAX_MARKER_LENGTH = "[source: ]".length + 60;

/** Room the widget gives the customer's own notes (marker + newline reserved). */
export const USER_NOTES_LIMIT = CUSTOMER_NOTES_LIMIT - MAX_MARKER_LENGTH - 1;

const NAME_PATTERN = /^[A-Za-z0-9 &.,'/+_-]{1,60}$/;
const MARKER_PATTERN = /\[\s*source\s*:[^\]]*\]/gi;

/** Normalised alias -> canonical display name. Keys are lowercase letters and digits only. */
const DEFAULT_SOURCES: Record<string, string> = {
    googlebusiness: "Google Business",
    googlebusinessprofile: "Google Business",
    googlemaps: "Google Business",
    googlemybusiness: "Google Business",
    gbp: "Google Business",
    gmb: "Google Business",
    google: "Google",
    googleads: "Google Ads",
    adwords: "Google Ads",
    facebook: "Facebook",
    fb: "Facebook",
    meta: "Facebook",
    instagram: "Instagram",
    ig: "Instagram",
    yelp: "Yelp",
    nextdoor: "Nextdoor",
    referral: "Referral",
    referred: "Referral",
    friend: "Referral",
    bing: "Bing",
};

function normalise(raw: string): string {
    return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Optional per-deployment overrides: `SOURCE_MAP='{"summerpromo":"Summer Promo"}'` (alias -> display name). */
function customSources(env: unknown): Record<string, string> {
    const raw = (env as { SOURCE_MAP?: string } | undefined)?.SOURCE_MAP;
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const result: Record<string, string> = {};
        for (const [alias, name] of Object.entries(parsed)) {
            if (typeof name === "string" && NAME_PATTERN.test(name)) {
                result[normalise(alias)] = name;
            }
        }
        return result;
    } catch {
        console.warn("SOURCE_MAP is not valid JSON, ignoring it.");
        return {};
    }
}

/** Map a raw hint to a canonical source name, or `null` when it is unknown (so nothing is written). */
export function resolveSourceName(raw: string | undefined, env?: unknown): string | null {
    if (!raw) return null;
    const key = normalise(raw);
    if (!key) return null;
    return customSources(env)[key] ?? DEFAULT_SOURCES[key] ?? null;
}

function truncate(text: string, max: number): string {
    if (text.length <= max) return text;
    let cut = text.slice(0, max);
    // Do not leave half of a surrogate pair (emoji) at the end.
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    return cut.trimEnd();
}

/**
 * Build the final customerNotes: the customer's notes (any `[source: ...]` they typed is removed so it cannot
 * spoof the marker, since the first marker wins downstream), then our marker last. Notes are truncated to
 * leave room for the marker.
 */
export function composeCustomerNotes(notes: string | undefined, sourceName: string | null, limit = CUSTOMER_NOTES_LIMIT): string {
    const cleaned = (notes ?? "").replace(MARKER_PATTERN, "").trim();
    const marker = sourceName ? `[source: ${sourceName}]` : "";
    if (!marker) return truncate(cleaned, limit);
    const body = truncate(cleaned, Math.max(0, limit - marker.length - 1));
    return body ? `${body}\n${marker}` : marker;
}
