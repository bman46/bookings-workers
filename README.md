# Microsoft Bookings Widget

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/bman46/bookings-workers.git)

This project provides a custom frontend and backend integration for Microsoft 365 Bookings. It enables a modern, user-friendly booking experience while leveraging Microsoft Bookings as the backend. The backend is OpenAPI-compliant, making it easy to integrate with the frontend and other systems. The frontend is built as a widget using LitElement web components, and the backend exposes endpoints for business info, services, staff availability, and appointment creation.

## Get started

1. Sign up for [Cloudflare Workers](https://workers.dev). The free tier is more than enough for most use cases.
2. Create an [Azure EntraID app](#Azure-EntraID-Configuration).
3. Continue to either the [Development](#Development) or [Deployment](#Deployment) instructions.

## Development

1. Clone this project and install dependencies with `npm install`
2. Set the needed env vars in a file named `.dev.vars`
```
TENANT_ID=[Directory (tenant) ID]
CLIENT_ID=[Application (client) ID]
CLIENT_SECRET=[Client secret value]
SOURCE_MAP={"myalias":"My Source Name"}   # optional, see Marketing sources
```
3. Update [index.html](dist/index.html) with information about your booking page.
4. Run `wrangler dev` to start a local instance of the API.
5. Open `http://localhost:8787/docs` in your browser to see the Swagger interface where you can try the endpoints.
6. Changes made in the `src/` folder will automatically trigger the server to reload, you only need to refresh the Swagger interface.

## Deployment

1. Sign up for [Cloudflare Workers](https://workers.dev). The free tier is more than enough for most use cases.
2. Deploy to CloudFlare: [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/bman46/bookings-workers.git)
3. On the deploy screen, under `Advanced settings > Build variables` add the following variables. Click the encrypt button for `CLIENT_SECRET`:
```
TENANT_ID=[Directory (tenant) ID]
CLIENT_ID=[Application (client) ID]
CLIENT_SECRET=[Client secret value]
ALLOWED_ORIGINS=[Domain/subdomain that can use this widget],[another (optional) domain/subdomain that can use this widget]
SOURCE_MAP=[Optional: JSON of extra marketing source names, see Marketing sources]
TURNSTILE_SECRET_KEY=[Optional: Turnstile secret, see Spam protection]
```

> [!TIP]
> If you already deployed the app, you can add this using the [Cloudflare Dashboard](https://developers.cloudflare.com/workers/configuration/environment-variables/#add-environment-variables-via-the-dashboard).

4. Embed the widget into your website. Example:
```html
<!DOCTYPE html>
<head>
  <script type="module" src="(your worker domain)/index.js"></script>
</head>
<body>
  <booking-card api-url="(your worker domain)" bookings-id="MyBookingsPage@Contoso.com" service-displayName="My Service" icon="🔧" source="(optional, see Marketing sources)"></booking-card>
</body>
```

For correct display on phones, the page also needs `<meta name="viewport" content="width=device-width, initial-scale=1">`.

## Spam protection (Cloudflare Turnstile)

Booking creates real appointments, so the widget can require a [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) check. It is off until you configure it, so existing deployments keep working.

1. In the Cloudflare dashboard, create a Turnstile widget for your site's domain. Note the **site key** and **secret key**.
2. Give the worker the secret: add `TURNSTILE_SECRET_KEY` as an encrypted variable (or `wrangler secret put TURNSTILE_SECRET_KEY`; in local development put it in `.dev.vars`).
3. Give the widget the site key: `<booking-card ... turnstile-site-key="0x4AAAA...">`.

How it works: the widget runs Turnstile in "interaction-only" mode (usually invisible) and sends the single-use token with the booking. The worker verifies it with Cloudflare **before** calling Microsoft Graph and answers `403` if it fails. A new token is fetched for every attempt.

> [!IMPORTANT]
> Setting `TURNSTILE_SECRET_KEY` makes the worker **reject bookings without a valid token**, so set `turnstile-site-key` on every embedded widget at the same time. Without the secret, no check is made. For local testing, Cloudflare's test keys work: site key `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`.

## AI agents (WebMCP)

In browsers that support [WebMCP](https://developer.chrome.com/docs/ai/webmcp) (Chrome's `document.modelContext`; the older `navigator.modelContext` shape is also handled), the widget offers these tools to the user's AI agent. Other browsers ignore it. Add `disable-webmcp` to `<booking-card>` to turn it off.

| Tool | Does |
| --- | --- |
| `get_business_info` | Name, time zone, opening hours and the service being booked. Read-only. |
| `list_services` | The business's services; the one this widget books is marked `bookableHere`. Read-only. |
| `get_availability` | Open times per date (up to 14 days per call). Read-only. |
| `fill_booking_form` | Opens the form with an open time selected and the customer's details filled in. **Does not book.** Anything the customer already typed is kept. |

There is deliberately no tool that creates an appointment. The customer reviews the pre-filled form and presses **Confirm booking** themselves, so the Turnstile check and all server-side checks always apply, and an agent (or injected page text) cannot book on its own.

## Marketing sources

The widget can record where a customer came from (Google Business, Apple Maps, Facebook, ...) and pass it downstream, e.g. to [Shop Billing](https://github.com/bman46/Shop-Billing), which turns it into a suggested marketing source on the case.

### How the source is picked up

In priority order, the first one found wins:

1. The `source` attribute: `<booking-card ... source="Apple Maps">`. Use this for iframes, or when the page URL can't carry a parameter.
2. `?source=` in the URL of the page that hosts the widget.
3. `?utm_source=` in that URL (standard campaign links).

A value found in the URL is remembered for the browser session (`sessionStorage`), so it still applies if the visitor browses other pages before booking. The widget reads the host page's URL: if your site redirects and drops query strings, or the widget is inside an iframe, use the `source` attribute instead.

Example campaign links:

```
https://yoursite.com/book?source=apple-maps
https://yoursite.com/book?source=facebook
https://yoursite.com/book?utm_source=google&utm_medium=cpc
```

### How it is recorded

The widget only sends a raw hint. The **worker** maps it to one canonical name and writes it as the last line of the appointment's `customerNotes`, which is the contract Shop Billing reads:

```
Please call before 9am.
[source: Apple Maps]
```

- **Matching** ignores case, spaces and punctuation: `Apple Maps`, `apple-maps`, `APPLE_MAPS` and `applemaps` are the same.
- **Unknown values are dropped.** The booking still succeeds, just without a marker (Shop Billing then uses its default source name). This keeps reports grouped by a fixed list of names instead of whatever ends up in a URL. Add your own names with `SOURCE_MAP` (below).
- **Name format** (Shop Billing's rule): 1 to 60 characters of letters, digits, spaces and `& . , ' / + _ -`. Reports group by the exact text, so keep spelling stable.
- **`serviceNotes` never carries the marker.** Shop Billing documents that field as one that can be emailed to the customer.
- **Spoofing:** any `[source: ...]` a customer types into their own notes is removed from both note fields, because Shop Billing uses the first marker it finds.
- Appointments made before this feature have no marker and keep working.

### Character limits

- `customerNotes` is capped at **1000 characters** (`CUSTOMER_NOTES_LIMIT` in `src/worker/utils/marketingSource.ts`). This is our own conservative budget: Microsoft's Graph documentation for `bookingAppointment` states no maximum, so it is unverified. If you find a lower real limit, change that constant (and `NOTES_MAX_LENGTH` in `src/widget/components/booking-form.ts`, which must stay in step).
- The marker is at most 70 characters (`[source: ` + 60 + `]`), so the customer's own notes are limited to **929**. The form enforces it with a counter, and the worker truncates as a safeguard.
- If space is short, the customer's text is shortened, never the marker.
- Graph returns `customerNotes` only when an appointment is read by its ID, and accepts it only when creating an appointment with a new customer, which is what this widget does.

### Built-in sources

Anything in the right column maps to the name on the left (the name itself always matches too). The code is the source of truth: `SOURCE_ALIASES` in `src/worker/utils/marketingSource.ts`.

| Recorded as | Also accepts |
| --- | --- |
| Google Business | `gbp`, `gmb`, `googlebusinessprofile`, `googlemybusiness`, `googlemaps`, `googlemap`, `googlelocal`, `googleprofile`, `googlelisting`, `googlesearchmaps` |
| Apple Maps | `applemap`, `applebusinessconnect`, `applebusiness`, `applelocal`, `applemapsconnect` |
| Bing Places | `bingmaps`, `bingplaces`, `bingmap`, `bingbusiness`, `microsoftmaps` |
| Waze | `wazeads`, `wazemaps` |
| Yelp | `yelpcom`, `yelpads`, `yelpreviews` |
| Nextdoor | `nextdoorcom`, `nextdoorads` |
| Yellow Pages | `yp`, `ypcom`, `yellowpagescom`, `yellowbook` |
| Better Business Bureau | `bbb`, `bbborg` |
| Angi | `angieslist`, `angieslistcom`, `angicom`, `homeadvisor` |
| Thumbtack | `thumbtackcom` |
| Mapquest | `mapquestcom` |
| Foursquare | `foursquarecom` |
| Manta | `mantacom` |
| Superpages | `superpagescom` |
| Citysearch | `citysearchcom` |
| Alignable | `alignablecom` |
| RepairPal | `repairpalcom` |
| Carfax | `carfaxcom` |
| Cars.com | `carscom` |
| CarGurus | `cargurusco`, `cargurus`, `cargurusreviews` |
| AutoTrader | `autotradercom`, `autotrader` |
| Edmunds | `edmundscom` |
| KBB | `kelleybluebook`, `kbbcom` |
| AAA | `aaacom`, `triplea` |
| Google | `googlecom`, `googlesearch`, `googleorganic`, `organicgoogle`, `google_organic` |
| Google Ads | `adwords`, `googleadwords`, `googlepaid`, `googlecpc`, `googledisplay`, `googlelsa`, `localservicesads`, `googlelocalservices` |
| Bing | `bingcom`, `bingsearch`, `bingads`, `microsoftads`, `microsoftadvertising`, `msn` |
| Yahoo | `yahoocom`, `yahoosearch`, `yahooads` |
| DuckDuckGo | `ddg`, `duckduckgocom` |
| Brave | `bravesearch` |
| Ecosia | `ecosiaorg` |
| ChatGPT | `openai`, `chatgptcom`, `chatopenaicom` |
| Perplexity | `perplexityai` |
| Gemini | `googlegemini`, `bard` |
| Copilot | `microsoftcopilot`, `bingchat`, `bingcopilot` |
| Facebook | `fb`, `meta`, `facebookcom`, `mfacebookcom`, `lfacebookcom`, `facebookads`, `metaads`, `fbads`, `facebookpage`, `facebookmarketplace`, `fbmarketplace`, `fbme` |
| Instagram | `ig`, `insta`, `instagramcom`, `instagramads`, `igads`, `instagramstory`, `instagrambio`, `linkinbio` |
| TikTok | `tiktokcom`, `tiktokads` |
| YouTube | `youtubecom`, `youtu`, `youtubeads` |
| X | `twitter`, `twittercom`, `xcom` |
| LinkedIn | `linkedincom`, `linkedinads`, `lnkd` |
| Pinterest | `pinterestcom`, `pinterestads` |
| Reddit | `redditcom`, `redditads` |
| Snapchat | `snapchatads`, `snapchatcom` |
| WhatsApp | `whatsappcom`, `wame` |
| Threads | `threadsnet` |
| Messenger | `facebookmessenger`, `fbmessenger`, `mme` |
| Telegram | `telegramorg`, `tme` |
| Discord | `discordcom` |
| Tumblr | `tumblrcom` |
| Quora | `quoracom` |
| Email | `emailcampaign`, `emailmarketing`, `emailblast`, `newsletter`, `mailchimp`, `constantcontact`, `klaviyo` |
| Text Message | `sms`, `text`, `textmessage`, `textblast`, `mms` |
| QR Code | `qr`, `qrcode`, `qrcodes` |
| Flyer | `flyers`, `leaflet`, `handbill`, `doorhanger` |
| Direct Mail | `postcard`, `postcards`, `mailer`, `directmailer`, `eddm`, `valpak`, `mailers` |
| Business Card | `businesscards`, `bizcard` |
| Billboard | `billboards`, `signage` |
| Vehicle Wrap | `wrap`, `vehiclewrap`, `truckwrap` |
| Radio | `radioad`, `radioads`, `fmradio`, `amradio` |
| TV | `television`, `tvad`, `tvads` |
| Newspaper | `newspaperad`, `printad`, `magazine` |
| Sponsorship | `sponsor`, `sponsored`, `communityevent` |
| Walk-in | `walkin`, `walkby`, `driveby`, `walkup` |
| Phone Call | `call`, `phone`, `calltracking`, `calltrack` |
| Referral | `referred`, `friend`, `friends`, `family`, `wordofmouth`, `wom`, `customerreferral`, `referralprogram`, `ref` |
| Insurance Referral | `insurance`, `insurer`, `insurancecompany`, `insuranceagent`, `adjuster`, `drp`, `directrepair`, `directrepairprogram` |
| Dealership Referral | `dealer`, `dealership`, `dealerreferral`, `cardealer` |
| Towing Referral | `tow`, `towing`, `towcompany`, `towreferral` |
| Website | `website`, `ourwebsite`, `homepage` |
| Blog | `blogpost`, `article` |
| Review Site | `reviews`, `reviewsite` |

Deliberately not mapped because they are ambiguous: `maps`, `apple`, `social`, `web`, `mail`, `card`, `direct`, `organic`. "Repeat customer" is left out too: Shop Billing assigns that source itself, with its own spelling.

### Adding or changing sources: `SOURCE_MAP`

Set the optional `SOURCE_MAP` variable to a JSON object of alias to display name. Entries here win over the built-ins, so you can also re-point an existing alias. Names must follow the format rule above, otherwise that entry is ignored.

```
SOURCE_MAP={"summerpromo":"Summer Promo","flyer":"Neighborhood Flyer","maps":"Apple Maps"}
```

Set it in `.dev.vars` for local development, or as an environment variable in the Cloudflare dashboard / build variables for deployment (it is not a secret).

### Where the source is visible

`customerNotes` is **not shown in the Microsoft Bookings web app**. What Bookings displays on an appointment is `serviceNotes` (the staff notes, e.g. `Customer note: testing`). Per Microsoft's docs, `customerNotes` is returned only when an appointment is read by its ID through Graph, which is exactly how Shop Billing reads the marker. So after a booking you can see the source in:

- **Shop Billing**: the suggestion card on the case page.
- **Graph** (e.g. Graph Explorer): `GET /solutions/bookingBusinesses/{bookingsId}/appointments/{appointmentId}` and look at `customerNotes`.
- **The browser's network tab**: the widget's POST body contains the raw hint as `source` (e.g. `"gmb"`). That is the hint before mapping; the worker turns it into the canonical name (`Google Business`) and writes `[source: Google Business]` into `customerNotes`.
- **Worker logs** (Cloudflare dashboard, or `wrangler dev`): each booking logs the resolved source name and the exact `customerNotes` sent to Graph.

### Testing it

1. Open the page with `?source=apple-maps` and make a booking.
2. Check the appointment through one of the places above (Graph by ID, or the worker log) for `[source: Apple Maps]` at the end of `customerNotes`.
3. Optionally book once with a ~1000 character note to confirm Graph keeps the whole note and the marker.

## Theming

Override these CSS custom properties on `booking-card` to match your site: `--booking-primary`, `--booking-primary-hover`, `--booking-text`, `--booking-muted`, `--booking-border`, `--booking-surface`, `--booking-radius`.

## Azure EntraID Configuration

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com/) as at least an [Application Developer](https://learn.microsoft.com/en-us/entra/identity/role-based-access-control/permissions-reference#application-developer).

2. If you have access to multiple tenants, use the Settings icon  in the top menu to switch to the tenant in which you want to register the application.

3. Browse to `Entra ID > App registrations` and select `New registration`.

4. Enter a meaningful name for the app, for example `booking-widget`.

5. Select `Accounts in this organizational directory only (John McShane Auto Body only - Single tenant)` for `Supported account types`

6. Click `Register`

7. On the app `Overview` screen, note the `Application (client) ID` and `Directory (tenant) ID`. These will be used later.

8. Navigate to `Certificates & secrets > Client secrets` and click `new client secret`. Name it accordingly, click `Add`. Note the value for use later. We will refer to this as the `Client secret value` in future steps

9. Navigate to `API Permissions > Add a permission > Microsoft Graph > Application Permissions`. Assign the following GraphAPI permissions:
```
Bookings.Read.All
BookingsAppointment.ReadWrite.All
```

10. Click `Add Permissions` to set the permissions. Then, click `Grant Admin Consent for [COMPANY]` button to grant the app access to these API endpoints.

9. Return to either the [Development](#Development) or [Deployment](#Deployment) instructions.

## Pictures
### Time selection
<img src="docs/images/times.png" alt="Time selection screen" width="300" />

### Customer Information
<img src="docs/images/information.png" alt="Customer information" width="300" />

### Confirmation Screen
<img src="docs/images/confirmation.png" alt="Booking confirmation" width="300" />

## UI tests

`test/ui` drives the built widget in a real browser against a small mock of the API (no Microsoft credentials needed). It needs [Playwright](https://playwright.dev) with Chromium installed.

```bash
NODE_ENV=development npx rollup -c
cp test/ui/page.html dist/test.html
node test/ui/mock-server.mjs 8799 &
node test/ui/states.mjs      # behaviour checks at 320/375/768/1280px, iPhone 13 and Pixel 7 emulation
node test/ui/shots.mjs shots # screenshots of every step at several widths
```

The widget can be themed from the host page with CSS variables on `booking-card`, e.g. `--booking-primary`, `--booking-primary-hover`, `--booking-radius`.
