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

/**
 * Built-in sources: canonical display name -> aliases. Aliases are matched case-insensitively and ignoring
 * spaces and punctuation, so "google-business", "Google Business" and "GOOGLE_BUSINESS" are the same. The
 * canonical name itself always matches too. Every canonical name must satisfy the Shop Billing contract
 * (1-60 characters of letters, digits, spaces and `& . , ' / + _ -`), and it is what reports group by, so
 * keep spelling stable. Deliberately NOT mapped, because they are ambiguous: "maps", "apple", "social", "web", "mail", "card", "direct", "organic". "Repeat customer" is also left out: Shop Billing assigns that source itself, with its own spelling.
 *
 * Deployments can add or override entries with the SOURCE_MAP variable (see customSources).
 */
export const SOURCE_ALIASES: Record<string, string[]> = {
    // Maps and local listings
    "Google Business": ["gbp", "gmb", "googlebusinessprofile", "googlemybusiness", "googlemaps", "googlemap", "googlelocal", "googleprofile", "googlelisting", "googlesearchmaps"],
    "Apple Maps": ["applemap", "applebusinessconnect", "applebusiness", "applelocal", "applemapsconnect"],
    "Bing Places": ["bingmaps", "bingplaces", "bingmap", "bingbusiness", "microsoftmaps"],
    "Waze": ["wazeads", "wazemaps"],
    "Yelp": ["yelpcom", "yelpads", "yelpreviews"],
    "Nextdoor": ["nextdoorcom", "nextdoorads"],
    "Yellow Pages": ["yp", "ypcom", "yellowpagescom", "yellowbook"],
    "Better Business Bureau": ["bbb", "bbborg"],
    "Angi": ["angieslist", "angieslistcom", "angicom", "homeadvisor"],
    "Thumbtack": ["thumbtackcom"],
    "Mapquest": ["mapquestcom"],
    "Foursquare": ["foursquarecom"],
    "Manta": ["mantacom"],
    "Superpages": ["superpagescom"],
    "Citysearch": ["citysearchcom"],
    "Alignable": ["alignablecom"],
    // Auto-industry directories
    "RepairPal": ["repairpalcom"],
    "Carfax": ["carfaxcom"],
    "Cars.com": ["carscom"],
    "CarGurus": ["cargurusco", "cargurus", "cargurusreviews"],
    "AutoTrader": ["autotradercom", "autotrader"],
    "Edmunds": ["edmundscom"],
    "KBB": ["kelleybluebook", "kbbcom"],
    "AAA": ["aaacom", "triplea"],
    // Search
    "Google": ["googlecom", "googlesearch", "googleorganic", "organicgoogle", "google_organic"],
    "Google Ads": ["adwords", "googleadwords", "googlepaid", "googlecpc", "googledisplay", "googlelsa", "localservicesads", "googlelocalservices"],
    "Bing": ["bingcom", "bingsearch", "bingads", "microsoftads", "microsoftadvertising", "msn"],
    "Yahoo": ["yahoocom", "yahoosearch", "yahooads"],
    "DuckDuckGo": ["ddg", "duckduckgocom"],
    "Brave": ["bravesearch"],
    "Ecosia": ["ecosiaorg"],
    "ChatGPT": ["openai", "chatgptcom", "chatopenaicom"],
    "Perplexity": ["perplexityai"],
    "Gemini": ["googlegemini", "bard"],
    "Copilot": ["microsoftcopilot", "bingchat", "bingcopilot"],
    // Social
    "Facebook": ["fb", "meta", "facebookcom", "mfacebookcom", "lfacebookcom", "facebookads", "metaads", "fbads", "facebookpage", "facebookmarketplace", "fbmarketplace", "fbme"],
    "Instagram": ["ig", "insta", "instagramcom", "instagramads", "igads", "instagramstory", "instagrambio", "linkinbio"],
    "TikTok": ["tiktokcom", "tiktokads"],
    "YouTube": ["youtubecom", "youtu", "youtubeads"],
    "X": ["twitter", "twittercom", "xcom"],
    "LinkedIn": ["linkedincom", "linkedinads", "lnkd"],
    "Pinterest": ["pinterestcom", "pinterestads"],
    "Reddit": ["redditcom", "redditads"],
    "Snapchat": ["snapchatads", "snapchatcom"],
    "WhatsApp": ["whatsappcom", "wame"],
    "Threads": ["threadsnet"],
    "Messenger": ["facebookmessenger", "fbmessenger", "mme"],
    "Telegram": ["telegramorg", "tme"],
    "Discord": ["discordcom"],
    "Tumblr": ["tumblrcom"],
    "Quora": ["quoracom"],
    // Direct and offline
    "Email": ["emailcampaign", "emailmarketing", "emailblast", "newsletter", "mailchimp", "constantcontact", "klaviyo"],
    "Text Message": ["sms", "text", "textmessage", "textblast", "mms"],
    "QR Code": ["qr", "qrcode", "qrcodes"],
    "Flyer": ["flyers", "leaflet", "handbill", "doorhanger"],
    "Direct Mail": ["postcard", "postcards", "mailer", "directmailer", "eddm", "valpak", "mailers"],
    "Business Card": ["businesscards", "bizcard"],
    "Billboard": ["billboards", "signage"],
    "Vehicle Wrap": ["wrap", "vehiclewrap", "truckwrap"],
    "Radio": ["radioad", "radioads", "fmradio", "amradio"],
    "TV": ["television", "tvad", "tvads"],
    "Newspaper": ["newspaperad", "printad", "magazine"],
    "Sponsorship": ["sponsor", "sponsored", "communityevent"],
    "Walk-in": ["walkin", "walkby", "driveby", "walkup"],
    "Phone Call": ["call", "phone", "calltracking", "calltrack"],
    // Referrals and partners
    "Referral": ["referred", "friend", "friends", "family", "wordofmouth", "wom", "customerreferral", "referralprogram", "ref"],
    "Insurance Referral": ["insurance", "insurer", "insurancecompany", "insuranceagent", "adjuster", "drp", "directrepair", "directrepairprogram"],
    "Dealership Referral": ["dealer", "dealership", "dealerreferral", "cardealer"],
    "Towing Referral": ["tow", "towing", "towcompany", "towreferral"],
        // The shop's own properties
    "Website": ["website", "ourwebsite", "homepage"],
    "Blog": ["blogpost", "article"],
    "Review Site": ["reviews", "reviewsite"],
};

/** Normalised alias -> canonical display name. Built from SOURCE_ALIASES (plus each canonical name itself). */
const DEFAULT_SOURCES: Record<string, string> = (() => {
    const map: Record<string, string> = {};
    for (const [name, aliases] of Object.entries(SOURCE_ALIASES)) {
        map[normalise(name)] = name;
        for (const alias of aliases) map[normalise(alias)] = name;
    }
    return map;
})();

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
