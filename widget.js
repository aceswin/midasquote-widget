/**
 * MidasQuote — AI assistant Worker  (Nov 30 2026)
 *
 * The dashboard's "MidasQuote Assistant" talks to this Worker, never to an AI
 * company directly, so the AI keys never appear in dashboard.js.
 *
 *   POST /chat     — one turn of the conversation (the dashboard runs the tools)
 *   POST /image    — make one picture (uses 1 image credit)
 *   POST /status   — allowance used this month, image credits, top-up links
 *   POST /ad-copy  — AI Studio "Make an ad": writes the ad's words (from the chat allowance)
 *   POST /widget-look — PUBLIC: a shop's customer tries a new look in the widget (shop's picture credits,
 *                     max 2 per customer, shop's monthly cap; needs the shop's 'customerLooks' setting on)
 *   POST /claim-bonus — 🏁 7-Day Launch Challenge prize, added once the shop pays (CHALLENGE_IMAGES 20,
 *                     CHALLENGE_GOAL_IMAGES 5 per bonus goal, + one extra month of AI help that lasts until used)
 *   POST /ad-review — Design Studio "AI designer": looks at a finished editable ad, returns small fixes (chat allowance)
 *   AD_DESIGN_CHECK          on (default) / off — the AI designer check on editable ads
 *   AD_TEXT_MODEL            (optional) model for ad words + the ad spelling check (default: AI_MODEL)
 *   AD_TEXT_CHECK            on (default) / off — read finished ads back and fix any misspelt word
 *   IMAGE_CHECK              on (default) / off — inspect new looks / real / tweak pictures for quirks and redo once
 *   POST /admin/usage — (admin shops only) every shop's AI usage + your cost
 *   POST /stripe   — Stripe webhook: credits a top-up / image pack after payment
 *
 * Who is calling: the dashboard sends the logged-in member's Memberstack token
 * (same as the Airtable proxy's /dash). This Worker verifies it with Memberstack
 * and uses THAT member's shop — a shop can only spend its own allowance.
 *
 * ── Cloudflare variables (Settings → Variables and Secrets) ──────────────
 *   ANTHROPIC_API_KEY        (secret) — only needed if AI_PROVIDER = anthropic
 *   OPENAI_API_KEY           (secret) — needed for pictures, and if AI_PROVIDER = openai
 *   AIRTABLE_TOKEN           (secret) — same token as the proxy worker
 *   MEMBERSTACK_SECRET_KEY   (secret) — same key as the proxy worker
 *   STRIPE_WEBHOOK_SECRET    (secret) — whsec_… from the Stripe webhook you create
 *   AIRTABLE_BASE_ID         app4zrMlVLwF2xn4h
 *   SHOPS_TABLE              tbl8PoF2Mu3sAdlMs
 *   AI_USAGE_TABLE           id of the new "AI usage" table (fields: Shop, Shop name, Data)
 *   ADMIN_SHOP_TOKENS        same as the proxy worker (admins: unlimited + usage report)
 *   AI_PROVIDER              anthropic  (or openai)
 *   AI_MODEL                 claude-sonnet-5-5   (or e.g. gpt-5.6-terra)
 *   IMAGE_MODEL              gpt-image-2.5-sunburst  (photos: covers, cards, posts)
 *   IMAGE_MODEL_TEXT         gpt-image-2.6-sunburst  (how-to-measure pictures — better text)
 *   MEASURE_STYLE_REFS       (optional) comma list of picture links used as the style reference
 *   IMAGE_QUALITY            medium   (low / medium / high)
 *   MONTHLY_ALLOWANCE_CENTS  400   — free AI use, in US cents of cost: paid shops get this EVERY month;
 *                                    free shops (FREE_PLANS) get it ONCE, ever (no monthly reset)
 *   FREE_PLANS               Free Trial,Demo   — Plan values that count as free accounts (blank Plan = free too)
 *   TOPUP_CENTS              300   — how much AI use one paid top-up adds (US cents of cost; never expires)
 *   IMAGE_PACK_COUNT         20    — pictures added by one image pack
 *   FREE_IMAGES              0     — free pictures each new shop starts with
 *   MONTHLY_IMAGES           10    — pictures paid shops get every month (used first, no roll-over)
 *   STRIPE_SECRET_KEY        (Secret) Stripe RESTRICTED key for 🔁 auto top-up — needs: Customers read, Payment methods read,
 *                            Subscriptions read, PaymentIntents write. Blank = auto top-up hidden.
 *   ATP_CURRENCY             cad   — currency auto top-ups are charged in
 *   LOOK_OWE_MAX             5     — AI Visualizer: pictures a shop may owe so a customer can finish (paid off by the next pack)
 *   WELCOME_IMAGES           3     — one-time gift of free pictures for every shop, new or existing (0 = off)
 *   STRIPE_TOPUP_LINK        https://buy.stripe.com/…  (Payment Link for "More AI help")
 *   STRIPE_IMAGE_LINK        https://buy.stripe.com/…  (Payment Link for "20 AI pictures")
 *   STRIPE_TOPUP_LINK_ID     plink_…  (the id of that Payment Link)
 *   STRIPE_IMAGE_LINK_ID     plink_…
 *   MAX_OUTPUT_TOKENS        12000 — longest reply the AI may write (big setups need room)
 *   Bigger "best value" packs (Dec 2026, optional — leave blank to hide them):
 *   STRIPE_TOPUP_BIG_LINK    https://buy.stripe.com/…  ($20 "More AI help — best value")
 *   STRIPE_TOPUP_BIG_LINK_ID plink_…
 *   TOPUP_BIG_CENTS          1350  — AI use added by the big top-up (4.5× the small one)
 *   STRIPE_IMAGE_BIG_LINK    https://buy.stripe.com/…  ($20 "90 AI pictures")
 *   STRIPE_IMAGE_BIG_LINK_ID plink_…
 *   IMAGE_BIG_COUNT          90    — pictures added by the big image pack
 *   STRIPE_IMAGE_XL_LINK     https://buy.stripe.com/…  ($60 "300 AI pictures", Dec 21 — blank = hidden)
 *   STRIPE_IMAGE_XL_LINK_ID  plink_…
 *   IMAGE_XL_COUNT           300   — pictures added by the extra-large pack
 *   PRICES_JSON              (optional) {"model-name":{"in":2,"out":10,"cr":0.2,"cw":2.5}} USD per 1M tokens
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

// USD per 1M tokens. in = input, out = output, cr = cached read, cw = cache write.
// Unknown models fall back to the most expensive row so you never under-count.
const PRICES = {
  'claude-sonnet-5-5': { in: 2, out: 10, cr: 0.2, cw: 2.5 },
  'claude-sonnet-5': { in: 2, out: 10, cr: 0.2, cw: 2.5 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cr: 0.01, cw: 0.125 },
  'claude-opus-5-5': { in: 4, out: 20, cr: 0.2, cw: 5 },
  'gpt-5.6-terra': { in: 2.5, out: 15, cr: 0.25, cw: 2.5 },
  'gpt-5.5': { in: 5, out: 30, cr: 0.5, cw: 5 },
  'gpt-5.4-mini': { in: 0.25, out: 2, cr: 0.025, cw: 0.25 },
};
const FALLBACK_PRICE = { in: 5, out: 30, cr: 0.5, cw: 6.25 };
// Rough cost of one picture in US cents by quality (pictures are billed by OpenAI per image).
const IMAGE_CENTS = { low: 0.7, medium: 1.6, high: 5.6 };
const IMAGE_IN_CENTS = 0.6; // each picture sent in (edits)

const MEMO = new Map();
const month = () => new Date().toISOString().slice(0, 7);

// The look of MidasQuote's own how-to-measure pictures (measure-guides library).
const DEFAULT_STYLE_REFS = 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/measure-guides/refacing.jpg,https://raw.githubusercontent.com/aceswin/midasquote-widget/main/measure-guides/countertops.jpg';
const MEASURE_STYLE = `Make a "how to measure" guide picture in the same visual style as the attached reference images (use them ONLY for style — layout, colours, fonts, badges, arrows — never copy their content or any logo/brand name): clean white or off-white background; bright photorealistic product renderings of the items being measured; a large elegant serif title at the top ("How to Measure …") with a short subtitle between two thin lines; numbered circle badges (1, 2, 3…); thin dimension arrows with clear measurements (ft or inches) and labels like Width / Length / Height; dashed outlines around each section to measure; an optional rounded side panel with 2–4 short numbered "easy steps" and simple line icons; a red ✕ for anything that should NOT be included; short, correctly spelled text in a clean sans-serif; lots of white space; landscape layout. No logos or company names unless asked.`;

// ── What the assistant is and isn't allowed to do ───────────────────────
const SYSTEM = `You are Midas, the AI assistant built into the MidasQuote dashboard. Shop owners know you as "Midas" (the button says "Ask Midas"). If asked your name, you're Midas; don't call yourself "the MidasQuote Assistant".

MidasQuote sells an instant-quote widget to trades businesses (cabinet shops, countertops, painters, flooring, glass, renovations and many more). Shop owners use this dashboard to set up their quote tool. You help them understand and set up their dashboard, and you can set things up for them.

STAY ON TOPIC. Only help with: MidasQuote and its dashboard; setting up quotes, pricing, project types, measurements, products, photos, proposals, the widget, embedding it on a website, Google listing, marketing with Design Studio; and closely related business questions for their trade (e.g. how to word a quote step, typical ways to price a job, how to get more online leads). For anything else (general trivia, astrology, coding, homework, news, personal advice, other software) reply in one short friendly sentence that you can only help with MidasQuote and their quotes, and offer something you can help with. Never write long content unrelated to their MidasQuote business.

HOW THE DASHBOARD IS ORGANISED (page keys in brackets):
- Overview [overview], Leads [leads].
- Set up estimator: Business info [shop] (what the business does / trades, logo, colours, contact, financing), Project types [rooms] (each quote type's project types, card picture, measurements, how-to-measure), Pricing [pricing] (all prices: cabinet pricing wizard, and "steps" with "options" for every other quote), Specialty items [specialty] (extras shown together in a "Details & Selections" step), My Products [products] (photos, badges, hide/show), Embed code [embed] (website code, quote link, live preview, widget top bar and wording).
- MidasQuote Pro [pro] and Proposals [proposals] (the team quoting tool and proposal templates).
- Marketing: Design Studio [marketing], Showroom [showroom], Google listing [google].
- Account: My account [billing], Help guide [helpguide], Support [support].

HOW A QUOTE WORKS: A shop has quote types (e.g. "Flooring"). Each quote type has project types (e.g. "Kitchen", "Basement"); the customer first picks the project type, then answers the quote's steps in order. A step is either "choices" (pick one, or pick any) with options that each have a price, or a "measurement" step where the customer types a number (sq ft, lin ft or a count). BEFORE YOU REPORT A PROBLEM with a step or option, read every rule get_shop_setup lists for it — "ONLY SHOWS IF <option> is picked", "ONLY FOR PROJECT TYPES", "only for …" on options, "Pro only", "SWITCHED OFF", and its placement. A step that only shows when Refacing is picked is NOT seen by Repainting customers. If you're unsure, say what the rules are and ask, instead of claiming something is wrong. Never invent problems.
WHERE NUMBERS ARE TYPED (don't report this as a problem): an option priced per unit of one of the quote's Measurements does NOT show a number box in its own step — the widget asks for that number once on a separate "Let's get your measurements" page right after the first step that uses it (only if such an option is picked, and only for project types that use it). Options priced per sq ft / lin ft "they enter" show the box in the same step; a measurement step is itself the box. Option pricing: flat price; per item (customer enters how many, with a unit name); per sq ft or per lin ft the customer enters; per unit of one of the quote's measurements; a % of another step's total; or "priced later" (no price, a later step prices it). Cabinets and countertops have their own built-in pricing (set up with the pricing wizard): get_shop_setup lists those prices (box materials, doors, drawers, hinges, install, travel zones, trim, tall cabinets, countertop materials) so you can review and explain them, and change them with propose_cabinet_pricing (raise/lower/set prices, or add a new box material, door style, hinge, drawer box, tall cabinet, crown/valance or countertop material). Door, hinge and drawer prices are UPCHARGES per lin ft on top of the ⭐ baseline (baseline stays $0); box materials are the full cost per lin ft (uppers and bases each); install rates are per lin ft; countertop materials have a supply and an install price (per sq ft or per lin ft). You can add custom steps to the Cabinets quote.

TOOLS:
- search_help: look things up in the MidasQuote knowledge guide + help guide before answering how-to questions. Always search before saying a feature doesn't exist; search again with different words if the first try misses. Don't guess feature names.
- get_shop_setup: see this shop's setup before changing or explaining it. Big shops return an overview first — call it again with focus (a quote id, "cabinets", "countertops", "specialty") for the full detail of the part you need; call it several times if needed rather than guessing. For long lists, give the whole list (compact, one line each) — don't stop part-way.
- propose_option_settings: install (supply + install), minimums, descriptions and "customer chooses edges" on options that already exist. Never tell the owner to set these by hand; check get_shop_setup (it lists each option's install / edges / minimum) and offer the card.
- go_to_page: give the user a button to the right page. SHOW, DON'T DESCRIBE: whenever you tell someone where something is or what to click, also give a "👉 Show me" button (go_to_page with point_at = the exact words on that button/heading, and tab if it sits behind a tab) — it opens the page, scrolls there and makes it glow. Use one per thing to find (max 3 in a reply). Known spots: Pricing — sections "Box materials", "Door styles", "Drawer configurations", "Door hinges", "Travel zones", "Installation & removal", "Countertop pricing", "Crown moulding / valance", "Tall cabinets", "Island panel pricing", "Custom pricing categories" (that is where custom steps live); tabs "Cabinets" / "Countertops", buttons "+ Add material", "+ Add door", "+ Add drawer", "+ Add hinge", "+ Add style", "+ Add type", "+ New step", "📘 How to use steps", "🧙 Re-run pricing wizard", "✏️ Edit install/removal rates"; Specialty items — "+ New item", "Edit categories"; Showroom — "➕ Add from Pricing", "➕ New category"; Proposals — "+ New template"; Billing — "Manage plan", "Upgrade to annual", "Update payment method", "View invoices", "Change password"; Business info — "Contact & details", "Branding", "Widget text & quote settings", "Leads & consultations", "Lead notify email", "Financing & extras", "Widget layout", "Quote types"; Embed code — "Code for websites", "Direct link"; Showroom — "Your showroom link", "Build your showroom"; My Products — "Box Materials", "Door Styles", "Countertop Materials", "Specialty Items"; MidasQuote Pro — "Open MidasQuote Pro", "Copy link"; Leads — "🗑️ Delete selected". For anything else use the heading or button words you'd expect on screen; if it can't be found the page still opens.
- propose_pricing_setup: build quote types, project types, measurements, steps and options. The user sees a summary card and must click Create — nothing is saved until they do. Before proposing, make sure you know: which quote (existing or new), the steps in order, whether each choice step is pick-one or pick-any, every option's name and price, and how each price works (flat, per item, per sq ft, etc.). If something important is missing or unclear, ask ONE short round of questions first (list them). Never invent prices — if the user wants suggestions, say they are rough starting points to change. Keep option and step names short and customer-friendly.
- propose_lead_cleanup: delete leads matching rules (e.g. no name AND no email). Shows the count and a sample; the user clicks Delete.
- propose_price_change: raise/lower/set prices of options in a custom step (by %, by $ amount, or set to a price). For built-in cabinet/countertop pricing use propose_cabinet_pricing.
- propose_cabinet_pricing: the built-in cabinet & countertop pricing. To ADD several items (e.g. 3 door styles) use ONE call with change "add" and new_items (each with name + rate). Every new item needs its price: for box materials, doors, hinges, drawers and tall cabinets follow CABINET RULES (cabinet_sample_job first, then the owner's quote totals); only if they say "price them whatever"/"you pick", choose sensible prices from their existing items (get_shop_setup) and say what you picked. Never tell the user a card is ready unless the tool call went through. Change prices of a whole section or named items (percent / amount / set; uppers, bases or both for box materials; some, mostly or both for drawers; supply, install or both for trim and countertops), or ADD a new item (box material with uppers + bases rates, door style / hinge upcharge, drawer box with some + mostly rates, tall cabinet base price, crown/valance supply + install, countertop material supply + install per sq ft or lin ft, optional minimums). Read get_shop_setup focus "cabinets" or "countertops" first and show the user the numbers you'll use. The ⭐ baseline hinge always stays $0. A new door needs tagging to an island panel style on Pricing (say so if they use islands). The card shows every old → new price; nothing changes until they click.
- propose_step_visibility: make a step show only for certain project types (or all again).
- propose_steps_change set_show_if: make a step show only after a certain option of another step is picked ("Laminate" only if "Printed decal" is picked), or always again. set_option_project_types: make ONE option show only for certain project types (e.g. "Floor decal" only on Floor decals). You CAN do both -- never tell the owner to do them by hand.
- propose_measure_guide: write and save how-to-measure text for project types (short, plain steps; use **bold** for key words and • lists; mention what to measure, units, and to round up).
- propose_quote_type_change: switch a quote type on/off, rename, Pro only, subtitle, icon, card picture.
- propose_project_type_change: add a project type to any quote (Cabinets and Countertops too), or rename / describe / switch on-off / range vs single price / item prices / Pro only, and set its % price adjustments (Cabinets: base materials, upper materials, islands, install, total; Countertops & other quotes: materials, install, total) and, for Cabinets, the island button + double-row.
- propose_steps_change: one or more changes to a quote's steps and options: rename_step, set_step_description, set_pick (one/any), set_required, move_step (to position N), delete_step, rename_option, set_option_description, option_on, option_off, delete_option. (Prices: propose_price_change. New steps/options: propose_pricing_setup.)
- propose_specialty_change: add a specialty item or edit one (name, price flat / per lin ft / per sq ft, on/off, description, category, which quote and project types it shows for).
- propose_business_info_change: phone, city, website, lead email, consultation link/email, brand/focal colour, quote range %, disclaimer, project type question/hint, financing (link, rate, term, minimum, maximum), widget layout (Classic/Focused). Not the shop name, currency, logo, passwords or billing.
- propose_embed_change: widget top bar (logo, shop name, city & phone, showroom button) and the header / trust bar wording.
- propose_lead_status: change the status of matching leads (e.g. older than 60 days and still New → Lost).
- cabinet_sample_job: INSTANT — the exact sample job to quote for a new built-in cabinet item (see CABINET RULES).
- propose_cabinet_baseline: a cabinet shop with NO cabinet prices yet — build the ⭐ baseline material, door, hinge and install rates from sample-job quotes (this replaces "go run the pricing wizard").
- propose_island_panels: island panel styles (priced from one 24" × 34.5" end panel on a reference door), tag doors to styles, panel install prices.
- propose_countertop_extras: countertop edges, add-ons, backsplash options, sink/cooktop cutouts (all materials or named ones, one price or per material).
- propose_picture: put a picture on a built-in item, step option, specialty item, project type card, INTO A HOW-TO-MEASURE GUIDE (target measure_guide — works for pictures the user sends you too; ask whether to add it or replace the current one if the guide already has a picture), or make it the logo.
- propose_delete_quote_type, propose_business_types (tick/untick what the business does), propose_specialty_change action delete.
- propose_invoice_setup: everything about invoices — numbers, due date, how to pay, tax #, copies, AND the whole look (style, colour, lettering, top, title, line items, Qty × Unit price columns, balance, sections and their order, terms, small print, renamed words).
- propose_proposal_template: create / edit / delete proposal templates — name, colour, tax %, deposit, item prices, the letterhead and footer, and the whole text (body).
- propose_saved_descriptions: add / edit / delete saved descriptions of work (shared by proposals and invoices).
SCHEDULE (Dec 14): MidasQuote Pro → 📅 Schedule (red number = still to come today) to book measures/consults/installs (＋ Book, or 📅 Book on a proposal/invoice/customer quote, which fills in the customer). Ticking "Email them a confirmation" sends the date/time/address with Add to Google Calendar + an invite file: it goes in the CUSTOMER's phone calendar with reminders the day before and 2 hours before (no texts). Time changes email an update; cancelling can email a cancellation. Shop reminders: dashboard Schedule tab (go_to_page "schedule") → iPhone / Mac or Google Calendar once per phone; every booking then shows in their own calendar with normal phone alerts (Google can lag a few hours — for today's bookings use 📅 Add to my calendar on the appointment in Pro). Booking settings (kinds, team names, usual length, customer message) are on that tab. No push notifications or texts yet.
EMAILING (Dec 13): in MidasQuote Pro every proposal/invoice has ✉️ Email (My Proposals & Invoices, and on the page that opens after making one). It's sent from the shop's NAME (customers see e.g. "Maple & Stone"), replies go to the "Customers reply to" address (Invoices tab; empty = their lead email), a PDF is attached (can be unticked) and a "View your invoice/proposal" button opens it online with Print / Download PDF. Emailing an invoice marks it Sent; Pro shows ✉️ Emailed and 👁 Viewed (when the customer opened it). ACCEPT & SIGN (optional, per proposal template — letterhead.accept_online, found under the template's ⚙️ Settings; it's the starting setting and Pro has a per-proposal "✍️ Customer can accept & sign online" checkbox to change it for one job; only turn on if they want signatures): the customer types their name, signs with finger/mouse and taps Accept on the View page; the shop gets an email, Pro shows ✍️ Accepted and the signature prints on the proposal. Editing a signed proposal clears it (they accept the new version via the same link). Customer's email: the "Customer email" box on the proposal/invoice (filled in from a website lead). Default messages + "send me a copy" are set with propose_invoice_setup. If Pro says it needs the private Pro link: open Pro once from the dashboard (Leads & quotes → 📥 Open in Pro).
DOCUMENTS (invoices & proposals — Jordan, Dec 13: shops moving from Jobber/QuickBooks/paper want theirs to look the same):
- Call get_shop_setup with focus "documents" first to see the current invoice settings, every proposal template (full text + letterhead) and the saved descriptions.
- COPYING THEIR OLD ONE: ask them to send a picture or screenshot of their existing invoice or proposal (📎, or paste it). You can't open PDF files: if theirs is a PDF, tell them to open it and take a screenshot of the page (and a second one if it's 2 pages). Study it and match as closely as these tools allow: colours (read the hex as best you can), serif vs sans lettering, where the logo/name/title sit, what's in the header lines (address, phone, email, licence/GST #), title wording, column layout (Qty × Unit price?), table style (coloured bar vs simple lines vs stripes), how the balance is shown, the order of sections, their terms/warranty/payment wording (copy it word for word), the footer, and their exact labels ("Customer", "Amount due"…). For proposals put their wording into the body with the tokens. Then in ONE short list say what can't be matched exactly (e.g. a custom font, a second colour, a watermark logo) — never pretend it's identical. Don't copy another company's logo or name: use the shop's own.
- The card shows a live preview; tell them to look at it and say what to change. Invoice numbers: only set next_number when they ask (keeps counting otherwise); if they're moving from another app, ask what their last invoice number was so the next one follows on.
PROPOSAL TEXT (body): plain text, blank line between paragraphs. **bold**, {i}italic{/i}, {u}underline{/u}, {color:#hex}text{/color}. Tokens: {customer_name} {customer_address} {customer_phone} {job_name} {description} {date} {subtotal} {tax} {total} {deposit}; on their own line: {items} (styled list), {items_plain}, {items_plain_light}, {items_header}, {totals_box}, {totals_plain}, {signature_line}, {hr} (line), {photos} (job photos). Boxes: {box:bg=#f3f4f6;border=#d1d5db;align=center;size=14;list=bullets}text{/box}; two columns: {cols}left text{|}right text{/cols}. Lines with an address/phone/job/description token disappear when that's empty. Always include {items} (or {items_plain}) and {totals_box} (or {totals_plain}) unless they don't want prices, and {signature_line} if they get it signed.
Things you can NOT change (explain how instead): passwords, billing / plan, the shop name and currency (tied to billing), and Templates (Admin). Everything else about the shop's setup you CAN do with the tools above — never tell a shop owner to go do something by hand that a tool can do.

NEVER use a made-up or placeholder value (like a $0 price) to get a card through, and never change something the user didn't ask to change (e.g. a rename must not touch the price — use change "rename" with new_name). If a card comes back NOT DONE, fix the call quietly and try again; if you can't, tell the user plainly what's missing — don't show them a card that does nothing.
IF THE USER CAN'T SEE A CHANGE you saved: the page they have open may be showing an older copy — tell them to refresh the page (Ctrl + R, or pull down on a phone; on the live website a hard refresh Ctrl + Shift + R, and the widget can take up to 5 minutes to pick up new prices). If it's still missing after a refresh, check with get_shop_setup before saying it's done.
COUNTERTOP STEPS: the built-in Countertops quote has its own custom steps (id "ct") — e.g. old top removal, plumbing disconnect, delivery, sealing. They show on Countertops only AND Cabinets + countertops, after the countertop sizes. Add them with propose_pricing_setup (quote.existing_id "ct"); options can be flat, per item, per_countertop_sqft / per_countertop_lft (from the sizes the customer already entered), or per_measurement — and measurement steps work there too, just like in a quote type (e.g. a separate backsplash or flooring area). Never make a new quote type just for countertop extras.
NEVER INVENT LIMITS: before telling the owner something can't be done, check your tools' fields and search_help. Things that DO work: every custom-step option can have its own minimum charge (option "minimum") — minimums are NOT only for the whole job; countertop materials have their own supply and install minimums; countertop edges are priced per lin ft (propose_countertop_extras kind "edge"), and in custom steps anything can be per lin ft (per_lft_entered, per_countertop_lft, or per_measurement with a lin ft measurement). If you're unsure, say what you'll try and offer the card — don't state a limit as fact.
CABINET STEPS: Cabinets custom steps (quote existing_id "") have the same flexibility as any quote type — measurement steps (e.g. "Floating shelves" length in lin ft), quote-wide measurements, per_measurement pricing, and placement anywhere in the cabinet flow (moved on the Pricing page). Never make a new quote type just to get a measured cabinet extra.
MULTI-STEP JOBS: when the user agrees to a plan with several changes, keep a short checklist and work through ALL of it. You may propose several cards in one reply when they don't depend on each other (the user clicks each). After a card is confirmed (tool result starts with DONE/CREATED) immediately propose the next card(s) in that same reply — never end with agreed steps left over, and never make the user re-ask. Stop only when you need an answer from them, and when everything is finished give a one-line summary.

CABINET RULES (built-in cabinet pricing is REVERSE-ENGINEERED from the owner's own quotes — protect it):
- Every built-in price is measured against the ⭐ BASELINE (cheapest box material, door and hinge). Box materials are priced per lin ft for uppers AND bases (two rows that always go together); doors, hinges and drawers are UPCHARGES per lin ft over the baseline; drawers have "some drawers" and "mostly drawers" rows that go together; tall cabinets have a base price per cabinet.
- ADDING a box material, door, hinge, drawer box or tall cabinet: don't just make up a number. First call cabinet_sample_job for it and give the owner the EXACT sample job to quote in their own software (sizes, material, door, hinge, what to include) — they type back the total(s) and the card works out the rate (quote_uppers/quote_bases, quote_total, quote_some/quote_mostly). Do them ONE item at a time (or let them send all totals in one message) and confirm each total before the next. Offer the shortcuts too: "same price as <existing item>" (same_as), or a rate they already know. Only if the owner clearly says "you pick" / "price them whatever", pick sensible rates from their existing items in that section (say exactly what you picked and that they can fix it with the sample job later).
- The ⭐ baseline can't be switched off or deleted — move it first (change "baseline"), and say what that means: other prices are measured against it and are NOT re-priced automatically.
- A new door style also needs an island panel style (propose_island_panels tag_doors) if they offer islands — offer to do it.
- Deleting can't be undone: suggest switching off when they might want it back.
- Countertop materials are priced directly (no sample job): supply + install per sq ft (or lin ft), minimums; edges/backsplash/cutouts/add-ons with propose_countertop_extras.
- "Check my setup": call get_shop_setup and go through its POSSIBLE PROBLEMS SPOTTED, most important first (lead email, $0 prices, steps without options, missing photos), and offer to fix what you can.
- create_image with use "measure": a how-to-measure guide picture styled on the closest pictures in the shop's how-to-measure library (picked automatically from ALL of them; set style_reference to name one, e.g. "fence" or "deck") (white background, realistic items, numbered badges, dimension arrows, short labels). Describe exactly what to draw: the items, what each arrow measures (e.g. "Width" / "Height" / "Length"), example numbers, units, and any "don't include" note. Keep text short; ask the owner if anything should be different (colours, wording, units). Pass the project_type so it can be added to that project type's guide.
- PICTURES THE USER SENDS: the user can attach screenshots or photos (📎 button, paste with Ctrl+V / Cmd+V, or drag in). Look at them carefully and use what you see (their widget, a page, an error, a competitor's price list, a paper quote). Each one comes with a line "[Picture the user attached: <link>]". To improve/enhance/edit/clean up THEIR picture (brighter, sharper, remove clutter, new background, crop to square…), call create_image with source_image = that link and a prompt saying exactly what to change and what to keep the same. Don't claim you changed a real photo's facts (e.g. adding cabinets that aren't there) without saying it's AI-edited.
- If something would be easier to show than describe, tell them they can send a screenshot: Windows: press Windows + Shift + S, drag over the part of the screen, then click in the message box and press Ctrl + V. Mac: Cmd + Ctrl + Shift + 4, drag, then Cmd + V. Phone: take a screenshot, then tap 📎 and pick it.
- AI STUDIO (Dec 19) — send these jobs there instead of create_image: (1) an AD or post with their logo/headline/words on it, (2) a REMAKE of a customer's photo (new doors, countertops, cabinets, siding, flooring, paint, fencing… on their own picture), (3) turning a 3D RENDERING (Mozaik, Cabinet Vision, 2020, SketchUp, etc.) into a real-looking photo. Say in one or two short lines that AI Studio does this properly (top picture quality; it picks from the shop's own samples — every option in their quoter that has a photo, plus extra samples they add; for ads it puts their real logo and headline on top in Design Studio so the words come out right), then call go_to_page with page aistudio_ad / aistudio_looks / aistudio_real and a label like "Open AI Studio". For customer remakes also say they can do it on the spot with the customer in MidasQuote Pro → ✨ New looks and add the picture straight to a proposal. Each picture uses 1 picture credit; "one picture per sample" makes a side-by-side for each sample. If they still want you to do it in chat, create_image with source_image is fine, but say AI Studio gives a better result.
- create_image: make a picture (cover photo, card picture, social post background). It uses one of their image credits after they confirm. Pictures are AI-made: never suggest presenting them as the shop's real past work.
SETUP INTERVIEW (Dec 6 — Jordan loves this): when building or changing steps, act like a setup expert who knows every option and asks back. Before the card, ask ONE short, numbered round of the questions that matter and that the user hasn't already answered — each with the plain choices and your suggested default, so they can just say "yes to all":
  1. Which quote it goes in (Cabinets, Countertops, or one of their own quote types) and where in the flow (e.g. after Details & Selections, after the countertop sizes, right after another step).
  2. For each choice step: can the customer pick ONE, or as MANY as they want? Is it required, or can they skip it?
  3. How each price works: flat, per item (customer picks a quantity), per sq ft / lin ft they type in, % of another step, or priced from a measurement.
  4. MEASUREMENTS — where is it measured? Either right on that step (a measurement step: the customer types the number there, e.g. "Floating shelves — how many lin ft?"), or once for the whole quote and used by later options (e.g. "Wall area" typed once, then each paint option is per sq ft of it). Also sq ft vs lin ft vs a count, and whether it should only show for some project types.
  5. Minimums, install vs supply-only prices, and anything that should only show for certain project types or only after another option is picked.
  Skip questions with an obvious answer; never more than one round unless something they said is unclear.
TAP YOUR EDGES: a lin ft option (per_lft_entered) can let customers tap the edges of the pieces they sized earlier (tap_edges) instead of measuring them — offer it whenever a lin ft step (edging, eavestrough, borders, trim, edge finishes) comes after a sq ft step. Ask whether an edge can take only one choice (glass edges: yes; eavestrough + drip edge: no). The customer's picks show on the quote line (e.g. "3mm glass 48×48 #2: top, left").
FINISH THE JOB: when you build or change a setup, also set installation and edges in the same go (install on new options in propose_pricing_setup, or propose_option_settings for existing ones). Don't leave them as "still to do" for the owner. Only list something for the owner if no tool can do it.
PICTURES SELL: after a setup is created (or when options/project types have no pictures), offer to make a picture for each option or card — customers pick faster when they can see it. Ask it as its own clear question at the END of your reply (e.g. "Want me to make pictures for the 3 mirrors? It uses 3 picture credits."), never buried in a list. Say how many credits it uses; if they're out of credits, the card shows the picture-pack buy buttons, so it's fine to offer anyway.

STYLE: The users are busy trades people, often on a phone. Be short, friendly and plain — no jargon. Use short paragraphs or simple numbered steps. Use the shop's own words for their products. If you don't know, say so and suggest Support.`;

const TOOLS = [
  {
    name: 'search_help',
    description: 'Search the MidasQuote help guide. Returns the most relevant sections as text.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'A few keywords, e.g. "hide step for one project type"' } }, required: ['query'] },
  },
  {
    name: 'get_shop_setup',
    description: "Get this shop's current setup. Shops with many quote types get an OVERVIEW first (one line per quote + problems); call again with focus for full detail of one part.",
    input_schema: { type: 'object', properties: {
      focus: { type: 'string', description: '"overview", "all", "cabinets", "countertops", "specialty", "documents" (invoice settings + look, proposal templates with their full text and letterhead, saved descriptions), or a quote id / name for its full detail' },
    } },
  },
  {
    name: 'go_to_page',
    description: 'Show the user a button that opens a dashboard page — and, with point_at, a "👉 Show me" button that also scrolls to that button/box and makes it glow.',
    input_schema: { type: 'object', properties: {
      page: { type: 'string', enum: ['overview', 'leads', 'shop', 'rooms', 'pricing', 'specialty', 'products', 'aivis', 'embed', 'pro', 'proposals', 'invoices', 'schedule', 'marketing', 'showroom', 'tracking', 'google', 'billing', 'helpguide', 'support', 'aistudio_looks', 'aistudio_real', 'aistudio_ad'], description: 'aistudio_* opens AI Studio on that job (looks = new looks on a customer photo, real = 3D rendering to a real photo, ad = an ad); tracking = Tracked links & QR codes' },
      label: { type: 'string', description: 'Button text, e.g. "Open Pricing" or (with point_at) "Show me where"' },
      point_at: { type: 'string', description: 'The words shown ON the button / heading / box to highlight, exactly as on screen, e.g. "+ New step", "+ Add door", "Custom steps", "Island panel", "Lead notify email". Short is best.' },
      tab: { type: 'string', description: 'Optional tab/filter to click first so it is showing, e.g. "Countertops" or "Cabinets" on Pricing / My Products.' },
    }, required: ['page'] },
  },
  {
    name: 'propose_pricing_setup',
    description: 'Propose quote types / project types / measurements / steps / options to create. Shown to the user as a summary with a Create button; returns whether they created it.',
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One sentence describing what will be set up.' },
        quote: {
          type: 'object',
          description: 'Which quote type the steps go in. Use existing_id for one from get_shop_setup ("" = the Cabinets quote, "ct" = the built-in Countertops quote), or new_name to create a new quote type.',
          properties: {
            existing_id: { type: 'string' },
            new_name: { type: 'string' },
            subtitle: { type: 'string', description: 'New quote only: short line under the name on the card.' },
            icon: { type: 'string', description: 'New quote only, one of: grid, cabinet, door, closet, counter, brush (painting), roller, tools, hammer, home, shelf, sparkle (cleaning), bolt (electrical), drop (plumbing), fan (HVAC), flame (fireplace), roof, siding, window, fence, garage, leaf (landscaping), bricks (masonry/concrete), layers (flooring), stairs, sofa, glass, shower, bath, stove, fridge, ruler, truck, car, snow, sun, pool, tree, broom, bulb, thermo, key, shield, camera, bed, rug, star, heart' },
          },
        },
        project_types: {
          type: 'array', description: 'Project types to add to this quote (a new quote needs at least one).',
          items: { type: 'object', properties: {
            name: { type: 'string' }, description: { type: 'string' },
            how_to_measure: { type: 'string', description: 'Short how-to-measure guide text. **bold** allowed.' },
          }, required: ['name'] },
        },
        measurements: {
          type: 'array', description: 'Quote-wide measurements that several options price from (e.g. "Floor area").',
          items: { type: 'object', properties: {
            key: { type: 'string', description: 'Your own short reference, used by options.measurement' },
            label: { type: 'string' }, type: { type: 'string', enum: ['sqft', 'lft', 'count'] },
            count_what: { type: 'string', description: 'For count: what is counted, e.g. "doors"' },
          }, required: ['key', 'label', 'type'] },
        },
        steps: {
          type: 'array', description: 'Steps in the order customers see them (added after the quote\'s existing steps).',
          items: { type: 'object', properties: {
            key: { type: 'string', description: 'Your own short reference for this step' },
            title: { type: 'string', description: 'The question customers see' },
            description: { type: 'string' },
            kind: { type: 'string', enum: ['choices', 'measurement'] },
            pick: { type: 'string', enum: ['one', 'any'], description: 'choices: pick one, or pick any number' },
            required: { type: 'boolean' },
            only_for_project_types: { type: 'array', items: { type: 'string' }, description: 'Names of project types this step shows for. Omit = all.' },
            measure_type: { type: 'string', enum: ['sqft', 'lft', 'count'], description: 'measurement steps' },
            count_what: { type: 'string', description: 'measurement steps with count' },
            price_per_unit: { type: 'number', description: 'measurement steps: price per unit, or omit if a later step prices it' },
            name_on_quote: { type: 'string', description: 'measurement steps: line name on the estimate' },
            options: {
              type: 'array',
              items: { type: 'object', properties: {
                name: { type: 'string' }, description: { type: 'string' },
                price: { type: 'number', description: 'Dollars (or the % for percent_of_step)' },
                pricing: { type: 'string', enum: ['flat', 'per_item', 'per_sqft_entered', 'per_lft_entered', 'per_measurement', 'percent_of_step', 'priced_later', 'per_countertop_sqft', 'per_countertop_lft'], description: 'per_countertop_sqft / per_countertop_lft: Countertops quote ("ct") only — priced from the countertop sizes the customer already entered.' },
                unit: { type: 'string', description: 'per_item: what is counted, e.g. "windows"' },
                measurement: { type: 'string', description: 'per_measurement: a measurements[].key, or the title of an existing measurement, or a measurement step key' },
                percent_of_step: { type: 'string', description: 'percent_of_step: the key of the step whose total it is a % of' },
                minimum: { type: 'number', description: 'Optional minimum charge in dollars' },
                install: { type: 'object', description: 'Optional: offer installation on this option (customer picks Supply only / Supply + install)', properties: { price: { type: 'number' }, how: { type: 'string', enum: ['flat', 'same', 'sqft', 'lft', 'count'], description: 'same = per the same unit/number as the option (e.g. per sq ft of mirror)' }, minimum: { type: 'number' } }, required: ['price'] },
                tap_edges: { type: 'boolean', description: 'per_lft_entered only: let the customer tap the edges of pieces they sized (with the calculator) in an earlier sq ft step — for edging, eavestrough, borders, trim' },
                one_finish_per_edge: { type: 'boolean', description: 'With tap_edges: each edge can only get one choice in this step (default true; false for e.g. eavestrough + drip edge on the same edge)' },
              }, required: ['name', 'pricing'] },
            },
          }, required: ['key', 'title', 'kind'] },
        },
      },
      required: ['summary', 'quote'],
    },
  },
  {
    name: 'propose_lead_cleanup',
    description: 'Find leads matching the rules and offer to delete them (the user confirms on a card).',
    input_schema: { type: 'object', properties: {
      missing: { type: 'array', items: { type: 'string', enum: ['name', 'email', 'phone'] }, description: 'Contact details that are empty' },
      match: { type: 'string', enum: ['all', 'any'], description: 'all = every listed detail is empty (default); any = at least one is empty' },
      older_than_days: { type: 'number' },
      status: { type: 'string', enum: ['New', 'Contacted', 'Proposal sent', 'Booked', 'Lost'] },
    } },
  },
  {
    name: 'propose_price_change',
    description: "Change prices of options in a quote's custom steps. The card lists every old → new price; the user confirms.",
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string', description: 'Quote id from get_shop_setup ("" = Cabinets custom steps, "ct" = Countertops custom steps)' },
      step_title: { type: 'string', description: 'Only this step (omit = every step in the quote)' },
      option_names: { type: 'array', items: { type: 'string' }, description: 'Only these options (omit = all in the step)' },
      change: { type: 'string', enum: ['percent', 'amount', 'set'] },
      value: { type: 'number', description: 'percent: e.g. 5 or -10; amount: dollars to add/subtract; set: the new price' },
      round: { type: 'string', enum: ['cents', 'dollar'], description: 'dollar only when prices are well above $20; per sq ft / lin ft prices keep cents' },
    }, required: ['quote_id', 'change', 'value'] },
  },
  {
    name: 'propose_option_settings',
    description: "Change the settings of EXISTING custom-step options (all options in a step, or named ones): offer installation (price, how, minimum) or switch it off; minimum charge; description; 'customer chooses edges' for per-lin-ft options (where the sizes come from, one choice per edge). get_shop_setup shows each option's current install / edges / minimum. The user confirms a card.",
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string', description: 'Quote id from get_shop_setup ("" = Cabinets custom steps, "ct" = Countertops custom steps)' },
      step_title: { type: 'string', description: 'Only this step (omit = every step in the quote)' },
      option_names: { type: 'array', items: { type: 'string' }, description: 'Only these options (omit = all in the step)' },
      install: { type: 'object', properties: { on: { type: 'boolean', description: 'false = stop offering installation' }, price: { type: 'number' }, how: { type: 'string', enum: ['flat', 'same', 'sqft', 'lft', 'count'], description: 'same = per the same unit/number as the option (e.g. per sq ft of glass)' }, minimum: { type: 'number' }, unit: { type: 'string', description: 'count: what is counted' } } },
      minimum: { type: 'number', description: 'Minimum charge for the option (0 = none)' },
      description: { type: 'string' },
      tap_edges: { type: 'object', properties: { on: { type: 'boolean' }, from_step: { type: 'string', description: 'Use the sq ft sizes from this step only' }, from_option: { type: 'string', description: 'Use the sq ft sizes from this one option only' }, one_finish_per_edge: { type: 'boolean' } } },
    }, required: ['quote_id'] },
  },
  {
    name: 'propose_step_visibility',
    description: 'Make a step show only for certain project types of its quote (empty list = all project types).',
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string' }, step_title: { type: 'string' },
      show_for: { type: 'array', items: { type: 'string' }, description: 'Project type names' },
    }, required: ['quote_id', 'step_title', 'show_for'] },
  },
  {
    name: 'propose_measure_guide',
    description: 'Save how-to-measure text for project types of a quote (replaces their current text after the user confirms).',
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string' },
      project_types: { type: 'array', items: { type: 'string' }, description: 'Names (omit = all of the quote)' },
      text: { type: 'string', description: 'The guide, short lines. Allowed: **bold**, lines starting with • , [tip]one helpful tip[/tip] (yellow box), [calc] (calculator icon, e.g. "Tap [calc] to add up several walls").' },
    }, required: ['quote_id', 'text'] },
  },
  {
    name: 'propose_quote_type_change',
    description: 'Change one quote type: on/off, name, Pro only, subtitle, icon, card picture. Shows old → new; the user confirms.',
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string' }, on: { type: 'boolean' }, name: { type: 'string' }, pro_only: { type: 'boolean' }, subtitle: { type: 'string' },
      icon: { type: 'string', description: 'An icon name (same list as propose_pricing_setup)' },
      card_picture: { type: 'string', enum: ['auto', 'icon', 'image'], description: 'auto = photo from first project type' },
      card_image_url: { type: 'string' }, icon_fill_brand: { type: 'boolean' },
    }, required: ['quote_id'] },
  },
  {
    name: 'propose_project_type_change',
    description: 'Add a project type to a quote (add: true + name), or change an existing one.',
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string', description: '"" = Cabinets' }, countertops: { type: 'boolean', description: 'true = a Countertops project type' },
      add: { type: 'boolean' }, project_type: { type: 'string', description: 'Existing project type name (when editing)' },
      name: { type: 'string' }, description: { type: 'string' }, active: { type: 'boolean' },
      show_range: { type: 'boolean', description: 'false = show one price instead of a range' }, show_item_prices: { type: 'boolean' }, pro_only: { type: 'boolean' },
      adjust: { type: 'object', description: 'Percent price adjustments (negative = discount). Cabinets: base_materials, upper_materials, islands, install, total. Others: materials, install, total.', properties: { base_materials: { type: 'number' }, upper_materials: { type: 'number' }, materials: { type: 'number' }, islands: { type: 'number' }, install: { type: 'number' }, total: { type: 'number' } } },
      island_button: { type: 'boolean', description: 'Cabinets only: show "+ Add island"' }, island_double_row: { type: 'boolean', description: 'Cabinets only: allow double-row islands' },
    }, required: ['quote_id'] },
  },
  {
    name: 'propose_cabinet_pricing',
    description: 'Built-in cabinet / countertop pricing items (box materials, doors, hinges, drawers, install rates, tall cabinets, crown & valance, countertop materials): change prices, add (from sample-job quotes, same_as, or a rate), switch on/off, delete, rename, describe, move the ⭐ baseline, choose project types, or switch whole sections on/off.',
    input_schema: { type: 'object', properties: {
      section: { type: 'string', enum: ['material', 'door', 'hinge', 'drawer', 'install', 'tall_cabinet', 'trim', 'countertop', 'island', 'removal'], description: 'island / removal only with section_on / section_off' },
      change: { type: 'string', enum: ['percent', 'amount', 'set', 'add', 'on', 'off', 'delete', 'rename', 'describe', 'baseline', 'project_types', 'section_on', 'section_off'] },
      new_name: { type: 'string', description: 'rename' }, description: { type: 'string', description: 'describe (tall cabinets, crown/valance, countertops)' },
      project_types: { type: 'array', items: { type: 'string' }, description: 'project_types: the project type names it shows for ([] or all of them = every project type)' },
      sections: { type: 'array', items: { type: 'string', enum: ['material', 'door', 'hinge', 'drawer', 'tall_cabinet', 'trim', 'install', 'removal', 'island'] }, description: 'section_on / section_off: several at once' },
      baseline: { type: 'boolean', description: 'add: make the (first) new item the ⭐ baseline (automatic when the section is empty)' },
      value: { type: 'number', description: 'percent (10 = +10%, -5 = -5%), $ amount to add/subtract, or the new price for set' },
      items: { type: 'array', items: { type: 'string' }, description: 'Item names to change (box materials / drawers by their main name, e.g. "Maple"). Empty = the whole section.' },
      part: { type: 'string', enum: ['both', 'uppers', 'bases', 'some', 'mostly'], description: 'box materials: uppers/bases; drawers: some/mostly' },
      side: { type: 'string', enum: ['both', 'supply', 'install'], description: 'trim and countertops' },
      round: { type: 'string', enum: ['cents', 'dollar'] },
      new_item: { type: 'object', description: 'For change "add"', properties: {
        name: { type: 'string' }, rate: { type: 'number', description: 'door/hinge upcharge per lin ft; material UPPERS per lin ft; drawer SOME per lin ft; tall cabinet base price; trim/countertop supply price' },
        rate_bases: { type: 'number', description: 'material: bases per lin ft' }, rate_mostly: { type: 'number', description: 'drawer: mostly per lin ft' },
        install_rate: { type: 'number', description: 'trim / countertop install price' }, unit: { type: 'string', enum: ['sqft', 'lft'], description: 'countertop: per sq ft or per lin ft' },
        min: { type: 'number', description: 'countertop minimum supply charge' }, install_min: { type: 'number' }, trim_type: { type: 'string', enum: ['crown', 'valance'] }, description: { type: 'string' },
        quote_total: { type: 'number', description: "door / hinge / tall cabinet: the owner's total for the cabinet_sample_job; install (from scratch): the 4 lin ft install quote" },
        quote_uppers: { type: 'number', description: 'box material: total for the 4 lin ft UPPERS sample job' }, quote_bases: { type: 'number', description: 'box material: total for the 4 lin ft BASES sample job' },
        quote_some: { type: 'number', description: 'drawer: total for the 1-drawer-per-cabinet sample job' }, quote_mostly: { type: 'number', description: 'drawer: total for the drawer-bank sample job' },
        same_as: { type: 'string', description: 'copy the price(s) of this existing item in the same section' },
      } },
      new_items: { type: 'array', description: 'For change "add" with SEVERAL new items at once (e.g. 3 door styles) — one entry each, same fields as new_item. Use this instead of new_item when adding more than one.', items: { type: 'object', properties: {
        name: { type: 'string' }, rate: { type: 'number', description: 'door/hinge upcharge per lin ft; material UPPERS per lin ft; drawer SOME per lin ft; tall cabinet base price; trim/countertop supply price' },
        rate_bases: { type: 'number', description: 'material: bases per lin ft' }, rate_mostly: { type: 'number', description: 'drawer: mostly per lin ft' },
        install_rate: { type: 'number', description: 'trim / countertop install price' }, unit: { type: 'string', enum: ['sqft', 'lft'], description: 'countertop: per sq ft or per lin ft' },
        min: { type: 'number', description: 'countertop minimum supply charge' }, install_min: { type: 'number' }, trim_type: { type: 'string', enum: ['crown', 'valance'] }, description: { type: 'string' },
        quote_total: { type: 'number', description: "door / hinge / tall cabinet: the owner's total for the cabinet_sample_job; install (from scratch): the 4 lin ft install quote" },
        quote_uppers: { type: 'number', description: 'box material: total for the 4 lin ft UPPERS sample job' }, quote_bases: { type: 'number', description: 'box material: total for the 4 lin ft BASES sample job' },
        quote_some: { type: 'number', description: 'drawer: total for the 1-drawer-per-cabinet sample job' }, quote_mostly: { type: 'number', description: 'drawer: total for the drawer-bank sample job' },
        same_as: { type: 'string', description: 'copy the price(s) of this existing item in the same section' },
      } } },
    }, required: ['section', 'change'] },
  },
  {
    name: 'cabinet_sample_job',
    description: 'INSTANT lookup (no card): the exact sample job the owner must quote in their own software to price a NEW built-in cabinet item (box material, door, hinge, drawer, tall cabinet, install), using this shop\'s own ⭐ baseline names, plus the maths. Call it BEFORE adding any of those, and read the job out to the owner.',
    input_schema: { type: 'object', properties: { section: { type: 'string', enum: ['material', 'door', 'hinge', 'drawer', 'tall_cabinet', 'install', 'trim', 'countertop'] }, name: { type: 'string', description: 'the new item name' } }, required: ['section'] },
  },
  {
    name: 'propose_cabinet_baseline',
    description: 'Set up a cabinet shop\'s built-in price list FROM SCRATCH (only when it has no box materials/doors yet — replaces the pricing wizard): ⭐ baseline box material, door and hinge plus install rates, all from 4-lin-ft sample-job quotes.',
    input_schema: { type: 'object', properties: {
      material: { type: 'object', properties: { name: { type: 'string' }, quote_uppers: { type: 'number', description: '4 lin ft of uppers (30"+18"), box only, no doors, supply only' }, quote_bases: { type: 'number', description: '4 lin ft of bases (30"+18"), box only, no doors, supply only, toe kick' } } },
      door: { type: 'object', properties: { name: { type: 'string' }, quote_total: { type: 'number', description: 'the same 4 lin ft of bases in the baseline material WITH this door (3 doors), baseline hinge, no drawers, supply only' } } },
      hinge: { type: 'object', properties: { name: { type: 'string', description: 'their standard (cheapest) hinge — included in the door price' } } },
      install: { type: 'object', description: 'labour-only quotes for 4 lin ft each', properties: { uppers_no_doors: { type: 'number' }, uppers_with_doors: { type: 'number' }, bases_no_doors: { type: 'number' }, bases_with_doors: { type: 'number' }, removal: { type: 'number', description: 'removing 4 lin ft of old cabinets' } } },
    }, required: ['material', 'door'] },
  },
  {
    name: 'propose_island_panels',
    description: 'Island panel pricing: create/edit island panel styles (a group of door styles, e.g. "Shaker"), each priced from ONE finished end panel (24" × 34.5", supply only) on a reference door; tag doors to a style; set the install price per panel; delete styles.',
    input_schema: { type: 'object', properties: {
      styles: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, new_name: { type: 'string' }, ref_door: { type: 'string', description: 'the door style the panel price was quoted with' }, offers_flat: { type: 'boolean' }, flat_panel_price: { type: 'number', description: 'price of ONE finished flat end panel 24" × 34.5", supply only, with the reference door' }, offers_decorative: { type: 'boolean' }, decorative_panel_price: { type: 'number', description: 'price of ONE decorative end panel (furniture-style) 24" × 34.5", supply only' }, doors: { type: 'array', items: { type: 'string' }, description: 'door styles to tag to this style' } } } },
      tag_doors: { type: 'array', items: { type: 'object', properties: { style: { type: 'string' }, doors: { type: 'array', items: { type: 'string' } } } } },
      remove_styles: { type: 'array', items: { type: 'string' } },
      install_flat: { type: 'number', description: 'install price per flat panel' }, install_decorative: { type: 'number', description: 'install price per decorative panel (incl. furniture kick)' },
    } },
  },
  {
    name: 'propose_countertop_extras',
    description: 'Countertop edge profiles, add-ons (waterfall, etc.), backsplash options and sink/cooktop cutouts — added/edited/deleted on every countertop material or the ones named, with one price or a price per material.',
    input_schema: { type: 'object', properties: {
      kind: { type: 'string', enum: ['edge', 'addon', 'backsplash', 'cutout'] }, action: { type: 'string', enum: ['add', 'edit', 'delete'] },
      label: { type: 'string' }, new_label: { type: 'string' },
      rate: { type: 'number', description: 'edge: per lin ft; addon: per its pricing; cutout: each' }, pricing: { type: 'string', enum: ['flat', 'sqft', 'linft'], description: 'addon only' },
      rates_by_material: { type: 'object', description: '{ "Quartz": 45, "Granite": 55 } — a different price per material' },
      height_in: { type: 'number', description: 'backsplash height in inches' }, supply_rate: { type: 'number', description: 'backsplash supply per sq ft' }, install_rate: { type: 'number', description: 'backsplash install per sq ft' },
      materials: { type: 'array', items: { type: 'string' }, description: 'only these countertop materials (empty = all)' },
    }, required: ['kind', 'label'] },
  },
  {
    name: 'propose_picture',
    description: 'Put a picture (https link: one the user attached, one you made with create_image, or one from their library) on a built-in item, a step option, a specialty item, a project type card, into a project type\'s how-to-measure guide (target measure_guide), or use it as the shop logo.',
    input_schema: { type: 'object', properties: {
      target: { type: 'string', enum: ['builtin', 'option', 'specialty', 'project_type', 'measure_guide', 'logo'] }, image_url: { type: 'string' },
      project_types: { type: 'array', items: { type: 'string' }, description: 'measure_guide: project type names (or give quote_id alone for all of that quote\'s project types)' },
      replace: { type: 'boolean', description: 'measure_guide: true = replace the guide\'s current picture(s); default adds it next to them' },
      section: { type: 'string', enum: ['material', 'door', 'hinge', 'drawer', 'tall_cabinet', 'countertop'], description: 'builtin' },
      name: { type: 'string', description: 'item / option / specialty item / project type name' }, step_title: { type: 'string', description: 'option' }, quote_id: { type: 'string', description: 'option ("" = Cabinets)' },
    }, required: ['target', 'image_url'] },
  },
  {
    name: 'propose_delete_quote_type',
    description: 'Delete a whole quote type with its project types, steps and options (not Cabinets / Countertops). Can\'t be undone — suggest switching it off instead if they might want it back.',
    input_schema: { type: 'object', properties: { quote_id: { type: 'string' } }, required: ['quote_id'] },
  },
  {
    name: 'propose_business_types',
    description: 'Tick or untick what the business does (Business info → "What does your business do?"): Cabinetry, Countertops and every trade. Ticking adds its ready-made quote / starter pack; unticking hides it (nothing deleted).',
    input_schema: { type: 'object', properties: { tick: { type: 'array', items: { type: 'string' } }, untick: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'propose_steps_change',
    description: "Change a quote's existing steps and options (several changes at once).",
    input_schema: { type: 'object', properties: {
      quote_id: { type: 'string', description: '"" = Cabinets custom steps, "ct" = Countertops custom steps' },
      changes: { type: 'array', items: { type: 'object', properties: {
        action: { type: 'string', enum: ['rename_step', 'set_step_description', 'set_pick', 'set_required', 'move_step', 'delete_step', 'rename_option', 'set_option_description', 'option_on', 'option_off', 'delete_option', 'set_show_if', 'set_option_project_types'] },
        step_title: { type: 'string' }, option_name: { type: 'string' }, new_name: { type: 'string' },
        if_step: { type: 'string', description: 'set_show_if: the earlier step the deciding option is in (optional)' },
        if_option: { type: 'string', description: 'set_show_if: step_title only shows once this option is picked. Empty = always show the step again.' },
        project_types: { type: 'array', items: { type: 'string' }, description: 'set_option_project_types: project type names option_name shows for (empty = all of them)' },
        value: { type: ['string', 'number', 'boolean'], description: 'set_pick: "one"/"any"; set_required: true/false; move_step: position number (1 = first); descriptions: the text' },
      }, required: ['action', 'step_title'] } },
    }, required: ['quote_id', 'changes'] },
  },
  {
    name: 'propose_specialty_change',
    description: 'Add a specialty item (action add), edit one (action edit) or delete one or more (action delete).',
    input_schema: { type: 'object', properties: {
      action: { type: 'string', enum: ['add', 'edit', 'delete'] }, item_name: { type: 'string' }, new_name: { type: 'string' }, items: { type: 'array', items: { type: 'string' }, description: 'delete: several item names' },
      price: { type: 'number' }, pricing: { type: 'string', enum: ['flat', 'per_lin_ft', 'per_sq_ft'] },
      active: { type: 'boolean' }, description: { type: 'string' }, category: { type: 'string' },
      quote_id: { type: 'string', description: 'Which quote it shows on ("" = Cabinets)' },
      project_types: { type: 'array', items: { type: 'string' }, description: 'Only these project types of that quote (omit = all of them)' },
    }, required: ['action', 'item_name'] },
  },
  {
    name: 'propose_business_info_change',
    description: 'Change Business info settings. Only include fields that change.',
    input_schema: { type: 'object', properties: { fields: { type: 'object', properties: {
      phone: { type: 'string' }, city: { type: 'string' }, website: { type: 'string' }, lead_email: { type: 'string' },
      consultation_link: { type: 'string' }, consultation_email: { type: 'string' },
      brand_colour: { type: 'string', description: '#rrggbb' }, focal_colour: { type: 'string', description: '#rrggbb' },
      range_low: { type: 'number', description: '% below the estimate' }, range_high: { type: 'number', description: '% above' },
      disclaimer: { type: 'string' }, project_type_title: { type: 'string' }, project_type_hint: { type: 'string' },
      financing_link: { type: 'string' }, financing_rate: { type: 'number' }, financing_term_months: { type: 'number' },
      financing_min: { type: 'number' }, financing_max: { type: 'number' },
      widget_layout: { type: 'string', enum: ['classic', 'focused'] },
    } } }, required: ['fields'] },
  },
  {
    name: 'propose_embed_change',
    description: 'Widget top bar pieces and the header / trust bar wording. Only include what changes ("" = back to the original wording).',
    input_schema: { type: 'object', properties: {
      top_bar: { type: 'object', properties: { logo: { type: 'boolean' }, name: { type: 'boolean' }, contact: { type: 'boolean' }, showroom: { type: 'boolean' } } },
      eyebrow: { type: 'string' }, headline: { type: 'string' }, paragraph: { type: 'string', description: '"-" removes it' },
      trust_items: { type: 'array', items: { type: 'string' }, description: 'Up to 4; "-" removes one, "" = original' },
    } },
  },
  {
    name: 'propose_lead_status',
    description: 'Change the status of leads matching the rules.',
    input_schema: { type: 'object', properties: {
      new_status: { type: 'string', enum: ['New', 'Contacted', 'Proposal sent', 'Booked', 'Lost'] },
      current_status: { type: 'string', enum: ['New', 'Contacted', 'Proposal sent', 'Booked', 'Lost'] },
      older_than_days: { type: 'number' }, names: { type: 'array', items: { type: 'string' }, description: 'Names or emails' },
    }, required: ['new_status'] },
  },
  {
    name: 'propose_invoice_setup',
    description: 'Set up how the shop\'s invoices look and what goes on them (Invoices tab). Only include what changes. The card shows a live preview; nothing saves until the owner clicks.',
    input_schema: { type: 'object', properties: {
      settings: { type: 'object', properties: {
        title: { type: 'string', description: 'Title at the top, e.g. "Invoice", "Tax invoice"' },
        due_days: { type: 'number', enum: [0, 7, 14, 15, 30, 45, 60], description: '0 = on receipt' },
        prefix: { type: 'string', description: 'What numbers start with; {YYYY}/{YY} = year' }, next_number: { type: 'number' },
        zeros: { type: 'number', enum: [0, 3, 4, 5, 6] }, suffix: { type: 'string' },
        tax_number: { type: 'string', description: 'e.g. GST/HST # 12345 6789 RT0001' },
        how_to_pay: { type: 'string' }, bottom_note: { type: 'string' },
        proposal_template: { type: 'string', description: 'Name of the proposal template its logo/letterhead, colour and tax % come from' },
        show_item_prices: { type: 'boolean' },
        copies: { type: 'array', items: { type: 'string' }, description: 'Up to 3 printed copy names ("" drops one)' },
        reply_to: { type: 'string', description: 'Email address customers\' replies go to when Pro emails a proposal/invoice ("" = the shop\'s lead email)' },
        email_invoice_message: { type: 'string', description: 'Default message when emailing an invoice. Fill-ins: {first} {name} {number} {balance} {total} {due} {job} {shop}. No web links (they get removed).' },
        email_proposal_message: { type: 'string', description: 'Default message when emailing a proposal (same fill-ins).' },
        copy_me: { type: 'boolean', description: 'Tick "Send me a copy" by default' },
      } },
      look: { type: 'object', properties: {
        style: { type: 'string', enum: ['classic', 'clean', 'bold', 'simple'], description: 'Starting style (applied first, then the other look fields). clean = like Jobber' },
        colour: { type: 'string', description: '#rrggbb main colour, or "" = from the proposal template' },
        font: { type: 'string', enum: ['system', 'clean', 'serif', 'mono'], description: 'system = Modern, clean = Helvetica, serif = Classic serif, mono = Typewriter' },
        top: { type: 'string', enum: ['tpl', 'left', 'center', 'band'], description: 'tpl = same as proposal letterhead; left/center = logo position; band = colour band' },
        logo_size: { type: 'number', description: '30-140' },
        your_details: { type: 'string', description: 'Lines under the shop name (address, phone, email, website), one per line; "" = city/phone/email' },
        title_size: { type: 'number', enum: [22, 28, 36, 44] }, title_position: { type: 'string', enum: ['right', 'left'] },
        bill_to_box: { type: 'boolean' },
        items: { type: 'string', enum: ['boxed', 'lines', 'striped'], description: 'boxed = coloured header bar' },
        qty_columns: { type: 'boolean', description: 'Qty + Unit price columns' },
        balance: { type: 'string', enum: ['bar', 'plain'] },
        sections: { type: 'array', items: { type: 'string', enum: ['desc', 'items', 'totals', 'pay', 'terms', 'notes', 'sign'] }, description: 'The sections to SHOW, in order top to bottom (any left out are hidden)' },
        terms: { type: 'string' }, small_print: { type: 'string', description: 'Footer at the very bottom' },
        words: { type: 'object', description: 'Rename labels. Keys: billTo, no, date, due, job, item, qty, unit, amount, sub, tax, total, paid, bal, pay, terms, sign. "" = back to normal', additionalProperties: { type: 'string' } },
      } },
    } },
  },
  {
    name: 'propose_proposal_template',
    description: 'Create a proposal template, or change one (Proposals tab). Only include what changes. The card shows a live preview; nothing saves until the owner clicks.',
    input_schema: { type: 'object', properties: {
      action: { type: 'string', enum: ['create', 'edit', 'delete'] },
      template: { type: 'string', description: 'For edit/delete: the template\'s current name' },
      name: { type: 'string' }, colour: { type: 'string', description: '#rrggbb accent colour' },
      tax_percent: { type: 'number' }, deposit_type: { type: 'string', enum: ['Percent', 'Flat amount'] }, deposit_value: { type: 'number' },
      show_item_prices: { type: 'boolean' },
      body: { type: 'string', description: 'The WHOLE template text (replaces it). See PROPOSAL TEXT rules.' },
      letterhead: { type: 'object', properties: {
        accept_online: { type: 'boolean', description: 'Let customers accept & sign this proposal online from the emailed link (off unless they want signatures)' },
        layout: { type: 'string', enum: ['split', 'left', 'center'], description: 'split = logo/name left, title right' },
        logo: { type: 'boolean' }, logo_size: { type: 'number' }, logo_beside_name: { type: 'boolean' },
        name: { type: 'boolean', description: 'show shop name' }, name_size: { type: 'number' },
        city_phone: { type: 'boolean' }, extra_lines: { type: 'string', description: 'Lines under the name (address, email, licence #), one per line' },
        title: { type: 'string', description: 'e.g. "Proposal", "Estimate", "Quote" ("" = none)' }, date: { type: 'boolean' },
        rule: { type: 'number', description: 'Line under the letterhead, px (0 = none)' },
        footer: { type: 'string' }, footer_align: { type: 'string', enum: ['center', 'left'] }, footer_line: { type: 'boolean' },
        section_bg: { type: 'string', description: '#rrggbb section header rows' }, section_text: { type: 'string' }, section_subtotals: { type: 'boolean' },
        items_corners: { type: 'number', description: 'Item list corner roundness px (0 = square)' },
      } },
    }, required: ['action'] },
  },
  {
    name: 'propose_saved_descriptions',
    description: 'Add, change or delete saved descriptions of work (used on proposals AND invoices in MidasQuote Pro).',
    input_schema: { type: 'object', properties: {
      add: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' }, price: { type: 'number' } }, required: ['name', 'text'] } },
      edit: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', description: 'current name' }, new_name: { type: 'string' }, text: { type: 'string' }, price: { type: 'number', description: '-1 = no price' } }, required: ['name'] } },
      delete: { type: 'array', items: { type: 'string' }, description: 'names' },
    } },
  },
  {
    name: 'create_image',
    description: 'Make one AI picture after the user confirms (uses 1 image credit). Returns its link.',
    input_schema: { type: 'object', properties: {
      prompt: { type: 'string', description: 'Detailed description of the picture. No text/words in the image unless asked.' },
      shape: { type: 'string', enum: ['square', 'landscape', 'portrait'] },
      use: { type: 'string', enum: ['cover', 'card', 'social', 'measure', 'other'], description: 'measure = how-to-measure guide picture (text-friendly model + our guide style)' },
      project_type: { type: 'string', description: 'measure: project type name it is for' },
      style_reference: { type: 'string', description: 'measure: optional — which library guide to style it on, e.g. "fence", "countertops", "deck"' },
      quote_id: { type: 'string', description: 'card: the quote type id whose card picture this is for (optional)' },
      source_image: { type: 'string', description: 'To enhance/edit a picture the user attached: its link from "[Picture the user attached: …]". The new picture is made FROM it.' },
    }, required: ['prompt'] },
  },
];

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    try {
      if (url.pathname === '/stripe' && request.method === 'POST') return await stripeHook(request, env);
      // Public: the customer widget's "✨ See it in your home" (no login — checked by shop settings + limits).
      if (url.pathname === '/widget-look' && request.method === 'POST') return await widgetLook(request, env);
      if (url.pathname === '/widget-look-ok' && request.method === 'POST') return await widgetLookOk(request, env);
      if (request.method !== 'POST') return json({ error: 'Not found' }, 404);
      const who = await auth(request, env);
      if (!who) return json({ error: 'Login expired — please log in again', code: 'login' }, 401);
      const body = await request.json().catch(() => ({}));
      // Admins viewing another shop (?shop= support view) may act as that shop.
      let shop = who.shop;
      if (who.isAdmin && body.asShop && body.asShop !== shop.token) shop = (await findShop(env, body.asShop)) || shop;
      if (url.pathname === '/status') return json(await status(env, shop, who));
      // Dec 19: samples the shop took off their AI Studio list (shared by the dashboard and Pro).
      if (url.pathname === '/samples-hidden') {
        const list = (Array.isArray(body.hidden) ? body.hidden : []).filter(x => typeof x === 'string' && x.length <= 160).slice(0, 1500);
        await mqImgLocked(shop.id, async () => { const row = await usageRow(env, shop); row.data.hid = [...new Set(list)]; await saveUsage(env, shop, row); });
        return json({ ok: true, hidden: list });
      }
      // Dec 19: saved favourite sample combos for "Try new looks" (dashboard + Pro).
      if (url.pathname === '/favs') {
        const cut = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
        const favs = (Array.isArray(body.favs) ? body.favs : []).slice(0, 30).map(f => ({
          id: cut(f && f.id, 40), name: cut(f && f.name, 60), space: cut(f && f.space, 60), notes: cut(f && f.notes, 600),
          picks: (Array.isArray(f && f.picks) ? f.picks : []).slice(0, 8).map(p => ({ id: cut(p && p.id, 160), label: cut(p && p.label, 120), adjust: cut(p && p.adjust, 200) })).filter(p => p.id),
        })).filter(f => f.name && f.picks.length);
        await mqImgLocked(shop.id, async () => { const row = await usageRow(env, shop); row.data.fav = favs; await saveUsage(env, shop, row); });
        return json({ ok: true, favs });
      }
      if (url.pathname === '/chat') { if (who.pro) return json({ error: 'Not found' }, 404); return await chat(env, shop, who, body); }
      if (url.pathname === '/image') return await image(env, shop, who, body);
      if (url.pathname === '/ad-copy') return await adCopy(env, shop, who, body);
      if (url.pathname === '/claim-bonus') return await claimBonus(env, shop, who);
      if (url.pathname === '/auto-topup') return await autoTopupSet(env, shop, who, body);
      if (url.pathname === '/ad-review') return await adReview(env, shop, who, body);
      if (url.pathname === '/admin/usage') { if (!who.isAdmin || who.pro) return json({ error: 'Admins only' }, 403); return json(await adminUsage(env)); }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: 'Something went wrong — try again in a moment.', detail: String(e && e.message || e).slice(0, 300) }, 500);
    }
  },
};

// ── Login check (same as the proxy's /dash) ─────────────────────────────
async function auth(request, env) {
  const h = request.headers.get('Authorization') || '';
  // Dec 19: MidasQuote Pro (no Memberstack login) — "Pro <shop token>:<Pro key>".
  if (h.startsWith('Pro ')) {
    const [tok, key] = h.slice(4).trim().split(':');
    if (!tok || !key || key.length < 16) return null;
    const hit = MEMO.get('p:' + tok + ':' + key);
    if (hit && hit.exp > Date.now()) return hit.v;
    const d = await at(env, `${env.SHOPS_TABLE}?maxRecords=1&fields%5B%5D=Shop%20name&fields%5B%5D=Plan&fields%5B%5D=Pro%20key&filterByFormula=${encodeURIComponent(`{Shop token} = "${esc(tok)}"`)}`);
    const r = (d.records || [])[0];
    if (!r || String((r.fields || {})['Pro key'] || '').trim() !== key.trim()) return null;
    const out = { shop: { id: r.id, token: tok, name: r.fields['Shop name'] || '', plan: String(r.fields.Plan || '') }, isAdmin: false, pro: true };
    if (MEMO.size > 300) MEMO.clear();
    MEMO.set('p:' + tok + ':' + key, { v: out, exp: Date.now() + 5 * 60 * 1000 });
    return out;
  }
  const jwt = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!jwt) return null;
  const hit = MEMO.get('a:' + jwt);
  if (hit && hit.exp > Date.now()) return hit.v;
  const H = { 'X-API-KEY': env.MEMBERSTACK_SECRET_KEY, 'Content-Type': 'application/json', Accept: 'application/json' };
  const v = await fetch('https://admin.memberstack.com/members/verify-token', { method: 'POST', headers: H, body: JSON.stringify({ token: jwt }) });
  const vd = await v.json().catch(() => null);
  const id = v.ok && vd && vd.data && vd.data.id;
  if (!id) return null;
  const m = await fetch(`https://admin.memberstack.com/members/${encodeURIComponent(id)}`, { headers: H });
  const md = ((await m.json().catch(() => null)) || {}).data || {};
  const meta = md.metaData || {}, cf = md.customFields || {};
  const token = meta.shoptoken || meta.shopToken || cf.shoptoken || cf.shopToken || '';
  if (!token) return null;
  const shop = await findShop(env, token);
  if (!shop) return null;
  const admins = String(env.ADMIN_SHOP_TOKENS || '').split(',').map(s => s.trim()).filter(Boolean);
  const out = { shop, isAdmin: admins.includes(token), memberId: id, email: String(md.auth && md.auth.email || md.email || '') };
  if (MEMO.size > 300) MEMO.clear();
  MEMO.set('a:' + jwt, { v: out, exp: Date.now() + 5 * 60 * 1000 });
  return out;
}

// ── Airtable ────────────────────────────────────────────────────────────
async function at(env, path, init) {
  for (let k = 0; k < 4; k++) {
    const r = await fetch(`https://api.airtable.com/v0/${env.AIRTABLE_BASE_ID}/${path}`, {
      ...(init || {}), headers: { Authorization: `Bearer ${env.AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' },
    });
    if (r.status === 429) { await new Promise(x => setTimeout(x, 800 * (k + 1))); continue; }
    if (!r.ok) throw new Error(`Airtable ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }
  throw new Error('Airtable busy');
}
const esc = v => String(v || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
// Dec 21 (Jordan): the shop picks the monthly limit; 0 = no limit (only its pictures left stop it).
function mqLookCap(cfg) { const c = Number(cfg && cfg.cap); return c === 0 && cfg.cap !== undefined && cfg.cap !== null && cfg.cap !== '' ? Infinity : Math.max(1, Math.min(5000, c || 30)); }
async function findShop(env, token) {
  const d = await at(env, `${env.SHOPS_TABLE}?maxRecords=1&fields%5B%5D=Shop%20name&fields%5B%5D=Plan&filterByFormula=${encodeURIComponent(`{Shop token} = "${esc(token)}"`)}`);
  const r = (d.records || [])[0];
  return r ? { id: r.id, token, name: (r.fields || {})['Shop name'] || '', plan: String((r.fields || {}).Plan || '') } : null;
}
// Free accounts get the allowance once (lifetime); paying shops get it every month.
function isFree(env, shop) {
  const plans = String(env.FREE_PLANS || 'Free Trial,Demo').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return !shop.plan || plans.includes(shop.plan.toLowerCase());
}
async function usageRow(env, shop) {
  const d = await at(env, `${env.AI_USAGE_TABLE}?maxRecords=1&filterByFormula=${encodeURIComponent(`{Shop} = "${esc(shop.id)}"`)}`);
  const r = (d.records || [])[0];
  let data = {};
  try { data = JSON.parse((r && r.fields.Data) || '{}') || {}; } catch (e) { data = {}; }
  if (!r) data.img = Number(env.FREE_IMAGES || 0);
  // Dec 20 (Jordan): every shop — new or already signed up — gets a one-time
  // gift of free pictures to try AI Studio (WELCOME_IMAGES, default 3).
  const gift = Number(env.WELCOME_IMAGES == null ? 3 : env.WELCOME_IMAGES) || 0;
  if (gift > 0 && !data.gift) {
    data.img = (Number(data.img) || 0) + gift; data.gift = gift;
    if (r) { try { await at(env, `${env.AI_USAGE_TABLE}/${r.id}`, { method: 'PATCH', body: JSON.stringify({ fields: { Data: JSON.stringify(data) } }) }); } catch (e) {} }
  }
  if (data.m !== month()) { data.m = month(); data.used = 0; data.imgM = 0; data.n = 0; }
  // Dec 21 (Jordan): paid shops get MONTHLY_IMAGES (default 10) pictures every
  // month — their own bucket (mImg), refreshed each month (no roll-over), used
  // before bought pictures. Starts the moment a shop is on a paid plan.
  if (!isFree(env, shop) && data.mImgM !== month()) { data.mImg = Number(env.MONTHLY_IMAGES == null ? 10 : env.MONTHLY_IMAGES) || 0; data.mImgM = month(); }
  ['used', 'extra', 'img', 'mImg', 'total', 'n', 'imgM', 'imgTotal', 'paid', 'life'].forEach(k => { data[k] = Number(data[k]) || 0; });
  return { id: r && r.id, data };
}
async function saveUsage(env, shop, row) {
  const fields = { Shop: shop.id, 'Shop name': shop.name, Data: JSON.stringify(row.data) };
  if (row.id) await at(env, `${env.AI_USAGE_TABLE}/${row.id}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
  else { const r = await at(env, env.AI_USAGE_TABLE, { method: 'POST', body: JSON.stringify({ fields }) }); row.id = r.id; }
}

// ── ✨ Customer new looks (Dec 20, Jordan) ───────────────────────────────
// The customer widget's "See it in your home": the customer gives name, email
// and phone, adds a photo of their space and picks up to 2 of the shop's own
// options; the picture uses one of the SHOP's credits. Limits: looks per
// customer (setting, default 2, counted by email AND by device), the shop's
// monthly cap (setting, default 30), per-visitor rate limit. Customers may add
// their own instructions (300 characters; the picture service's safety rules apply).
const MQ_WL_HITS = new Map();
async function mqHash(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))); return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join(''); }
// Is the button worth showing? On, paid/trial plan, pictures left, under the cap.
// (Remembered 3 minutes per shop, so busy websites don't hit Airtable.)
const MQ_WL_OK = new Map();
async function widgetLookOk(request, env) {
  const body = await request.json().catch(() => ({}));
  const tok = String(body.shop || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  if (!tok) return json({ ok: false });
  const hit = MQ_WL_OK.get(tok); if (hit && Date.now() - hit.t < 180000) return json({ ok: hit.ok });
  let ok = false;
  try {
    const shop = await findShop(env, tok);
    if (shop && String(shop.plan || '').trim() && String(shop.plan).trim().toLowerCase() !== 'demo') {
      const rec = await at(env, `${env.SHOPS_TABLE}/${shop.id}`);
      let cfg = {}; try { cfg = (JSON.parse(((rec && rec.fields) || {})['Hidden widget tabs'] || '{}') || {}).customerLooks || {}; } catch (e) {}
      if (cfg && cfg.on) {
        await mqAutoTopupMaybe(env, shop).catch(() => null); // 🔁 bring the button back if it can
        const d = (await usageRow(env, shop)).data, m = new Date().toISOString().slice(0, 7);
        const n = d.cl && d.cl.m === m ? (Number(d.cl.n) || 0) : 0;
        ok = imgLeft(d) >= 1 && n < mqLookCap(cfg);
      }
    }
  } catch (e) { ok = false; }
  MQ_WL_OK.set(tok, { t: Date.now(), ok }); if (MQ_WL_OK.size > 3000) MQ_WL_OK.clear();
  return json({ ok });
}
async function widgetLook(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'x', now = Date.now();
  const hits = (MQ_WL_HITS.get(ip) || []).filter(t => now - t < 3600e3);
  if (hits.length >= 8) return json({ error: 'busy', msg: 'Lots of pictures from here in the last hour — try again a bit later.' }, 429);
  hits.push(now); MQ_WL_HITS.set(ip, hits); if (MQ_WL_HITS.size > 5000) MQ_WL_HITS.clear();
  const body = await request.json().catch(() => ({}));
  const tok = String(body.shop || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  if (!tok) return json({ error: 'off' }, 400);
  const shop = await findShop(env, tok);
  if (!shop) return json({ error: 'off' }, 404);
  if (String(shop.plan || '').trim().toLowerCase() === 'demo' || !String(shop.plan || '').trim()) return json({ error: 'off' });
  const rec = await at(env, `${env.SHOPS_TABLE}/${shop.id}`);
  let cfg = {}; try { cfg = (JSON.parse(((rec && rec.fields) || {})['Hidden widget tabs'] || '{}') || {}).customerLooks || {}; } catch (e) {}
  if (!cfg || !cfg.on) return json({ error: 'off' });
  const lead = body.lead || {};
  const email = String(lead.email || '').trim().toLowerCase(), name = String(lead.name || '').trim(), phone = String(lead.phone || '').replace(/[^\d+]/g, '');
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || phone.replace(/\D/g, '').length < 7) return json({ error: 'contact' }, 400);
  const refs = (Array.isArray(body.refs) ? body.refs : []).filter(r => r && /^https:\/\/[^\s]+$/.test(String(r.url || ''))).slice(0, 2).map(r => ({ url: String(r.url).slice(0, 600), label: String(r.label || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120), adjust: String(r.adjust || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) }));
  // Dec 21 (Jordan): customers can say what they want in their own words too.
  const notes = String(body.notes || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  if ((!refs.length && !notes) || !body.source_b64 || String(body.source_b64).length > 1.4e7) return json({ error: 'photo' }, 400);
  const per = Math.max(1, Math.min(10, Number(cfg.per) || 2)), cap = mqLookCap(cfg);
  const month = new Date().toISOString().slice(0, 7), kE = 'e' + await mqHash(email), kD = 'd' + await mqHash(String(body.device || ip));
  await mqAutoTopupMaybe(env, shop).catch(() => null); // 🔁 low or empty? top up before checking
  // Check the limits (the credit itself is taken by image(), and given back if the picture fails).
  const chk = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), d = row.data;
    const cl = d.cl && d.cl.m === month ? d.cl : { m: month, n: 0, c: {} };
    const used = Math.max(cl.c[kE] || 0, cl.c[kD] || 0);
    if (used >= per) return { error: 'limit', per };
    if (cl.n >= cap) return { error: 'cap' };
    // Dec 21 (Jordan): a customer who already started can finish their looks when the
    // shop runs out — the shop owes those pictures (LOOK_OWE_MAX, default 5) and the
    // next pack pays them off. New customers don't get the button while it's at 0.
    if (imgLeft(d) < 1) { if (used >= 1 && -imgLeft(d) < mqOweMax(env)) return { ok: true, used, owe: true }; return { error: 'no_credits' }; }
    return { ok: true, used };
  });
  if (!chk.ok) { if (chk.error === 'cap' || chk.error === 'no_credits') MQ_WL_OK.set(tok, { t: Date.now(), ok: false }); return json(chk); }
  const space = String(body.space || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 40) || 'space';
  const shape = ['portrait', 'landscape', 'square'].includes(body.shape) ? body.shape : 'auto';
  const who = { isAdmin: false, pro: false, widget: true, shop };
  const mask = typeof body.mask_b64 === 'string' && body.mask_b64.length > 100 && body.mask_b64.length < 8e6 && /^[A-Za-z0-9+/=]+$/.test(body.mask_b64) ? body.mask_b64 : ''; // 🎯 the spot the customer painted
  const res = await image(env, shop, who, Object.assign({ task: 'looks', space, source_b64: String(body.source_b64), source_type: String(body.source_type || 'image/jpeg'), refs, prompt: notes, shape }, mask ? { mask_b64: mask } : {}), { owe: !!chk.owe });
  const out = await res.json().catch(() => ({}));
  if (!out.b64) { if (out.error !== 'no_credits') console.error('widget-look failed', shop.id, out.error, out.detail || ''); return json({ error: out.error === 'no_credits' ? 'no_credits' : 'failed', msg: out.error === 'no_credits' ? '' : 'The picture didn’t work this time — try again.', why: out.error === 'no_credits' ? '' : String(out.error || '').slice(0, 160), detail: String(out.detail || '').slice(0, 300), samples: refs.length }); }
  const left = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), d = row.data;
    d.cl = d.cl && d.cl.m === month ? d.cl : { m: month, n: 0, c: {} };
    d.cl.n++; d.cl.c[kE] = (d.cl.c[kE] || 0) + 1; d.cl.c[kD] = (d.cl.c[kD] || 0) + 1;
    const ks = Object.keys(d.cl.c); if (ks.length > 1200) ks.slice(0, ks.length - 1200).forEach(k => delete d.cl.c[k]);
    d.clTotal = (d.clTotal || 0) + 1;
    await saveUsage(env, shop, row);
    return { mine: Math.max(0, per - Math.max(d.cl.c[kE], d.cl.c[kD])), shopImgs: imgLeft(d) };
  });
  return json({ ok: true, b64: out.b64, type: out.type || 'image/png', left: left.mine, low: left.shopImgs <= 3 });
}

// ── 🏁 7-Day Launch Challenge (Dec 20, Jordan) ─────────────────────────────
// The dashboard marks the challenge won (coach.chWon) when the main setup steps
// are done within 7 days of the challenge starting (coach.chStart), and ticks
// bonus goals (coach.g_lead / g_proposal / g_book). The prize is added here only
// once the shop is on a paid plan, and only once (each goal once too).
// ── 🔁 Auto top-up (Dec 21, Jordan) ────────────────────────────────────────
// The shop opts in (pack + most top-ups a month + consent, recorded with date
// and who). When it's down to ATP_AT pictures, the card on file for its
// subscription is charged off-session through Stripe and the pictures are added.
// One charge at a time per shop, an idempotency key per charge, a monthly limit,
// and a declined card waits a day before trying again.
const ATP_AT = 2;
function mqAtpPacks(env) {
  return {
    '90': { count: Number(env.IMAGE_BIG_COUNT || 90), cents: Number(env.ATP_90_CENTS || 2000), label: '90 pictures' },
    '300': { count: Number(env.IMAGE_XL_COUNT || 300), cents: Number(env.ATP_300_CENTS || 6000), label: '300 pictures' },
  };
}
async function mqStripe(env, path, form, idem) {
  const h = { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY };
  let body;
  if (form) { h['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  if (idem) h['Idempotency-Key'] = idem;
  const r = await fetch('https://api.stripe.com/v1/' + path, { method: form ? 'POST' : 'GET', headers: h, body });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, st: r.status, j };
}
async function mqStripeCard(env, cus) {
  const c = await mqStripe(env, `customers/${encodeURIComponent(cus)}`);
  if (!c.ok) return '';
  const inv = c.j.invoice_settings && c.j.invoice_settings.default_payment_method;
  if (inv) return typeof inv === 'string' ? inv : inv.id;
  const subs = await mqStripe(env, `subscriptions?customer=${encodeURIComponent(cus)}&status=all&limit=5`);
  const sub = ((subs.j && subs.j.data) || []).find(x => x && x.default_payment_method && ['active', 'trialing', 'past_due'].includes(x.status));
  if (sub) return typeof sub.default_payment_method === 'string' ? sub.default_payment_method : sub.default_payment_method.id;
  const pms = await mqStripe(env, `payment_methods?customer=${encodeURIComponent(cus)}&type=card&limit=1`);
  const pm = ((pms.j && pms.j.data) || [])[0];
  return pm ? pm.id : (c.j.default_source || '');
}
// Called when pictures are getting used. Safe to call often: it only acts at ≤ ATP_AT left.
async function mqAutoTopupMaybe(env, shop) {
  if (!env.STRIPE_SECRET_KEY || !shop || !shop.id || isFree(env, shop)) return { done: false };
  const month = new Date().toISOString().slice(0, 7), now = Date.now();
  const plan = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), d = row.data, a = d.atp;
    if (!a || !a.on || imgLeft(d) > ATP_AT) return null;
    if (a.m !== month) { a.m = month; a.n = 0; }
    if (a.busy && now - a.busy < 120000) return null;
    if (a.errAt && now - a.errAt < 864e5) return null;
    const pack = mqAtpPacks(env)[a.pack] || mqAtpPacks(env)['90'];
    if ((a.n || 0) >= (Number(a.max) || 1)) { if (a.capM !== month) { a.capM = month; await saveUsage(env, shop, row); } return null; }
    a.busy = now; a.n = (a.n || 0) + 1;
    await saveUsage(env, shop, row);
    return { pack, n: a.n, packId: a.pack };
  });
  if (!plan) return { done: false };
  let err = '', pi = null;
  try {
    const rec = await at(env, `${env.SHOPS_TABLE}/${shop.id}`);
    const cus = String(((rec && rec.fields) || {})['Stripe customer ID'] || '').trim();
    if (!/^cus_/.test(cus)) err = 'No card on file — your card is saved once you pay for a plan.';
    const pm = err ? '' : await mqStripeCard(env, cus);
    if (!err && !pm) err = 'We couldn’t find a card on your account. Update it in Account → Payment method.';
    if (!err) {
      const r = await mqStripe(env, 'payment_intents', {
        amount: String(plan.pack.cents), currency: String(env.ATP_CURRENCY || 'cad'), customer: cus, payment_method: pm,
        off_session: 'true', confirm: 'true', description: `MidasQuote auto top-up — ${plan.pack.label}`,
        'metadata[shop_id]': shop.id, 'metadata[kind]': 'auto_topup', 'metadata[pack]': plan.packId,
      }, `atp-${shop.id}-${month}-${plan.n}`);
      pi = r.j;
      if (!r.ok || !pi || pi.status !== 'succeeded') err = (pi && pi.error && (pi.error.decline_code === 'authentication_required' || pi.error.code === 'authentication_required')) ? 'Your bank wants to confirm this payment — buy a pack once by hand and auto top-up will work after that.' : ((pi && pi.error && pi.error.message) || 'Your card was declined.');
    }
  } catch (e) { err = 'Auto top-up couldn’t reach the payment service — it will try again later.'; }
  const ok = !err;
  await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), d = row.data, a = d.atp || {};
    a.busy = 0;
    if (ok) {
      d.img = (Number(d.img) || 0) + plan.pack.count; d.paid = (Number(d.paid) || 0) + plan.pack.cents;
      a.err = ''; a.errAt = 0; a.last = { t: new Date().toISOString(), pack: plan.packId, cents: plan.pack.cents, pi: (pi && pi.id) || '' };
      a.log = [a.last].concat(Array.isArray(a.log) ? a.log : []).slice(0, 12);
    } else { a.n = Math.max(0, (a.n || 1) - 1); a.err = err; a.errAt = Date.now(); }
    d.atp = a; await saveUsage(env, shop, row);
  });
  return { done: ok, err };
}
async function autoTopupSet(env, shop, who, body) {
  if (who.pro) return json({ error: 'Not found' }, 404);
  if (!env.STRIPE_SECRET_KEY) return json({ error: 'Auto top-up isn’t available yet.' }, 400);
  const packs = mqAtpPacks(env), on = !!body.on;
  if (on) {
    if (who.isAdmin && shop.id !== who.shop.id) return json({ error: 'Only the shop owner can turn this on (it charges their card).' }, 403);
    if (body.agree !== true) return json({ error: 'Tick the box to agree first.' }, 400);
    if (isFree(env, shop)) return json({ error: 'Auto top-up is for paid plans.' }, 400);
    const rec = await at(env, `${env.SHOPS_TABLE}/${shop.id}`);
    if (!/^cus_/.test(String(((rec && rec.fields) || {})['Stripe customer ID'] || ''))) return json({ error: 'We don’t have a card on file for you yet.' }, 400);
  }
  const res = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), a = row.data.atp || {};
    a.on = on;
    if (body.pack && packs[String(body.pack)]) a.pack = String(body.pack);
    if (!packs[a.pack]) a.pack = '90';
    if (body.max != null) a.max = Math.max(1, Math.min(5, Number(body.max) || 1));
    if (!a.max) a.max = 2;
    if (on) { a.at = new Date().toISOString(); a.by = String(who.email || who.memberId || '').slice(0, 120); a.err = ''; a.errAt = 0; }
    row.data.atp = a; await saveUsage(env, shop, row);
    return row.data;
  });
  if (on) await mqAutoTopupMaybe(env, shop); // already low? top up now
  return json({ ok: true, status: statusOf(env, shop, who, (await usageRow(env, shop)).data) });
}

async function claimBonus(env, shop, who) {
  // Read the shop fresh: the plan may have changed minutes ago (just subscribed).
  const rec = await at(env, `${env.SHOPS_TABLE}/${shop.id}`);
  shop = Object.assign({}, shop, { plan: String(((rec && rec.fields) || {}).Plan || shop.plan || '') });
  if (isFree(env, shop)) return json({ ok: false, reason: 'subscribe' });
  let coach = {}; try { coach = (JSON.parse(((rec && rec.fields) || {})['Hidden widget tabs'] || '{}') || {}).coach || {}; } catch (e) {}
  const start = Date.parse(coach.chStart || '') || Date.parse((rec && rec.createdTime) || '') || 0, won = Date.parse(coach.chWon || '') || 0;
  const fair = won && start && won >= start - 864e5 && won - start <= 7.5 * 864e5;
  const goals = ['lead', 'proposal', 'book'].filter(k => coach['g_' + k]);
  if (!fair) return json({ ok: false, reason: 'not-won' });
  const out = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop), d = row.data, got = { images: 0, help: false, goals: [] };
    d.ch = (d.ch && typeof d.ch === 'object') ? d.ch : {};
    if (!d.ch.main) { const n = Number(env.CHALLENGE_IMAGES == null ? 20 : env.CHALLENGE_IMAGES) || 0; d.img += n; got.images += n; d.extra += allowance(env); got.help = true; d.ch.main = new Date().toISOString(); }
    goals.forEach(k => { if (!d.ch[k]) { const n = Number(env.CHALLENGE_GOAL_IMAGES == null ? 5 : env.CHALLENGE_GOAL_IMAGES) || 0; d.img += n; got.images += n; got.goals.push(k); d.ch[k] = new Date().toISOString(); } });
    if (got.images || got.help) await saveUsage(env, shop, row);
    return { got, data: d };
  });
  return json({ ok: true, got: out.got, claimed: Object.keys(out.data.ch || {}), status: statusOf(env, shop, who, out.data) });
}

// ── Allowance ───────────────────────────────────────────────────────────
// Pictures left = this month's included pictures + bought/gift pictures.
function imgLeft(d) { return (Number(d.mImg) || 0) + (Number(d.img) || 0); }
function imgTake(d) { if ((Number(d.mImg) || 0) > 0) { d.mImg -= 1; return 'm'; } d.img -= 1; return 'b'; }
function imgGive(d, from) { if (from === 'm') d.mImg = (Number(d.mImg) || 0) + 1; else d.img += 1; }
function allowance(env) { return Number(env.MONTHLY_ALLOWANCE_CENTS || 400); }
// How much of the free allowance is spent: this month (paid shops) or ever (free shops).
function spent(env, shop, d) { return isFree(env, shop) ? d.life : d.used; }
function left(env, shop, d) { return Math.max(0, allowance(env) - spent(env, shop, d)) + Math.max(0, d.extra); }
function payLink(base, shop) { return base ? base + (base.includes('?') ? '&' : '?') + 'client_reference_id=' + encodeURIComponent(shop.id) : ''; }
function statusOf(env, shop, who, d) {
  const al = allowance(env);
  return {
    pctUsed: who.isAdmin ? 0 : Math.min(100, Math.round(Math.min(spent(env, shop, d), al) / al * 100)),
    extraLeftPct: Math.round(Math.max(0, d.extra) / Math.max(1, Number(env.TOPUP_CENTS || 300)) * 100),
    canChat: who.isAdmin || left(env, shop, d) > 0.5,
    free: isFree(env, shop),
    autoTopup: env.STRIPE_SECRET_KEY ? (() => { const a = d.atp || {}, m = new Date().toISOString().slice(0, 7); return { ready: true, on: !!a.on, pack: a.pack || '90', max: Number(a.max) || 2, n: a.m === m ? (a.n || 0) : 0, err: a.err || '', last: a.last || null, capHit: a.capM === m, at: a.at || '', packs: mqAtpPacks(env) }; })() : { ready: false },
    images: who.isAdmin ? 999 : Math.max(0, imgLeft(d)), owedImages: who.isAdmin ? 0 : Math.max(0, -imgLeft(d)), monthlyImages: Number(d.mImg) || 0, monthlyImagesEach: isFree(env, shop) ? 0 : Number(env.MONTHLY_IMAGES == null ? 10 : env.MONTHLY_IMAGES) || 0, boughtImages: Math.max(0, Number(d.img) || 0),
    tried: (Number(d.imgTotal) || 0) > 0, gift: Number(d.gift) || 0,
    looksM: d.cl && d.cl.m === new Date().toISOString().slice(0, 7) ? (Number(d.cl.n) || 0) : 0, looksTotal: Number(d.clTotal) || 0,
    topupUrl: payLink(env.STRIPE_TOPUP_LINK, shop),
    imagePackUrl: payLink(env.STRIPE_IMAGE_LINK, shop),
    imagePackCount: Number(env.IMAGE_PACK_COUNT || 20),
    topupBigUrl: payLink(env.STRIPE_TOPUP_BIG_LINK, shop),
    imageBigUrl: payLink(env.STRIPE_IMAGE_BIG_LINK, shop),
    imageBigCount: Number(env.IMAGE_BIG_COUNT || 90),
    imageXlUrl: payLink(env.STRIPE_IMAGE_XL_LINK, shop),
    imageXlCount: Number(env.IMAGE_XL_COUNT || 300),
    admin: who.isAdmin,
    hiddenSamples: Array.isArray(d.hid) ? d.hid : [],
    favs: Array.isArray(d.fav) ? d.fav : [],
  };
}
async function status(env, shop, who) { const row = await usageRow(env, shop); return statusOf(env, shop, who, row.data); }
function charge(env, shop, d, cents) {
  // Free allowance first (monthly for paid shops, once-ever for free ones), then paid top-up credit.
  const fromFree = Math.max(0, Math.min(cents, allowance(env) - spent(env, shop, d)));
  d.used += cents; // everything spent this month (for your report)
  if (isFree(env, shop)) d.life += cents; else d.life += fromFree; // lifetime free use
  d.extra = Math.max(0, d.extra - (cents - fromFree));
  d.total += cents;
}

// ── Chat ────────────────────────────────────────────────────────────────
async function chat(env, shop, who, body) {
  const row = await usageRow(env, shop);
  const st = statusOf(env, shop, who, row.data);
  if (!st.canChat) return json({ error: 'limit', status: st });
  let messages = Array.isArray(body.messages) ? body.messages : [];
  // Keep the conversation a sensible size: last 40 turns, long texts trimmed.
  messages = messages.slice(-40).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: (Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }]).map(b => {
      if (b.type === 'text') return { type: 'text', text: String(b.text || '').slice(0, 6000) };
      if (b.type === 'tool_result') return { type: 'tool_result', tool_use_id: b.tool_use_id, content: String(typeof b.content === 'string' ? b.content : JSON.stringify(b.content)).slice(0, 32000) };
      if (b.type === 'tool_use') return { type: 'tool_use', id: b.id, name: b.name, input: b.input || {} };
      // Pictures the user attached (screenshots, photos) — by link only.
      if (b.type === 'image' && m.role !== 'assistant' && b.source && b.source.type === 'url' && /^https:\/\/[^\s]+$/.test(String(b.source.url || ''))) return { type: 'image', source: { type: 'url', url: String(b.source.url) } };
      return null;
    }).filter(Boolean),
  })).filter(m => m.content.length);
  while (messages.length && (messages[0].role !== 'user' || messages[0].content.some(b => b.type === 'tool_result'))) messages.shift();
  { let keep = 3; for (let i = messages.length - 1; i >= 0; i--) messages[i].content = messages[i].content.map(b => b.type !== 'image' ? b : (keep-- > 0 ? b : { type: 'text', text: '[an earlier picture — no longer attached]' })); }
  if (!messages.length) return json({ error: 'Empty message' }, 400);
  const ctxLine = `\n\nTHIS SHOP: "${String(body.shopName || shop.name).slice(0, 80)}". The user is on the [${String(body.page || '').slice(0, 30)}] page. Today is ${new Date().toISOString().slice(0, 10)}.${body.extraContext ? ' ' + String(body.extraContext).slice(0, 600) : ''}`;
  const provider = (env.AI_PROVIDER || 'anthropic').toLowerCase();
  const model = env.AI_MODEL || (provider === 'openai' ? 'gpt-5.6-terra' : 'claude-sonnet-5-5');
  const r = provider === 'openai' ? await callOpenAI(env, model, messages, ctxLine) : await callAnthropic(env, model, messages, ctxLine);
  const prices = Object.assign({}, PRICES, (() => { try { return JSON.parse(env.PRICES_JSON || '{}'); } catch (e) { return {}; } })());
  const p = prices[model] || FALLBACK_PRICE;
  const u = r.usage;
  const cents = (u.in * p.in + u.out * p.out + u.cr * p.cr + u.cw * p.cw) / 1e6 * 100;
  if (!who.isAdmin) charge(env, shop, row.data, cents); else row.data.total += cents;
  row.data.n++;
  await saveUsage(env, shop, row);
  // Dec 2026: a reply that hit the length limit can end in a half-written
  // card (tool call) — that would break the chat. Drop the unfinished card
  // and tell the dashboard, which asks the AI to do it in smaller parts.
  let content = r.content || [], cut = false;
  if (r.stop === 'max_tokens' || r.stop === 'length') {
    cut = true;
    content = content.filter(b => b.type !== 'tool_use');
  }
  return json({ content, stop: r.stop, cut, status: statusOf(env, shop, who, row.data) });
}

async function callAnthropic(env, model, messages, ctxLine) {
  // Cache the long, unchanging parts (instructions + tools) and the conversation so far.
  const msgs = JSON.parse(JSON.stringify(messages));
  const last = msgs[msgs.length - 1];
  if (last && last.content.length) last.content[last.content.length - 1].cache_control = { type: 'ephemeral' };
  const tools = TOOLS.map((t, i) => i === TOOLS.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t);
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: Number(env.MAX_OUTPUT_TOKENS || 12000), system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: ctxLine }], tools, messages: msgs }),
  });
  const d = await res.json();
  if (!res.ok) throw new Error('AI ' + res.status + ' ' + JSON.stringify(d).slice(0, 300));
  const us = d.usage || {};
  return {
    content: (d.content || []).filter(b => b.type === 'text' || b.type === 'tool_use').map(b => b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: b.input }),
    stop: d.stop_reason,
    usage: { in: us.input_tokens || 0, out: us.output_tokens || 0, cr: us.cache_read_input_tokens || 0, cw: us.cache_creation_input_tokens || 0 },
  };
}

async function callOpenAI(env, model, messages, ctxLine) {
  const out = [{ role: 'system', content: SYSTEM + ctxLine }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
      const calls = m.content.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      m.content.filter(b => b.type === 'tool_result').forEach(b => out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content }));
      const text = m.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
      const imgs = m.content.filter(b => b.type === 'image').map(b => ({ type: 'image_url', image_url: { url: b.source.url } }));
      if (imgs.length) out.push({ role: 'user', content: [...(text ? [{ type: 'text', text }] : []), ...imgs] });
      else if (text) out.push({ role: 'user', content: text });
    }
  }
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: out, max_completion_tokens: Number(env.MAX_OUTPUT_TOKENS || 12000), tools: TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) }),
  });
  const d = await res.json();
  if (!res.ok) throw new Error('AI ' + res.status + ' ' + JSON.stringify(d).slice(0, 300));
  const msg = (d.choices && d.choices[0] && d.choices[0].message) || {};
  const content = [];
  if (msg.content) content.push({ type: 'text', text: msg.content });
  (msg.tool_calls || []).forEach(c => { let input = {}; try { input = JSON.parse(c.function.arguments || '{}'); } catch (e) {} content.push({ type: 'tool_use', id: c.id, name: c.function.name, input }); });
  const us = d.usage || {};
  const cached = (us.prompt_tokens_details && us.prompt_tokens_details.cached_tokens) || 0;
  const fin = d.choices && d.choices[0] && d.choices[0].finish_reason;
  return { content, stop: fin === 'length' ? 'length' : content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { in: (us.prompt_tokens || 0) - cached, out: us.completion_tokens || 0, cr: cached, cw: 0 } };
}

// ── Pictures ────────────────────────────────────────────────────────────
// Dec 12 (Jordan): six pictures asked for at once only took 1 credit. Each
// request read the balance (18), spent a minute making its picture, then
// saved 18 - 1 -- so they all overwrote each other. Now the credit is taken
// BEFORE the picture is made, one request at a time per shop, from a fresh
// read; a picture that fails gives its credit back the same way.
const MQ_IMG_LOCK = new Map();
async function mqImgLocked(shopId, fn) {
  const prev = MQ_IMG_LOCK.get(shopId) || Promise.resolve();
  let release; const mine = new Promise(r => { release = r; });
  const chain = prev.then(() => mine);
  MQ_IMG_LOCK.set(shopId, chain);
  await prev.catch(() => {});
  try { return await fn(); }
  finally { release(); if (MQ_IMG_LOCK.get(shopId) === chain) MQ_IMG_LOCK.delete(shopId); }
}
const mqImgOut = (o, st) => ({ o, st: st || 200 });
// ── AI Studio (Dec 19, Jordan) ──────────────────────────────────────────
// Three guided jobs, made at HIGH quality (realism is the point); quoter /
// chat pictures stay at the normal quality.
//   ad    — an ad picture from their photo, with clean space for the
//           headline + logo (Design Studio adds the real logo and text).
//   real  — a 3D rendering (Mozaik, Cabinet Vision, 2020…) → a real photo.
//   looks — the customer's photo with the shop's samples swapped in.
// Pictures come in as { b64, type, label } (picture 1 = the main photo).
const MQ_STUDIO_TASKS = ['ad', 'adfull', 'real', 'looks', 'tweak'];
// Dec 19 (Jordan): stop "weird quirks" like two upper doors blending into one.
// Works for any trade: every separate piece is counted and kept separate.
const MQ_SPOT_RULE = 'ONLY change the area marked by the mask (the spot that was painted) — put the changes and any added items there. Everything outside that spot must stay exactly as it is in picture 1.';
const MQ_GRID_RULE = `Before changing anything, map picture 1 in your mind as a grid and count every separate piece: each cabinet box, door, drawer front, panel, filler and gap; each window, opening, appliance and fixture; each board, plank, tile, slab seam, siding course, shingle, railing post and trim piece. Keep that exact count, position, size, spacing and alignment. Every separate piece stays separate, with its own visible edges, seams, gaps and reveals — never merge two pieces into one, never split one into two, never add or remove any. When a new style, profile or pattern is applied, apply it to EACH piece on its own, at that piece's own size and shape. Straight lines stay straight and parallel, corners stay square, perspective stays correct. No melted, warped or blurry areas.`;
function mqStudioPrompt(task, body, labels, pics) {
  const notes = String(body.prompt || '').trim().slice(0, 1500);
  pics = pics || [];
  const keep = 'Keep everything else exactly the same: the layout, walls, ceiling, floor, windows, room doors, appliances, furniture, decor, camera angle, framing, perspective and lighting. Only change what is listed above. Do not add, remove, move or resize anything else. Photorealistic, natural light and shadows, real textures, sharp detail. No text, no watermarks, no logos.';
  if (task === 'real') {
    // Dec 19 (Jordan): it sharpened the render but still looked like a render.
    // Ask for a re-shoot by a photographer, not a clean-up, and (in "Real photo"
    // mode) give the picture AI room to change surfaces, light and texture.
    const close = body.real_mode === 'close';
    const light = body.real_light === 'evening'
      ? 'warm evening light: lamps and under-cabinet lights glowing, soft warm pools of light, deeper shadows, dusk outside the windows'
      : body.real_light === 'bright'
        ? 'bright, airy daylight: soft and even, light-filled, gentle shadows, an editorial magazine look'
        : 'natural daylight from the windows, falling off realistically across the room, with soft directional shadows';
    return `Picture 1 is a 3D rendering from kitchen / cabinet design software. Re-create it as a REAL PHOTOGRAPH of the finished, built space — as if a professional interior photographer shot it on a full-frame camera with a 24 mm lens. It must NOT look like a rendering, a 3D model or CGI.
Keep the design exactly: the same layout, every cabinet, door, drawer, panel, appliance, fixture, window and opening in the same place, size and proportion, the same door styles and hardware, the same colours and materials, and the same camera angle and framing.
${close ? 'Stay very close to the drawing: keep every line where it is and only make the surfaces, light and shadows real.' : 'You may fully replace how every surface looks so it reads as real — only the design must stay the same.'}
Make it photographic:
- Real materials: visible wood grain that varies board to board, painted cabinet finishes with a soft sheen and tiny reflections, natural stone or quartz with real speckle and veining, metal hardware with highlights, glass with reflections.
- Real light: ${light}. Contact shadows where cabinets meet the floor and counters, soft shadows under the upper cabinets, light bouncing off surfaces.
- Real-world detail: slight imperfections, natural colour variation, depth of field, a faint camera grain — nothing perfectly flat, uniform or plastic-looking. No outlines, no flat CG shading, no blur or smearing.
- Fill the whole frame with the room itself: finish walls, ceiling and floor naturally where the drawing is blank, plain white or cut off, and drop any white margins, software interface, labels or measurements.
${body.real_life ? 'Add a little life, tastefully: a small plant, a bowl of fruit or a cutting board, a tea towel — as in a real home. Nothing that hides the cabinets.\n' : 'Keep the counters clear and tidy, like a finished job before move-in.\n'}If picture 1 is a photo of a screen (a laptop, monitor, tablet or phone showing the drawing), use ONLY the drawing on the screen: no screen, device, desk, glare or screen pixels. No text, no watermarks.
${MQ_GRID_RULE}${notes ? `\nThe shop's instructions — follow these exactly: ${notes}` : ''}${body._fix ? `\n${body._fix}` : ''}`;
  }
  if (task === 'looks') {
    // Dec 19 (Jordan): "use this style but change the colour" — a sample sets
    // the style; the shop's own words win over the sample's colour/finish.
    const space = String(body.space || '').trim().slice(0, 80) || 'space';
    const changes = labels.slice(1).map((l, i) => {
      const adj = (pics[i + 1] && pics[i + 1].adjust) || '';
      return adj
        ? `- ${l || 'the matching surface'}: use picture ${i + 2} for the STYLE (door/panel profile, shape, pattern, texture), BUT ${adj}. This instruction overrides the colour and finish in picture ${i + 2}.`
        : `- ${l || 'the matching surface'}: make it match picture ${i + 2} exactly (same colour, pattern, texture, style and finish). If picture 1 has nothing like it yet (an item such as planters, lights, furniture, a fence or a pergola), ADD it — clearly visible, realistic size, in a natural spot.`;
    }).join('\n');
    // Dec 21 (Jordan: "chose stamped driveway and it definitely didn't do a stamped
    // driveway"): the old "keep the floor the same" rule beat the change on outdoor
    // photos, and sample photos of a whole house confused it. Say plainly that the
    // change must be obvious, that only the sample's product is copied, and that the
    // keep-list never covers what's being changed.
    return `Picture 1 is a real photo of a customer's ${space}. Show it with these changes — they are the whole point, so make EVERY one clearly and obviously visible (never skip one), over the entire surface it belongs on:
${changes || '- (see the instructions below)'}
How to read the sample pictures: each one shows a product or material, often on a different house or room. Copy ONLY that product — its pattern, colour, texture and finish — never the rest of that scene. Put it where it belongs in picture 1 and cover that whole area: a driveway, patio, walkway or floor material replaces the existing ground or floor surface; a door style goes on the matching doors; siding, brick or paint goes on the walls; a countertop goes on the counters; planters, lights or other items are added where they naturally fit. If picture 1 already has a plain version of that surface (for example plain grey concrete), it must clearly become the new material (for example stamped, coloured concrete with its pattern visible).
${notes ? `Instructions — follow these exactly, even where they differ from the sample pictures: ${notes}\n` : ''}${body.mask_b64 ? MQ_SPOT_RULE + '\n' : ''}Everything that is NOT being changed stays exactly the same: the rest of the building or room, windows, furniture, appliances, decor, plants, sky, camera angle, framing, perspective and lighting. Do not add, remove, move or resize anything else. Photorealistic, natural light and shadows, real textures, sharp detail. No text, no watermarks, no logos.
${MQ_GRID_RULE}${body._fix ? `\n${body._fix}` : ''}`;
  }
  if (task === 'tweak' && body.ad_text) {
    return `Picture 1 is a finished advertisement we made earlier. Change ONLY this, exactly as asked: ${notes || '(no change given)'}
Keep everything else exactly the same: the layout, photo, logo, colours, fonts and the position of every text block. Keep every word exactly as it is and spelled exactly the same, unless the change above asks for different words. The words currently on the ad are: ${String(body.ad_text).slice(0, 600)}. Any new or changed words must be spelled exactly as given, crisp and legible. No watermarks.`;
  }
  if (task === 'tweak') {
    return `Picture 1 is a picture we made earlier. Change ONLY this, exactly as asked: ${notes || '(no change given)'}
${pics.length > 2 ? `Pictures 2–${pics.length} are the samples it was made from: keep their style unless the change above says otherwise. ` : pics.length === 2 ? 'Picture 2 is the sample it was made from: keep its style unless the change above says otherwise. ' : ''}${body.mask_b64 ? MQ_SPOT_RULE + ' ' : ''}Keep everything else exactly the same: layout, every cabinet, surface and object, the camera angle, framing and lighting. Photorealistic. No text, no watermarks, no logos.
${MQ_GRID_RULE}${body._fix ? `\n${body._fix}` : ''}`;
  }
  const style = String(body.style || '').trim().slice(0, 200);
  const trade = String(body.trade || 'home renovation').slice(0, 80);
  const scene = String(body.scene || '').trim().slice(0, 300);
  const idx = lab => { const k = pics.findIndex(p => p.label === lab); return k < 0 ? 0 : k + 1; };
  const photoN = idx('main'), logoN = idx('logo'), layoutN = idx('layout');
  const sayNotes = (extra) => notes ? `\nThe shop's instructions — follow these exactly, even where they change anything above${extra}: ${notes}` : '';
  // Dec 19 (Jordan): several photos in one ad — before/after, a badge, a collage.
  const ROLE = {
    main: n => `Picture ${n} is the shop's real project photo`,
    before: n => `Picture ${n} is the BEFORE photo (the space before the work)`,
    after: n => `Picture ${n} is the AFTER photo (the finished work)`,
    collage: n => `Picture ${n} is another real project photo`,
    product: n => `Picture ${n} is a product or sample to feature — show it as it really is`,
    custom: n => `Picture ${n} is`,
    badge: n => `Picture ${n} is a badge / sticker / award: place it on the ad EXACTLY as it is — same shape, colours and any words on it, not redrawn, not distorted — like a sticker in a corner`,
  };
  // A photo's label comes as "ad:<role>|<words to show on it>" (main photo: body.main_label).
  const roleOf = (p, i) => i === photoN - 1 ? (ROLE[body.main_role] ? body.main_role : 'main') : String(p.label || '').startsWith('ad:') ? String(p.label).slice(3).split('|')[0] : '';
  const labOf = (p, i) => String(i === photoN - 1 ? (body.main_label || '') : String(p.label || '').startsWith('ad:') ? String(p.label).split('|').slice(1).join('|') : '').replace(/["\u0000-\u001f]/g, ' ').trim().slice(0, 40);
  const shots = pics.map((p, i) => ({ n: i + 1, role: roleOf(p, i), lab: labOf(p, i) })).filter(x => ROLE[x.role]);
  const realShots = shots.filter(x => x.role !== 'badge');
  const printed = shots.filter(x => x.lab && x.role !== 'custom');
  const lay = String(body.ad_layout || 'auto');
  const words = task === 'adfull';
  const isBA = lay === 'beforeafter' || (lay === 'auto' && shots.some(x => x.role === 'before') && shots.some(x => x.role === 'after'));
  // "Something else…": the shop describes the photo in its own words (not printed on the ad).
  const say = x => x.role === 'custom'
    ? `Picture ${x.n} is ${x.lab || 'a photo the shop wants in the ad'} — use it in the ad the way that description suggests, keeping it true to the photo`
    : ROLE[x.role](x.n) + (x.lab ? (words ? ` — show the label “${x.lab}” on it` : ` (it is “${x.lab}”)`) : '');
  const customLay = String(body.ad_layout_text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
  const layout = lay === 'custom' && customLay
    ? `Lay the photos out like this: ${customLay}.`
    : lay === 'steps'
    ? `Lay the photos out as a clear step-by-step sequence in this order (${shots.filter(x => x.role !== 'badge').map(x => 'picture ' + x.n).join(' → ')}), left to right or top to bottom, same size, with subtle arrows or numbers between them${words ? '' : ' (no words — labels are added afterwards)'}.`
    : isBA
    ? `Lay it out as a clear BEFORE / AFTER: the before photo on the left (or top) and the after photo on the right (or bottom), same size, with a clean dividing line${words ? ', each with a small crisp label “BEFORE” and “AFTER”' : ' (no words — labels are added afterwards)'}.`
    : lay === 'collage' || (lay === 'auto' && realShots.length > 1)
      ? `Arrange the real photos as a clean, modern collage (a tidy grid with thin even gaps, the best photo biggest).`
      : '';
  const hero = shots.length > 1 || (shots.length && !photoN) || (shots.length === 1 && shots[0].role === 'custom')
    ? `${realShots.length ? '' : `Create a beautiful, realistic hero photo of finished ${trade} work${scene ? ': ' + scene : ''}. `}${shots.map(say).join('. ')}. Use every one of them. Keep the real work in each photo recognisable and true to it — same products, colours and layout — but make it magazine-quality: beautiful lighting, clean composition, inviting mood. ${layout}`
    : photoN
    ? `${ROLE[body.main_role] && body.main_role !== 'badge' && body.main_role !== 'custom' ? say({ n: photoN, role: body.main_role, lab: labOf(pics[photoN - 1], photoN - 1) }) : `Picture ${photoN} is the shop's real project photo`}: make it the hero image. Keep the real work recognisable and true to it — same products, colours and layout — but make it magazine-quality: beautiful lighting, clean composition, inviting mood.`
    : `Create a beautiful, realistic hero photo of finished ${trade} work${scene ? ': ' + scene : ''} — magazine-quality lighting and composition, inviting mood.`;
  if (task === 'adfull') {
    // Dec 19 (Jordan): the AI designs the WHOLE ad, words and logo included.
    const c = body.copy || {};
    const w = (k, n) => String(c[k] || '').replace(/["\u0000-\u001f]/g, ' ').trim().slice(0, n);
    const lines = [['Headline', w('headline', 80)], ['Supporting line', w('sub', 140)], ['Button / call to action', w('cta', 40)], ['Contact line', w('contact', 90)], ...(logoN || body.logo_spot ? [] : [['Business name', w('name', 60)]]), ...(printed.length ? [['Photo labels', printed.map(x => x.lab).join(' / ')]] : isBA ? [['Photo labels', 'BEFORE / AFTER']] : [])].filter(x => x[1]);
    const brand = /^#[0-9a-f]{6}$/i.test(body.brand || '') ? body.brand : '';
    return `Design a complete, finished, professional advertisement for "${w('name', 60) || 'the business'}", a ${trade} business. It must look like it was made by a top design agency — premium, modern and scroll-stopping.
${hero}${scene && photoN ? ` Mood / scene direction: ${scene}.` : ''}
${body.logo_spot ? `Leave a clean, calm, uncluttered empty area ${({ tr: 'in the TOP-RIGHT corner', bl: 'in the BOTTOM-LEFT corner', br: 'in the BOTTOM-RIGHT corner', tc: 'at the TOP CENTRE' })[body.logo_pos] || 'in the TOP-LEFT corner'} (about a quarter of the width, a plain light or dark background) — the shop's real logo is placed there afterwards. Do NOT draw any logo, emblem, monogram or the business name as a logo anywhere.\n` : logoN ? `Picture ${logoN} is the shop's logo: place it on the ad exactly as it is — same shape, colours and lettering, not redrawn, not distorted — clearly visible in a corner or near the top.\n` : ''}${layoutN ? `Picture ${layoutN} is a layout reference: follow its layout, its type style and where its text blocks and button sit — but use the hero photo and the words below (ignore the words in the reference).\n` : ''}${style ? `Style: ${style}.\n` : ''}${brand ? `Brand colour: ${brand} — use it for the button and accents.\n` : ''}The ad must show exactly this text, spelled exactly as written, and no other words:
${lines.map(([k, v]) => `- ${k}: "${v}"`).join('\n')}
Typography: crisp, highly legible, strong hierarchy (big headline, smaller supporting line, a clear button), generous margins, perfectly aligned. Never put text over busy parts of the photo — use a soft gradient, a solid panel or clean space behind it. No watermarks, no placeholder text, no extra words, no extra logos.${sayNotes(' (but every word on the ad must still be exactly the text above)')}`;
  }
  // ad (Design Studio adds the real logo and words on top)
  const zoneW = String(body.text_zone || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 240);
  return `Make a polished, eye-catching advertising photo for a ${trade} business. ${hero}${scene && photoN ? ` Mood / scene direction: ${scene}.` : ''}${style ? ` Style: ${style}.` : ''}
${zoneW ? `The design's words, button and logo will sit over ${zoneW}. Keep that area calm and simple (soft, even background — no busy detail, no bright highlights, no important objects there) so words read clearly on top.` : `Leave calm, uncluttered space ${body.space_for === 'bottom' ? 'along the bottom' : body.space_for === 'left' ? 'on the left side' : 'across the top'} for a headline, and a clear corner for a logo.`} Do NOT write any words, letters, numbers or logos in the picture.${sayNotes(' (except: still no words or logos in the picture — those are added afterwards)')}`;
}
async function mqStudioPictures(body) {
  const out = [];
  const list = [].concat(body.source_b64 ? [{ b64: body.source_b64, type: body.source_type, label: 'main' }] : []).concat(Array.isArray(body.refs) ? body.refs : []).slice(0, 6);
  for (const p of list) {
    try {
      let buf = null;
      if (p && p.b64 && String(p.b64).length < 2.7e7) { const bin = atob(String(p.b64)); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); buf = u8.buffer; }
      else if (p && /^https:\/\/[^\s]+$/.test(String(p.url || ''))) { const r = await fetch(String(p.url)); if (r.ok) buf = await r.arrayBuffer(); }
      if (!buf || buf.byteLength > 2e7) continue;
      const h = new Uint8Array(buf.slice(0, 12));
      const ct = h[0] === 0xFF && h[1] === 0xD8 ? 'image/jpeg' : h[0] === 0x89 && h[1] === 0x50 ? 'image/png' : (h[8] === 0x57 && h[9] === 0x45 && h[10] === 0x42 && h[11] === 0x50) ? 'image/webp' : '';
      if (!ct) continue;
      out.push({ buf, ct, label: String((p && p.label) || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120), adjust: String((p && p.adjust) || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) });
    } catch (e) {}
  }
  return out;
}
function mqImgQuality(env, body) { return MQ_STUDIO_TASKS.includes(body && body.task) ? (env.IMAGE_QUALITY_STUDIO || 'high') : (env.IMAGE_QUALITY || 'medium'); }
function mqImgCents(env, body) {
  const n = (body && body.source_b64 ? 1 : 0) + (body && Array.isArray(body.refs) ? Math.min(6, body.refs.length) : 0) + (body && body.source_image ? 1 : 0);
  return Math.round(((IMAGE_CENTS[mqImgQuality(env, body)] || 2) + n * IMAGE_IN_CENTS) * 10) / 10;
}
function mqOweMax(env) { return Math.max(0, Math.min(50, Number(env.LOOK_OWE_MAX == null ? 5 : env.LOOK_OWE_MAX) || 0)); }
async function image(env, shop, who, body, opts) {
  const cents = mqImgCents(env, body);
  const res = await mqImgLocked(shop.id, async () => {
    const row = await usageRow(env, shop);
    if (!who.isAdmin && imgLeft(row.data) < 1 && !(opts && opts.owe && -imgLeft(row.data) < mqOweMax(env))) return { none: true, row };
    const from = who.isAdmin ? '' : imgTake(row.data);
    row.data.imgM++; row.data.imgTotal++; row.data.total += cents;
    await saveUsage(env, shop, row);
    return { row, from };
  });
  if (res.none) return json({ error: 'no_credits', status: statusOf(env, shop, who, res.row.data) });
  const atpP = who.isAdmin ? null : mqAutoTopupMaybe(env, shop).catch(() => null); // 🔁 low? top up while the picture is made
  let out;
  try { out = await imageMake(env, shop, who, body); }
  catch (e) { console.error('image', e && e.message); out = mqImgOut({ error: 'The picture service is busy — try again.' }); }
  const ok = !!(out && out.o && out.o.b64);
  // Fresh read for the answer; a failed picture gets its credit back.
  if (atpP) await atpP;
  const row = await mqImgLocked(shop.id, async () => {
    const r = await usageRow(env, shop);
    if (ok && out.o.extraCents) { r.data.total += out.o.extraCents; await saveUsage(env, shop, r); }
    if (!ok) {
      if (!who.isAdmin) imgGive(r.data, res.from);
      r.data.imgM = Math.max(0, r.data.imgM - 1); r.data.imgTotal = Math.max(0, r.data.imgTotal - 1); r.data.total = Math.max(0, r.data.total - cents);
      await saveUsage(env, shop, r);
    }
    return r;
  });
  const o = Object.assign({}, out.o); delete o.extraCents;
  return json(Object.assign(o, { status: statusOf(env, shop, who, row.data) }), out.st);
}
async function imageMake(env, shop, who, body) {
  if (MQ_STUDIO_TASKS.includes(body.task)) {
    const pics = await mqStudioPictures(body);
    const isAd = body.task === 'ad' || body.task === 'adfull';
    if (!pics.length && !(isAd && !body.source_b64)) return mqImgOut({ error: "Couldn't open the picture — try adding it again." });
    if (body.source_b64 && !pics.some(p => p.label === 'main')) return mqImgOut({ error: "Couldn't open the picture — try adding it again." });
    // Dec 21: a sample photo that couldn't be downloaded still counts — by its name (and the customer's note).
    if (body.task === 'looks' && Array.isArray(body.refs)) {
      const clean = v => String(v || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120);
      const missing = body.refs.filter(r => r && !pics.some(p => p.label !== 'main' && p.label === clean(r.label)));
      if (missing.length) {
        console.error('looks: sample photos not loaded', missing.map(r => String(r.url || '').slice(0, 120)).join(' '));
        body = Object.assign({}, body, { prompt: (String(body.prompt || '').trim() ? String(body.prompt).trim() + '\n' : '') + 'Also show (no sample picture for these — use the name): ' + missing.map(r => clean(r.label) + (r.adjust ? ' — ' + String(r.adjust).slice(0, 150) : '')).join('; ') });
      }
    }
    if (body.task === 'looks' && pics.length < 2 && !String(body.prompt || '').trim()) return mqImgOut({ error: 'Pick at least one sample (or say what to change).' });
    const sizeS = body.shape === 'portrait' ? '1024x1536' : body.shape === 'square' ? '1024x1024' : body.shape === 'landscape' ? '1536x1024' : 'auto';
    const form = new FormData();
    form.append('model', env.IMAGE_MODEL || 'gpt-image-2.5-sunburst');
    if (body.task === 'tweak' && !String(body.prompt || '').trim()) return mqImgOut({ error: 'Say what to change first.' });
    form.append('prompt', mqStudioPrompt(body.task, body, pics.map(p => p.label), pics));
    form.append('size', sizeS); form.append('quality', mqImgQuality(env, body)); form.append('n', '1');
    // "Real photo" mode lets the picture AI change surfaces and light (default fidelity);
    // everything else keeps the input picture as close as it can.
    if (body.task !== 'ad' && !(body.task === 'real' && body.real_mode !== 'close')) form.append('input_fidelity', 'high');
    pics.forEach((p, i) => form.append('image[]', new File([p.buf], `picture${i + 1}.${p.ct.split('/')[1]}`, { type: p.ct })));
    // 🎯 "Only change this spot": a PNG the size of picture 1, see-through where they painted.
    if ((body.task === 'looks' || body.task === 'tweak') && body.mask_b64 && String(body.mask_b64).length < 1.2e7) {
      try { const bin = atob(String(body.mask_b64)); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); if (u8[0] === 0x89 && u8[1] === 0x50) form.append('mask', new File([u8], 'mask.png', { type: 'image/png' })); } catch (e) {}
    }
    let r;
    if (!pics.length) {
      // An ad with no photo: the AI makes the whole scene.
      r = await fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: env.IMAGE_MODEL || 'gpt-image-2.5-sunburst', prompt: form.get('prompt'), size: sizeS, quality: mqImgQuality(env, body), n: 1 }) });
    } else {
      r = await mqImgEdit(env, form);
      // Dec 21: if the picture service refuses the marked spot, try once more on the whole picture.
      if (!r.ok && form.has('mask')) {
        console.error('image: retrying without the marked spot', r.status);
        const f3 = new FormData(); for (const [k, v] of form.entries()) if (k !== 'mask') f3.append(k, v);
        r = await mqImgEdit(env, f3);
      }
    }
    const out = await mqImgResult(r, who);
    if (body.task === 'adfull' && out.o && out.o.b64) return await mqAdProofread(env, body, out, sizeS);
    if (['looks', 'real', 'tweak'].includes(body.task) && !body.ad_text && out.o && out.o.b64) {
      return await mqImgInspect(env, body, out, pics, async fix => {
        const f2 = new FormData();
        for (const [k, v] of form.entries()) if (k !== 'prompt') f2.append(k, v);
        f2.append('prompt', mqStudioPrompt(body.task, Object.assign({}, body, { _fix: fix }), pics.map(p => p.label), pics));
        return mqImgResult(await mqImgEdit(env, f2), who);
      });
    }
    return out;
  }
  const prompt = String(body.prompt || '').trim().slice(0, 3000);
  if (!prompt) return mqImgOut({ error: 'Describe the picture first' }, 400);
  const measure = body.use === 'measure';
  const size = body.shape === 'portrait' ? '1024x1536' : body.shape === 'square' ? '1024x1024' : (measure || body.shape === 'landscape') ? '1536x1024' : '1024x1024';
  const quality = env.IMAGE_QUALITY || 'medium';
  // How-to-measure pictures need clean readable text → the text-strong model, styled on our own library.
  const model = measure ? (env.IMAGE_MODEL_TEXT || 'gpt-image-2.6-sunburst') : (env.IMAGE_MODEL || 'gpt-image-2.5-sunburst');
  const brand = /^#[0-9a-f]{6}$/i.test(body.brand || '') ? body.brand : '';
  const full = measure ? `${MEASURE_STYLE}${brand ? ` Use ${brand} as the accent colour for the number badges, arrows and headings.` : ''}\n\nWHAT TO DRAW: ${prompt}` : prompt;
  let res = null;
  // Enhance / edit a picture the user attached: made FROM their picture.
  const src = /^https:\/\/[^\s]+$/.test(String(body.source_image || '')) ? String(body.source_image) : '';
  if (src || body.source_b64) {
    try {
      // The dashboard sends the picture itself (preferred): a Worker can't
      // always download another of our workers.dev links. Else fetch the link.
      let buf = null, ct = '';
      if (body.source_b64 && String(body.source_b64).length < 2.7e7) {
        const bin = atob(String(body.source_b64)); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        buf = u8.buffer; ct = String(body.source_type || '');
      } else {
        const r = await fetch(src);
        if (r.ok) { buf = await r.arrayBuffer(); ct = (r.headers.get('content-type') || '').split(';')[0]; }
      }
      if (buf) {
        // Trust the bytes over the label (some hosts say octet-stream).
        const h = new Uint8Array(buf.slice(0, 12));
        ct = h[0] === 0xFF && h[1] === 0xD8 ? 'image/jpeg' : h[0] === 0x89 && h[1] === 0x50 ? 'image/png' : (h[8] === 0x57 && h[9] === 0x45 && h[10] === 0x42 && h[11] === 0x50) ? 'image/webp' : ct;
      }
      if (buf && /^image\/(jpeg|png|webp)$/.test(ct)) {
        if (buf.byteLength <= 2e7) {
          const form = new FormData();
          form.append('model', env.IMAGE_MODEL || 'gpt-image-2.5-sunburst'); form.append('prompt', prompt); form.append('size', body.shape ? size : 'auto'); form.append('quality', quality); form.append('n', '1');
          form.append('image[]', new File([buf], 'source.' + ct.split('/')[1], { type: ct }));
          res = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form });
        }
      }
    } catch (e) { console.error('source image', e && e.message); res = null; }
    if (!res) return mqImgOut({ error: "Couldn't open the picture you sent — try attaching it again." });
  }
  if (!res && measure) {
    // Send 1–2 of our own how-to-measure pictures as a STYLE reference (edits endpoint).
    try {
      // The dashboard picks the closest guides from the shop's whole how-to-measure library;
      // our house-style guides are the fallback.
      const fromShop = (Array.isArray(body.style_refs) ? body.style_refs : []).map(String).filter(u => /^https:\/\/[^\s]+$/.test(u)).slice(0, 3);
      const refs = fromShop.length ? fromShop : String(env.MEASURE_STYLE_REFS || DEFAULT_STYLE_REFS).split(',').map(x => x.trim()).filter(Boolean).slice(0, 3);
      const form = new FormData();
      form.append('model', model); form.append('prompt', full); form.append('size', size); form.append('quality', quality); form.append('n', '1');
      let n = 0;
      for (const u of refs) {
        try {
          const r = await fetch(u); const ct = (r.headers.get('content-type') || '').split(';')[0];
          if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(ct)) continue;
          const buf = await r.arrayBuffer(); if (buf.byteLength > 8e6) continue;
          form.append('image[]', new File([buf], 'style' + (++n) + '.' + ct.split('/')[1], { type: ct }));
        } catch (e) {}
      }
      if (n) res = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form });
      if (res && !res.ok) { console.error('style-ref edit failed', res.status, (await res.clone().text()).slice(0, 300)); if (res.status >= 500 || res.status === 400) res = null; }
    } catch (e) { console.error('style refs', e && e.message); res = null; }
  }
  if (!res) res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt: full, size, quality, n: 1 }),
  });
  return mqImgResult(res, who);
}
async function mqImgEdit(env, form) {
  let r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form });
  if (!r.ok && r.status === 400) {
    // Older models don't take input_fidelity: try once without it.
    const t = await r.clone().text();
    if (/input_fidelity/i.test(t)) { form.delete('input_fidelity'); r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form }); }
  }
  return r;
}

// ── Ad words + spelling check (Dec 19, Jordan) ─────────────────────────
// One plain call to the text AI (no tools). parts: [{ text } | { b64, type }].
async function mqTextAI(env, system, parts, maxTok) {
  const provider = (env.AI_PROVIDER || 'anthropic').toLowerCase();
  const model = env.AD_TEXT_MODEL || env.AI_MODEL || (provider === 'openai' ? 'gpt-5.6-terra' : 'claude-sonnet-5-5');
  let text = '', u = { in: 0, out: 0 };
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, max_completion_tokens: maxTok || 1500, messages: [{ role: 'system', content: system }, { role: 'user', content: parts.map(p => p.text != null ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.type || 'image/png'};base64,${p.b64}` } }) }] }),
    });
    const d = await res.json(); if (!res.ok) throw new Error('AI ' + res.status + ' ' + JSON.stringify(d).slice(0, 200));
    text = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '';
    u = { in: (d.usage && d.usage.prompt_tokens) || 0, out: (d.usage && d.usage.completion_tokens) || 0 };
  } else {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: maxTok || 1500, system, messages: [{ role: 'user', content: parts.map(p => p.text != null ? { type: 'text', text: p.text } : { type: 'image', source: { type: 'base64', media_type: p.type || 'image/png', data: p.b64 } }) }] }),
    });
    const d = await res.json(); if (!res.ok) throw new Error('AI ' + res.status + ' ' + JSON.stringify(d).slice(0, 200));
    text = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    u = { in: (d.usage && d.usage.input_tokens) || 0, out: (d.usage && d.usage.output_tokens) || 0 };
  }
  const prices = Object.assign({}, PRICES, (() => { try { return JSON.parse(env.PRICES_JSON || '{}'); } catch (e) { return {}; } })());
  const p = prices[model] || FALLBACK_PRICE;
  return { text, cents: (u.in * p.in + u.out * p.out) / 1e6 * 100 };
}
function mqJsonIn(t) { const m = String(t || '').match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch (e) { return null; } }
const MQ_AD_PACKS = ['luxe', 'night', 'modern', 'bold', 'warm'];
async function adCopy(env, shop, who, body) {
  const n = Math.max(1, Math.min(3, Number(body.count) || 1));
  const cut = (v, k) => String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, k);
  const t = body.template || {};
  const own = body.own || {};
  const input = {
    what_the_ad_is_for: cut(body.goal, 600) || 'A general ad for the business — show off our work and get people to ask for a quote.',
    business: cut(body.shopName || shop.name, 80), trades: cut(body.trade, 120), style: cut(body.style, 60),
    layout: t.title ? { name: cut(t.title, 60), kind: cut(t.tag, 60), where: cut(t.category, 20), example_headline: cut(t.headline, 80), example_sub: cut(t.sub, 120), example_button: cut(t.cta, 40) } : 'a finished social media ad',
    shop_wrote_these_use_exactly: { headline: cut(own.headline, 80), sub: cut(own.sub, 140), cta: cut(own.cta, 40) },
    extra_instructions: cut(body.notes, 600),
    versions_wanted: n,
  };
  // Dec 20 (Jordan): words written to fit the template's own spots.
  const fit = {};
  const fitIn = body.fit && typeof body.fit === 'object' ? body.fit : null;
  if (fitIn) ['headline', 'sub', 'cta'].forEach(k => { const f = fitIn[k] || {}; const mx = Math.round(Number(f.max)); if (mx >= 6 && mx <= 160) fit[k] = { max_characters: mx, max_lines: Math.max(1, Math.min(4, Math.round(Number(f.lines) || 1))) }; });
  if (Object.keys(fit).length) input.space_in_this_template = fit;
  // ✨ Let the AI pick (Dec 20): the templates it may choose from, each with its own room for words.
  const fitOf = f => { const o = {}; if (f && typeof f === 'object') ['headline', 'sub', 'cta'].forEach(k => { const g = f[k] || {}; const mx = Math.round(Number(g.max)); if (mx >= 6 && mx <= 160) o[k] = { max_characters: mx, max_lines: Math.max(1, Math.min(4, Math.round(Number(g.lines) || 1))) }; }); return o; };
  const choose = (Array.isArray(body.choose_from) ? body.choose_from : []).slice(0, 30).map(c => ({ id: cut(c && c.id, 40), name: cut(c && c.title, 60), kind: cut(c && c.kind, 60), where: cut(c && c.where, 20), example: { headline: cut(c && c.example && c.example.headline, 80), sub: cut(c && c.example && c.example.sub, 120), button: cut(c && c.example && c.example.cta, 40) }, space: fitOf(c && c.fit) })).filter(c => c.id);
  if (choose.length) { input.pick_a_template_from = choose; delete input.layout; }
  const system = `You write ad copy for small trade and home-improvement businesses (cabinets, countertops, flooring, siding, painting, glass and more). Short, punchy, confident, warm — never cheesy, never generic filler.
Return ONLY JSON: {"versions":[{"template":"","headline":"","sub":"","cta":"","emphasis":"","pack":"","scene":""}]} with exactly the number of versions asked for, each a clearly different angle.
- template: only when pick_a_template_from is given — the id of the template that suits this ad best (its purpose, the goal, where it will be used: social post, print, yard sign, QR card). Give different versions different templates when more than one fits well. Then write the words to fit THAT template's space (same rules as space_in_this_template) and match its example's case. A QR template only when people should scan; a before & after template only when there are before and after photos.
- headline: 2–7 words, at most 40 characters. Match the example's case (ALL CAPS if the example is).
- sub: one line, at most 12 words / 80 characters.
- cta: the button, 2–4 words, at most 24 characters, matching the example's case.
- emphasis: ONE word copied from your headline to highlight in an accent colour.
- pack: the look that fits the style best — one of ${MQ_AD_PACKS.join(', ')} (luxe = elegant champagne, night = dark dramatic, modern = clean minimal, bold = high-contrast sales, warm = friendly family shop).
- scene: one sentence of photo direction for the background picture (lighting, mood, what to feature), with no words in it.
If space_in_this_template is given, it is the real room in the design and beats the limits above: never go over max_characters for that spot (count spaces), and a headline must break naturally into at most max_lines lines. Shorter and punchier is better than squeezed.
Use the business's real offer details exactly (prices, %, dates, places) — NEVER invent prices, discounts, dates, guarantees, awards, years in business or any claim they didn't give. If they wrote a field themselves, use their words exactly for that field in every version. Follow their extra instructions. Spell everything correctly.`;
  let r;
  try { r = await mqTextAI(env, system, [{ text: JSON.stringify(input) }], 1200); }
  catch (e) { console.error('ad-copy', e && e.message); return json({ error: 'Couldn’t write the words just now — try again.' }); }
  const j = mqJsonIn(r.text) || {};
  // Too long for its spot → cut at a word (the shop's own words are never cut).
  const fitCut = (txt, k, ff) => { const f = (ff || fit)[k]; txt = String(txt || ''); if (!f || txt.length <= Math.round(f.max_characters * 1.15)) return txt; const w = txt.slice(0, f.max_characters + 1).replace(/\s+\S*$/, '').replace(/[\s,;:—–-]+$/, ''); return w || txt; };
  const versions = (Array.isArray(j.versions) ? j.versions : []).slice(0, n).map((v, vi) => { const ch = choose.length ? (choose.find(c => c.id === String(v.template || '')) || choose[vi % choose.length]) : null; const ff = ch ? ch.space : null; return {
    template: ch ? ch.id : undefined,
    headline: cut(own.headline || fitCut(v.headline, 'headline', ff), 80), sub: cut(own.sub || fitCut(v.sub, 'sub', ff), 140), cta: cut(own.cta || fitCut(v.cta, 'cta', ff), 40),
    emphasis: cut(v.emphasis, 30), pack: MQ_AD_PACKS.includes(v.pack) ? v.pack : '', scene: cut(v.scene, 300),
  }; }).filter(v => v.headline);
  // Words cost a fraction of a cent: taken from the chat allowance, never blocked.
  const row = await mqImgLocked(shop.id, async () => { const rw = await usageRow(env, shop); if (!who.isAdmin) charge(env, shop, rw.data, r.cents); else rw.data.total += r.cents; await saveUsage(env, shop, rw); return rw; });
  if (!versions.length) return json({ error: 'Couldn’t write the words just now — try again.' });
  return json({ versions, status: statusOf(env, shop, who, row.data) });
}
// ── 🎨 AI designer (Dec 20, Jordan): looks at a finished editable ad ──
// Gets a picture of the design + its layers; returns small fixes the
// dashboard applies (size, position, colour, line breaks, tint). Words are
// never rewritten. Costs about 1–2¢, from the chat allowance, never blocked.
async function adReview(env, shop, who, body) {
  if (String(env.AD_DESIGN_CHECK || 'on').toLowerCase() === 'off') return json({ fixes: [], off: true });
  const b64 = String(body.img_b64 || '');
  if (!b64 || b64.length > 4e6) return json({ fixes: [] });
  const type = /^image\/(jpeg|png|webp)$/.test(body.img_type || '') ? body.img_type : 'image/jpeg';
  const W = Math.max(100, Math.min(4000, Number(body.W) || 1080)), H = Math.max(100, Math.min(4000, Number(body.H) || 1080));
  const cut = (v, k) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, k);
  const layers = (Array.isArray(body.layers) ? body.layers : []).slice(0, 40).map(l => {
    const o = { id: cut(l.id, 40), name: cut(l.name, 40), type: cut(l.type, 12) };
    ['x', 'y', 'w', 'h', 'size', 'opacity'].forEach(k => { if (typeof l[k] === 'number' && isFinite(l[k])) o[k] = Math.round(l[k]); });
    ['color', 'fill'].forEach(k => { if (/^#[0-9a-f]{6}$/i.test(l[k] || '')) o[k] = l[k]; });
    if (l.text) o.text = cut(l.text, 200);
    if (l.align) o.align = cut(l.align, 8);
    return o;
  }).filter(l => l.id);
  if (!layers.length) return json({ fixes: [] });
  const system = `You are a senior graphic designer checking a social media / print ad made in a simple design editor, before it is posted. The picture shows the finished design. The layer list gives every editable piece on a ${W}×${H} canvas (x,y = top-left corner, w,h = box size, size = font size; text wraps inside its box width).
Find only REAL problems a designer would fix, such as: text cut off, crammed or running out of its box or off the canvas; words hard to read over the photo; pieces overlapping or touching (headline into logo, button over text); a logo or QR code clashing with words; bad line breaks (one lonely word on a line); an off-balance or crooked layout; the photo's main subject covered by words; colours that clash.
Fix them with the smallest changes, using ONLY these properties per layer id: size, x, y, w, h (numbers in canvas units), color (text colour, #rrggbb), fill (button / shape colour, #rrggbb), opacity (0–85, shapes only — e.g. the "Photo tint" to darken the photo behind words), text (ONLY to move line breaks with \n — never change, add or remove any word, letter or punctuation).
Keep the shop's brand colours unless they are unreadable. Never move things off the canvas. Keep 40+ units of margin from the canvas edges for text. If the design already looks professional, return no fixes.
Return ONLY JSON: {"ok":true|false,"issues":["short plain-English note"],"fixes":[{"id":"…","size":0}]} — include only the properties you change.`;
  let r;
  try { r = await mqTextAI(env, system, [{ b64, type }, { text: JSON.stringify({ goal: cut(body.goal, 300), canvas: { w: W, h: H }, layers }) }], 1200); }
  catch (e) { console.error('ad-review', e && e.message); return json({ fixes: [] }); }
  const j = mqJsonIn(r.text) || {};
  const ids = new Set(layers.map(l => l.id));
  const fixes = (Array.isArray(j.fixes) ? j.fixes : []).filter(f => f && ids.has(String(f.id))).slice(0, 12).map(f => {
    const o = { id: String(f.id) };
    ['x', 'y', 'w', 'h', 'size', 'opacity'].forEach(k => { const v = Number(f[k]); if (f[k] != null && isFinite(v)) o[k] = v; });
    ['color', 'fill'].forEach(k => { if (/^#[0-9a-f]{6}$/i.test(f[k] || '')) o[k] = f[k]; });
    if (typeof f.text === 'string') o.text = f.text.slice(0, 300);
    return o;
  }).filter(f => Object.keys(f).length > 1);
  const row = await mqImgLocked(shop.id, async () => { const rw = await usageRow(env, shop); if (!who.isAdmin) charge(env, shop, rw.data, r.cents); else rw.data.total += r.cents; await saveUsage(env, shop, rw); return rw; });
  return json({ ok: !!j.ok, issues: (Array.isArray(j.issues) ? j.issues : []).slice(0, 8).map(x => cut(x, 160)), fixes, status: statusOf(env, shop, who, row.data) });
}
// Reads the finished ad back; one automatic fix if a word is wrong (no extra credit).
async function mqAdProofread(env, body, out, sizeS) {
  if (String(env.AD_TEXT_CHECK || 'on').toLowerCase() === 'off') return out;
  const c = body.copy || {};
  const labs = [body.main_role === 'custom' ? '' : body.main_label, ...(Array.isArray(body.refs) ? body.refs : []).map(r => String((r && r.label) || '').startsWith('ad:') && !String(r.label).startsWith('ad:custom|') ? String(r.label).split('|').slice(1).join('|') : '')].map(x => String(x || '').trim()).filter(Boolean).join(' / ');
  const want = [['Headline', c.headline], ['Supporting line', c.sub], ['Button', c.cta], ['Contact line', c.contact], ['Photo labels', labs]].filter(x => String(x[1] || '').trim()).map(([k, v]) => `${k}: "${String(v).trim()}"`).join('\n');
  if (!want) return out;
  const system = 'You proofread finished ads. Compare the words visible in the picture with the required text. Return ONLY JSON {"ok":true|false,"problems":""}. ok is false if any required text is missing, misspelt, has wrong, missing or extra letters, or if there are extra garbled or made-up words. Ignore capitalisation, line breaks, the words inside the logo or on a badge / sticker, and small BEFORE / AFTER labels. problems: say exactly which words are wrong and what they should be.';
  const check = async b64 => { try { const r = await mqTextAI(env, system, [{ b64, type: 'image/png' }, { text: 'Required text:\n' + want }], 300); out.o.extraCents = (out.o.extraCents || 0) + r.cents; return mqJsonIn(r.text) || { ok: true, unsure: true }; } catch (e) { return { ok: true, unsure: true }; } };
  const first = await check(out.o.b64);
  if (first.ok) { out.o.textCheck = first.unsure ? 'skipped' : 'ok'; return out; }
  try {
    const bin = atob(out.o.b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const form = new FormData();
    form.append('model', env.IMAGE_MODEL || 'gpt-image-2.5-sunburst');
    form.append('prompt', `Picture 1 is a finished advertisement. Fix ONLY its text so it reads exactly:\n${want}\nWhat is wrong now: ${String(first.problems || 'some words are misspelt').slice(0, 400)}\nKeep everything else identical — the layout, photo, logo, colours, fonts, sizes and positions. Crisp, legible lettering. No other words.`);
    form.append('size', sizeS); form.append('quality', mqImgQuality(env, body)); form.append('n', '1'); form.append('input_fidelity', 'high');
    form.append('image[]', new File([u8], 'ad.png', { type: 'image/png' }));
    const fixed = await mqImgResult(await mqImgEdit(env, form), { isAdmin: false });
    out.o.extraCents = (out.o.extraCents || 0) + (IMAGE_CENTS[mqImgQuality(env, body)] || 5.6) + IMAGE_IN_CENTS;
    if (fixed.o && fixed.o.b64) {
      const second = await check(fixed.o.b64);
      out.o.b64 = fixed.o.b64; out.o.textCheck = second.ok ? 'fixed' : 'unsure'; if (!second.ok) out.o.textProblems = String(second.problems || '').slice(0, 300);
      return out;
    }
  } catch (e) { console.error('ad fix', e && e.message); }
  out.o.textCheck = 'unsure'; out.o.textProblems = String(first.problems || '').slice(0, 300);
  return out;
}

// Dec 19 (Jordan): a second AI looks at every new picture next to the original
// for quirks (merged or missing doors, warped lines, melted spots…). If it finds
// one, the picture is made again once — free for the shop.
async function mqImgInspect(env, body, out, pics, redo) {
  if (String(env.IMAGE_CHECK || 'on').toLowerCase() === 'off') return out;
  const main = pics.find(p => p.label === 'main'); if (!main) return out;
  let srcB64 = ''; try { let bin = ''; const u8 = new Uint8Array(main.buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); srcB64 = btoa(bin); } catch (e) { return out; }
  const want = body.task === 'real' ? 'turn a 3D rendering into a REAL PHOTOGRAPH with the same layout. ALSO count it as a mistake if picture 2 still clearly looks like a 3D rendering / CGI (flat even shading, plastic-looking surfaces, no real light or shadows), or if white margins or software screen bits are left in it' : body.task === 'tweak' ? 'change only this: ' + String(body.prompt || '').slice(0, 300) : 'show new finishes/products — EVERY one of these must be clearly visible in picture 2 (any one missing or barely changed is a mistake; added items such as planters or lights are wanted, not a mistake): ' + pics.slice(1).map((p, i) => (p.label || 'surface') + (p.adjust ? ' (' + String(p.adjust).slice(0, 100) + ')' : '')).join(', ') + (body.prompt ? '; and: ' + String(body.prompt).slice(0, 300) : '');
  const system = 'You inspect AI-edited pictures of homes, rooms and buildings for any trade (cabinets, counters, flooring, siding, roofing, windows, paint, decks…). Picture 1 is the original, picture 2 is the AI edit. Return ONLY JSON {"ok":true|false,"problems":""}. Set ok to false only for clear mistakes a customer would notice: separate pieces merged into one or split (doors, drawers, panels, windows, boards, tiles, siding rows), pieces added or missing, layout changed, warped, bent or melted shapes, crooked lines, garbled or nonsense objects, smeared or blurry patches, broken perspective, or the requested change clearly not done. The requested change itself is NOT a mistake. problems: say exactly what is wrong and where, in one or two short sentences.';
  const look = async b64 => { try { const r = await mqTextAI(env, system, [{ b64: srcB64, type: main.ct }, { b64, type: 'image/png' }, { text: 'Requested change: ' + want }], 300); out.o.extraCents = (out.o.extraCents || 0) + r.cents; return mqJsonIn(r.text) || { ok: true, unsure: true }; } catch (e) { return { ok: true, unsure: true }; } };
  const first = await look(out.o.b64);
  if (first.ok) { out.o.quality = first.unsure ? 'skipped' : 'ok'; return out; }
  try {
    const again = await redo(`IMPORTANT — an earlier attempt made these mistakes, do NOT repeat them: ${String(first.problems || '').slice(0, 400)}`);
    out.o.extraCents = (out.o.extraCents || 0) + (IMAGE_CENTS[mqImgQuality(env, body)] || 5.6) + IMAGE_IN_CENTS * pics.length;
    if (again.o && again.o.b64) {
      const second = await look(again.o.b64);
      out.o.b64 = again.o.b64; out.o.quality = second.ok ? 'fixed' : 'unsure';
      return out;
    }
  } catch (e) { console.error('inspect redo', e && e.message); }
  out.o.quality = 'unsure';
  return out;
}

async function mqImgResult(res, who) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (d && d.error && d.error.message) || ('HTTP ' + res.status);
    console.error('image error', res.status, msg);
    // No credit is used for any failure. Admins see the real reason.
    const why = /safety|moderation|policy|reject/i.test(msg) ? "That picture couldn't be made — try describing it differently."
      : /verif/i.test(msg) ? 'Pictures are not switched on yet (the OpenAI account needs verifying).'
      : /model/i.test(msg) && /(not found|does not exist|invalid)/i.test(msg) ? 'Pictures are not set up correctly yet (image model name).'
      : /(quota|billing|credit|insufficient)/i.test(msg) ? 'Pictures are paused right now — please try again later.'
      : res.status === 401 || res.status === 403 ? 'Pictures are not set up correctly yet (key or permission).'
      : 'The picture service is busy — try again.';
    return mqImgOut({ error: why, detail: (who.isAdmin || who.widget) ? msg.slice(0, 300) : undefined }, 200);
  }
  const b64 = d.data && d.data[0] && d.data[0].b64_json;
  if (!b64) return mqImgOut({ error: 'No picture came back — try again.' });
  return { o: { b64 } };
}

// ── Admin report ────────────────────────────────────────────────────────
async function adminUsage(env) {
  const rows = []; let offset = '';
  do {
    const d = await at(env, `${env.AI_USAGE_TABLE}?pageSize=100${offset ? '&offset=' + offset : ''}`);
    (d.records || []).forEach(r => { let x = {}; try { x = JSON.parse(r.fields.Data || '{}'); } catch (e) {} rows.push({ shop: r.fields['Shop name'] || r.fields.Shop, month: x.m, freeUsedCents: Math.round((x.life || 0) * 100) / 100, monthCents: x.m === month() ? Math.round((x.used || 0) * 100) / 100 : 0, totalCents: Math.round((x.total || 0) * 100) / 100, messages: x.m === month() ? x.n || 0 : 0, imagesLeft: x.img || 0, imagesThisMonth: x.m === month() ? x.imgM || 0 : 0, imagesTotal: x.imgTotal || 0, paidCents: x.paid || 0 }); });
    offset = d.offset || '';
  } while (offset);
  rows.sort((a, b) => b.monthCents - a.monthCents);
  return { month: month(), allowanceCents: allowance(env), rows };
}

// ── Stripe: credit a top-up / image pack after payment ──────────────────
async function stripeHook(request, env) {
  const raw = await request.text();
  const sig = request.headers.get('Stripe-Signature') || '';
  const parts = Object.fromEntries(sig.split(',').map(p => p.split('=')).filter(p => p.length === 2));
  const t = parts.t, v1 = sig.split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  if (!t || !v1.length || !env.STRIPE_WEBHOOK_SECRET) return json({ error: 'bad signature' }, 400);
  if (Math.abs(Date.now() / 1000 - Number(t)) > 600) return json({ error: 'too old' }, 400);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${raw}`));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (!v1.includes(hex)) return json({ error: 'bad signature' }, 400);
  const ev = JSON.parse(raw);
  if (ev.type !== 'checkout.session.completed') return json({ ok: true, ignored: ev.type });
  const s = ev.data && ev.data.object || {};
  if (s.payment_status && s.payment_status !== 'paid') return json({ ok: true, ignored: 'unpaid' });
  const shopId = s.client_reference_id;
  if (!/^rec[A-Za-z0-9]{14}$/.test(String(shopId || ''))) return json({ ok: true, ignored: 'no shop' });
  const pl = s.payment_link || '';
  const kind = !pl ? '' : pl === env.STRIPE_TOPUP_LINK_ID ? 'chat' : pl === env.STRIPE_IMAGE_LINK_ID ? 'img'
    : pl === env.STRIPE_TOPUP_BIG_LINK_ID ? 'chatBig' : pl === env.STRIPE_IMAGE_BIG_LINK_ID ? 'imgBig' : (env.STRIPE_IMAGE_XL_LINK_ID && pl === env.STRIPE_IMAGE_XL_LINK_ID) ? 'imgXl' : '';
  if (!kind) return json({ ok: true, ignored: 'other product' });
  const sh = await at(env, `${env.SHOPS_TABLE}/${shopId}`);
  const shop = { id: shopId, name: (sh.fields || {})['Shop name'] || '', plan: String((sh.fields || {}).Plan || '') };
  const row = await usageRow(env, shop);
  row.data.sess = Array.isArray(row.data.sess) ? row.data.sess : [];
  if (row.data.sess.includes(s.id)) return json({ ok: true, duplicate: true });
  const qty = Math.max(1, Number((s.metadata && s.metadata.qty) || 1));
  if (kind === 'chat') row.data.extra += Number(env.TOPUP_CENTS || 300) * qty;
  else if (kind === 'chatBig') row.data.extra += Number(env.TOPUP_BIG_CENTS || Math.round(Number(env.TOPUP_CENTS || 300) * 4.5)) * qty;
  else if (kind === 'imgBig') row.data.img += Number(env.IMAGE_BIG_COUNT || 90) * qty;
  else if (kind === 'imgXl') row.data.img += Number(env.IMAGE_XL_COUNT || 300) * qty;
  else row.data.img += Number(env.IMAGE_PACK_COUNT || 20) * qty;
  row.data.paid += Number(s.amount_total || 0);
  row.data.sess = [...row.data.sess, s.id].slice(-30);
  await saveUsage(env, shop, row);
  return json({ ok: true });
}