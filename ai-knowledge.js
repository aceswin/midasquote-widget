/* MidasQuote AI Assistant — knowledge guide (Nov 30 2026).
 * Plain-English reference the dashboard's AI Assistant searches (search_help).
 * Upload next to dashboard.js on Cloudflare Pages. Update it whenever a feature changes.
 * Each entry: t = title, p = dashboard page key, k = extra search words, x = text. */
window.MQ_AI_KB = [

// ───────────────────────── MAP ─────────────────────────
{ t: 'Dashboard map — where everything is', p: 'overview', k: 'menu navigation tabs where find page',
  x: `Top menu groups and their pages:
- Overview → Dashboard [overview]: stats (quotes generated, new this week, with contact info, booked, est. pipeline value), recent leads, the "Version 2.0 update" box (Mark as read / See past updates).
- Set up estimator (numbered setup steps, a green ✓ when done): 1 Business info [shop], 2 Project types [rooms], 3 Pricing [pricing], 4 Specialty items [specialty], 5 My Products [products], 6 Embed code [embed].
- Leads & quotes: Leads [leads], Proposals [proposals].
- MidasQuote Pro [pro]: the staff quoting tool.
- Marketing: Design Studio [marketing], Showroom [showroom], Google listing [google].
- Account & help: My account [billing], Help guide [helpguide], Support [support].
- Admin shops only: Templates (Admin) [templates].
Top bar: Help, Preview widget ↗ (opens your live widget), Log out. Every page has "Need help?" top right, and "Watch video / Hide video" when that page has a training video. A bar at the bottom says "All changes saved" or "You have unsaved changes" with a Save changes button (pages that autosave don't need it). Leaving a page with unsaved changes asks: Save changes & continue / Leave without saving / Stay.
The ✦ AI Assistant button (bottom right) opens this assistant.` },

{ t: 'Recommended setup order for a new shop', p: 'gettingstarted', k: 'start new shop first steps onboarding order',
  x: `1. Business info: tick what your business does (this installs ready-made starter quotes), add logo, colours, phone, lead email, consultation link.
2. Project types: check each quote's project types, card picture, measurements and how-to-measure guides.
3. Pricing: put in your real prices (cabinet shops: run the pricing wizard; everyone else: edit the starter steps/options or build your own).
4. Specialty items: extras shown together in a "Details & Selections" step.
5. My Products: add photos (yours or from the libraries), best-seller badges, hide what you don't sell.
6. Try it yourself with Preview widget, then Embed code: paste the code on your website or share the direct quote link.
7. Optional: Google listing, Showroom, Design Studio posts, MidasQuote Pro for your team, Proposals.` },

// ───────────────────────── LEADS ─────────────────────────
{ t: 'Leads page — what it shows', p: 'leads', k: 'lead list customers quote requests table columns',
  x: `Every quote a customer finishes on your widget lands here automatically. Columns: Date, Name, Email, Phone, Type (quote type), Project type, Estimate (range), Status. Click any column heading to sort (click again to flip). The dropdown at the top filters by status: All leads / New / Contacted / Booked / Lost. You also get an email for each new lead (to the Lead notify email in Business info → Leads & consultations).
If a visitor ran several estimates in one visit, they're linked: "🔗 Additional estimate 1 of 2 by Sarah" or, when they never gave a name, "🔗 Estimate 1 of 3 by an unknown person".` },
{ t: 'Lead status (New, Contacted, Booked, Lost)', p: 'leads', k: 'status change mark booked won lost',
  x: `Each lead row has a status dropdown on the right: New, Contacted, Booked, Lost. It's only for your own tracking — customers never see it. "Booked" counts toward the Booked number on the Dashboard. Use the filter at the top of Leads to see one status at a time.` },
{ t: 'Delete leads — one, several, or all (bulk delete)', p: 'leads', k: 'delete remove clear bulk multiple select checkbox clean up empty leads no name no email',
  x: `- One lead: the red Delete button at the end of its row.
- Several: tick the checkboxes on the left of each row (the box in the header ticks every row currently shown — it respects the status filter), then "🗑️ Delete selected" at the top.
- Everything: "🗑️ Clear all leads" (asks first).
Deleting can't be undone. Tip: the AI Assistant can find leads with no name / email / phone and delete them for you after you confirm.` },
{ t: 'Why are there leads with no name or email?', p: 'leads', k: 'empty lead blank name unknown person incomplete',
  x: `A lead is saved whenever someone gets an estimate — even if they skip the contact form ("Skip for now"). Those show "—" for name/email. They still tell you what people are pricing. If someone later fills in their details in the same visit, the earlier estimates are linked to them. You can delete the empty ones in bulk (see Delete leads), or ask the AI Assistant to clean them up.` },
{ t: 'Dashboard numbers explained', p: 'overview', k: 'stats pipeline value booked new this week',
  x: `Quotes generated = all leads. New this week = last 7 days. With contact info = leads with an email or phone. Booked = leads marked Booked. Est. pipeline value = the total of every lead's high estimate (a rough "money on the table" number).` },

// ───────────────────────── BUSINESS INFO ─────────────────────────
{ t: 'Business info — sections', p: 'shop', k: 'business info settings shop details',
  x: `Sections (each folds open/closed): 🧭 What does your business do? · 🗂️ Quote types · business details (name, phone, city, website, currency) · 🎨 Branding (colours, logo) · 📝 Widget text & quote settings (quote range %, disclaimer, project type section title/hint) · Leads & consultations (📨 Where new leads go, 📅 "Book a consultation" button) · 💳 Financing & extras · 🔒 Widget access (password) · Widget layout (Classic or Focused). Fields that need saving use the Save changes bar at the bottom.` },
{ t: 'What does your business do? (trades and starter packs)', p: 'shop', k: 'trade industry tick what you quote starter pack install quote types painting flooring',
  x: `Pick your industry, then tick everything you quote (groups on the left, trades on the right; "Something else" for your own). Ticking a trade installs its ready-made starter quote: project types, measurements, steps and options with sample prices (change them to yours), plus 3 sample specialty items that start switched off. Unticking a trade hides that quote everywhere (Pricing, Project types, My Products, widget) without deleting it — tick again and it's all back. Cabinetry and Countertops turn on the built-in cabinet and countertop quotes. Section 3 "Your quotes" lists each quote and its status.` },
{ t: 'Quote types — add, rename, Pro only, delete, order', p: 'shop', k: 'quote type add new own quote rename delete pro only turn off',
  x: `Business info → 🗂️ Quote types. A quote type is one kind of quote customers can pick (e.g. Flooring). "+ Add a quote type" makes your own (then add project types and steps). Each one can be switched on/off (off = not on your widget yet, still editable on Pricing with an amber "Off" badge), renamed, marked Pro only (only in MidasQuote Pro), or deleted. At least one quote type must stay visible. With 4+ quote types the widget shows arrows to slide through them.` },
{ t: 'Branding — colours and logo', p: 'shop', k: 'brand colour color logo upload focal highlight box border background text',
  x: `Brand colour (buttons, selected items, lines), Focal highlight colour (the main step buttons), Box border / background / text colours, or tick "MidasQuote default color scheme". Upload your logo (shown on the widget top bar and emails). Very light or very dark brand colours are handled automatically — text switches to dark or white so it stays readable.` },
{ t: 'Quote range % and disclaimer', p: 'shop', k: 'range low high percent estimate spread disclaimer wording',
  x: `Widget text & quote settings: "Quote range — low (% below estimate)" and "high (% above estimate)" set the range customers see around the calculated price (e.g. 5% below / 20% above). Each project type can instead show a single price (Project types → untick Show range). Disclaimer text appears under estimates. Also: the title and hint above the project type choice.` },
{ t: 'Lead email and "Book a consultation" button', p: 'shop', k: 'lead notify email where leads go consultation booking link calendly',
  x: `Business info → Leads & consultations. 📨 Lead notify email = where new-lead emails go. 📅 "Book a consultation": a booking link (e.g. Calendly) or a consultation email — fill in at least one, otherwise the box is outlined red and customers can't book. The button shows on the estimate.` },
{ t: 'Financing (monthly payments)', p: 'shop', k: 'financing payment monthly pre-approval interest rate term minimum maximum',
  x: `💳 Financing & extras: Pre-approval link (your lender), Interest rate, Term (months), Minimum project amount to show a payment, Maximum amount to finance. The widget shows "From $X/mo" on estimates. Below the minimum: no payment shown. Above the maximum: the payment is worked out on the maximum and a note says "Financing is available up to $X". Focused layout also shows a green "💳 Financing available" pill.` },
{ t: 'Widget password (Widget access)', p: 'shop', k: 'password protect private widget lock access',
  x: `🔒 Widget access: add one or more passwords so only people you give it to can use the widget (e.g. while testing or for a private client list). Remove all passwords to make it public again.` },
{ t: 'Widget layout: Classic vs Focused', p: 'shop', k: 'layout classic focused one step at a time style',
  x: `Classic = all steps on one page as fold-open sections with tabs for quote types. Focused = full-screen, one step at a time, with picture cards to choose the quote type, a side step list on desktop and a big results screen ("Ready for the next step?" with Book a consultation / Get pre-approved). Changing it updates your live widget instantly — no new embed code needed. Card pictures (Project types → Card picture) only show in Focused.` },
{ t: '"See our showroom" link on the widget', p: 'shop', k: 'showroom button widget show hide',
  x: `Show/hide the "🖼️ See our showroom" button on the widget's top bar in Business info (also in Embed code → Widget top bar). Where it opens is set in Marketing → Showroom → "See our showroom" button.` },

// ───────────────────────── PROJECT TYPES ─────────────────────────
{ t: 'Project types — what they are', p: 'rooms', k: 'project type room kitchen bathroom residential commercial',
  x: `The first question in every quote: "What's the project?" (e.g. Kitchen, Basement, Shower doors). Each quote type has its own project types, in its own section on this page (Cabinets + countertops, Countertops, then each of your quote types). Each project type has: name, description, active on/off, Pro only / hide from Pro, cover photo, show a range or single price, show item prices in the breakdown (off by default), and how-to-measure guide. Cabinet project types also have % price adjustments. "+ Add project type" adds one; deleting asks first. Typing is kept until you Save even if the list redraws.` },
{ t: 'Card picture (Focused layout quote cards)', p: 'rooms', k: 'card picture icon image cover quote card brand colour fill icon colour',
  x: `Project types → each quote's "① Card & icon" (and a 🖼️ Card picture box for the Cabinets + countertops / Cabinets only / Countertops only cards). Choose: Photo from my first project type (default; shows the icon until one has a photo) · Just the icon · A picture I choose (upload, pick from the library, or tap one of your project type photos). Icon colour: My brand colour or Pick a colour, plus "Fill the whole picture with that colour". Pick the quote's icon from the icon list. Saves instantly. Only the Focused layout shows these cards.` },
{ t: 'Measurements for a quote', p: 'rooms', k: 'measurement square feet linear feet count area add measurement',
  x: `Project types → a quote → "② Measurements": numbers the customer types (Square feet, Linear feet, or A count of something, e.g. doors). Options can then be priced "per sq ft of <measurement>". The widget asks for a measurement only after a step that uses it, and only for project types where it's used (a "Let's get your measurements" step). You can also add measurements from the Pricing step box (📏 New measurement) — it's the same list.` },
{ t: 'How-to-measure guide (text, pictures, video)', p: 'rooms', k: 'how to measure guide instructions pictures images video library request custom image',
  x: `Each project type → "③ How to measure": text with a toolbar (B Bold, 💡 Tip box, • List, 🧮 Calculator icon, 📷 Corner photo for cabinet types) and a live "👀 How customers see it" preview. Add pictures/videos: upload, or 🖼️ Choose from library (Measuring guides). "↺ Use default guide" restores the starter text. "Request a custom how-to-measure image" opens Support to ask us to make one. Tick "Show the how-to-measure pictures again" to repeat them on later measurement steps.` },
{ t: 'Cabinet price adjustments by project type', p: 'rooms', k: 'percent adjustment upper base install total islands refacing',
  x: `Cabinet project types have % adjustments: materials (base / upper), install, total, and Islands — e.g. +10% for Commercial. Use them for things MidasQuote doesn't price directly (e.g. kick covers as a % on base cabinets).` },

// ───────────────────────── PRICING ─────────────────────────
{ t: 'Pricing page overview', p: 'pricing', k: 'pricing prices rates where change price',
  x: `All your prices live here. At the top: the "Show only…" filter (Quote, Project type, Shows on), the training video, then the sections. Cabinet shops see the built-in cabinet sections (Box materials, Door styles, Drawers, Hinges, Install & removal, Travel zones, Crown/Valance, Tall cabinets, Island panels, Countertops) set up with the pricing wizard. Every quote type has a coloured box with its custom steps (STEP 1, STEP 2…) and their options, plus "+ New step" at the top and bottom.` },
{ t: '"Show only…" filter (Pricing and My Products)', p: 'pricing', k: 'filter show only project type quote pro website widget find',
  x: `Pick a Quote (All · Cabinets · Countertops · each quote type), then a Project type, and Shows on (Everything · Website widget · ⚡ MidasQuote Pro). Only what applies stays visible — e.g. Cabinets + Refacing shows nothing from the box-material pricing if Refacing has no box material. New steps/options made while filtering are pre-ticked for that project type ("🎯 Pre-filled from your Pricing filter"). "Show everything" resets. Remembered per browser. My Products has the same filter.` },
{ t: 'Steps and options (custom pricing)', p: 'pricing', k: 'step option new step choices pick one pick any custom category',
  x: `A step is one question on the widget; options are the answers, each with a price. "+ New step" → What kind of step? Choices (Pick one or Pick any) or A measurement. Fill the heading (the question), description, quote, and add option rows (name, $, how it's priced). "✏️ Edit / rename" opens the same box later; it warns before anything is lost. Steps have "Where it goes" (at the start, after another step, or after Details & Selections), "Only show if" (another option was picked), project types it shows for, Pro only, required. ↑ ↓ moves a step and the widget follows. Duplicate (⧉) copies an option. "📘 How to use steps" opens the full guide.` },
{ t: 'Ways to price an option', p: 'pricing', k: 'price per sq ft linear foot each item percent flat later measurement minimum',
  x: `Flat price · Per item (customer enters how many, with your unit name) · Per sq ft / per lin ft they enter (with a calculator) · Per unit of one of the quote's measurements · % of a custom step / % of cabinets / % of everything · "No price here — a later step prices it". Extras: minimum charge, supply + install (install priced its own way: flat, same count, per <unit> they enter, per sq ft/lin ft, or per measurement), description, photos (My Products), Pro only, "only show if".` },
{ t: 'Where customers type their measurements (why a number box isn\'t inside the step)', p: 'pricing', k: 'measurement not showing missing number box later page lets get your measurements where enter square feet area',
  x: `There are three places a number gets typed, and it's normal for it NOT to be inside the step:
1. Options priced "per <unit> of <measurement>" (one of the quote's Measurements, e.g. Door area): the step only shows the choices. The number is asked once on a separate "📏 Let's get your measurements" page that appears right AFTER the first step that uses it — and only when an option that uses it was picked, and only for project types where it's used. Several options/steps can share that one number.
2. Options priced "per sq ft / per lin ft (they enter it)": the number box appears inside the same step, under the option, once it's picked.
3. A Measurement step: the step itself is the number box.
So if Pricing shows options priced from a measurement but you don't see the box in that step, nothing is wrong — pick one of those options in Preview widget and the measurements page appears next. Measurements no option uses show on the plain Measurements page.` },
{ t: 'Pick one vs pick any with "How many?" options (mixing sizes)', p: 'pricing', k: 'how many count quantity carries over mix small medium large per item windows doors same number',
  x: `"Pick one" = the customer chooses ONE option and enters ONE "How many?" — switching from Small to Medium keeps the same count (that's by design: e.g. 4 Medium windows). To let customers MIX (3 Small + 2 Medium + 0 Large), the step must be "Pick any": then each option has its own count. Change it in the step box (Customers can pick → Any) — the box shows a "Switch to Any" tip when a pick-one step has per-item options — or ask the AI Assistant to switch it. For per sq ft / lin ft options in a pick-one step, the one number is shared on purpose (same area, different material).` },
{ t: 'Measurement steps', p: 'pricing', k: 'measurement step how many square feet price per unit later',
  x: `A step where the customer types one number (sq ft, lin ft, or a count). "Price it here" ($ per unit) or "A later step prices it" (e.g. door style priced per sq ft of this number). "Name on the quote" is the estimate line. Optional picture (choose from library or upload). Use it when the number is the main question; use quote Measurements when several options price from the same number.` },
{ t: 'Cabinet pricing wizard and baselines', p: 'pricing', k: 'wizard cabinet pricing baseline box material door hinge requote',
  x: `Cabinet shops price with the pricing wizard: you quote a few standard jobs and MidasQuote works out per-foot rates. "Re-run pricing wizard" / "Start fresh" (only shown when the filter is on Cabinets). Each category has a ⭐ Baseline item (the cheapest) that other items are priced against; deleting the baseline asks which item becomes the new one. "Requote this job" lets you re-enter a job total instead of a rate. Install & removal rates are quoted as one set. Handles/knobs aren't included — add them as specialty items.` },
{ t: 'Restore from starter pack', p: 'pricing', k: 'restore missing options starter pack deleted',
  x: `If a quote made from a starter pack is missing options or sample specialty items, its Pricing box shows "↺ Restore from starter pack". It only ADDS what's missing — it never changes your prices or removes anything.` },

// ───────────────────────── SPECIALTY / PRODUCTS ─────────────────────────
{ t: 'Specialty items', p: 'specialty', k: 'specialty items extras add-ons details selections variants sized',
  x: `Extras shown together as one "Details & Selections" step (after your other steps; for Cabinets custom steps can go after it). Tabs per quote (Cabinets, Countertops, each quote type, All). "+ New item" is pre-tagged for the open tab's project types. Each item: name, category, price (flat, per lin ft, per sq ft, each), install option, project types it shows for, active, Pro only, photo. Variants (e.g. sizes or colours) with their own prices; "📏 Sized" variants work out label + price from dimensions × rate; drag to reorder; ⧉ duplicate. Starter-pack samples arrive switched off — turn on the ones you sell.` },
{ t: 'My Products — photos, badges, hide/show', p: 'products', k: 'photos images thumbnails best seller badge hide show groups library',
  x: `Everything customers pick from (steps/options, cabinet materials, doors, specialty items) as cards. Add photos: upload your own or 📷 Choose from library (libraries for doors, countertops, specialty, and folders per quote type). 🏆 Best seller badge. Hide from widget / hide from showroom. Which project types see each item (🗂️). Groups (e.g. door style families) with sorting A→Z / price. Search per group. "Show only…" filter like Pricing. Remember to Save changes.` },

// ───────────────────────── EMBED / PRO / PROPOSALS ─────────────────────────
{ t: 'Embed code — put the widget on your website', p: 'embed', k: 'embed website code wix squarespace wordpress webflow install paste',
  x: `Embed code → 🌐 Code for websites → 🧩 Build your embed code: choose what to include (Header, Trust bar, Widget), edit the header & trust bar wording, colours, and the 🪪 Widget top bar (logo, shop name, city & phone, showroom button). A live preview shows your real widget. Copy the combined code and paste it into an HTML/embed block on your site. 💡 Installation help has per-platform tips. Wording is part of the pasted code — re-copy after changing it. Everything else (prices, steps, colours, layout) updates on your site automatically.` },
{ t: 'Direct quote link (no website needed)', p: 'embed', k: 'quote link share text facebook google no website',
  x: `Embed code → 📱 Direct link: a link that opens your quote tool on its own page. Share it anywhere — texts, Facebook, email signature, Google Business Profile. Also has "Add to home screen" steps.` },
{ t: 'MidasQuote Pro (team tool)', p: 'pro', k: 'pro staff internal real numbers proposal salesman',
  x: `A private link for you and your team (Embed code → ⚡ MidasQuote Pro). It shows the exact numbers behind each quote, includes Pro-only quote types/steps/options, and creates proposals: pick a template, add customer/job details and job photos, generate a PDF, email a copy. My Proposals lists saved ones (↩ Reopen quote, ✏️ Edit). Calculator boxes accept fractions (36 3/4). Don't share the Pro link with customers.` },
{ t: 'Proposals (templates)', p: 'proposals', k: 'proposal template pdf letterhead blocks signature terms',
  x: `Set up proposal templates your team uses in MidasQuote Pro. Blocks editor (text, item list, totals, images, job photos, signature) or Text mode, Letterhead & footer settings, accent colour (Colour picker on Item list / Totals), item list corners. Click a block to see it outlined in the live preview and vice versa. "Saving… / ✓ All changes saved" box with Save now. "Reset to defaults" restores the starter wording.` },

// ───────────────────────── MARKETING ─────────────────────────
{ t: 'Design Studio', p: 'marketing', k: 'design studio social post poster yard sign qr graphic',
  x: `Ready-made designs (social posts, posters, yard signs, QR) drawn with your logo, colours and photos. Click one to edit: text (double-click to type on the design), shapes, arrows, stickers, images (paste or drag in), crop, rotate, background image, Blank canvas. ⭐ Save as my template; ↓ Download PNG. Social media post captions and a DM template are below.` },
{ t: 'Showroom', p: 'showroom', k: 'showroom gallery page products photos link embed',
  x: `A gallery page of your products with prices. 🛠️ Build your showroom: add categories from Pricing (stay linked), your own categories, rename, reorder, descriptions. 🔗 Your showroom link, 🧩 Embed on a page (with show/hide for shop info, nav, hero, filter bar), and where the widget's "See our showroom" button goes.` },
{ t: 'Google listing (Google Business Profile)', p: 'google', k: 'google business profile maps online estimate booking link reviews',
  x: `Marketing → Google listing: your quote link with Copy (or use the link to the page on your own website where the quote tool is, so people land on your site), plus steps to set up a free Google Business Profile, add the quote link (Edit profile → Bookings → Add link → Save; Set preferred link), turn on "Online estimates", and get reviews.` },

// ───────────────────────── ACCOUNT / SUPPORT ─────────────────────────
{ t: 'Account, plan and billing', p: 'billing', k: 'account plan subscription cancel invoice payment method trial',
  x: `My account: 📋 Current plan (free trial end date if on trial), 💳 Payment method, 🧾 Invoices, 🔒 Account security, ⚠️ Cancel subscription. Free trial = 30 days of everything. After it, a free account keeps quoting, but your own photos are hidden on the widget until you're on a paid plan. Pricing: $49 CAD/month or $468/year.` },
{ t: 'Support', p: 'support', k: 'contact support help email message us',
  x: `Account & help → Support: send a message straight to the MidasQuote team; your shop info is included automatically. Topics include "How to measure image" requests. You can also reply to any MidasQuote email.` },
{ t: 'AI how-to-measure pictures', p: 'rooms', k: 'make measuring guide image picture diagram arrows ai create',
  x: `The AI Assistant can draw a how-to-measure guide picture in the same style as MidasQuote's own guides (white background, realistic items, numbered badges, dimension arrows, short labels). Tell it what's being measured and any wording or numbers you want; it uses one picture credit. Then click "Add to <project type>'s how-to-measure" to put it in that project type's guide (it's added after any pictures already there). You can also "Request a custom how-to-measure image" from Support.` },
{ t: 'AI Assistant allowance and pictures', p: 'billing', k: 'ai assistant allowance limit top up pictures credits buy',
  x: `Free accounts get a one-time amount of AI help; paid plans get a fresh amount every month. The bar at the top of the assistant shows what's left. When it runs out: "Add more AI help" (one-time payment), then "I've paid — continue". Pictures are pay-as-you-go: "Buy 20 pictures", each picture uses 1 credit. AI pictures are great for cards and posts but shouldn't be shown as your own past work.` },

// ───────────────────────── TROUBLESHOOTING ─────────────────────────
{ t: 'Fix: a change isn\'t showing on my live widget', p: 'embed', k: 'not updating not showing old version cache refresh',
  x: `Changes can take up to about 5 minutes to reach your live widget (the server keeps a short copy so the widget loads fast). Wait a minute, then hard refresh (Ctrl+Shift+R / Cmd+Shift+R) once or twice. Header & trust bar wording is part of your pasted code — re-copy it from Embed code. If it's still wrong, check the item is active, not hidden for that project type, not Pro only, and its quote type is on.` },
{ t: 'Fix: a step or option shows for the wrong project type', p: 'pricing', k: 'wrong project type step showing hidden visible rooms',
  x: `Each step has "Show this step for these project types" (step box) and each option has its own project types (option window / My Products 🗂️). Use Pricing's Show only… filter with that project type to see exactly what shows. Measurements only appear when a step for that project type uses them.` },
{ t: 'Fix: a photo isn\'t showing', p: 'products', k: 'photo missing image not showing broken',
  x: `Check: it's saved in My Products (Save changes), the item isn't hidden, and you're on a paid plan or still in your trial (after the trial, free accounts' own photos are hidden on the widget). Card pictures only show in the Focused layout. If the picture link is broken, the card falls back to its icon — re-upload it.` },
{ t: 'Fix: quote card shows the icon instead of my photo', p: 'rooms', k: 'icon instead of photo card picture cover',
  x: `Project types → Card picture: make sure "Photo from my first project type" or "A picture I choose" is selected (not "Just the icon"). "Photo from my first project type" needs the first project type to have a cover photo. Then wait a minute and hard refresh the widget.` },
{ t: 'Fix: wrong number format (1.124 instead of 1,124)', p: 'pricing', k: 'comma decimal format number',
  x: `Fixed in Nov 2026 — prices always show as 1,124. If you still see dots, refresh; your browser may have an old copy.` },
{ t: 'Fix: nothing shows on the widget ("Online quotes coming soon")', p: 'shop', k: 'coming soon empty widget no quote types',
  x: `Every quote type is switched off or no trade is ticked. Tick what you do in Business info → What does your business do?, and make sure at least one quote type is on.` },
{ t: 'What the AI Assistant can do for you', p: 'overview', k: 'assistant jobs help me set up for me',
  x: `Ready-made jobs: build a quote or new steps and options from a description; change prices on a step (e.g. +5%); rename, reorder, delete or switch off steps and options, pick one vs pick any, required; show a step only for certain project types; quote types (on/off, rename, Pro only, subtitle, icon, card picture); project types (add, rename, describe, on/off, range or single price); specialty items (add, price, on/off, which quote/project types); Business info (phone, lead email, consultation link, colours, quote range, disclaimer, financing, Classic/Focused layout); widget top bar and header/trust bar wording; write how-to-measure instructions; clean up leads or change their status; check your setup for problems; make card/cover pictures; explain any page and take you there. It always shows what it will change (old → new) and waits for you to click. It can't change built-in cabinet/countertop pricing, tick trades, delete whole quote types, upload your logo or photos, passwords or billing — it explains how instead.` },
];