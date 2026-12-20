/*
 * MidasQuote Widget v3.3 — TEST BUILD (widgettest.js)
 * Adds visual thumbnails to specialty items so customers don't have to
 * guess what unfamiliar terms mean without leaving the widget.
 *
 * Two layouts, chosen per shop on the dashboard's Shop Info tab
 * ("Widget layout", Airtable Shops field 'Widget layout'): "Classic" (the
 * original scrolling guided-steps page, the default) or "Focused" (one
 * question at a time, full-screen on its own). A `?layout=focused` or
 * `?layout=classic` on the page's own URL overrides the saved setting —
 * that's what the dashboard's "Preview" links use. MidasQuote Pro
 * (widgetpro.js) is untouched and always Classic.
 */

(function() {

  const CONFIG = {
    PROXY_WORKER:    'https://api.midasquote.com',
    EMAIL_WORKER:    'https://midasquote-email.jordan132001.workers.dev',
  };

  // A UK (or any non-North-American) shop can pick their own currency
  // symbol on the dashboard's Shop Info tab — everywhere on the widget
  // that used to show a hardcoded "$" now reads it from here instead,
  // falling back to "$" for shops that haven't set one. window._mqShopData
  // isn't populated until loadShopData() resolves, so this only returns
  // the shop's real symbol once quote data has actually loaded — every
  // caller here only runs after that point anyway.
  function CUR() { return (window._mqShopData && window._mqShopData['Currency symbol']) || '$'; }

  // Standard loan amortization: monthly payment for a given principal, APR
  // (as a percent, e.g. 9.9), and term in months. 0% APR falls back to a
  // straight-line principal/months split rather than dividing by zero.
  function mqCalcMonthlyPayment(principal, aprPct, months) {
    if (!principal || principal <= 0 || !months || months <= 0) return 0;
    const r = (aprPct || 0) / 100 / 12;
    if (r <= 0) return principal / months;
    return principal * r / (1 - Math.pow(1 + r, -months));
  }

  const scriptTag = document.currentScript;
  const shopToken = new URLSearchParams(scriptTag.src.split('?')[1] || '').get('shop');
  if (!shopToken) { console.error('MidasQuote: No shop token found.'); return; }
  // Generate a session ID once per page load — used to group quote attempts
  // from the same visitor in the dashboard, even if they skip contact info.
  const _mqSessionId = Math.random().toString(36).slice(2,10).toUpperCase();
  // Dec 18 (Jordan): "where leads come from". 1) a ?src= / utm_source tag on
  // the link they opened (our QR codes and shared links carry one), 2) the
  // site they came from (Google, Facebook…), 3) otherwise "Your website" or
  // "Direct link". Remembered for 30 days in this browser so someone who
  // saw a Facebook post and comes back later still counts as Facebook.
  const MQ_SRC_TAGS = { qr: 'QR code', poster: 'QR code', google: 'Google listing', gbp: 'Google listing', link: 'Direct link', social: 'Social media post', message: 'Message / text', text: 'Message / text', sms: 'Message / text', email: 'Email', facebook: 'Facebook', fb: 'Facebook', instagram: 'Instagram', ig: 'Instagram', showroom: 'Showroom', card: 'Business card', sign: 'Yard sign', tiktok: 'TikTok', pro: 'MidasQuote Pro' };
  const MQ_SRC_SITES = [[/(^|\.)google\./, 'Google search'], [/(^|\.)(bing|yahoo|duckduckgo|ecosia|brave)\./, 'Other search engine'], [/(^|\.)(facebook|fb)\.(com|me)$|^l\.facebook\.com$|^lm\.facebook\.com$|^m\.facebook\.com$/, 'Facebook'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)pinterest\./, 'Pinterest'], [/(^|\.)tiktok\.com$/, 'TikTok'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)houzz\./, 'Houzz'], [/(^|\.)(homestars|nextdoor|kijiji|yelp)\./, 'Review / listing site'], [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'LinkedIn'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X (Twitter)'], [/(^|\.)reddit\.com$/, 'Reddit'], [/(^|\.)(mail\.google\.com|outlook\.|mail\.yahoo\.)/, 'Email']];
  function mqDetectSource() {
    let sp; try { sp = new URLSearchParams(window.location.search); } catch (e) { sp = new URLSearchParams(''); }
    // A tracked link the shop made (Marketing → Tracked links): its exact name.
    const own = String(sp.get('mqsrc') || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (own) return own;
    const tag = String(sp.get('src') || sp.get('utm_source') || '').trim().toLowerCase().slice(0, 40);
    let ref = ''; try { ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ''; } catch (e) {}
    const here = String(window.location.hostname || '').toLowerCase().replace(/^www\./, '');
    const refOut = ref && ref.replace(/^www\./, '') !== here && !/midasquote\.com$/.test(ref);
    const site = refOut ? (MQ_SRC_SITES.find(([re]) => re.test(ref)) || [])[1] : '';
    // The same link gets pasted everywhere (Dec 19, Jordan: "do I need new
    // links every time I post?" -- no). So a general tag (direct link,
    // copied post, message) gives way to the site it was clicked on:
    // the direct link posted on Facebook counts as Facebook.
    const GENERAL = ['link', 'social', 'message', 'text', 'sms'];
    const clickId = sp.get('gclid') || sp.get('gbraid') || sp.get('wbraid') || sp.get('fbclid');
    if (tag && !(GENERAL.includes(tag) && (refOut || clickId))) return MQ_SRC_TAGS[tag] || tag.replace(/[^a-z0-9 _-]/g, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 30) || '';
    if (sp.get('gclid') || sp.get('gbraid') || sp.get('wbraid')) return 'Google ad';
    if (sp.get('fbclid')) return 'Facebook';
    if (site) return site;
    if (refOut) return 'Another website (' + ref.replace(/^www\./, '').slice(0, 40) + ')';
    if (tag) return MQ_SRC_TAGS[tag] || '';
    return '';
  }
  const _mqLeadSource = (() => {
    const KEY = 'mq_src_' + shopToken;
    const found = mqDetectSource();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (found) { try { localStorage.setItem(KEY, JSON.stringify({ v: found, t: Date.now() })); } catch (e) {} return found; }
    if (saved && saved.v && Date.now() - (saved.t || 0) < 30 * 864e5) return saved.v;
    return /(^|\.)midasquote\.com$/.test(String(window.location.hostname || '')) ? 'Direct link' : 'Your website';
  })();
  window._mqLeadSource = _mqLeadSource;

  // Retry helper — mobile connections (switching wifi/cellular, brief drops)
  // are far more likely to hit a transient network blip than desktop.
  // Retries up to 3 times with a short increasing delay before giving up.
  async function fetchWithRetry(url, options, attempts = 3, delayMs = 400) {
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000); // 8s timeout per attempt
      try {
        const res = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeoutId);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res;
      } catch (err) {
        clearTimeout(timeoutId);
        lastErr = err;
        if (i < attempts - 1) await new Promise(r => setTimeout(r, delayMs * (i + 1)));
      }
    }
    throw lastErr;
  }

  // ============================================================
  // FETCHING THE SHOP'S DATA (built to survive slow / flaky connections)
  // ============================================================
  // History: this used to be 3 sequential tries with an 8-second wait each and nothing
  // on screen but a spinner, so a visitor on a slow or briefly-locked-out connection
  // (Airtable only allows 5 requests/second for the whole account) could sit through
  // ~25-30 seconds of nothing and leave (seen on a Microsoft Clarity recording of a
  // Facebook-ad visitor). Now:
  //   - the request is started again in parallel at 5s and 10s (the first one is NOT
  //     cancelled, so whichever answers first wins), and a quick failure (HTTP 429 /
  //     5xx / dropped connection) is retried straight away instead of after a long wait;
  //   - the last good copy of the shop's data is kept in the browser (localStorage). If
  //     the network hasn't answered after 7 seconds, or every try failed, that copy is
  //     used so returning visitors can still open the estimator. Normally the live data
  //     always wins, so price changes still show up immediately;
  //   - the hard stop is ~25s, after which the "Having trouble loading" card appears.
  const MQ_SHOP_CACHE = t => 'mq_shop_payload_v1_' + t;
  function mqReadShopCache(token) {
    try {
      const o = JSON.parse(localStorage.getItem(MQ_SHOP_CACHE(token)) || 'null');
      if (o && o.payload && o.payload.shop && o.t && Date.now() - o.t < 14 * 864e5) return o.payload;
    } catch (e) {}
    return null;
  }
  function mqWriteShopCache(token, payload) {
    try { localStorage.setItem(MQ_SHOP_CACHE(token), JSON.stringify({ t: Date.now(), payload })); } catch (e) {}
  }
  function mqFetchShopPayload(token) {
    const url = `${CONFIG.PROXY_WORKER}/shop-data?shop=${encodeURIComponent(token)}`;
    const SLOW_MS = 7000, HARD_MS = 25000, MAX_TRIES = 3;
    return new Promise((resolve, reject) => {
      let settled = false, started = 0, inflight = 0, lastErr = null;
      const timers = [];
      const finish = (ok, v) => { if (settled) return; settled = true; timers.forEach(clearTimeout); (ok ? resolve : reject)(v); };
      const useCacheOr = err => { const c = mqReadShopCache(token); if (c) { window._mqUsedCachedShopData = true; finish(true, c); } else finish(false, err); };
      const launch = () => {
        if (settled || started >= MAX_TRIES) return;
        started++; inflight++;
        const ctl = new AbortController();
        const killer = setTimeout(() => ctl.abort(), HARD_MS);
        fetch(url, { signal: ctl.signal, cache: 'no-store' })
          .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(p => { clearTimeout(killer); if (p && !p.error && p.shop) mqWriteShopCache(token, p); finish(true, p); })
          .catch(err => {
            clearTimeout(killer); lastErr = err; inflight--;
            if (settled) return;
            if (started < MAX_TRIES) timers.push(setTimeout(launch, 450 * started));
            else if (inflight <= 0) useCacheOr(err);
          });
      };
      launch();
      timers.push(setTimeout(launch, 5000));
      timers.push(setTimeout(launch, 10000));
      timers.push(setTimeout(() => { if (!settled && mqReadShopCache(token)) useCacheOr(lastErr); }, SLOW_MS));
      timers.push(setTimeout(() => useCacheOr(lastErr || new Error('timeout')), HARD_MS));
    });
  }

  // ============================================================
  // LOAD SHOP DATA
  // ============================================================
  // Matches the dashboard's "My Products" tab photo-key format so the widget
  // can find real photos for materials/doors/hinges/drawers/trim/countertops.
  // Format: li_<category>_<normalized-name> — different from the
  // spec_<recordId> pattern used for specialty items, since these are
  // deduped/grouped by name rather than by Airtable record id.
  function photoKeyFor(cat, name) {
    const baseName = (name||'').replace(/\s*—\s*(uppers|bases|some drawers|mostly drawers|with doors|no doors)\s*$/i,'').trim();
    const norm = baseName.replace(/[^a-z0-9]/gi,'_').toLowerCase();
    return `li_${cat}_${norm}`;
  }

  // Safely parses the 'Visible rooms' field saved by the dashboard's My
  // Products / Specialty items room-linking UI. Empty/missing = visible for
  // every project type (backward compatible default for every item that's
  // never had this touched).
  function parseVisibleRooms(fieldsObj) {
    try { return fieldsObj['Visible rooms'] ? JSON.parse(fieldsObj['Visible rooms']) : []; }
    catch(e) { return []; }
  }

  // The category's own hidden list is now a hard ceiling, not just a
  // fallback default an item can quietly override — changed 2026-09-17 per
  // Jordan: the category-level 🗂️ control on My Products is meant to be
  // the master switch per project type ("if you don't want drawers, doors,
  // or box materials to show in refacing/restaining/repainting... that
  // should automatically uncheck every product under that section... and
  // if someone tried to recheck it, it should say this section is hidden
  // from this room type"). So an item can still use its own explicit
  // setting to be MORE restrictive than its category, but never less —
  // any project type the category hides is filtered out of an item's own
  // explicit list too, not just used as its default when unconfigured.
  // This also protects against stale data saved before this rule existed
  // (an item explicitly scoped to a room the category has since hidden).
  // Returns an empty array to mean "visible everywhere" — same convention
  // already used throughout the rest of the file, so no other code needs to
  // change to understand the result of this function, EXCEPT the one edge
  // case handled below.
  function effectiveVisibleRooms(itemExplicitRooms, category) {
    const categoryRooms = window._mqCategoryRooms || {};
    const hiddenForCategory = categoryRooms[category] || [];
    if (itemExplicitRooms && itemExplicitRooms.length) {
      if (!hiddenForCategory.length) return itemExplicitRooms;
      const filtered = itemExplicitRooms.filter(id => !hiddenForCategory.includes(id));
      // If every one of the item's own explicitly-chosen project types
      // happens to be one the category now hides, the item is explicitly
      // visible for NONE of them — returning [] here would flip meaning
      // under this file's "empty = everywhere" convention (the opposite
      // of intended), so a sentinel id that can never match a real
      // project type keeps it correctly hidden everywhere instead.
      return filtered.length ? filtered : ['__none__'];
    }
    if (!hiddenForCategory.length) return [];
    const allRoomIds = (window._mqRoomTypes || []).map(r => r.id);
    return allRoomIds.filter(id => !hiddenForCategory.includes(id));
  }

  async function loadShopData(token) {
    const payload = await mqFetchShopPayload(token);
    if (payload.error || !payload.shop) { console.error('MidasQuote: Shop not found:', token); return null; }

    const shopRecord = payload.shop;
    const shop = shopRecord.fields;
    window._mqRangeLow  = (100 - (parseFloat(shop['Quote range low'])  || 5)) / 100;
    window._mqRangeHigh = (100 + (parseFloat(shop['Quote range high']) || 20)) / 100;
    shop._recordId = shopRecord.id;

    // Free Demo tier: set this here (not just later in renderWidget) because
    // it needs to exist before shopPhotos gets parsed below, not after.
    window._mqIsDemoPlan = (shop['Plan']||'') === 'Demo';

    // Widget layout: Classic (default) or Focused. Must be settled before the
    // first render, since the Focused layer hooks into the render. The page's
    // own ?layout=focused|classic wins over the saved setting (used by the
    // dashboard's Preview links so a shop can try either before choosing).
    (function() {
      let urlLayout = '';
      try { urlLayout = (new URLSearchParams(window.location.search).get('layout') || '').toLowerCase(); } catch(e) {}
      const saved = String(shop['Widget layout'] || '').trim().toLowerCase();
      window._mqFxOn = urlLayout === 'focused' || (urlLayout !== 'classic' && saved === 'focused');
    })();

    // Parse the shop's saved product photos (same JSON field the dashboard's
    // My Products tab and showroom page already read) so the widget can show
    // real thumbnails instead of just text labels for unfamiliar terms.
    let shopPhotos = {};
    try { shopPhotos = shop['Photos'] ? JSON.parse(shop['Photos']) : {}; } catch(e) { shopPhotos = {}; }
    // Free Demo tier: once the 30-day trial ends, quoting itself stays fully
    // working (see mqCalcCabinets/mqCalcCountertops/mqCalcBoth — the old
    // "Calculate is locked" modal was removed on purpose so a Demo shop can
    // keep using the tool indefinitely), but every item photo disappears in
    // favor of that item's plain placeholder icon (the same fallback already
    // used for any item that simply has no photo yet — see the `onerror`
    // handlers on each thumbnail, and the ⭐ placeholder for specialty items).
    // Wiping shopPhotos here, at the single source every photoUrl in this
    // file traces back to, is what makes that cascade everywhere (materials,
    // doors, hinges, drawers, countertops, trim, tall cabinets, specialty
    // items) without needing to touch each one individually. The shop's
    // actual saved photos are untouched in Airtable/the dashboard — this
    // only affects what the live widget renders while on Demo.
    if (window._mqIsDemoPlan) shopPhotos = {};
    let shopFeatured = {};
    try { shopFeatured = shop['Featured items'] ? JSON.parse(shop['Featured items']) : {}; } catch(e) { shopFeatured = {}; }
    const shopBadgeLabel = (shop['Badge label'] || '').trim() || 'Best seller';
    window._mqBadgeLabel = shopBadgeLabel;
    const shopBadgeColor = /^#[0-9a-fA-F]{6}$/.test(shop['Badge color']) ? shop['Badge color'] : '#f59e0b';
    window._mqBadgeColor = shopBadgeColor;

    // Room types — fully editable/addable by the shop now, each with its own
    // price adjustment %. Falls back to the original fixed 6 rooms (with
    // Bathroom's -5% preserved as a working example) for every shop that
    // hasn't touched this new setting yet, so nothing changes for anyone
    // until they actively configure it.
    let roomTypes = [];
    try { roomTypes = shop['Room types'] ? JSON.parse(shop['Room types']) : []; } catch(e) { roomTypes = []; }
    if (!Array.isArray(roomTypes) || !roomTypes.length) {
      roomTypes = [
        // measureImage deliberately blank for these 6 (was previously
        // pointing at stale, pre-gallery filenames like "kitchen1.jpg" that
        // don't match the current default set — fixed so this rarely-hit
        // fallback, used only when a shop has never saved ANY Room types at
        // all, renders the same current default gallery as everywhere else
        // via MQ_DEFAULT_MEASURE_IMAGES below instead of an outdated photo).
        { id:'kitchen', name:'Kitchen',        adjustment:0,  description:'The kitchen is where life happens — let\'s build one you\'ll love spending time in. Pick your cabinets, doors, and finishes, and watch your dream kitchen take shape.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/kitchen.jpg', measureImage:'' },
        { id:'bathroom',name:'Bathroom',       adjustment:-5, description:'Turn your bathroom into a personal retreat. Choose the vanity and finishes that make getting ready each morning feel a little more special.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/bathroom.jpg', measureImage:'' },
        { id:'laundry', name:'Laundry room',   adjustment:0,  description:'Even the laundry room deserves some love. Add smart, good-looking storage that makes everyday chores feel a lot less like chores.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/laundry.jpg', measureImage:'' },
        { id:'garage',  name:'Garage',         adjustment:0,  description:'From tools to hobbies to overflow storage — give your garage the organized, great-looking upgrade it\'s been waiting for.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/garage.jpg', measureImage:'' },
        { id:'commercial', name:'Commercial',  adjustment:0,  description:'Make a great first impression. Get cabinetry built to fit your business, whether it\'s a sleek office or a welcoming retail space.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/commercial.jpg', measureImage:'' },
        { id:'other',   name:'Other',          adjustment:0,  description:'Got a project that doesn\'t quite fit the mold? We love a good challenge — let\'s bring your vision to life.', active:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/other.jpg', measureImage:'' },
        { id:'refacing',   name:'Refacing',    adjustment:0,  description:'Love your layout, just not the look? Refacing gives your cabinets a whole new personality — new doors, drawer fronts, crown, and valance — without the cost or mess of a full remodel.', active:true, coverImage:'https://aceswin.github.io/midasquote-widget/cover-images/refacing.jpg', measureText:"[tip]**Skip the math** — tap the [calc] next to the field and enter each section's width and length in whatever unit is easiest (feet, inches, or mm). We'll convert and total the square footage for you automatically, no matter how many sections you have.[/tip]\n\n**Measure in sections:** Break your cabinets into individual runs — it's much easier to get an accurate total this way than trying to measure everything at once.\n\n**Not sure?** Just use your best guess — this is a ballpark estimate!", measureImage:'https://aceswin.github.io/midasquote-widget/measure-guides/refacing.jpg' },
        { id:'repainting', name:'Repainting',  adjustment:0,  description:'Sometimes all it takes is a fresh coat. Give your existing cabinets new color and new life, without replacing a thing.', active:true, coverImage:'https://aceswin.github.io/midasquote-widget/cover-images/repainting.jpg', measureText:"[tip]**Skip the math** — tap the [calc] next to the field and enter each section's width and length in whatever unit is easiest (feet, inches, or mm). We'll convert and total the square footage for you automatically, no matter how many sections you have.[/tip]\n\n**Measure in sections:** Break your cabinets into individual runs — it's much easier to get an accurate total this way than trying to measure everything at once.\n\n**Not sure?** Just use your best guess — this is a ballpark estimate!", measureImage:'https://aceswin.github.io/midasquote-widget/measure-guides/repainting.jpg' },
        { id:'restaining', name:'Restaining',  adjustment:0,  description:'Bring back the natural beauty of your cabinets. A fresh stain can restore that warm, rich look you fell in love with in the first place.', active:true, coverImage:'https://aceswin.github.io/midasquote-widget/cover-images/restaining.jpg', measureText:"[tip]**Skip the math** — tap the [calc] next to the field and enter each section's width and length in whatever unit is easiest (feet, inches, or mm). We'll convert and total the square footage for you automatically, no matter how many sections you have.[/tip]\n\n**Measure in sections:** Break your cabinets into individual runs — it's much easier to get an accurate total this way than trying to measure everything at once.\n\n**Not sure?** Just use your best guess — this is a ballpark estimate!", measureImage:'https://aceswin.github.io/midasquote-widget/measure-guides/restaining.jpg' },
        // The 6 standalone-Countertops-tab defaults (forCountertops:true) --
        // previously missing from this true "never saved anything at all"
        // fallback, so any shop whose Airtable 'Room types' field was
        // genuinely empty (every shop, until it saves at least once) showed
        // a completely blank project-type selector on the Countertops tab,
        // even though that tab is visible by default. Mirrors dashboard.js's
        // defaultCountertopRoomTypes() so the widget's own last-resort
        // fallback and the dashboard's defaults never drift apart.
        { id:'ct_kitchen',    name:'Kitchen counters',    materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"New countertops can completely transform your kitchen. Pick your material and finish, and let's get you a ballpark price.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-kitchen.jpg', measureImage:'' },
        { id:'ct_bathroom',   name:'Bathroom counters',   materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"A new vanity top is a quick way to freshen up any bathroom. Choose your material and we'll help you price it out.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-bathroom.jpg', measureImage:'' },
        { id:'ct_laundry',    name:'Laundry counters',    materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"Adding a counter to your laundry room makes folding and sorting so much easier. Pick a material and get your estimate.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-laundry.jpg', measureImage:'' },
        { id:'ct_garage',     name:'Garage counters',     materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"Durable counters for a workbench, hobby space, or storage area. Pick your material and see your ballpark price.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-garage.jpg', measureImage:'' },
        { id:'ct_commercial', name:'Commercial counters', materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"Give your business a polished look with new countertops — reception desks, break rooms, or workspaces. Choose your material to get started.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-commercial.jpg', measureImage:'' },
        { id:'ct_other',      name:'Other counters',      materialAdjPct:0, installAdjPct:0, totalAdjPct:0, description:"Got a countertop project that doesn't fit the usual categories? Pick a material below and let's get you a ballpark estimate.", active:true, forCountertops:true, coverImage:'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-other.jpg', measureImage:'' },
      ];
    }
    // Draft project types (active:false) never show to customers, no matter
    // what's configured for them — the shop owner is still setting it up.
    roomTypes = roomTypes.filter(r => r.active !== false);
    window._mqRoomTypes = roomTypes;

    // Category-level hiding — e.g. hide the entire Door Styles category for
    // "Door refacing". An item's own explicit setting always overrides this;
    // this only applies to items that have never been individually configured.
    let categoryRooms = {};
    try { categoryRooms = shop['Category rooms'] ? JSON.parse(shop['Category rooms']) : {}; } catch(e) { categoryRooms = {}; }
    window._mqCategoryRooms = categoryRooms;

    // Which top-level quote-scope tabs (Both/Cabinets/Countertops) the shop
    // wants visible on the widget — added 2026-09-09, Shop Info's new
    // "🗂️ Estimator tabs" toggles. Stored as one JSON field so the "Apply to
    // MidasQuote Pro too" checkbox travels with it (widgetpro.js only
    // honors `.hidden` when `.applyToPro` is true — see its own
    // loadShopData for that half).
    MQ_BOFF = mqParseBuiltinOff(shop);
    let hiddenTabsRaw = [];
    try {
      const parsedHiddenTabs = shop['Hidden widget tabs'] ? JSON.parse(shop['Hidden widget tabs']) : null;
      hiddenTabsRaw = (parsedHiddenTabs && Array.isArray(parsedHiddenTabs.hidden)) ? parsedHiddenTabs.hidden : [];
    } catch(e) { hiddenTabsRaw = []; }
    const MQ_ALL_TAB_IDS = ['both', 'cabinets', 'countertops'];
    window._mqHiddenTabs = hiddenTabsRaw.filter(id => MQ_ALL_TAB_IDS.includes(id));
    // Dec 18 (Jordan): the shop's own tab order (Business info → Quote
    // types → "Order on your widget"). Ids: both / cabinets / countertops
    // and qt_… for their own quote types. Anything not listed keeps its
    // usual place after the listed ones.
    try {
      const pto = shop['Hidden widget tabs'] ? JSON.parse(shop['Hidden widget tabs']) : null;
      window._mqTabOrder = (pto && Array.isArray(pto.tabOrder)) ? pto.tabOrder.filter(x => typeof x === 'string') : [];
      setTimeout(() => { try { window.mqBookVerify && window.mqBookVerify(); } catch (e) {} }, 1500);
      window._mqBookCfg = (pto && pto.book && pto.book.on) ? { on: true, type: String(pto.book.type || 'Consultation').slice(0, 40), types: Array.isArray(pto.book.types) ? pto.book.types.map(t => String(t).slice(0, 40)).filter(Boolean).slice(0, 8) : [] } : null;
    } catch(e) { window._mqTabOrder = []; }
    // Safety net: the dashboard itself refuses to let a shop hide every tab,
    // but the widget shouldn't render a completely tab-less, broken page if
    // corrupt/unexpected data ever got in anyway — fall back to showing all.
    // (Re-checked below once the shop's own quote types are known: with one
    // of those on, every built-in tab may legitimately be turned off.)
    if (window._mqHiddenTabs.length >= MQ_ALL_TAB_IDS.length) window._mqHiddenTabsAll = true;
    // ...unless the shop has deliberately said it doesn't do cabinets or
    // countertops (Business info ticks, e.g. a brand-new shop that hasn't
    // picked its trade yet): then nothing on means "online quotes coming
    // soon" (mqNoQuotesYet), not the cabinet quotes it never offered.
    try {
      const bz = (JSON.parse(shop['Hidden widget tabs'] || '{}') || {}).business;
      if (bz && Array.isArray(bz.off) && bz.off.includes('cabinetry') && bz.off.includes('countertops')) window._mqHiddenTabsAll = false;
    } catch(e) {}

    // Per-category "Pick a collection" dropdown label (materials, doors,
    // drawers, crown, valance can each say something different).
    try { window._mqCategoryPickerLabels = shop['Category picker labels'] ? JSON.parse(shop['Category picker labels']) : {}; } catch(e) { window._mqCategoryPickerLabels = {}; }

    // Specialty item category display order, per project type — e.g.
    // "Shelving" before "Pullouts" for Kitchen, but the other way around for
    // Bathroom. { [roomId]: [categoryName, ...] }. Categories not listed for
    // a given room just keep whatever order they'd otherwise render in — see
    // mqReorderSpecCategoryGroups, which applies this every time the
    // customer switches project type.
    try { window._mqSpecCategoryOrder = shop['Specialty category order'] ? JSON.parse(shop['Specialty category order']) : {}; } catch(e) { window._mqSpecCategoryOrder = {}; }

    // Same idea, one level deeper — per-project-type order for items WITHIN
    // one category (or the "Other" bucket) — e.g. two doors both filed
    // under "Doors" shown in a different order for Refacing than for
    // Kitchen. { [roomId]: { [categoryName-or-'__other__']: [itemId, ...] } }.
    // See mqReorderSpecItemsWithinCategories, which applies this the same
    // way mqReorderSpecCategoryGroups applies the category-level order above.
    try { window._mqSpecItemOrder = shop['Specialty item order'] ? JSON.parse(shop['Specialty item order']) : {}; } catch(e) { window._mqSpecItemOrder = {}; }

    const p = payload.pricing || {};

    const lineItemRecords = payload.lineItems || [];
    const sorted = lineItemRecords.filter(r=>r.fields).sort((a,b)=>(a.fields['Sort order']||0)-(b.fields['Sort order']||0));
    // Dec 4: the on/off switch on Pricing (Active) now hides an item from the
    // customer — it used to be ignored for doors, materials, hinges, drawers,
    // crown/valance and countertop materials. A ⭐ baseline item always stays
    // (every other price is worked out from it).
    const MQ_ONOFF_CATS = ['material','door','hinge','drawer','countertop','trim','tall_cabinet'];
    const byCategory = cat => sorted.filter(r=>r.fields['Category']===cat && !(MQ_ONOFF_CATS.includes(cat) && !r.fields['Active'] && !r.fields['Is baseline'])).map(r=>r.fields);

    const rawMaterials = byCategory('material');
    const matSeen = new Set();
    const dedupedMaterials = rawMaterials.reduce((acc, m) => {
      const baseName = m['Name'].replace(/\s*—\s*(uppers|bases).*$/i, '').trim();
      if (!matSeen.has(baseName)) { matSeen.add(baseName); acc.push({ ...m, _baseName: baseName }); }
      return acc;
    }, []);

    const li = {
      materials:       dedupedMaterials,
      rawMaterials:    rawMaterials,
      doorStyles:      byCategory('door'),
      drawers:         byCategory('drawer'),
      hinges:          byCategory('hinge'),
      installItems:    byCategory('install'),
      taxItems:        byCategory('tax'),
      otherItems:      byCategory('other'),
      countertopItems: byCategory('countertop'),
      trimItems:       byCategory('trim'),
      tallCabItems:    byCategory('tall_cabinet'),
    };
    // Built-in steps switched off on the Pricing tab: no items = no step.
    if (MQ_BOFF.has('drawers')) li.drawers = [];
    if (MQ_BOFF.has('hinges')) li.hinges = [];
    if (MQ_BOFF.has('trim')) li.trimItems = [];
    if (MQ_BOFF.has('tallcabs')) li.tallCabItems = [];

    // Match photos uploaded via the dashboard's "My Products" tab (see the
    // module-level photoKeyFor helper above for the key format).
    li.materials.forEach(m => { m.photoUrl = shopPhotos[photoKeyFor('material', m._baseName || m['Name'])] || ''; m.featured = shopFeatured[photoKeyFor('material', m._baseName || m['Name'])] || false; m.visibleRooms = effectiveVisibleRooms(parseVisibleRooms(m), 'material'); });
    li.doorStyles.forEach(d => { d.photoUrl = shopPhotos[photoKeyFor('door', d['Name'])] || ''; d.featured = shopFeatured[photoKeyFor('door', d['Name'])] || false; d.visibleRooms = effectiveVisibleRooms(parseVisibleRooms(d), 'door'); });
    li.hinges.forEach(h => { h.photoUrl = shopPhotos[photoKeyFor('hinge', h['Name'])] || ''; h.featured = shopFeatured[photoKeyFor('hinge', h['Name'])] || false; h.visibleRooms = effectiveVisibleRooms(parseVisibleRooms(h), 'hinge'); });
    li.drawers.forEach(dr => { dr.photoUrl = shopPhotos[photoKeyFor('drawer', dr['Name'])] || ''; dr.featured = shopFeatured[photoKeyFor('drawer', dr['Name'])] || false; dr.visibleRooms = effectiveVisibleRooms(parseVisibleRooms(dr), 'drawer'); });

    const localZone = sorted.find(r=>r.fields['Category']==='zone'&&r.fields['Name']?.toLowerCase().includes('local'));
    // Was reading localZone?.['Rate'] directly -- localZone is the raw
    // Airtable record (has a .fields, per the `sorted` map above), so that
    // always missed and silently fell back to the 15 default, no matter
    // what a shop had actually configured in Pricing's "Local delivery
    // zone" card. Also now captures the configured Unit (km/mi, set
    // alongside Rate by pricing-helper-v2.js's mqphSaveLocalRadius /
    // wizard step) -- previously never read here at all. Jordan: "the
    // travel local delivery we have never actuially gets shown when the
    // quotes get generated.. it should say something like [...] based on
    // local delivery (X amount of miles/kms)". Stashed on window so
    // mqTravelNote() below can read the shop's real values without
    // threading li through every render call site.
    li.localRadius = localZone?.fields?.['Rate'] || 15;
    li.localRadiusUnit = localZone?.fields?.['Unit'] || 'km';
    window._mqLocalRadius = li.localRadius;
    window._mqLocalRadiusUnit = li.localRadiusUnit;

    const hasDynamic = li.materials.length > 0;

    const specRecords = payload.specialty || [];
    // Items flagged "Pro only" never appear here at all — same idea as a
    // Pro-only project type, just at the individual item level. They still
    // show up in MidasQuote Pro, for every project type they're tagged to.
    const specsRaw = specRecords
      .filter(r => !r.fields['Pro only'])
      .map(r=>{
        const visibleRooms = effectiveVisibleRooms(parseVisibleRooms(r.fields), 'specialty');
        // Optional variants (e.g. a "Crown Molding" item offered in
        // Maple/Oak/MDF) — each variant carries its own label/price/photo/
        // featured flag, but shares everything else on the parent item
        // (category, project-type visibility, per-linear/sq-ft pricing
        // method, supply/install choice). An item with no Variants field
        // or an empty array behaves exactly as it always has — this is
        // fully backward compatible with every existing specialty item.
        let variants = [];
        try { variants = r.fields['Variants'] ? JSON.parse(r.fields['Variants']) : []; } catch(e) { variants = []; }
        if (!Array.isArray(variants)) variants = [];
        // Variant photos are NOT stored in the Variants JSON itself — they're
        // managed in the dashboard's Products tab (My Products → Specialty
        // Items), using the exact same shop-wide photo map every other
        // product photo already uses, keyed 'spec_<itemId>_v<variantId>'.
        // Each variant carries its own stable `id` (assigned by the
        // dashboard the moment it's created) rather than relying on its
        // position in the array, so a variant's photo stays correctly
        // matched to it even after some other variant earlier in the list
        // gets removed and everything after it shifts down.
        variants = variants.map((v, vi) => {
          const vid = (v && v.id) || ('i' + vi);
          return {
            label: ((v && v.label) || '').trim(),
            price: (v && v.price) || 0,
            // Min price is per-variant too (not shared like everything else
            // on the item) — "Maple" and "Painted MDF" doors can easily
            // want different floors. Install minimum stays item-level; only
            // supply price/min vary per variant (see mqPickSpecVariant).
            min: (v && v.min) || 0,
            photoUrl: shopPhotos['spec_' + r.id + '_v' + vid] || '',
            // Best-seller marking for specialty item variants now goes
            // exclusively through My Products (shopFeatured, the same
            // shop-wide map every other product type's badge already reads)
            // — the variant's own former `featured` field is no longer
            // written to by the dashboard and is ignored here even if old
            // data still has it set, so there's exactly one place to check
            // this shop's best-sellers instead of two that can disagree.
            featured: !!shopFeatured['spec_' + r.id + '_v' + vid],
          };
        }).filter(v => v.label);
        // $/$$/$$$ badges assigned per-item across just that item's own
        // variants — reuses the exact same ranking function used for the
        // door/material picker and the main specialty-item badges below,
        // just scoped to one item's variant list instead of a category.
        if (variants.length) assignBadges(variants);
        // Before any variant is explicitly picked, the card shows the
        // first variant's price/photo — same convention the door/material
        // picker already uses (defaults to index 0, customer can change it).
        const defaultVariant = variants[0] || null;
        return {
          id:r.id,
          label:r.fields['Item name']||r.fields['Special Items'],
          price: defaultVariant ? defaultVariant.price : (r.fields['Price']||0),
          // Badges reflect the item's real total cost (supply + install
          // combined), not just the supply price — otherwise two items with
          // identical install pricing but very different supply costs (e.g.
          // an MDF vs. a rift oak refacing door) end up looking like the
          // same price tier. This never touches the actual `price` field
          // used for real math above — it's purely for sorting into $/$$/$$$.
          badgePrice:(defaultVariant ? defaultVariant.price : (r.fields['Price']||0))+(r.fields['Install price']||0),
          perFt:r.fields['Per linear foot']||false,
          perSqFt:r.fields['Per square foot']||false,
          // "Per custom" (Oct 2026): a flat-rate item with the shop's own unit
          // name, e.g. "hours" — shown exactly as typed, decimals allowed.
          customUnit:(!r.fields['Per linear foot'] && !r.fields['Per square foot']) ? String(r.fields['Custom unit']||'').trim() : '',
          // Per-order floor for size-based items (e.g. a tiny door still
          // takes a full sheet and the same labor as a bigger one) — only
          // meaningful when perFt/perSqFt is set, same as the dashboard only
          // shows the field then. Supply and install each get their own.
          minPrice: defaultVariant ? (defaultVariant.min||0) : (r.fields['Minimum price']||0),
          installMinPrice: r.fields['Install minimum price']||0,
          photoUrl: defaultVariant ? defaultVariant.photoUrl : (shopPhotos['spec_' + r.id] || ''),
          featured: defaultVariant ? defaultVariant.featured : (shopFeatured['spec_' + r.id] || false),
          // The currently-active variant's own name (e.g. "Oak") — kept
          // separate from `label` (which stays the parent item's name, e.g.
          // "Crown Molding", so the card heading/lightbox/hover-preview
          // never changes) but folded into the line-item text at quote time
          // below so the final estimate/lead actually says which option was
          // picked, not just the generic item name.
          variantLabel: defaultVariant ? defaultVariant.label : '',
          variants,
          visibleRooms, // empty array = visible for every room (backward compatible default)
          // Per-item supply/install choice — lets a shop offer some items
          // (e.g. refacing doors) supply-only even while installing
          // everything else. If not offered, offersInstallChoice is false
          // and installMode is purely a label for what the flat price above
          // already represents — it never changes the price.
          offersInstallChoice: r.fields['Offers install choice']||false,
          installPrice: r.fields['Install price']||0,
          installMode: r.fields['Install mode']||'supply',
          // Install can be priced differently from supply (e.g. $54.95/sqft
          // to supply a door, but a flat $16.80/door to install it) — these
          // three describe install's own pricing method independently.
          installPerFt: r.fields['Install per linear foot']||false,
          installPerSqFt: r.fields['Install per square foot']||false,
          installCustomUnit: (!r.fields['Install per linear foot'] && !r.fields['Install per square foot']) ? String(r.fields['Install custom unit']||'').trim() : '',
          installQtyLabel: r.fields['Install quantity label']||'',
          description: r.fields['Description']||'',
          category: r.fields['Category']||'',
        };
      });
    // Badge PER CATEGORY, not across the whole specialty items catalog at
    // once — otherwise one pricier (or cheaper) category elsewhere skews
    // every OTHER category's items toward looking artificially uniform by
    // comparison, hiding a real cheapest-to-priciest spread that exists
    // within a given category on its own (e.g. Doors judged against
    // Hardware's price range instead of just other Doors).
    [...new Set(specsRaw.map(s => s.category || ''))].forEach(cat => {
      assignBadges(specsRaw.filter(s => (s.category||'') === cat));
    });
    const specs = specsRaw;

    // Custom pricing categories — see mqCcBuild. Pro-only ones are left out here.
    window._mqCustomCats = mqCcBuild(shop, sorted, shopPhotos, shopFeatured, false);
    // The shop's own quote types (Shop Info) — see mqQtBuild.
    window._mqQuoteTypes = mqQtBuild(shop, false, specs, roomTypes, li.countertopItems);
    if (window._mqHiddenTabsAll) {
      window._mqHiddenTabsAll = false;
      if (!window._mqQuoteTypes.length) window._mqHiddenTabs = [];
    }
    return { shop, pricing:p, specs, li, hasDynamic, shopPhotos, shopFeatured, roomTypes };
  }

  // ============================================================
  // EMAIL & LEAD
  // ============================================================
  // Sends one lead to the proxy worker's /save-lead and keeps trying in the
  // background if that fails. 2026-10-08: a customer clicked "Email me a copy"
  // a few times and the leads never reached the dashboard (the shop still got
  // the notification emails, since those go through a separate worker). The
  // likely cause is Airtable's per-base rate limit (5 requests/second for the
  // whole base): go over it and Airtable rejects everything for ~30 seconds,
  // while the old save only retried 3 times inside ~1 second, so a save that
  // landed in that window was lost. This waits out that window: 5 attempts
  // spread over ~45 seconds (each with its own 15s timeout), stopping early
  // if the worker says retrying can't help (e.g. Airtable rejected a value).
  // `requestId` is the same for every attempt of ONE save, so the worker can
  // recognise a repeat of a save it already completed and not create a second
  // lead; two separate clicks still send different ids and stay separate leads.
  // Resolves {ok:true} or {ok:false, error} with the real reason, so the
  // failure alert email can say why.
  async function mqPostLead(payload) {
    // Nov 28: Airtable rejects any text over 100,000 characters — trim a
    // runaway text value rather than lose the whole lead.
    try { Object.keys(payload || {}).forEach(k => { const v = payload[k]; if (typeof v === 'string' && v.length > 98000) payload[k] = v.slice(0, 98000) + ' …(cut — too long)'; }); } catch (e) {}
    const waitsBeforeRetry = [3000, 6000, 13000, 23000];
    let lastError = '';
    for (let attempt = 0; attempt <= waitsBeforeRetry.length; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, waitsBeforeRetry[attempt - 1]));
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(`${CONFIG.PROXY_WORKER}/save-lead`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timeoutId);
        if (res.ok) return { ok: true };
        let info = {};
        try { info = await res.json(); } catch(e) {}
        lastError = `HTTP ${res.status}${info && info.error ? ' — ' + info.error : ''}`;
        if (info && info.retryable === false) return { ok: false, error: lastError };
      } catch(e) {
        clearTimeout(timeoutId);
        lastError = (e && e.name === 'AbortError') ? 'the request timed out' : String((e && e.message) || e);
      }
    }
    return { ok: false, error: lastError || 'unknown error' };
  }

  async function saveLead(data, lead, quoteType, low, high, lines, roomType, total, prefix, contactRequested) {
    const { shop } = data;
    // Kick the save off right away but DON'T wait for it: it may legitimately
    // take up to ~45s to get through a rate-limit window, and neither the
    // quote results nor the notification/customer emails below depend on it.
    // Only if it still fails after every attempt does the shop get the
    // "didn't save" alert (below), now including the actual reason.
    const requestId = `${_mqSessionId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window._mqLastQuote = { type: quoteType || '', room: roomType || '', low: low || 0, high: high || 0 };
    mqPostLead({
      shopToken, name: lead.name, email: lead.email, phone: lead.phone,
      quoteType, roomType: roomType||'', sessionId: _mqSessionId, low, high, lines, requestId,
      source: _mqLeadSource,
      quoteInputs: (() => { try { const q = window.mqBuildQuoteInputs ? JSON.stringify(window.mqBuildQuoteInputs()) : ''; return q.length <= 95000 ? q : ''; } catch(e) { return ''; } })(),
    }).then(result => {
      if (result.ok) return;
      console.error('Lead save failed', result.error);
      // The dashboard's Leads tab is built entirely from what got saved to
      // Airtable above — if that save just failed (after every retry), this
      // lead would otherwise vanish completely with zero trace anywhere,
      // even though the confirmation emails still send fine (a separate,
      // unrelated call). Since email is the one delivery path we know works,
      // fire an extra "this one didn't save" alert to the shop so nothing is
      // silently lost while the real cause of the save failure gets fixed.
      // Best-effort only — if this ALSO fails, there's nothing further to
      // fall back to; already logged above.
      if (shop && shop['Lead notify email']) {
        const safeReason = String(result.error || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        sendEmail(shop['Lead notify email'], `⚠ A lead failed to save automatically — ${quoteType} quote`,
          `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
            <h2 style="color:#b91c1c">A quote lead didn't save to your dashboard</h2>
            <p style="color:#444;font-size:14px">Everything below came through fine, but saving it to your Leads tab failed after retrying for about a minute. Here's what we have — you may want to add it manually.</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0">
              <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Name</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.name || 'Not provided'}</td></tr>
              <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Email</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.email || 'Not provided'}</td></tr>
              <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Phone</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.phone || 'Not provided'}</td></tr>
              <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Quote type</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${quoteType || 'Not provided'}${roomType ? ' — ' + roomType : ''}</td></tr>
              <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Estimate</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${(low||0) === (high||0) ? `${CUR()}${(low||0).toLocaleString('en-US')}` : `${CUR()}${(low||0).toLocaleString('en-US')} – ${CUR()}${(high||0).toLocaleString('en-US')}`}</td></tr>
              <tr><td style="padding:6px 8px;color:#666">Reason</td><td style="padding:6px 8px;color:#b91c1c;font-size:12px">${safeReason}</td></tr>
            </table>
          </div>`, { kind: 'shop' }
        ).catch(()=>{});
      }
    });

    const lineRows = (lines||[])
      .filter(l=>l&&l.label&&(l.header||l.cost!==undefined))
      .map(l=>l.header
        ? `<tr><td colspan="2" style="padding:12px 8px 4px;font-weight:700;color:#111;font-size:14px;text-transform:uppercase;letter-spacing:0.04em">${l.label}</td></tr>`
        : `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">${l.label}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;${l.bold?'font-weight:700;color:#111':''}">${l.cost<0?'−':''}${CUR()}${Math.abs(Math.round(l.cost)).toLocaleString('en-US')}</td></tr>`
      ).join('');
    // Same gating as the widget's own financing box/badge (rate+term set,
    // and — if the shop set a floor — the high end clears it), so an email
    // never shows a number the widget itself wouldn't have shown live.
    const financingLine = mqFinancingPaymentText(prefix, low, high, total);

    if (!lead._isSkip || shop['Notify on every estimate'] === 'Yes') await sendEmail(shop['Lead notify email'],
      contactRequested ? `🙋 Contact requested — ${quoteType} quote — ${lead.name || 'A visitor'}` : `New ${quoteType} quote lead — ${lead.name || 'Anonymous visitor'}`,
      `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#1a1a1a">${contactRequested ? 'A customer would like to be contacted' : `New ${quoteType} quote lead`}</h2>
        ${contactRequested ? `<div style="background:#fef3c7;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;margin-bottom:16px;font-weight:600;color:#92400e">🙋 This customer clicked "I'd like to be contacted" on their quote — they're expecting to hear from you.</div>` : ''}
        ${window._mqDiscount ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:10px 14px;margin-bottom:16px;color:#1e3a8a;font-size:14px">🏷️ <strong>Discount applied: ${mqEsc(mqDiscountName(window._mqDiscount))} — ${mqDiscountPctText(window._mqDiscount)}% off</strong><br/><span style="font-size:12px;color:#475569">Password used: ${mqEsc(window._mqDiscount.pw)}. The range below is already discounted.</span></div>` : ''}
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
          <tr><td style="padding:8px;background:#f9fafb;font-weight:600" colspan="2">Customer details</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Name</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.name || 'Not provided'}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Email</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.email || 'Not provided'}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Phone</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${lead.phone || 'Not provided'}</td></tr>
          ${_mqLeadSource ? `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">Came from</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${mqEsc(_mqLeadSource)}</td></tr>` : ''}
        </table>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
          <tr><td style="padding:8px;background:#f9fafb;font-weight:600" colspan="2">Quote breakdown</td></tr>${lineRows}
        </table>
        <div style="background:#f0fdf4;border-radius:8px;padding:16px;text-align:center">
          <div style="font-size:14px;color:#666;margin-bottom:4px">${low === high ? 'Estimate' : 'Estimated range'}</div>
          <div style="font-size:28px;font-weight:700;color:#16a34a">${low === high ? `${CUR()}${low.toLocaleString('en-US')}` : `${CUR()}${low.toLocaleString('en-US')} – ${CUR()}${high.toLocaleString('en-US')}`}</div>
          ${financingLine ? `<div style="font-size:13px;color:#166534;margin-top:6px;font-weight:600">💳 Est. payment: ${financingLine}</div>` : ''}
        </div>
      </div>`, { kind: 'shop' });

  if (lead.email && !lead._isSkip) {
      const hasSecs = (lines || []).some(l => l && l.header);
      const pricedEmail = hasSecs ? (lines || []).some(l => l && l.header && l.priced) : mqShouldShowLinePrices(prefix);
      const rowOf = (l, priced) => priced
        ? `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:${l.adj ? '#6b7280' : '#444'}">${l.adj ? '' : '✓ '}${l.label}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;color:#111;white-space:nowrap">${l.included ? 'Included' : mqLineAmt(l.cost)}</td></tr>`
        : `<tr><td ${pricedEmail ? 'colspan="2" ' : ''}style="padding:6px 8px;border-bottom:1px solid #eee;color:#444">✓ ${l.label}</td></tr>`;
      const secRows = () => {
        // Several quotes (cart): a heading per quote, priced or not per its own project type.
        const out = []; let cur = null;
        (lines || []).forEach(l => { if (!l || !l.label) return; if (l.header) { cur = { h: l, items: [] }; out.push(cur); } else if (!l.bold) { if (!cur) { cur = { h: null, items: [] }; out.push(cur); } cur.items.push(l); } });
        return out.map(sec => {
          const p = !!(sec.h && sec.h.priced);
          const items = p ? mqPricedLines(sec.items, sec.h.secTotal) : [...sec.items].sort((a, b) => b.cost - a.cost);
          return (sec.h ? `<tr><td ${pricedEmail ? 'colspan="2" ' : ''}style="padding:12px 8px 4px;font-weight:700;color:#111;font-size:13px">${sec.h.label}</td></tr>` : '')
            + items.sort((a, b) => (a.adj ? 1 : 0) - (b.adj ? 1 : 0) || (b.cost - a.cost)).map(l => rowOf(l, p)).join('');
        }).join('');
      };
      const customerLineRows = hasSecs ? secRows() : pricedEmail
        ? mqPricedLines(lines, total).sort((a, b) => (a.adj - b.adj) || (b.cost - a.cost))
            .map(l => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:${l.adj ? '#6b7280' : '#444'}">${l.adj ? '' : '✓ '}${l.label}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;color:#111;white-space:nowrap">${l.included ? 'Included' : mqLineAmt(l.cost)}</td></tr>`).join('')
        : (lines||[]).filter(l=>l&&l.label&&!l.bold)
        .sort((a,b)=>b.cost-a.cost)
        .map(l=>`<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#444">✓ ${l.label}</td></tr>`).join('');
      await sendEmail(lead.email, contactRequested ? `We got your request — ${shop['Shop name']}` : `Your quote from ${shop['Shop name']}`,
        `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
          <h2 style="color:#1a1a1a">Your ${quoteType} quote from ${shop['Shop name']}</h2>
          ${contactRequested ? `<p style="color:#444;font-size:14px;margin-bottom:16px">Thanks — we've let ${shop['Shop name']} know you'd like to be contacted, and they'll be in touch soon. Here's a copy of your estimate in the meantime.</p>` : ''}
          <div style="background:#f0fdf4;border-radius:8px;padding:16px;text-align:center;margin-bottom:16px">
            <div style="font-size:14px;color:#666;margin-bottom:4px">${mqShouldShowRange(prefix) ? 'Your estimated range' : 'Your estimate'}</div>
            <div style="font-size:28px;font-weight:700;color:#16a34a">${mqFmtPrice(prefix, low, high, total)}</div>
            ${(window._mqDiscount && window._mqDiscount.show) ? `<div style="font-size:13px;color:#166534;margin-top:6px;font-weight:600">🏷️ Includes ${mqEsc(mqDiscountName(window._mqDiscount))}: ${mqDiscountPctText(window._mqDiscount)}% off</div>` : ''}
            ${financingLine ? `<div style="font-size:13px;color:#166534;margin-top:6px;font-weight:600">💳 As low as ${financingLine}*</div><div style="font-size:10.5px;color:#6b7280;margin-top:2px">*Estimated payment only — subject to approval and final terms.</div>` : ''}
          </div>
          <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
            <tr><td ${pricedEmail ? 'colspan="2" ' : ''}style="padding:8px;background:#f9fafb;font-weight:600">What’s included</td></tr>${customerLineRows}
          </table>
          <p style="color:#666;font-size:14px">${shop['Disclaimer text'] || (mqShouldShowRange(prefix) ? 'Ballpark estimate only. Contact us for a full quote.' : 'This quote is not final — please contact us for final numbers.')}</p>
          <p style="color:#666;font-size:14px;margin-top:8px">⚠ Jobs outside our local delivery area may be subject to additional travel charges — your final quote will confirm the exact amount.</p>
          <p style="color:#666;font-size:14px"><strong>${shop['Shop name']}</strong><br/>${shop['Phone']||''}</p>
        </div>`, { kind: 'customer', contact: !!contactRequested, quoteType });
    }
  }

  // Wraps saveLead so the lead actually saved reflects the customer's WHOLE
  // quote — everything already committed to the multi-project-type cart,
  // plus whatever's currently on the tab they just hit Calculate on —
  // instead of only ever saving that one tab's result and silently
  // dropping everything built before it. Same signature as saveLead
  // itself, so every call site only needs the function name swapped.
  async function mqSaveLeadWithCart(data, lead, quoteType, low, high, lines, roomType, total, prefix, contactRequested) {
    const cart = window._mqQuoteCart || [];
    // Nov 2026 (Jordan): a project type with "Show range" off gives the
    // customer one price -- the lead and the shop's emails carry that same
    // price (low = high = the quote), not the hidden range.
    if (!mqShouldShowRange(prefix) && total) { low = Math.round(total); high = low; }
    if (!cart.length) {
      return saveLead(data, lead, quoteType, low, high, lines, roomType, total, prefix, contactRequested);
    }
    const one = e => e.showRange === false && e.total;
    const cartLow = cart.reduce((s,e) => s + (one(e) ? Math.round(e.total) : (e.low||0)), 0);
    const cartHigh = cart.reduce((s,e) => s + (one(e) ? Math.round(e.total) : (e.high||0)), 0);
    const cartTotal = cart.reduce((s,e) => s + (e.total||0), 0);
    const combinedLines = [
      ...cart.flatMap(e => [{label: e.label, header: true, priced: !!e.linePrices, secTotal: e.total}, ...e.lines.filter(l => !l.bold)]),
      {label: quoteType, header: true, priced: mqShouldShowLinePrices(prefix), secTotal: total},
      ...lines.filter(l => !l.bold),
    ];
    const combinedLabel = [...cart.map(e => e.label), roomType || quoteType].join(' + ');
    return saveLead(
      data, lead, combinedLabel,
      cartLow + low, cartHigh + high,
      combinedLines, combinedLabel,
      cartTotal + total, prefix, contactRequested
    );
  }

  // HTML-escapes a shop-typed "Per custom" unit name before it goes into markup.
  function mqEscUnit(u) { return String(u == null ? '' : u).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  // Dec 13: emails go through the proxy's /lead-email (the old email
  // worker's open route is closed). opt.kind 'shop' = alert to the shop's
  // own lead email (the server picks the address); 'customer' = the
  // customer's copy (the server sets the subject).
  async function sendEmail(to, subject, html, opt) {
    opt = opt || {};
    if (!to) return;
    const body = { shopToken, kind: opt.kind || 'customer', to, subject, html, contact: !!opt.contact, quoteType: opt.quoteType || '', pro: !!opt.pro };
    try { await fetch(CONFIG.PROXY_WORKER + '/lead-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch(e) { console.error('Email failed',e); }
  }

  // ============================================================
  // STYLES
  // ============================================================
  // Small hex color helpers — used so the 4 new customizable box colors
  // (focal ring, box border, box background, box text) can each have a
  // sensible default automatically derived from the shop's one Brand
  // colour, without the shop owner having to set anything themselves,
  // while still being fully overridable individually.
  function mqHexToRgb(hex) {
    hex = (hex || '#000000').replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    const num = parseInt(hex, 16) || 0;
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }
  function mqRgbToHex(r, g, b) {
    return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  }
  function mqLightenHex(hex, pct) {
    const { r, g, b } = mqHexToRgb(hex);
    return mqRgbToHex(r + (255 - r) * pct, g + (255 - g) * pct, b + (255 - b) * pct);
  }
  function mqDarkenHex(hex, pct) {
    const { r, g, b } = mqHexToRgb(hex);
    return mqRgbToHex(r * (1 - pct), g * (1 - pct), b * (1 - pct));
  }

  // Brand colour contrast (Nov 27 2026): a near-white or very light brand
  // (or a bright yellow) can't carry white text, and as text/lines on the
  // white widget it disappears. mqBrandInk = text colour to put ON the brand
  // colour (white or near-black, whichever reads better). mqBrandLine = the
  // brand colour darkened only as much as needed to show up on white.
  function mqBrandHex(hex) { const h = String(hex || '').trim(); return /^#[0-9a-f]{6}$/i.test(h) ? h : (/^#[0-9a-f]{3}$/i.test(h) ? '#' + h.slice(1).split('').map(c => c + c).join('') : '#1a1a1a'); }
  function mqBrandLum(hex) { hex = mqBrandHex(hex); const l = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * l(parseInt(hex.slice(1, 3), 16)) + 0.7152 * l(parseInt(hex.slice(3, 5), 16)) + 0.0722 * l(parseInt(hex.slice(5, 7), 16)); }
  function mqBrandInk(hex) { const L = mqBrandLum(hex); return (1.05 / (L + 0.05)) >= ((L + 0.05) / (0.0137 + 0.05)) ? '#ffffff' : '#111827'; }
  function mqBrandLine(hex) { hex = mqBrandHex(hex); let c = hex; for (let t = 0; t <= 1.0001 && (1.05 / (mqBrandLum(c) + 0.05)) < 3; t += 0.05) c = '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join(''); return c; }
  window.mqBrandInk = mqBrandInk; window.mqBrandLine = mqBrandLine;

  function injectStyles(bc, focalColor, boxBorder, boxBg, boxText) {
    bc = mqBrandHex(bc); const bcInk = mqBrandInk(bc), bcLine = mqBrandLine(bc);
    // Defaults to MidasQuote's original blue scheme — not derived from the
    // shop's brand colour. These 4 fields are a genuinely separate,
    // optional customization; leaving them alone gets you the same
    // polished look every shop started with, regardless of what Brand
    // colour is set to elsewhere.
    //
    // Two genuinely different blues in the original design, not one:
    // focalColor (#2563eb, richer/darker) is just the step-number badge and
    // the Continue button. boxBorder (#93c5fd, lighter) is both the box's
    // own border AND the glowing ring around the current step — those two
    // always matched each other, which is the "layered double border" look.
    const boxBgIsCustom = !!boxBg;
    focalColor = focalColor || '#2563eb';
    boxBorder = boxBorder || '#93c5fd';
    boxBg = boxBg || '#d6e7fb';
    boxText = boxText || '#1e40af';
    window._mqFocalColor = focalColor;
    window._mqBoxBorder = boxBorder;
    window._mqBoxBg = boxBg;
    window._mqBoxText = boxText;
    // Only run the auto-gradient math when they've actually set a custom
    // background — the original default already has its own two hand-picked
    // gradient stops (#eff6ff → #f0f9ff), no need to recompute those.
    const boxBgStop2 = mqLightenHex(boxBg, 0.3);
    const s = document.createElement('style');
    s.textContent = `
      #midasquote-widget{--mq-room-on:${bcLine}}
    #midasquote-widget .mq-room-req{margin-top:8px;font-size:13px;font-weight:600;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:8px 10px}
    #midasquote-widget select.mq-room-need{border-color:#dc2626!important;box-shadow:0 0 0 3px rgba(220,38,38,.15)!important}
    #midasquote-widget select.mq-room-sel-cards{display:none!important}
    #midasquote-widget .mq-room-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:4px 0 6px}
    #midasquote-widget .mq-room-cards-4{grid-template-columns:repeat(2,minmax(0,1fr))}
    #midasquote-widget .mq-room-card{display:flex;flex-direction:column;padding:0;background:#fff;border:1.5px solid #e5e7eb;border-radius:12px;overflow:hidden;cursor:pointer;font-family:inherit;text-align:left;box-shadow:0 1px 2px rgba(17,24,39,.05);transition:border-color .15s,box-shadow .15s,transform .15s}
    @media (hover:hover){#midasquote-widget .mq-room-card:hover{border-color:#9ca3af;transform:translateY(-1px);box-shadow:0 4px 12px rgba(17,24,39,.1)}}
    #midasquote-widget .mq-room-card-img{position:relative;display:block;height:96px;background:#f3f4f6}
    #midasquote-widget .mq-room-card-img img{width:100%;height:100%;object-fit:cover;display:block}
    #midasquote-widget .mq-room-card-img{display:flex!important;align-items:center;justify-content:center}
    #midasquote-widget .mq-room-card-img{background:color-mix(in srgb,var(--mq-room-on,#111827) 9%,#fff)}
    #midasquote-widget .mq-room-card-img img{position:absolute;inset:0;z-index:1}
    #midasquote-widget .mq-room-card-ph{display:flex;align-items:center;justify-content:center;width:58px;height:58px;border-radius:16px;color:#fff;background:var(--mq-room-on,#111827);background:linear-gradient(150deg,color-mix(in srgb,var(--mq-room-on,#111827) 70%,#fff) 0%,var(--mq-room-on,#111827) 60%);box-shadow:0 8px 16px -6px color-mix(in srgb,var(--mq-room-on,#111827) 55%,transparent),inset 0 1px 0 rgba(255,255,255,.35)}
    #midasquote-widget .mq-room-card-check{z-index:2}
    /* Phones (Safari): a <button> doesn't always stretch its children, so
       the photo area shrank to the icon's width. Pin every part to full width. */
    #midasquote-widget .mq-room-card{width:100%;min-width:0;box-sizing:border-box;align-items:stretch;-webkit-appearance:none;appearance:none}
    #midasquote-widget .mq-room-card > .mq-room-card-img,#midasquote-widget .mq-room-card > .mq-room-card-name{width:100%;box-sizing:border-box;align-self:stretch;flex:0 0 auto}
    #midasquote-widget .mq-room-card-img img{width:100%!important;height:100%!important;max-width:none!important}
    #midasquote-widget .mq-room-card-name{display:block;padding:9px 11px 11px;font-size:15px;font-weight:700;color:#111827;line-height:1.25}
    #midasquote-widget .mq-room-card-check{position:absolute;top:7px;right:7px;width:24px;height:24px;border-radius:50%;background:var(--mq-room-on,#111827);color:#fff;font-size:14px;font-weight:800;display:none;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.25)}
    #midasquote-widget .mq-room-card.on{border:2.5px solid var(--mq-room-on,#111827);box-shadow:0 6px 16px rgba(17,24,39,.14)}
    #midasquote-widget .mq-room-card.on .mq-room-card-check{display:flex}
    #midasquote-widget .mq-room-cards.mq-room-need .mq-room-card{border-color:#fca5a5}
    @media (max-width:600px){#midasquote-widget .mq-room-cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}#midasquote-widget .mq-room-card-img{height:82px}#midasquote-widget .mq-room-card-name{font-size:14px;padding:8px 10px 10px}}
      #midasquote-widget *{box-sizing:border-box;margin:0;padding:0}
      #midasquote-widget{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:900px;margin:20px auto;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 20px 60px rgba(0,0,0,0.18),0 4px 16px rgba(0,0,0,0.10)}
      @media (max-width:600px){
        #midasquote-widget{margin:0 0.07rem 2rem}
        #midasquote-widget .mq-label{font-size:15px}
        #midasquote-widget .mq-hint{font-size:15px}
        #midasquote-widget .mq-sec-title{font-size:14px}
        /* Header and tab bar both had 1.5rem of side padding meant for
           desktop — on a narrow phone that, plus the widget's own outer
           margin plus the gap between the 3 tabs, was eating into the width
           available for their actual content (the showroom button, and the
           rightmost "Countertops" tab specifically), causing both to get
           clipped right at the edge. */
        /* A wide/wide-aspect logo plus the shop name plus the showroom
           button can add up to more than a phone screen's width — rather
           than let the button get shoved past the edge (clipped by the
           widget's own overflow:hidden), let the row wrap so the button
           drops to its own line, still pinned to the right via margin-left:auto below. */
        #midasquote-widget .mq-header{padding:0.85rem 0.6rem;gap:8px;flex-wrap:wrap}
        #midasquote-widget .mq-logo-real{max-width:140px}
        #midasquote-widget .mq-logo-real img{max-width:140px}
        #midasquote-widget .mq-tab-bar{padding:8px 0.5rem;gap:5px}
        #midasquote-widget .mq-tab{padding:9px 6px;font-size:12.5px}
        #midasquote-widget .mq-tab.mq-tab-lone{width:calc(50% - 2.5px)}
        /* The measuring guide image is a wide landscape infographic — on a
           narrow phone, the box's own 16px side padding eats into already
           limited width. Bleeding the image past just that padding (not the
           whole page) gives it noticeably more room without a full custom
           per-viewport reflow. */
        #midasquote-widget .mq-measure-guide-img{width:calc(100% + 32px)!important;max-width:calc(100% + 32px)!important;margin-left:-16px!important;margin-right:-16px!important}
        #midasquote-widget .mq-measure-carousel{width:calc(100% + 32px)!important;margin-left:-16px!important;margin-right:-16px!important}
      }
      #midasquote-widget .mq-measure-carousel-track::-webkit-scrollbar{display:none}
      #midasquote-widget .mq-header{display:flex;align-items:center;padding:1rem 1.5rem;border-bottom:1px solid #e5e7eb;gap:12px}
      #midasquote-widget .mq-header .mq-hdr-x{display:none!important}
      #midasquote-widget .mq-header.mq-hdr-off{display:none!important}
      #midasquote-widget .mq-logo{width:48px;height:48px;border-radius:8px;background:${bc};display:flex;align-items:center;justify-content:center;color:${bcInk};font-size:14px;font-weight:700;flex-shrink:0;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.28)}
      /* A real uploaded logo isn't forced into that square anymore — shown
         at its natural aspect ratio instead, so a wide or tall logo doesn't
         get cropped to fit a square box. Only the no-logo "first letter"
         placeholder above still uses the square/coloured background. */
      #midasquote-widget .mq-logo-real{height:48px;max-width:180px;flex-shrink:0;display:flex;align-items:center}
      #midasquote-widget .mq-logo-real img{max-height:48px;max-width:180px;width:auto;height:auto;object-fit:contain}
      #midasquote-widget .mq-shop-name{font-size:14px;font-weight:600;color:#111}
      #midasquote-widget .mq-shop-sub{font-size:13px;color:#4b5563}
      #midasquote-widget .mq-tab-bar{display:flex;background:#f9fafb;border-bottom:1px solid #e5e7eb;padding:10px 1.5rem;gap:8px}
      #midasquote-widget .mq-tab{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;padding:10px 12px;font-size:14px;font-weight:500;color:#4b5563;cursor:pointer;border:1px solid #e5e7eb;border-radius:8px;background:#fff;transition:all 0.15s;font-family:inherit;box-shadow:0 2px 8px rgba(0,0,0,0.10)}
      #midasquote-widget .mq-tab.mq-tab-lone{flex:0 0 auto;width:calc(50% - 4px)}
      /* Brand-colour centered line either side of a lone tab (shop only offers one of Cabinets/Countertops) -- flex:1 so each line fills whatever space the half-width tab leaves; align-self:center puts it on the tab's vertical middle. Decorative only. */
      #midasquote-widget .mq-tab-ghost{flex:1;min-width:0;align-self:center;height:1px;background:${bcLine};border:0;pointer-events:none}
      #midasquote-widget .mq-tab.active{background:${bc};color:${bcInk};border-color:${bcLine};box-shadow:0 6px 20px rgba(0,0,0,0.30)}
      #midasquote-widget .mq-tab-icon{font-size:18px;flex-shrink:0}
      #midasquote-widget .mq-tab-label{display:flex;flex-direction:column;align-items:flex-start;gap:1px}
      #midasquote-widget .mq-tab-title{font-size:14px;font-weight:500;line-height:1}
      #midasquote-widget .mq-tab-sub{font-size:10px;opacity:0.7;line-height:1}
      #midasquote-widget .mq-tab-content{display:none;padding:15px}
      #midasquote-widget .mq-tab-content.active{display:block}
      /* Jordan: 15px of side padding on every tab's content is fine on
         desktop, but on a phone it's width that could go to the actual form
         fields/pickers instead — bring it down to 5px below this breakpoint.
         Deliberately placed AFTER the unconditional rule above (not inside
         the earlier @media (max-width:600px) block near the top of this
         stylesheet) — both rules share the exact same specificity, so with
         equal specificity the LATER one in source order wins regardless of
         which is inside a media query; nested inside that earlier block,
         this 5px would have lost the cascade to the unconditional 15px rule
         declared after it and never actually applied on a phone. */
      @media (max-width:600px){
        #midasquote-widget .mq-tab-content{padding:5px}
      }
      #midasquote-widget .mq-sec{background:#fff;border:1.5px solid #d1d5db;border-radius:10px;padding:10px;margin-bottom:1rem;box-shadow:0 4px 14px rgba(0,0,0,0.10)}
      #midasquote-widget .mq-sec{border-left:4px solid ${boxBorder}}
      #midasquote-widget .mq-step-badge{width:22px;height:22px;border-radius:50%;background:${focalColor};color:${mqBrandInk(focalColor)};font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;font-family:inherit}
      #midasquote-widget .mq-sec-header-row{display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;cursor:pointer}
      #midasquote-widget .mq-sec-header-row .mq-sec-title{margin-bottom:0}
      #midasquote-widget .mq-collapse-arrow{display:inline-block;transition:transform 0.2s;font-size:12px;color:#6b7280;flex-shrink:0;margin-left:8px}
      #midasquote-widget .mq-collapse-arrow.open{transform:rotate(90deg)}
      #midasquote-widget .mq-sec.mq-step-current{box-shadow:0 0 0 3px ${boxBorder},0 4px 14px rgba(0,0,0,0.10);opacity:1}
      #midasquote-widget .mq-sec.mq-step-done{filter:brightness(0.8);transition:filter 0.2s}
      #midasquote-widget .mq-sec.mq-step-upcoming{filter:brightness(0.55);transition:filter 0.2s}
      #midasquote-widget .mq-sec.mq-step-current{transition:box-shadow 0.2s}
      #midasquote-widget .mq-step-footer{display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:14px;border-top:1px dashed #e5e7eb}
      #midasquote-widget .mq-step-continue-btn{background:${focalColor};color:${mqBrandInk(focalColor)};border:none;border-radius:8px;padding:9px 18px;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit}
      #midasquote-widget .mq-step-back-btn{background:none;border:none;color:#4b5563;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit;padding:9px 4px}
      #midasquote-widget .mq-step-done-badge{color:#16a34a;font-size:13px;font-weight:700}
      #midasquote-widget .mq-focal-box{background:linear-gradient(135deg,${boxBg},${boxBgStop2});border:2px solid ${boxBorder};border-radius:12px;padding:16px 18px}
      #midasquote-widget .mq-focal-box-label{color:${boxText}!important}
      #midasquote-widget .mq-sec-title{font-size:14px;font-weight:800;color:#1f2937;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:1rem}
      #midasquote-widget .mq-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
      #midasquote-widget .mq-grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
      #midasquote-widget .mq-field{flex-direction:column;gap:5px;min-width:0}
      #midasquote-widget .mq-label{font-size:15px;color:#374151;margin-bottom:4px}
      #midasquote-widget .mq-hint{font-size:14px;color:#4b5563;margin-top:2px;line-height:1.5}
      #midasquote-widget .mq-qty-ctrl input{width:36px!important;padding:2px 4px!important;box-shadow:none!important;border-radius:4px!important}
      #midasquote-widget .mq-qty-ctrl input.mq-linft-input{width:73px!important}
      #midasquote-widget input[type=number]::-webkit-inner-spin-button,#midasquote-widget input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
      #midasquote-widget input[type=number]{-moz-appearance:textfield}
      #midasquote-widget input:focus,#midasquote-widget select:focus{outline:none;border-color:${bcLine};box-shadow:0 6px 20px rgba(0,0,0,0.30)}
      #midasquote-widget select,#midasquote-widget input{font-size:16px;font-family:inherit;width:100%}
      #midasquote-widget input{text-indent:8px}
      #midasquote-widget .mq-qty-ctrl input{text-indent:0}
      #midasquote-widget .mq-spec-grid{display:block}
      #midasquote-widget .mq-spec-item{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid #e5e7eb;border-radius:8px;background:#fff;transition:all 0.15s;flex:0 0 280px;min-width:0}
      /* Cards get a defined edge — hairline border + soft shadow (Jordan, Nov 2026). */
      #midasquote-widget .mq-spec-item{border-color:#e3e5e9;border-radius:12px;box-shadow:0 1px 2px rgba(16,24,40,.05),0 4px 14px rgba(16,24,40,.08)}
      #midasquote-widget .mq-spec-item.on{box-shadow:0 0 0 2px ${boxBorder},0 4px 14px rgba(16,24,40,.08)}
      /* Simple cards (just a + Add or a counter — no variants, install choice
         or notes) are product cards: photo across the top, name + description,
         button pinned to the bottom so every card in a row lines up. */
      #midasquote-widget .mq-spec-item.mq-spec-compact{flex:0 0 184px;padding:0;gap:0;overflow:hidden}
      #midasquote-widget .mq-spec-compact .mq-spec-top{flex-direction:column;align-items:stretch;gap:0;flex:1}
      #midasquote-widget .mq-spec-compact .mq-spec-top > div{width:100%}
      #midasquote-widget .mq-spec-compact .mq-spec-top > div:first-child{border-bottom:1px solid #eef0f3}
      #midasquote-widget .mq-spec-compact .mq-spec-top > div + div{padding:10px 12px 4px}
      #midasquote-widget .mq-spec-compact .mq-spec-name{font-weight:600}
      #midasquote-widget .mq-spec-compact .mq-spec-thumb,#midasquote-widget .mq-spec-compact .mq-spec-thumb-placeholder{display:block;width:100%;height:auto;aspect-ratio:4/3;border:0;border-radius:0;background:#f3f4f6;object-fit:cover}
      #midasquote-widget .mq-spec-compact .mq-spec-thumb-placeholder{display:flex}
      #midasquote-widget .mq-spec-compact .mq-vpicker-badge{top:8px!important;right:8px!important}
      #midasquote-widget .mq-spec-compact .mq-spec-bottom{padding:6px 12px 12px}
      #midasquote-widget .mq-spec-compact .mq-qty-ctrl{flex-wrap:wrap;row-gap:6px}
      /* A counter alone at the bottom of a simple card is centred (Jordan, Nov 2026). */
      #midasquote-widget .mq-spec-compact .mq-spec-bottom.mq-solo{align-items:center;text-align:center}
      #midasquote-widget .mq-spec-compact .mq-spec-bottom.mq-solo .mq-qty-ctrl{justify-content:center}
      #midasquote-widget .mq-spec-compact .mq-spec-top > div + div > div[style*="margin-top:10px"]{margin-top:6px!important}
      #midasquote-widget .mq-spec-top{display:flex;align-items:flex-start;gap:8px}
      #midasquote-widget .mq-spec-bottom{display:flex;flex-direction:column;align-items:flex-start;gap:3px}
      #midasquote-widget .mq-spec-item.on{background:${boxBgIsCustom ? mqLightenHex(boxBg, 0.55) : '#eff6ff'};border-color:${boxBorder}}
      #midasquote-widget .mq-cc-card.on .mq-cc-add{background:${boxText} !important;border-color:${boxText} !important;color:${mqBrandInk(boxText)} !important}
      #midasquote-widget .mq-spec-name{font-size:14px;line-height:1.15;color:#111;flex:1;display:block}
      #midasquote-widget .mq-spec-category-heading{color:${bcLine}}
      #midasquote-widget .mq-spec-category-group{border:1.5px solid #e0e0e0;border-radius:12px;padding:12px 14px 14px;background:#fafafa;box-shadow:0 8px 20px rgba(0,0,0,0.12),0 2px 6px rgba(0,0,0,0.08)}
      #midasquote-widget .mq-spec-category-heading{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:10px}
      #midasquote-widget .mq-spec-item.on .mq-spec-name{color:${boxText}}
      #midasquote-widget .mq-spec-thumb{width:116px;height:116px;border-radius:6px;object-fit:contain;flex-shrink:0;cursor:zoom-in;border:1px solid #e5e7eb;background:#f3f4f6}
      #midasquote-widget .mq-spec-thumb-placeholder{width:116px;height:116px;border-radius:6px;flex-shrink:0;background:#f3f4f6;display:flex;align-items:center;justify-content:center;font-size:20px;color:#6b7280;border:1px solid #e5e7eb}
      #midasquote-widget .mq-vpicker-row{display:flex;gap:8px;overflow-x:auto;padding:4px 2px 8px;-webkit-overflow-scrolling:touch;scrollbar-width:none}
      #midasquote-widget .mq-vpicker-row::-webkit-scrollbar{display:none}
      #midasquote-widget .mq-vpicker-wrap{position:relative}
      #midasquote-widget .mq-vpicker-arrow{position:absolute;top:50%;right:4px;transform:translateY(-50%);width:38px;height:38px;border-radius:50%;display:none;align-items:center;justify-content:center;background:#fff;box-shadow:0 3px 12px rgba(0,0,0,0.28),0 0 0 1px rgba(0,0,0,0.06);font-size:22px;font-weight:700;color:#111;border:none;cursor:pointer;z-index:2}
      #midasquote-widget .mq-vpicker-arrow:hover{background:#f3f4f6;transform:translateY(-50%) scale(1.06)}
      #midasquote-widget .mq-vpicker-arrow.show{display:flex}
      #midasquote-widget .mq-vpicker-arrow-left{right:auto;left:4px}
      @media (hover:none) and (pointer:coarse){
        /* Touch devices already scroll great with a thumb — the click
           arrows are a desktop-only convenience, not needed (and would
           just sit in the way of the swipe gesture) on phones/tablets. */
        #midasquote-widget .mq-vpicker-arrow{display:none!important}
        /* Specialty items are the exception — their cards don't give as
           obvious a "there's more" visual hint as the photo picker chips
           do, so customers on mobile had no way to tell more items were
           off-screen. Re-enable just the "more to scroll" arrow (still only
           shown via .show, exactly like desktop — i.e. only when there's
           real overflow left to scroll to) for specialty item rows only. */
        #midasquote-widget .mq-spec-scroll-wrap .mq-vpicker-arrow.show{display:flex!important}
      }
      #midasquote-widget .mq-vpicker-chip{flex-shrink:0;width:130px;display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px;border:2px solid #e5e7eb;border-radius:10px;background:#fff;font-family:inherit;transition:all 0.15s;cursor:pointer}
      #midasquote-widget .mq-vpicker-chip.selected{border-color:${bcLine}}
      #midasquote-widget .mq-spec-mode-select{cursor:pointer}
      #midasquote-widget .mq-spec-mode-select option[value=""]{color:#9ca3af}
      @keyframes mqShakeChoice{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-4px)}40%,80%{transform:translateX(4px)}}
      #midasquote-widget .mq-spec-mode-select.mq-needs-choice{animation:mqShakeChoice 0.4s ease;border-color:#dc2626!important;box-shadow:0 0 0 3px rgba(220,38,38,0.15)}
      #midasquote-widget input.mq-needs-choice{animation:mqShakeChoice 0.4s ease;border-color:#dc2626!important;box-shadow:0 0 0 3px rgba(220,38,38,0.15)}
      #midasquote-widget .mq-vpicker-row.mq-needs-choice{animation:mqShakeChoice 0.4s ease;box-shadow:0 0 0 3px rgba(220,38,38,0.25);border-radius:8px}
      #midasquote-widget .mq-vpicker-thumb{width:116px;height:116px;border-radius:6px;object-fit:contain;background:#f3f4f6}
      #midasquote-widget .mq-vpicker-thumb-placeholder{width:116px;height:116px;border-radius:6px;background:#f3f4f6;display:flex;align-items:center;justify-content:center;font-size:20px;color:#6b7280}
      #midasquote-widget .mq-fx-fin{display:inline-flex;align-items:center;gap:5px;margin-top:6px;padding:4px 10px;border-radius:999px;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;font-size:12.5px;font-weight:700;white-space:nowrap}
      #midasquote-widget ul.mq-fxl{list-style:none;padding:0;margin:0}
      #midasquote-widget ul.mq-fxl li.mq-fxl-row{display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-bottom:1px solid #f1f2f4;list-style:none}
      #midasquote-widget ul.mq-fxl li.mq-fxl-row:last-child{border-bottom:0}
      #midasquote-widget ul.mq-fxl li.mq-fxl-row::before{content:none!important;display:none!important}
      #midasquote-widget .mq-fxl-th{flex:none;width:46px;height:46px;border-radius:9px;overflow:hidden;background:#f3f4f6;display:flex;align-items:center;justify-content:center;color:#9ca3af;border:1px solid #eef0f2}
      #midasquote-widget .mq-fxl-th img{width:100%;height:100%;object-fit:cover;display:block}
      #midasquote-widget .mq-fxl-th-adj{font-weight:700;font-size:15px;color:#6b7280}
      #midasquote-widget .mq-fxl-body{flex:1;min-width:0}
      #midasquote-widget .mq-fxl-main{display:flex;justify-content:space-between;gap:12px;align-items:baseline;min-height:46px;align-items:center}
      #midasquote-widget .mq-fxl-lbl{font-size:14px;color:#111827;line-height:1.35}
      #midasquote-widget .mq-fxl-adj .mq-fxl-lbl{color:#6b7280}
      #midasquote-widget .mq-fxl-amt{font-weight:600;color:#111827;white-space:nowrap;font-size:14px}
      #midasquote-widget .mq-fxl-sub{display:flex;justify-content:space-between;gap:12px;font-size:13px;color:#4b5563;margin-top:-6px;padding:0 0 2px 2px}
      #midasquote-widget .mq-fxl-sub .mq-fxl-amt{font-size:13px;color:#374151;font-weight:600}
      #midasquote-widget .mq-vpicker-label{font-size:10px;color:#374151;text-align:center;line-height:1.2;word-break:break-word;max-width:100%}
      #midasquote-widget .mq-vpicker-chip.selected .mq-vpicker-label{color:${bcLine};font-weight:600}
      #midasquote-widget .mq-vpicker-group-note{font-size:9px;color:#16a34a;text-align:center;line-height:1.25;margin-top:2px;max-width:100%}
      #midasquote-widget .mq-vpicker-select-btn{margin-top:5px;font-size:10px;font-weight:600;padding:4px 10px;border-radius:12px;border:1px solid #d1d5db;background:#fff;color:#374151;cursor:pointer;font-family:inherit;white-space:nowrap;transition:all 0.15s}
      #midasquote-widget .mq-vpicker-chip.selected .mq-vpicker-select-btn{background:${bc};border-color:${bcLine};color:${bcInk}}
      #midasquote-widget .mq-vpicker-chip.mq-suggested{box-shadow:0 0 0 2px #bbf7d0}
      #midasquote-widget .mq-vpicker-thumb{cursor:zoom-in}
      #midasquote-widget .mq-vpicker-thumb-placeholder{cursor:default}
      #midasquote-widget .mq-vpicker-badge{position:absolute;top:-6px;right:-6px;font-size:9px;font-weight:700;padding:2px 5px;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,0.25);pointer-events:none}
      #midasquote-widget .mq-vpicker-featured-badge{position:absolute;top:-6px;left:-6px;font-size:8px;font-weight:700;padding:2px 5px;border-radius:8px;background:#f59e0b;color:#fff;border:1px solid rgba(255,255,255,0.7);box-shadow:0 1px 3px rgba(0,0,0,0.25);pointer-events:none;white-space:nowrap;max-width:90px;overflow:hidden;text-overflow:ellipsis}
      /* A specialty item's own variant picker (e.g. Maple/Oak/MDF under one
         "Crown Molding" item) is a row of plain text pill buttons, NOT photo
         chips — the card already shows one big photo up top (.mq-spec-thumb)
         that swaps to match whichever variant is picked, so giving each pill
         its own smaller photo too was pure visual duplication (and cramped,
         inside a 280px-wide card). A pill is directly clickable to select it
         — no separate photo + name + "Select" button stack needed when
         there's no photo on the pill itself. */
      #midasquote-widget .mq-spec-variant-picker.mq-vpicker-row{gap:6px;padding:4px 2px 4px;flex:1;min-width:0}
      #midasquote-widget .mq-vpicker-variant-chip{flex-shrink:0;display:flex;align-items:center;gap:4px;padding:7px 12px;border:1.5px solid #e5e7eb;border-radius:999px;background:#fff;font-family:inherit;font-size:12px;color:#374151;cursor:pointer;transition:all 0.15s;white-space:nowrap}
      #midasquote-widget .mq-vpicker-variant-chip:hover{border-color:#d1d5db;background:#f9fafb}
      #midasquote-widget .mq-vpicker-variant-chip.selected{border-color:${bcLine};background:${bc};color:${bcInk}}
      #midasquote-widget .mq-vpicker-variant-star{font-size:10px}
      #midasquote-widget .mq-vpicker-variant-tier{font-size:10px;opacity:0.7}
      /* The round scroll arrows every other picker uses are absolutely
         positioned right over the row's own edge — fine for wide photo
         chips, but there's no scroll position where that doesn't land on
         top of SOME pill's text in this slimmer picker (padding out a
         gutter only helped at the very start/end of the scrollable range,
         not mid-scroll, where the arrow still floats over whatever pill
         happens to be at the edge). Real fix for variant pickers
         specifically: the arrows are genuine flex siblings of the scroll
         row (see mqVariantScrollWrap), not absolutely positioned over it —
         each has its own reserved column of space to the left/right of the
         pills, so there's no scroll position where either arrow can ever
         sit on top of pill text. Reuses the exact same ids/classes
         mqUpdatePickerArrow/mqScrollPickerRow already toggle and click, so
         no JS changes were needed, only where the buttons render. */
      #midasquote-widget .mq-vpicker-arrow-inline{display:none;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;border:1px solid #d1d5db;background:#fff;font-size:13px;font-weight:700;color:#374151;cursor:pointer;font-family:inherit;padding:0;flex-shrink:0}
      #midasquote-widget .mq-vpicker-arrow-inline.show{display:inline-flex}
      #midasquote-widget .mq-vpicker-arrow-inline:hover{background:#f3f4f6}
      /* Sticky estimate bar — appears after the first real Calculate, then
         tracks live as the customer swaps items. Fixed to the viewport
         (not just the widget), since the widget can sit inside a much
         longer page. */
      /* These 3 modals live on document.body now (see mqSetupModalOverlays),
         not nested inside #midasquote-widget, so they can't rely on any of
         the widget's own scoped CSS — this is a small, self-contained copy
         of just what they need, under their own dedicated classes so
         nothing here can collide with the widget's internal styling or the
         host page's own CSS.
         z-index must beat #mq-sticky-bar (z-index:999999, position:fixed) —
         same fix as mqEnsureCalcModal — or the sticky bar renders on top of
         and covers these popups (Ask a question / Book a consultation /
         quick email / lead capture / demo locked). */
      .mq-overlay{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:1000010;align-items:center;justify-content:center;padding:1rem;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}
      .mq-overlay.show{display:flex}
      .mq-modal{background:#f8faff;border-radius:12px;padding:1.5rem;width:90%;max-width:420px;box-shadow:0 8px 40px rgba(0,0,0,0.18);position:relative;margin:auto;box-sizing:border-box}
      .mq-modal *{box-sizing:border-box}
      .mq-modal-title{font-size:16px;font-weight:600;color:#111;margin:0 0 4px}
      .mq-modal-sub{font-size:14px;color:#4b5563;margin:0 0 1.25rem;line-height:1.5}
      .mq-modal-fields{display:flex;flex-direction:column;gap:10px;margin-bottom:1.25rem}
      .mq-modal-field{display:flex;flex-direction:column;gap:5px}
      .mq-modal-field label{font-size:15px;color:#374151}
      .mq-modal-field input{font-size:16px;font-family:inherit;width:100%;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;background:#fff}
      .mq-modal-field input:focus{outline:none;border-color:${bcLine};box-shadow:0 6px 20px rgba(0,0,0,0.30)}
      .mq-modal-btn{width:100%;padding:11px;font-size:14px;font-weight:600;background:${bc};color:${bcInk};border:none;border-radius:8px;cursor:pointer;font-family:inherit}
      .mq-modal-skip{width:100%;padding:8px;font-size:14px;color:#4b5563;background:none;border:none;cursor:pointer;margin-top:6px;font-family:inherit}
      .mq-modal-copy-btn{flex-shrink:0;padding:6px 12px;font-size:13px;font-weight:600;border:1px solid #d1d5db;border-radius:6px;background:#fff;color:#111;cursor:pointer;font-family:inherit}
      #mq-sticky-bar{position:fixed;left:0;right:0;bottom:0;z-index:999999;background:linear-gradient(135deg,#161616 0%,#2b2b2b 100%);border-top:1px solid rgba(255,255,255,0.08);box-shadow:0 -10px 30px rgba(0,0,0,0.35);padding:10px 14px 12px;display:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;animation:mqStickyIn 0.35s cubic-bezier(.2,.8,.2,1)}
      #mq-sticky-bar.show{display:block}
      @keyframes mqStickyIn{from{transform:translateY(100%)}to{transform:translateY(0)}}
      /* Background/border stay full-bleed on the outer bar, but the actual
         content centers within a max-width column — same width the results
         panel itself uses, so wide desktop screens don't stretch the price
         and buttons apart to the far edges. #mq-sticky-breakdown-toggle
         (the chevron-in-a-square open/close control) used to live up in a
         reserved band above the bar (hence the old 48px top padding — see
         prior checklist entries); Jordan asked to have it share the same
         line as #mq-sticky-label ("Swap items...") instead, so it now sits
         inline inside #mq-sticky-label-row as a normal flex child (no
         absolute positioning), and the bar's padding is back to the same
         10px every other side gets. */
      #mq-sticky-inner{position:relative;max-width:900px;width:100%;margin:0 auto}
      #mq-sticky-close{position:absolute;top:-11px;right:10px;width:24px;height:24px;border-radius:50%;background:#fff;color:#1a1a1a;border:2px solid #1a1a1a;font-size:14px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.35);padding:0}
      #mq-sticky-main{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      #mq-sticky-content{flex:1;min-width:0}
      #mq-sticky-label-row{display:flex;align-items:center;gap:8px;margin-bottom:2px}
      #mq-sticky-label{font-size:13px;font-weight:600;color:rgba(255,255,255,0.75);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
      #mq-sticky-price-wrap{position:relative;display:inline-block}
      #mq-sticky-price{font-size:19px;font-weight:800;color:#fff;display:inline-block;transition:color 0.3s;text-shadow:0 1px 2px rgba(0,0,0,0.3)}
      #mq-sticky-price.pulse{animation:mqPricePulse 0.6s ease}
      @keyframes mqPricePulse{0%{transform:scale(1)}35%{transform:scale(1.14)}100%{transform:scale(1)}}
      .mq-sticky-delta{position:absolute;left:50%;top:-4px;transform:translateX(-50%);font-size:12px;font-weight:800;white-space:nowrap;opacity:0;pointer-events:none}
      .mq-sticky-delta.show{animation:mqDeltaFloat 1.2s ease forwards}
      @keyframes mqDeltaFloat{0%{opacity:0;transform:translate(-50%,4px) scale(0.8)}20%{opacity:1;transform:translate(-50%,-6px) scale(1.05)}100%{opacity:0;transform:translate(-50%,-30px) scale(1)}}
      #mq-sticky-ctas{display:flex;gap:6px;flex-shrink:0}
      /* Dec 19 (Jordan): the little links became tidy pills, plus 📅 Book now when the shop takes online bookings */
      #mq-sticky-links-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
      #mq-sticky-links-row .mq-sl{display:inline-flex;align-items:center;gap:4px;padding:5px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff;font-size:11.5px;font-weight:600;line-height:1.2;white-space:nowrap;cursor:pointer;font-family:inherit;transition:background .15s,transform .15s}
      #mq-sticky-links-row .mq-sl:active{transform:scale(.96)}
      @media (hover:hover){#mq-sticky-links-row .mq-sl:hover{background:rgba(255,255,255,.16)}}
      #mq-sticky-links-row .mq-sl-book{order:-1;border-color:transparent;background:var(--mq-sl-acc,#fbbf24);font-weight:800;box-shadow:0 0 0 0 var(--mq-sl-acc,#fbbf24);animation:mqSlGlow 2.4s ease-out 1.2s 2}
      @keyframes mqSlGlow{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--mq-sl-acc,#fbbf24) 70%,transparent)}100%{box-shadow:0 0 0 9px transparent}}
      @media (prefers-reduced-motion:reduce){#mq-sticky-links-row .mq-sl-book{animation:none}}
      @media (max-width:380px){#mq-sticky-links-row{gap:5px}#mq-sticky-links-row .mq-sl{padding:5px 8px;font-size:11px}}
      /* the big "Book a …" button is already in the bar? then no second one */
      html:not(.mq-fx-res-cta) #mq-sticky-links-row .mq-sl-book{display:none}
      #mq-sticky-ctas button{font-size:12px;font-weight:600;padding:9px 10px;border-radius:8px;white-space:nowrap;cursor:pointer;font-family:inherit;border:1px solid rgba(255,255,255,0.25);background:rgba(255,255,255,0.08);color:#fff;box-shadow:0 2px 6px rgba(0,0,0,0.2)}
      #mq-sticky-ctas button.mq-pri{border-color:transparent;font-weight:700}
      #mq-sticky-financing{margin-top:9px;padding-top:9px;border-top:1px solid rgba(255,255,255,0.14);text-align:center}
      #mq-sticky-financing-main{font-size:12px;font-weight:700;color:#fbbf24;letter-spacing:0.01em;display:flex;align-items:center;justify-content:center;gap:6px}
      #mq-sticky-financing-disclaimer{font-size:10px;font-weight:400;color:rgba(255,255,255,0.55);font-style:italic;margin-top:3px}
      @media (max-width:420px){
        #mq-sticky-label{white-space:normal;overflow:visible;text-overflow:clip}
        #mq-sticky-content{flex:1 1 100%}
        #mq-sticky-ctas{flex:1 1 100%;margin-top:4px}
        #mq-sticky-ctas button{flex:1;padding:9px 8px;font-size:11px}
      }
      #midasquote-widget .mq-vpicker-badge-1{background:#dcfce7;color:#166534}
      #midasquote-widget .mq-vpicker-badge-2{background:#fef3c7;color:#92400e}
      #midasquote-widget .mq-vpicker-badge-3{background:linear-gradient(135deg,#f0d488,#d4af37);color:#1a1a1a;border:1px solid #b8901f}
      #midasquote-widget .mq-qty-ctrl{display:flex;align-items:center;gap:4px}
      #midasquote-widget .mq-qty-btn{width:22px;height:22px;border:1px solid #d1d5db;border-radius:4px;background:#fff;color:#111;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-family:inherit}
      #midasquote-widget .mq-qty-val{font-size:14px;font-weight:500;min-width:16px;text-align:center}
      #midasquote-widget .mq-tct-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
      #midasquote-widget .mq-tct{display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;border:1.5px solid #e5e7eb;border-radius:12px;background:#fff;cursor:pointer;transition:border-color .15s,box-shadow .15s;min-width:0}
      #midasquote-widget .mq-tct:hover{border-color:#cbd5e1}
      #midasquote-widget .mq-tct.on{border-color:${bc};box-shadow:0 0 0 2px ${bc}22}
      #midasquote-widget .mq-tct .mq-vpicker-thumb,#midasquote-widget .mq-tct .mq-vpicker-thumb-placeholder{width:100%!important;max-width:130px!important;height:110px!important;object-fit:contain;display:flex;align-items:center;justify-content:center;font-size:32px}
      #midasquote-widget .mq-tct .mq-vpicker-label{text-align:center;font-size:13px;font-weight:600;line-height:1.3}
      #midasquote-widget .mq-tct-w{display:none;text-align:center;width:100%}
      #midasquote-widget .mq-tct.on .mq-tct-w{display:block}
      #midasquote-widget .mq-tct-w label{display:block;font-size:11px;font-weight:600;color:#6b7280;margin-bottom:4px}
      #midasquote-widget .mq-tct-w input{width:64px;text-align:center;padding:5px 4px}
      #midasquote-widget .mq-tog-row{display:flex;align-items:center;gap:10px;margin:1rem 0 0.75rem;padding:10px 12px;background:#f9fafb;border-radius:8px;cursor:pointer}
      #midasquote-widget .mq-tog{width:36px !important;height:20px !important;background:#d1d5db !important;border-radius:10px !important;position:relative !important;display:inline-block !important;transition:background 0.2s;flex-shrink:0}
      #midasquote-widget .mq-tog.on{background:${bcLine} !important}
      #midasquote-widget .mq-tog::after{content:'' !important;position:absolute !important;width:16px !important;height:16px !important;background:#fff !important;border-radius:50% !important;top:2px !important;left:2px !important;transition:left 0.2s}
      #midasquote-widget .mq-tog.on::after{left:18px !important}
      #midasquote-widget .mq-sub-sec{background:#f9fafb;border-radius:8px;padding:1rem;margin-top:0.75rem;border-left:4px solid #d1d5db}
      #midasquote-widget .mq-sub-sec.mq-sub-upper{border-left-color:#3b82f6;background:#eff6ff}
      #midasquote-widget .mq-sub-sec.mq-sub-base{border-left-color:#f59e0b;background:#fffbeb}
      #midasquote-widget .mq-sub-title{font-size:15px;font-weight:700;color:#111;margin:0 0 0.85rem;display:flex;align-items:center;gap:6px;padding-bottom:8px;border-bottom:1px solid rgba(0,0,0,0.08)}
      #midasquote-widget .mq-calc-btn{width:100%;padding:13px;font-size:15px;font-weight:600;background:${bc};color:${bcInk};border:none;border-radius:8px;cursor:pointer;margin-top:0.5rem;transition:opacity 0.15s;font-family:inherit;box-shadow:0 6px 20px rgba(0,0,0,0.25)}
      #midasquote-widget .mq-calc-btn:hover{opacity:0.88}
      #midasquote-widget .mq-calc-btn:disabled{opacity:0.4;cursor:not-allowed}
      @keyframes mqCalcPulse{0%,100%{box-shadow:0 6px 20px rgba(0,0,0,0.25)}50%{box-shadow:0 0 0 7px ${bc}66,0 6px 20px rgba(0,0,0,0.25)}}
      #midasquote-widget .mq-calc-btn.mq-calc-btn-pulse{animation:mqCalcPulse 0.8s ease 2}
      #midasquote-widget .mq-calc-btn-both{background:linear-gradient(135deg,${bc},#378ADD)}
      #midasquote-widget .mq-result{display:none;background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:1.25rem;margin-top:1rem;box-shadow:0 6px 24px rgba(0,0,0,0.12)}
      #midasquote-widget .mq-result.show{display:block}
      #midasquote-widget .mq-res-hdr{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:1rem;padding-bottom:1rem;border-bottom:1px solid #e5e7eb}
      #midasquote-widget .mq-res-title{font-size:15px;font-weight:600;color:#111;margin-bottom:3px}
      #midasquote-widget .mq-res-sub{font-size:14px;color:#4b5563}
      #midasquote-widget .mq-res-range{font-size:22px;font-weight:700;color:${bcLine};text-align:right}
      #midasquote-widget .mq-res-range-lbl{font-size:13px;color:#4b5563;text-align:right}
      #midasquote-widget .mq-discount-box{display:none;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 14px;margin:0 0 1rem;font-size:14px;color:#166534}
      #midasquote-widget .mq-discount-box .mq-disc-row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:3px 0}
      #midasquote-widget .mq-discount-box .mq-disc-was{color:#6b7280;text-decoration:line-through}
      #midasquote-widget .mq-discount-box .mq-disc-sav{font-weight:700}
      #midasquote-widget .mq-res-hdr + .mq-discount-box{margin-top:-0.25rem}
      #midasquote-widget .mq-line-items{list-style:none;padding:0;margin:0 0 1rem}
      #midasquote-widget .mq-line-items li{display:flex;justify-content:space-between;font-size:14px;padding:6px 0;border-bottom:1px solid #f3f4f6}
      #midasquote-widget .mq-line-items li:last-child{border-bottom:none}
      #midasquote-widget .mq-li-lbl{color:#4b5563}
      #midasquote-widget .mq-disclaimer{font-size:13px;color:#4b5563;background:#f9fafb;border-radius:6px;padding:10px 12px;margin-top:1rem;line-height:1.5}
      #midasquote-widget .mq-empty-calc-msg{font-size:13px;font-weight:600;color:#b91c1c;background:#fef2f2;border:1.5px solid #fca5a5;border-radius:6px;padding:10px 12px;margin-top:10px;line-height:1.5;text-align:center}
      #midasquote-widget .mq-calc-btn.mq-needs-choice{animation:mqShakeChoice 0.4s ease;box-shadow:0 0 0 3px rgba(220,38,38,0.25)}
      #midasquote-widget .mq-travel-note{font-size:13px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:10px 12px;margin-top:8px;line-height:1.5}
      #midasquote-widget .mq-powered-by{display:flex;align-items:center;justify-content:center;gap:5px;margin-top:14px;padding-top:12px;border-top:1px solid #f0f0f0;font-size:12px;color:#6b7280;letter-spacing:0.01em}
      #midasquote-widget .mq-powered-by a{color:#6b7280;text-decoration:none;font-weight:500;transition:color 0.15s}
      #midasquote-widget .mq-powered-by a:hover{color:#1a1a1a}
      #midasquote-widget .mq-powered-by svg{opacity:0.45}
      #midasquote-widget .mq-financing-note{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:10px;font-size:13px;font-weight:600;color:#166534;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px 12px}
      #midasquote-widget .mq-cta-row{display:flex;gap:8px;margin-top:1rem}
      #midasquote-widget .mq-cta-row button{flex:1;padding:10px;font-size:14px;font-weight:500;border-radius:8px;cursor:pointer;border:1px solid #d1d5db;background:#fff;color:#111;font-family:inherit;box-shadow:0 2px 8px rgba(0,0,0,0.08)}
      #midasquote-widget .mq-pri{background:${bc}!important;color:${bcInk}!important;border-color:${bcLine}!important}
      #midasquote-widget .mq-overlay{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;align-items:center;justify-content:center;padding:1rem}
      #midasquote-widget .mq-overlay.show{display:flex}
      #midasquote-widget .mq-modal{background:#f8faff;border-radius:12px;padding:1.5rem;width:90%;max-width:420px;box-shadow:0 8px 40px rgba(0,0,0,0.18);position:relative;margin:auto}
      #midasquote-widget .mq-modal-title{font-size:16px;font-weight:600;color:#111;margin-bottom:4px}
      #midasquote-widget .mq-modal-sub{font-size:14px;color:#4b5563;margin-bottom:1.25rem;line-height:1.5}
      #midasquote-widget .mq-modal-fields{display:flex;flex-direction:column;gap:10px;margin-bottom:1.25rem}
      #midasquote-widget .mq-modal-btn{width:100%;padding:11px;font-size:14px;font-weight:600;background:${bc};color:${bcInk};border:none;border-radius:8px;cursor:pointer;font-family:inherit}
      #midasquote-widget .mq-modal-skip{width:100%;padding:8px;font-size:14px;color:#4b5563;background:none;border:none;cursor:pointer;margin-top:6px;font-family:inherit}
      #midasquote-widget .mq-surface-card{border:1px solid #e5e7eb;border-left:4px solid ${bcLine};border-radius:12px;padding:1.25rem;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,0.07),0 1px 2px rgba(0,0,0,0.04)}
      #midasquote-widget .mq-surface-header{display:flex;align-items:center;gap:8px;margin-bottom:1rem;padding-bottom:0.85rem;border-bottom:1px solid #f3f4f6}
      #midasquote-widget .mq-surface-num{width:26px;height:26px;border-radius:50%;background:${bc};color:${bcInk};font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0}
      #midasquote-widget .mq-remove-btn{font-size:13px;color:#4b5563;background:none;border:1px solid #e5e7eb;border-radius:6px;padding:3px 10px;cursor:pointer;font-family:inherit}
      #midasquote-widget .mq-remove-btn:hover{background:#f9fafb;border-color:#d1d5db}
      #midasquote-widget .mq-add-surface-btn{width:100%;padding:12px;font-size:14.5px;font-weight:700;border:none;border-radius:9px;background:${focalColor};color:${mqBrandInk(focalColor)};cursor:pointer;margin-top:6px;font-family:inherit;box-shadow:0 2px 6px rgba(0,0,0,0.14);transition:transform .12s ease,box-shadow .12s ease}
      #midasquote-widget .mq-add-surface-btn:hover{box-shadow:0 4px 12px rgba(0,0,0,0.18);transform:translateY(-1px)}
      #midasquote-widget .mq-add-surface-btn:active{transform:translateY(0);box-shadow:0 1px 3px rgba(0,0,0,0.14)}
      /* Island's own "+ Add island" button deliberately breaks from the
         shared .mq-add-surface-btn look (brand/focal colour, white text,
         full-width) — Jordan 2026-10-02 wanted it tied to the same Box
         background/Box text/Box border colour trio Shop info already uses
         for the "Start here"/"Supply/install" highlight boxes instead, so
         it visually reads as part of that same highlight-box language
         rather than a generic full-width brand-coloured action button.
         Source order (this rule comes after .mq-add-surface-btn above) is
         what lets it win at equal specificity — no !important needed. The
         "+ Add a tall cabinet" and "+ Add another surface" buttons
         elsewhere keep the original full-width focal-colour look; only
         the island button gets this second class.
         Follow-up the same day: Jordan felt the full-width version looked
         oversized next to the compact ft inputs above it, and asked for a
         1px border plus an opinion on width/alignment. Narrowed it to
         auto-width (sized by its own padding/text, not the section's full
         width) and left-aligned — it reads as one specific action tied to
         the fields right above it, not a section-wide call to action, and
         left keeps it anchored under those fields the same way "Use the
         calculator..." and every other hint/link in this section already
         sits at the left edge rather than centered. Border uses Box
         border colour, same field the highlight boxes already border
         with, so all three box-family colours (bg/text/border) are
         represented here as one deliberate set rather than two of three. */
      #midasquote-widget .mq-island-btn{background:${boxBg};color:${boxText};border:1px solid ${boxBorder};width:auto;display:inline-block;padding:12px 26px}
      #midasquote-widget .mq-surface-summary{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border:1px solid #e5e7eb;border-left:4px solid ${bcLine};border-radius:10px;margin-bottom:10px;background:#f9fafb;box-shadow:0 1px 2px rgba(0,0,0,0.04)}
      #midasquote-widget .mq-surface-summary-info{flex:1;min-width:0;font-size:14px;color:#374151;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
      #midasquote-widget .mq-surface-summary-actions{display:flex;gap:8px;flex-shrink:0}
      #midasquote-widget .mq-summary-btn{padding:6px 12px;font-size:13px;border:1px solid #d1d5db;border-radius:6px;background:#fff;color:#374151;cursor:pointer;font-family:inherit;white-space:nowrap}
      #midasquote-widget .mq-summary-btn:hover{background:#f3f4f6}
      #midasquote-widget .mq-summary-btn-danger{color:#dc2626;border-color:#fca5a5}
      #midasquote-widget .mq-summary-btn-danger:hover{background:#fef2f2}
      #midasquote-widget .mq-surface-summary.mq-just-stored{background:#f0fdf4;border-color:#86efac;box-shadow:0 0 0 2px rgba(34,197,94,0.3)}
      #midasquote-widget .mq-surface-toast{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%) scale(0.92);opacity:0;pointer-events:none;z-index:100000;font-size:15px;font-weight:700;color:#15803d;background:#fff;border:2px solid #86efac;border-radius:14px;padding:16px 26px;box-shadow:0 12px 40px rgba(0,0,0,0.22);transition:opacity .2s ease,transform .2s ease;text-align:center}
      #midasquote-widget .mq-surface-toast.mq-surface-toast-show{opacity:1;transform:translate(-50%,-50%) scale(1)}
      #midasquote-widget .mq-surface-preview{position:relative;flex-shrink:0;width:36px;height:36px;border-radius:8px;overflow:hidden;background:#f3f4f6;display:flex;align-items:center;justify-content:center}
      #midasquote-widget .mq-surface-preview-photo{width:100%;height:100%;object-fit:cover;display:block}
      #midasquote-widget .mq-surface-preview-shape{position:absolute;bottom:-3px;right:-3px;width:18px;height:18px;background:#fff;border:1.5px solid #e5e7eb;border-radius:5px;display:flex;align-items:center;justify-content:center;color:#6b7280;box-shadow:0 1px 2px rgba(0,0,0,0.12)}
      #midasquote-widget .mq-surface-preview-shape svg{width:11px;height:11px;display:block}
      #midasquote-widget .mq-surface-preview-shape-solo{position:static;width:22px;height:22px;background:none;border:none;box-shadow:none;margin:0 auto}
      #midasquote-widget .mq-surface-preview-shape-solo svg{width:20px;height:20px}
      #midasquote-widget .mq-surface-summary-media{position:relative;flex-shrink:0;width:44px;height:44px;border-radius:8px;overflow:hidden;background:#f3f4f6;display:flex;align-items:center;justify-content:center;cursor:pointer}
      #midasquote-widget .mq-surface-summary-photo{width:100%;height:100%;object-fit:cover;display:block}
      #midasquote-widget .mq-surface-summary-shape{position:absolute;bottom:-3px;right:-3px;width:20px;height:20px;background:#fff;border:1.5px solid #e5e7eb;border-radius:5px;display:flex;align-items:center;justify-content:center;color:#6b7280;box-shadow:0 1px 2px rgba(0,0,0,0.12)}
      #midasquote-widget .mq-surface-summary-shape svg{width:12px;height:12px;display:block}
      #midasquote-widget .mq-surface-summary-shape-solo{position:static;width:26px;height:26px;background:none;border:none;box-shadow:none;margin:0 auto}
      #midasquote-widget .mq-surface-summary-shape-solo svg{width:24px;height:24px}
      #midasquote-widget .mq-shape-btn{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 16px;border:2px solid #e5e7eb;border-radius:8px;background:#fff;color:#4b5563;cursor:pointer;font-family:inherit;font-size:13px;font-weight:600;min-width:84px}
      #midasquote-widget .mq-shape-btn svg{display:block}
      #midasquote-widget .mq-shape-btn.active{border-color:${bcLine};color:${bcLine};background:#f8faff}
      #midasquote-widget .mq-leg-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px}
      #midasquote-widget .mq-divider{height:1px;background:#e5e7eb;margin:1rem 0}
      #midasquote-widget .mq-check-row{display:flex;align-items:center;gap:8px;font-size:14px;color:#111;cursor:pointer;padding:5px 0}
      #midasquote-widget .mq-loading{display:none;text-align:center;padding:2rem;color:#4b5563;font-size:14px}
      #midasquote-widget .mq-loading.show{display:block}
      #midasquote-widget .mq-both-divider{display:flex;align-items:center;gap:12px;margin:1.5rem 0 1rem}
      #midasquote-widget .mq-both-divider-line{flex:1;height:1px;background:#e5e7eb}
      #midasquote-widget .mq-both-divider-label{font-size:13px;font-weight:600;color:#4b5563;text-transform:uppercase;letter-spacing:0.06em;white-space:nowrap;padding:4px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:20px}
      #midasquote-widget .mq-combined-result{display:none;background:linear-gradient(135deg,#f0fdf4,#eff6ff);border:1px solid #86efac;border-radius:10px;padding:1.5rem;margin-top:1rem;box-shadow:0 6px 24px rgba(0,0,0,0.10)}
      #midasquote-widget .mq-combined-result.show{display:block}
      #midasquote-widget .mq-combined-title{font-size:14px;font-weight:600;color:#166534;margin-bottom:1rem}
      #midasquote-widget .mq-combined-section{margin-bottom:1rem;padding-bottom:1rem;border-bottom:1px solid rgba(134,239,172,0.5)}
      #midasquote-widget .mq-combined-section:last-of-type{border-bottom:none;margin-bottom:0;padding-bottom:0}
      #midasquote-widget .mq-combined-section-title{font-size:12px;font-weight:600;color:#4b5563;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px}
      #midasquote-widget .mq-combined-row{display:flex;justify-content:space-between;font-size:14px;padding:4px 0}
      #midasquote-widget .mq-combined-row .mq-clbl{color:#4b5563}
      #midasquote-widget .mq-combined-subtotal{display:none}
      #midasquote-widget .mq-grand-total{display:flex;justify-content:space-between;align-items:center;padding:1rem 1.25rem;background:#fff;border-radius:8px;margin-top:1rem;border:1px solid #86efac;box-shadow:0 4px 16px rgba(134,239,172,0.35)}
      #midasquote-widget .mq-grand-label{font-size:15px;font-weight:600;color:#111}
      #midasquote-widget .mq-grand-sub{font-size:13px;color:#4b5563;margin-top:2px}
      #midasquote-widget .mq-grand-val{font-size:26px;font-weight:700;color:${bcLine};text-align:right}
      #midasquote-widget .mq-financing-box{padding:0;background:#f0fdf4;border-radius:12px;margin-top:0.75rem;border:1.5px solid #4ade80;overflow:hidden;box-shadow:0 4px 16px rgba(134,239,172,0.35)}
      #midasquote-widget .mq-financing-box-topstrip{background:#bbf7d0;padding:0.55rem 1.25rem}
      #midasquote-widget .mq-financing-box-label{font-size:14px;font-weight:700;color:#166534}
      #midasquote-widget .mq-financing-box-body{padding:0.9rem 1.25rem}
      #midasquote-widget .mq-financing-box-val{font-size:18px;font-weight:700;color:#166534}
      #midasquote-widget .mq-financing-box-cap{font-size:12.5px;font-weight:600;color:#166534;margin-top:3px;line-height:1.4}
      #midasquote-widget .mq-financing-box-sub{font-size:11px;color:#6b7280;margin-top:6px;font-style:italic}
      .mq-lightbox{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.82);z-index:1000020;align-items:center;justify-content:center;padding:1.5rem;cursor:zoom-out;flex-direction:column;gap:0.75rem;overscroll-behavior:contain}
      .mq-hover-preview{display:none;position:fixed;z-index:100001;background:#fff;border-radius:10px;padding:8px;box-shadow:0 12px 32px rgba(0,0,0,0.28);pointer-events:none}
      .mq-hover-preview.show{display:block}
      .mq-hover-preview img{display:block;max-width:180px;max-height:180px;border-radius:6px;object-fit:contain}
      .mq-hover-preview .mq-hp-label{font-size:12px;color:#374151;text-align:center;margin-top:6px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:180px}
      .mq-lightbox.show{display:flex}
      .mq-lightbox-track-wrap{width:100%;max-width:100%;height:75vh}
      .mq-lightbox-track{display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;scrollbar-width:none;width:100%;height:100%;overscroll-behavior-x:contain;touch-action:pan-x}
      .mq-lightbox-track::-webkit-scrollbar{display:none}
      /* height:100%/overflow:hidden here (both new) give a zoomed image a
         fixed, non-content-dependent box to pan around inside — see
         mqLbInitGestures below for why that matters for the pinch/pan math. */
      .mq-lightbox-slide{flex:0 0 100%;scroll-snap-align:center;display:flex;align-items:center;justify-content:center;min-width:0;height:100%;overflow:hidden}
      .mq-lightbox img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,0.5);transform-origin:center center}
      .mq-lightbox-label{color:#fff;font-size:14px;font-weight:500;text-align:center}
      .mq-lightbox-hint{color:rgba(255,255,255,0.45);font-size:12px}
      .mq-lightbox-nav{position:fixed;top:50%;transform:translateY(-50%);width:46px;height:46px;border-radius:50%;display:none;align-items:center;justify-content:center;background:rgba(255,255,255,0.95);box-shadow:0 3px 14px rgba(0,0,0,0.35);font-size:26px;font-weight:700;color:#111;border:none;cursor:pointer;z-index:100002}
      .mq-lightbox-nav.show{display:flex}
      .mq-lightbox-nav-left{left:18px}
      .mq-lightbox-nav-right{right:18px}
      @media (max-width:520px){
        .mq-lightbox-nav{width:40px;height:40px;font-size:22px}
        .mq-lightbox-nav-left{left:8px}
        .mq-lightbox-nav-right{right:8px}
      }
    `;
    document.head.appendChild(s);
  }

  // ============================================================
  // MODULE-LEVEL CT_MAT — populated before buildWidgetHTML runs
  // ============================================================
  let CT_MAT = {};

  // Countertop installation is priced independently from cabinet installation
  // (a shop could sub out cabinet install but do their own countertop work,
  // or vice versa) — this is the shared check both the Both-tab countertop
  // field and each Additional Surface's install field use.
  function hasCountertopInstall() {
    return Object.values(CT_MAT).some(m => (m.pi||0) > 0);
  }

  // Countertop removal is priced PER MATERIAL (granite removal can cost more
  // than laminate), not a single shop-wide rate — each CT_MAT entry carries
  // its own removalRate/removalUnit, set alongside supply/install rate on
  // the Pricing tab's "Add/Edit countertop material" modal (see
  // pricing-helper-v2.js's mqphSaveCTItem, 'Countertop removal rate'/'Countertop removal unit'
  // fields) and resolved into CT_MAT by buildCTMAT below, same as ps/pi.
  // The removal selector only renders at all once ANY material has a rate
  // set > 0 (mirrors hasCountertopInstall's own all-materials check) —
  // otherwise every countertop surface would show a "Yes/No" removal
  // choice that silently adds $0, which is more confusing than just not
  // offering it yet. Which specific rate actually applies is resolved
  // per-surface in calcCountertop, off whichever material that surface
  // has selected.
  function hasCtRemoval() {
    return Object.values(CT_MAT).some(m => (m.removalRate||0) > 0);
  }

  // Countertop materials: same project-type rules as always for cabinet and
  // countertop project types; a quote type's project types (its "Need
  // countertops too?" step) only when ticked for the material in My Products.
  function mqCtVisibleRooms(item) {
    const explicit = parseVisibleRooms(item) || [];
    let eff = effectiveVisibleRooms(explicit, 'countertop');
    const all = window._mqRoomTypes || [];
    const qtIds = all.filter(r => r.forQt).map(r => r.id);
    if (!qtIds.length) return eff;
    if (!eff.length) return all.filter(r => !r.forQt).map(r => r.id).concat(['__ct__']);
    if (!explicit.length) eff = eff.filter(id => !qtIds.includes(id));
    return eff.length ? eff : ['__none__'];
  }
  function buildCTMAT(data) {
    const { li, pricing, shopPhotos, shopFeatured } = data;
    CT_MAT = {};
    const hasDynamicCT = li.countertopItems.length > 0;
    if (hasDynamicCT) {
      li.countertopItems
        .filter(item => {
          const desc = item['Description']||'';
          return desc.includes('type:material') || (!desc.includes('type:backsplash') && !desc.includes('type:cutout'));
        })
        .forEach((item, i) => {
          const unitParts = (item['Unit']||'sqft|sqft').split('|');
          let bsOptions = [];
          try { bsOptions = item['Backsplash options'] ? JSON.parse(item['Backsplash options']) : []; } catch(e) { bsOptions = []; }
          let cutoutOptions = [];
          try { cutoutOptions = item['Cutout options'] ? JSON.parse(item['Cutout options']) : []; } catch(e) { cutoutOptions = []; }
          // Fall back to older flat sink/cooktop fields if this material predates
          // the Cutout options list format.
          if (!cutoutOptions.length && (item['Sink cutout rate']!=null || item['Cooktop cutout rate']!=null)) {
            cutoutOptions = [
              {label:'Sink cutout', rate:item['Sink cutout rate']!=null?item['Sink cutout rate']:180},
              {label:'Cooktop cutout', rate:item['Cooktop cutout rate']!=null?item['Cooktop cutout rate']:220},
            ];
          }
          let addonOptions = [];
          try { addonOptions = item['Addon options'] ? JSON.parse(item['Addon options']) : []; } catch(e) { addonOptions = []; }
          if (Array.isArray(addonOptions)) {
            addonOptions = addonOptions.map(a => ({ ...a, photoUrl: (shopPhotos||{})['addon_'+a.id] || '' }));
          }
          CT_MAT[`ct_${i}`] = {
            label:       item['Name'],
            ps:          item['Rate']||0,
            pi:          item['Install rate']||0,
            // Per-counter floor — if a small counter's real sqft/lin ft math
            // comes out under this, the minimum wins instead (see
            // calcCountertop). 0/undefined means no minimum, same as always.
            min:         item['Minimum price']||0,
            installMin:  item['Install minimum price']||0,
            // Per-material removal rate/unit -- see hasCtRemoval's comment
            // above for why this replaced a single shop-wide rate.
            removalRate: item['Countertop removal rate']||0,
            // Single select in Airtable, so match loosely (case/whitespace) rather
            // than requiring the option label to be exactly 'lin ft' -- a shop typing
            // 'Lin Ft', 'Linear ft', etc. into that select still resolves correctly.
            removalUnit: /lin/i.test(item['Countertop removal unit']||'') ? 'linft' : 'sqft',
            supplyUnit:  (unitParts[0]||'sqft').trim(),
            installUnit: (unitParts[1]||'sqft').trim(),
            bsOptions:   Array.isArray(bsOptions) ? bsOptions : [],
            cutoutOptions: Array.isArray(cutoutOptions) ? cutoutOptions : [],
            addonOptions: Array.isArray(addonOptions) ? addonOptions : [],
            photoUrl:    (shopPhotos||{})[photoKeyFor('countertop', item['Name'])] || '',
            featured:    (shopFeatured||{})[photoKeyFor('countertop', item['Name'])] || false,
            visibleRooms: mqCtVisibleRooms(item),
            groupName:   (item['Group name']||'').trim(),
            groupOrder:  item['Group sort order']||0,
            groupDesc:   item['Group description']||'',
          };
        });
    } else {
      const legacyBs = [{label:'4" standard', heightIn:4, installRate:pricing['Backsplash rate']||12}];
      const legacyCutouts = [{label:'Sink cutout', rate:pricing['Sink cutout']||180}, {label:'Cooktop cutout', rate:pricing['Cooktop cutout']||220}];
      CT_MAT['lam']       = {label:'Laminate',                ps:pricing['Lam supply']||18,   pi:12, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['ss_econ']   = {label:'Solid surface — Economy', ps:pricing['SS econ supply']||38, pi:18, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['ss_mid']    = {label:'Solid surface — Mid',     ps:pricing['SS mid supply']||58,  pi:18, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['ss_prem']   = {label:'Solid surface — Premium', ps:pricing['SS prem supply']||90, pi:22, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['gran_econ'] = {label:'Granite — Economy',       ps:pricing['Gran econ supply']||45,  pi:25, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['gran_mid']  = {label:'Granite — Mid',           ps:pricing['Gran mid supply']||72,   pi:25, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['gran_prem'] = {label:'Granite — Premium',       ps:pricing['Gran prem supply']||130, pi:30, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['quartz']    = {label:'Engineered quartz',       ps:pricing['Quartz supply']||85,  pi:25, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['marble']    = {label:'Marble',                  ps:pricing['Marble supply']||110, pi:30, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
      CT_MAT['butcher']   = {label:'Butcher block',           ps:pricing['Butcher supply']||42, pi:18, supplyUnit:'sqft', installUnit:'sqft', bsOptions:legacyBs, cutoutOptions:legacyCutouts};
    }
  }

  // ── Built-in cabinet steps a shop switched off (Phase 3, Oct 2026) ──
  // 'Hidden widget tabs'.builtinOff = ['materials','doors','hinges','drawers',
  // 'tallcabs','trim','removal','island','install'] (Pricing tab switches).
  // Off = that step isn't shown and adds $0; the shop prices it its own way
  // with custom pricing steps instead. Empty for every shop that never
  // touched it -- no change at all.
  let MQ_BOFF = new Set();
  function mqParseBuiltinOff(shop) {
    try {
      const c = shop && shop['Hidden widget tabs'] ? JSON.parse(shop['Hidden widget tabs']) : null;
      return new Set((c && Array.isArray(c.builtinOff)) ? c.builtinOff.filter(x => typeof x === 'string') : []);
    } catch(e) { return new Set(); }
  }
  window.mqBuiltinOff = () => MQ_BOFF;
  // Hides the pieces of the Cabinets / Full project steps that are off.
  function mqApplyBuiltinOffUI(p) {
    if (!MQ_BOFF.size) return;
    const fieldOf = id => { const e = document.getElementById(id); return e ? e.closest('.mq-field') : null; };
    const hideF = ids => ids.forEach(id => { const f = fieldOf(id); if (f) f.style.display = 'none'; });
    const matOff = MQ_BOFF.has('materials'), doorOff = MQ_BOFF.has('doors');
    if (matOff) hideF([`mq-${p}-mat`, `mq-${p}-u-mat`, `mq-${p}-b-mat`]);
    if (doorOff) hideF([`mq-${p}-door`, `mq-${p}-u-door`, `mq-${p}-b-door`]);
    if (MQ_BOFF.has('removal')) hideF([`mq-${p}-removal`]);
    const hasHinge = !!document.getElementById(`mq-${p}-hinge`);
    const selSec = document.getElementById(`mq-${p}-cabinet-selections-sec`);
    const doorSec = document.getElementById(`mq-${p}-cabinet-doors-sec`);
    // "Different styles for uppers and lowers" only matters with a picker left.
    if (matOff && (doorSec || (doorOff && !hasHinge))) {
      const tog = document.getElementById(`mq-${p}-diff-tog`);
      const row = tog && tog.closest('.mq-tog-row');
      if (row) row.style.display = 'none';
    }
    if (selSec && (doorSec ? matOff : (matOff && doorOff && !hasHinge))) selSec.style.display = 'none';
    if (doorSec && doorOff && !hasHinge) doorSec.style.display = 'none';
    // Supply step with nothing left to ask (supply only + no removal).
    const siSel = document.getElementById(`mq-${p}-si`);
    const siField = document.getElementById(`mq-${p}-si-field`);
    if (siField && MQ_BOFF.has('removal') && siSel && siSel.options.length <= 1) siField.style.display = 'none';
  }

  let TRIM = {};
  function buildTRIM(data) {
    const { li, shopPhotos, shopFeatured } = data;
    TRIM = {};
    (li.trimItems || []).forEach((item, i) => {
      let linkedDoors = [];
      try { linkedDoors = item['Linked door style'] ? JSON.parse(item['Linked door style']) : []; } catch(e) { linkedDoors = []; }
      const type = item['Trim type']||'crown';
      TRIM[`trim_${i}`] = {
        label:       item['Name'],
        ps:          item['Rate']||0,
        pi:          item['Install rate']||0,
        type:        type,
        linkedDoors: linkedDoors,
        // Dashboard groups crown/valance into separate pseudo-categories
        // (trim_crown / trim_valance) for photo purposes, not just "trim"
        photoUrl:    (shopPhotos||{})[photoKeyFor(`trim_${type}`, item['Name'])] || '',
        featured:    (shopFeatured||{})[photoKeyFor(`trim_${type}`, item['Name'])] || false,
        visibleRooms: effectiveVisibleRooms(parseVisibleRooms(item), `trim_${type}`),
        groupName:   (item['Group name']||'').trim(),
        groupOrder:  item['Group sort order']||0,
        groupDesc:   item['Group description']||'',
      };
    });
  }

  function trimOpts(type) {
    const opts = Object.entries(TRIM)
      .filter(([k,t]) => t.type === type)
      .map(([k,t])=>`<option value="${k}">${t.label}</option>`).join('');
    return `<option value="none">None</option>` + opts;
  }

  // ── Tall cabinets ──
  let TALL_CAB = {};
  function buildTALLCAB(data) {
    const { li, shopPhotos, shopFeatured } = data;
    TALL_CAB = {};
    (li.tallCabItems || []).filter(item => item['Active'] !== false).forEach((item, i) => {
      TALL_CAB[`tc_${i}`] = {
        label: item['Name'],
        basePrice: item['Rate'] || 0,
        photoUrl: (shopPhotos||{})[photoKeyFor('tall_cabinet', item['Name'])] || '',
        featured: (shopFeatured||{})[photoKeyFor('tall_cabinet', item['Name'])] || false,
        visibleRooms: effectiveVisibleRooms(parseVisibleRooms(item), 'tall_cabinet'),
      };
    });
  }

  function tallCabOpts() {
    return `<option value="none">None</option>` + Object.entries(TALL_CAB).map(([k,t]) => `<option value="${k}">${t.label}</option>`).join('');
  }

  function tallCabItems() {
    return sortAndBadgeItems([{value:'none', label:'None', icon:'🚫'}].concat(
      Object.entries(TALL_CAB).map(([k,t])=>({value:k, label:t.label, photoUrl:t.photoUrl, featured:t.featured||false, icon:'🏛️', price:t.basePrice||0, visibleRooms:t.visibleRooms||[]}))
    ));
  }

  function ctMatOpts() {
    // Must match ctMatItems()'s sorted/grouped order exactly — otherwise the
    // browser's default-selected option (always the first one in the list)
    // doesn't match whichever chip the visual picker highlights as selected,
    // and anything reading the material before a chip gets manually clicked
    // (e.g. the edge/addon lookup, or Calculate if clicked immediately)
    // would use the wrong material.
    const items = ctMatItems();
    return items.length
      ? items.map(it => `<option value="${it.value}">${it.label}</option>`).join('')
      : `<option value="lam">Laminate</option>`;
  }

  function ctMatItems() {
    const entries = Object.entries(CT_MAT);
    return entries.length
      ? sortBadgeAndGroupItems([{value:'none',label:'None',icon:'🚫'}].concat(
          entries.map(([k,m])=>({value:k, label:m.label, photoUrl:m.photoUrl, featured:m.featured||false, icon:'🪨', price:(m.ps||0)+(m.pi||0), visibleRooms:m.visibleRooms||[], groupName:m.groupName||'', groupOrder:m.groupOrder||0, groupDesc:m.groupDesc||''}))
        ))
      : [{value:'none', label:'None', icon:'🚫'}, {value:'lam', label:'Laminate', icon:'🪨'}];
  }

  // ============================================================
  // BUILD WIDGET HTML
  // ============================================================
  function makeOpts(items, fallbackOpts) {
    if (items && items.length > 0) return items.map((m,i)=>`<option value="dyn_${i}">${m._baseName || m['Name']}</option>`).join('');
    return fallbackOpts || '';
  }

  // Lightbox for enlarging specialty item photos — same pattern as the
  // showroom page, kept inline here so it works without leaving the widget.
  // If a shop's logo image fails to load (broken URL, expired hosting,
  // whatever) — fall back to the plain letter avatar instead of leaving a
  // broken-image icon with wrapped alt text on screen.
  window.mqHandleLogoError = function(imgEl, brandColor, firstLetter) {
    const wrap = imgEl.parentElement;
    if (!wrap) return;
    wrap.className = 'mq-logo';
    wrap.style.background = brandColor;
    wrap.innerHTML = `<span>${firstLetter}</span>`;
  };

  // ============================================================
  // Lightbox pinch/double-tap zoom + pan
  // ============================================================
  // Jordan's ask: on mobile the lightbox's zoom was barely bigger than the
  // photo's normal size, so the "how to measure" guide photos (and every
  // other photo that opens through this same shared lightbox — door/
  // material pickers, specialty items, project photos) couldn't actually
  // be read up close. Every image opened via mqPhotoLightbox can now be
  // pinch-zoomed or double-tap-zoomed in further, then panned around
  // while zoomed, same as a native Photos app.
  //
  // Built entirely on the Pointer Events API rather than raw Touch events,
  // so touch AND mouse drive the exact same code path: desktop gets
  // double-click-to-zoom and click-drag-to-pan "for free", which is also
  // how the gesture math here was verified without a physical touchscreen
  // (real mouse drags + synthetic 2-pointer PointerEvents dispatched in a
  // real Chromium tab — see the checklist entry for this change).
  const MQ_LB_MAX_ZOOM = 4;           // ceiling for pinch zoom
  const MQ_LB_DOUBLE_TAP_ZOOM = 2.5;  // fixed zoom level a double-tap jumps to
  const MQ_LB_DOUBLE_TAP_MS = 300;    // max gap between taps to count as a double-tap
  const MQ_LB_TAP_MOVE_TOLERANCE = 10; // px of finger movement still allowed to count as a "tap"

  function mqLbZoomState(img) {
    if (!img._mqZoom) img._mqZoom = { scale: 1, tx: 0, ty: 0 };
    return img._mqZoom;
  }

  function mqLbApply(img, animate) {
    const z = mqLbZoomState(img);
    img.style.transition = animate ? 'transform 0.2s ease-out' : 'none';
    img.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.scale})`;
    // While zoomed, a single finger drags the photo around instead of
    // swiping to the next one — touch-action:none hands 100% of that
    // pointer's handling to our own pan logic below instead of letting the
    // browser try to natively scroll the track underneath it.
    img.style.touchAction = z.scale > 1.01 ? 'none' : 'pan-x';
  }

  // Keeps a zoomed photo from being panned past its own edges — same
  // "cover" clamp math a native photo viewer uses. img.offsetWidth/Height
  // reflect the photo's LAID-OUT (scale-1) size (CSS transforms never
  // affect layout, only paint), and the parent slide now has a fixed,
  // content-independent height (see the .mq-lightbox-slide CSS comment),
  // so parent.clientWidth/Height is a stable stand-in for "the visible
  // viewport this photo can pan around inside."
  function mqLbClamp(img, tx, ty, scale) {
    const parent = img.parentElement;
    const vw = parent ? parent.clientWidth : window.innerWidth;
    const vh = parent ? parent.clientHeight : window.innerHeight;
    const baseW = img.offsetWidth, baseH = img.offsetHeight;
    const maxTx = Math.max(0, (baseW * scale - vw) / 2);
    const maxTy = Math.max(0, (baseH * scale - vh) / 2);
    return {
      tx: Math.min(maxTx, Math.max(-maxTx, tx)),
      ty: Math.min(maxTy, Math.max(-maxTy, ty))
    };
  }

  // Changes scale while keeping whatever content point currently sits
  // under (anchorX, anchorY) — page/client coordinates — visually fixed on
  // screen. This is the standard pinch-zoom anchor formula: called on every
  // pinch pointermove (anchored to the current finger midpoint, so panning
  // "for free" as two fingers spread while also moving together) and once
  // for a double-tap's zoom in/out (anchored to the tap point).
  function mqLbSetScale(img, newScale, anchorX, anchorY, animate) {
    const z = mqLbZoomState(img);
    newScale = Math.min(MQ_LB_MAX_ZOOM, Math.max(1, newScale));
    const rect = img.getBoundingClientRect(); // reflects the CURRENT (pre-update) transform
    const layoutCenterX = (rect.left + rect.width / 2) - z.tx;
    const layoutCenterY = (rect.top + rect.height / 2) - z.ty;
    // Content-space offset of the anchor point from center, in scale-1 units.
    const u = (anchorX - layoutCenterX - z.tx) / z.scale;
    const v = (anchorY - layoutCenterY - z.ty) / z.scale;
    const tx1 = anchorX - layoutCenterX - u * newScale;
    const ty1 = anchorY - layoutCenterY - v * newScale;
    const clamped = mqLbClamp(img, tx1, ty1, newScale);
    z.scale = newScale;
    z.tx = clamped.tx;
    z.ty = clamped.ty;
    mqLbApply(img, animate);
  }

  function mqLbResetZoom(img, animate) {
    if (!img) return;
    const z = mqLbZoomState(img);
    z.scale = 1; z.tx = 0; z.ty = 0;
    mqLbApply(img, animate);
  }

  // Wires pinch-zoom, double-tap-zoom, and drag-to-pan onto every photo a
  // lightbox track ever shows, via one delegated set of Pointer Event
  // listeners (photos themselves are recreated fresh on every
  // mqPhotoLightbox() open, so this only needs to run once per lightbox).
  //
  // Tap-detection is tracked independently of zoom/pan state (a common bug
  // here: gating "was this a tap?" on a mode flag that also means "was
  // this a pan?" silently breaks double-tap-to-zoom-OUT, since once zoomed
  // in every pointer-down starts out looking like a potential pan). A
  // gesture only ever fails to count as a tap because it actually moved
  // (moved >= tolerance) or because a 2nd finger joined it (pinch) — never
  // because the photo happened to already be zoomed in.
  function mqLbInitGestures(track) {
    const pointers = new Map(); // pointerId -> {x,y}, every finger/pointer currently down on a photo
    let activeImg = null;
    let isPinch = false;
    let hadPinch = false; // true for the rest of this gesture once any pinch happened, even after a finger lifts back to 1
    let pinchStartDist = 0, pinchStartScale = 1;
    let singleStart = null; // {x,y,tx,ty} for the current lone pointer (pan reference point)
    let moved = 0; // furthest the lone pointer has travelled since the gesture began, for tap-detection
    let pendingTapTimer = null;
    let lastTapTime = 0, lastTapX = 0, lastTapY = 0;

    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

    track.addEventListener('pointerdown', (e) => {
      const img = e.target.closest('.mq-lightbox-slide img');
      if (!img) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { img.setPointerCapture(e.pointerId); } catch (err) {}
      if (pointers.size === 1) {
        activeImg = img;
        moved = 0;
        isPinch = false;
        hadPinch = false;
        const z = mqLbZoomState(img);
        singleStart = { x: e.clientX, y: e.clientY, tx: z.tx, ty: z.ty };
      } else if (pointers.size === 2 && activeImg === img) {
        clearTimeout(pendingTapTimer); // a 2nd finger landing means this was never a tap-to-close
        isPinch = true;
        hadPinch = true;
        img.style.touchAction = 'none';
        const pts = Array.from(pointers.values());
        pinchStartDist = dist(pts[0], pts[1]);
        pinchStartScale = mqLbZoomState(img).scale;
      }
    });

    track.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId) || !activeImg) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (isPinch && pointers.size === 2) {
        const pts = Array.from(pointers.values());
        const newDist = dist(pts[0], pts[1]);
        const mid = midpoint(pts[0], pts[1]);
        const ratio = pinchStartDist > 0 ? newDist / pinchStartDist : 1;
        mqLbSetScale(activeImg, pinchStartScale * ratio, mid.x, mid.y, false);
      } else if (!isPinch && singleStart) {
        const dx = e.clientX - singleStart.x;
        const dy = e.clientY - singleStart.y;
        moved = Math.max(moved, Math.hypot(dx, dy));
        const z = mqLbZoomState(activeImg);
        if (z.scale > 1.01) {
          const clamped = mqLbClamp(activeImg, singleStart.tx + dx, singleStart.ty + dy, z.scale);
          z.tx = clamped.tx; z.ty = clamped.ty;
          mqLbApply(activeImg, false);
        }
      }
    });

    // isRealUp is false for pointercancel (the browser taking the gesture
    // over for its own native scrolling, or an interrupted touch) — never
    // treat that as a tap, only a genuine pointerup can close/zoom.
    function endPointer(e, isRealUp) {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (!activeImg) return;
      if (isPinch) {
        // Snap back to a clean "not zoomed" state if the pinch ended up
        // only barely past 1x — otherwise a near-invisible residual zoom
        // would silently leave touch-action:none behind, disabling swipe-
        // between-images for a zoom level nobody can actually see.
        if (mqLbZoomState(activeImg).scale < 1.08) mqLbResetZoom(activeImg, true);
        if (pointers.size === 1) {
          // One finger is still down — hand off into a continued pan
          // instead of ending the gesture, so lifting the 2nd pinch finger
          // doesn't interrupt a one-finger drag right after.
          const remaining = Array.from(pointers.values())[0];
          const z2 = mqLbZoomState(activeImg);
          isPinch = false;
          singleStart = { x: remaining.x, y: remaining.y, tx: z2.tx, ty: z2.ty };
        } else {
          activeImg = null;
        }
        return;
      }
      if (pointers.size > 0) return; // still mid-gesture on another pointer
      const img = activeImg;
      const wasTap = isRealUp && !hadPinch && moved < MQ_LB_TAP_MOVE_TOLERANCE;
      activeImg = null;
      hadPinch = false;
      if (!wasTap) return;
      const now = Date.now();
      const isDoubleTap = (now - lastTapTime) < MQ_LB_DOUBLE_TAP_MS &&
        dist({ x: e.clientX, y: e.clientY }, { x: lastTapX, y: lastTapY }) < 30;
      if (isDoubleTap) {
        clearTimeout(pendingTapTimer);
        lastTapTime = 0;
        const z = mqLbZoomState(img);
        if (z.scale > 1.01) mqLbResetZoom(img, true);
        else mqLbSetScale(img, MQ_LB_DOUBLE_TAP_ZOOM, e.clientX, e.clientY, true);
        return;
      }
      lastTapTime = now; lastTapX = e.clientX; lastTapY = e.clientY;
      clearTimeout(pendingTapTimer);
      // No second tap yet — wait out the double-tap window before treating
      // this as a genuine single tap. Matches the lightbox's original
      // "tap anywhere to close" behavior (the overlay's own click handler
      // skips IMG targets so the two don't fight over the same tap), and
      // applies whether or not the photo is currently zoomed in.
      pendingTapTimer = setTimeout(() => {
        const lbEl = document.getElementById('mq-lightbox');
        if (lbEl) lbEl.classList.remove('show');
      }, MQ_LB_DOUBLE_TAP_MS);
    }

    track.addEventListener('pointerup', (e) => endPointer(e, true));
    track.addEventListener('pointercancel', (e) => endPointer(e, false));
  }

  // Optional 3rd/4th args let this open as part of a related set (currently
  // just the measuring-guide carousel) — pass an array of {src,label} plus
  // the starting index, and the lightbox shows nav arrows/swipe to move
  // through the rest without closing. Every other call site is untouched:
  // omit those args and it behaves exactly as a single, non-navigable photo.
  // The image(s) sit in a genuine horizontally-scrollable track (same
  // mechanism as every other scroll row in the widget) rather than a manual
  // touchstart/touchend measurement — that approach never actually tracked
  // the finger during the drag, only jumped at the very end, and let the
  // gesture leak through to scroll the page underneath. A real scroll
  // container fixes both: the browser handles finger-tracking, momentum,
  // and snap natively, and consumes the touch itself instead of leaking it.
  window.mqPhotoLightbox = function(src, label, images, index) {
    let lb = document.getElementById('mq-lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'mq-lightbox';
      lb.className = 'mq-lightbox';
      lb.innerHTML = `
        <div class="mq-lightbox-track-wrap"><div class="mq-lightbox-track" id="mq-lightbox-track"></div></div>
        <div class="mq-lightbox-label" id="mq-lightbox-label"></div>
        <div class="mq-lightbox-hint">Pinch or double-tap to zoom · Tap to close</div>
        <button type="button" class="mq-lightbox-nav mq-lightbox-nav-left" id="mq-lightbox-prev" aria-label="Previous image">‹</button>
        <button type="button" class="mq-lightbox-nav mq-lightbox-nav-right" id="mq-lightbox-next" aria-label="Next image">›</button>`;
      // Appended to document.body (not the widget container) so position:fixed
      // can't be broken by a transformed ancestor somewhere in the host page —
      // same fix already used for the hover preview.
      document.body.appendChild(lb);
      // A real drag/swipe never fires a native click afterward (the browser
      // suppresses it once a touch sequence has scrolled), so this still
      // closes correctly on a genuine tap without needing to special-case
      // the track — swiping through images just naturally won't trigger it.
      // IMG targets are excluded here because mqLbInitGestures below owns
      // tap-to-close for the photo itself, so it can tell a single tap
      // (close) apart from the first half of a double-tap (zoom).
      lb.addEventListener('click', (e) => {
        if (e.target.closest('.mq-lightbox-nav')) return; // nav buttons handle their own clicks
        if (e.target.tagName === 'IMG') return; // handled by mqLbInitGestures instead
        lb.classList.remove('show');
      });
      document.getElementById('mq-lightbox-prev').addEventListener('click', (e) => {
        e.stopPropagation();
        mqLightboxScrollBy(-1);
      });
      document.getElementById('mq-lightbox-next').addEventListener('click', (e) => {
        e.stopPropagation();
        mqLightboxScrollBy(1);
      });
      const trackEl = document.getElementById('mq-lightbox-track');
      let scrollTimer;
      trackEl.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(mqLightboxSyncFromScroll, 100);
      });
      mqLbInitGestures(trackEl);
    }
    const track = document.getElementById('mq-lightbox-track');
    const imgList = (images && images.length > 1) ? images : [{ src, label }];
    const startIdx = (images && images.length > 1) ? (index || 0) : 0;
    // Same lightbox element is reused for every single open, so its scroll
    // position is a leftover from whatever was viewed last unless something
    // actively resets it. Setting scrollLeft (or reading clientWidth to
    // compute it) while still display:none doesn't reliably work — a hidden
    // element has no real layout, so browsers can ignore the read/write
    // entirely, leaving the OLD scroll position intact even after the
    // innerHTML underneath it has been replaced. Showing the lightbox FIRST
    // fixes that: reading a layout property like clientWidth forces the
    // browser to compute real layout synchronously the moment it's read, so
    // no requestAnimationFrame delay is needed either — that delay was its
    // own separate bug (a second tap landing in the gap before the first
    // tap's deferred position calc had run). Keeps the original image order
    // intact (no rotation) so swiping right from the 3rd of 5 naturally
    // reveals the 4th and 5th, with the 1st and 2nd still back to the left —
    // rotating to put whatever was tapped at index 0 broke that natural
    // spatial relationship.
    lb.classList.add('show');
    track.innerHTML = imgList.map(item => `<div class="mq-lightbox-slide"><img src="${item.src}"/></div>`).join('');
    const targetLeft = startIdx * track.clientWidth;
    track.scrollLeft = targetLeft;
    lb._images = imgList;
    lb._lbLastIdx = startIdx; // tracked so mqLightboxSyncFromScroll can reset zoom on the slide we swipe away from
    document.getElementById('mq-lightbox-prev').classList.toggle('show', imgList.length > 1);
    document.getElementById('mq-lightbox-next').classList.toggle('show', imgList.length > 1);
    document.getElementById('mq-lightbox-label').textContent = imgList[startIdx] ? imgList[startIdx].label : (label||'');
    // Some mobile browsers don't reliably commit a scrollLeft set made in
    // the same tick as the display:none→flex change above — the box model
    // reads as laid out (clientWidth is accurate), but the actual scroll
    // position can still lag and settle back to wherever it was before,
    // which surfaces as "reopen the first image, it shows the second" after
    // having swiped around a previous session. Desktop doesn't show this,
    // which is exactly what made it look fixed there. A token guards the
    // deferred re-check so it can only ever apply to the MOST RECENT open —
    // if a second tap happens before this fires, the stale check just no-ops
    // instead of clobbering the newer call's position (the exact race the
    // old unconditional requestAnimationFrame version had).
    const openToken = ++mqLightboxOpenToken;
    lb._openToken = openToken;
    requestAnimationFrame(() => {
      if (lb._openToken !== openToken) return; // a newer open has already taken over
      if (track.scrollLeft !== targetLeft) track.scrollLeft = targetLeft;
    });
  };
  let mqLightboxOpenToken = 0;
  // Keeps the caption in sync as the person swipes — debounced so it only
  // updates once the scroll has actually settled, not on every intermediate
  // frame of the drag.
  function mqLightboxSyncFromScroll() {
    const lb = document.getElementById('mq-lightbox');
    const track = document.getElementById('mq-lightbox-track');
    if (!lb || !track || !lb._images) return;
    const idx = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    // Swiping to a different photo resets whichever slide we're leaving —
    // each photo should always start fresh at fit-to-screen the next time
    // it's viewed, not still zoomed in from before.
    if (lb._lbLastIdx !== undefined && lb._lbLastIdx !== idx) {
      const prevSlide = track.children[lb._lbLastIdx];
      const prevImg = prevSlide && prevSlide.querySelector('img');
      if (prevImg) mqLbResetZoom(prevImg, false);
    }
    lb._lbLastIdx = idx;
    const item = lb._images[idx];
    if (item) document.getElementById('mq-lightbox-label').textContent = item.label || '';
  }
  // Desktop-click / arrow-tap navigation — only these buttons ever trigger
  // an image change on their own; everything else is left to natural
  // swipe/scroll.
  function mqLightboxScrollBy(direction) {
    const lb = document.getElementById('mq-lightbox');
    const track = document.getElementById('mq-lightbox-track');
    if (!lb || !track || !lb._images) return;
    const total = lb._images.length;
    const curIdx = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const nextIdx = ((curIdx + direction) % total + total) % total; // wraps both directions
    track.scrollTo({ left: nextIdx * track.clientWidth, behavior: 'smooth' });
  }
  // Any group of photo thumbnails (door styles, materials, specialty items,
  // etc.) can register its image list here under a key, then open the
  // lightbox already wired to swipe/click through the rest of that same
  // group — same mechanism the measuring-guide carousel uses, just reached
  // via a lookup instead of passing the array through an inline onclick.
  window._mqLightboxGroups = window._mqLightboxGroups || {};
  window.mqPhotoLightboxFromGroup = function(groupKey, index) {
    const images = window._mqLightboxGroups[groupKey];
    if (!images || !images.length) return;
    const item = images[index];
    if (!item) return;
    mqPhotoLightbox(item.src, item.label, images, index);
  };
  // Picker rows (doors, materials, crown, valance, etc.) are different from
  // specialty items: a "collection" filter (e.g. Shaker vs Slab) only ever
  // hides non-matching chips via style.display — the row itself, and the
  // registration above, still has every collection's photos together. So
  // opening straight from that registration let swiping "bleed" from one
  // collection into another that was merely hidden, not actually gone. This
  // instead rebuilds the list from whatever chips are ACTUALLY visible on
  // screen at the moment of the tap, so the lightbox only ever contains
  // what the person can currently see and pick from.
  window.mqPhotoLightboxFromPickerChip = function(selectId, itemValue) {
    const row = document.getElementById(`mq-vprow-${selectId}`);
    if (!row) return;
    const images = [];
    let startIndex = 0;
    row.querySelectorAll('.mq-vpicker-chip').forEach(chip => {
      if (chip.style.display === 'none') return; // filtered out by the current collection (or room/door match)
      const img = chip.querySelector('.mq-vpicker-thumb');
      if (!img) return; // no photo on this chip (placeholder icon) — nothing to show in the lightbox
      if (chip.getAttribute('data-value') === itemValue) startIndex = images.length;
      const labelEl = chip.querySelector('.mq-vpicker-label');
      images.push({ src: img.src, label: labelEl ? labelEl.textContent : '' });
    });
    if (!images.length) return;
    mqPhotoLightbox(images[startIndex].src, images[startIndex].label, images, startIndex);
  };
  // Same underlying issue as the picker-chip fix above, but for specialty
  // items: a category's items can each be scoped to different room types
  // (visibleRooms) — an item not eligible for the currently-selected room
  // gets hidden via style.display, not removed, so the static per-category
  // registration built at render time still has every room's items mixed
  // together. Rebuilds from whatever cards are actually visible right now.
  window.mqPhotoLightboxFromSpecItem = function(groupKey, itemId) {
    const row = document.getElementById(`mq-vprow-${groupKey}`);
    if (!row) return;
    const images = [];
    let startIndex = 0;
    row.querySelectorAll('.mq-spec-item').forEach(card => {
      if (card.style.display === 'none') return; // filtered out by the current room
      const img = card.querySelector('.mq-spec-thumb');
      if (!img) return; // no photo on this card (placeholder star icon)
      if (card.id === itemId) startIndex = images.length;
      const nameEl = card.querySelector('.mq-spec-name');
      images.push({ src: img.src, label: nameEl ? nameEl.textContent : '' });
    });
    if (!images.length) return;
    mqPhotoLightbox(images[startIndex].src, images[startIndex].label, images, startIndex);
  };

  // Desktop-only hover preview — appended to document.body (not inside the
  // widget) so the picker row's horizontal scroll container can't clip it.
  // Gated by a real hover+fine-pointer check so touch devices never trigger it,
  // even if a stray mouseenter-style event fires on tap.
  let _mqHoverPreviewEl = null;
  function ensureHoverPreview() {
    if (_mqHoverPreviewEl) return _mqHoverPreviewEl;
    _mqHoverPreviewEl = document.createElement('div');
    _mqHoverPreviewEl.className = 'mq-hover-preview';
    _mqHoverPreviewEl.innerHTML = `<img/><div class="mq-hp-label"></div>`;
    document.body.appendChild(_mqHoverPreviewEl);
    return _mqHoverPreviewEl;
  }
  window.mqHoverPreviewShow = function(chipEl, photoUrl, label) {
    if (!photoUrl) return;
    if (!window.matchMedia || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const preview = ensureHoverPreview();
    preview.querySelector('img').src = photoUrl;
    preview.querySelector('.mq-hp-label').textContent = label || '';
    const rect = chipEl.getBoundingClientRect();
    const showAbove = rect.top > 210; // enough room above; otherwise fall back to below
    preview.style.left = Math.min(Math.max(rect.left + rect.width/2, 100), window.innerWidth - 100) + 'px';
    if (showAbove) {
      preview.style.top = (rect.top - 8) + 'px';
      preview.style.transform = 'translate(-50%, -100%)';
    } else {
      preview.style.top = (rect.bottom + 8) + 'px';
      preview.style.transform = 'translate(-50%, 0)';
    }
    preview.classList.add('show');
  };
  window.mqHoverPreviewHide = function() {
    if (_mqHoverPreviewEl) _mqHoverPreviewEl.classList.remove('show');
  };

  // Visual chip picker for materials/doors/hinges. Renders a horizontally
  // scrollable row of thumbnail+label chips. A hidden <select> with the same
  // id/options sits alongside it so every existing gv()/onchange reference
  // elsewhere in the file keeps working completely untouched — clicking a
  // chip just sets that hidden select's value and fires a real 'change' event.
  // Sorts real (priced) items cheapest-first and assigns a $/$$/$$$ badge so
  // customers can tell at a glance which options cost more. A "None" item (if
  // present) is pinned first with no badge — it's not really a "priced" option.
  // Badge rules: all same price -> everyone gets a single $. 2 items -> $ / $$$
  // (no middle tier with only 2 points). 3 items -> $ / $$ / $$$ one each.
  // 4+ items -> split by price RANGE into thirds (not by item count), so a
  // tight cluster of similar prices doesn't get artificially split apart.
  function assignBadges(realItems) {
    if (!realItems.length) return realItems;
    const priceOf = it => (it.badgePrice != null ? it.badgePrice : it.price);
    const sorted = [...realItems].sort((a,b)=>priceOf(a)-priceOf(b));
    const allEqual = sorted.every(it => priceOf(it) === priceOf(sorted[0]));
    if (allEqual) { sorted.forEach(it => it.badge = CUR()); return sorted; }
    const n = sorted.length;
    if (n === 2) { sorted[0].badge=CUR(); sorted[1].badge=CUR().repeat(3); }
    else if (n === 3) { sorted[0].badge=CUR(); sorted[1].badge=CUR().repeat(2); sorted[2].badge=CUR().repeat(3); }
    else {
      const min = priceOf(sorted[0]), max = priceOf(sorted[n-1]), range = max-min;
      const b1 = min + range/3, b2 = min + 2*range/3;
      sorted.forEach(it => { const p = priceOf(it); it.badge = p<=b1 ? CUR() : (p<=b2 ? CUR().repeat(2) : CUR().repeat(3)); });
    }
    return sorted;
  }
  function sortAndBadgeItems(items) {
    const noneItem = items.find(it => it.value === 'none');
    const realItems = items.filter(it => it.value !== 'none');
    const badged = assignBadges(realItems);
    return noneItem ? [noneItem, ...badged] : badged;
  }

  // Clusters items sharing a Group name together (shop-owner-controlled
  // order first, then any ungrouped leftovers last, sorted cheapest-first
  // within each cluster), and flags a cluster whose members all cost the
  // exact same so the chip can show a quick reassurance note. Re-badges
  // each group's own members (and the ungrouped bucket) scoped to just
  // themselves, rather than leaving the badges from the earlier whole-list
  // pass — a group that happens to sit entirely at the cheap (or pricey)
  // end of the full list's range would otherwise show every item with the
  // same badge, hiding a real cheapest-to-priciest spread within that
  // specific group. No-op if nothing's grouped.
  function applyItemGrouping(items) {
    if (!items.some(it => it.groupName)) return items;
    const groupNames = [...new Set(items.filter(it => it.groupName).map(it => it.groupName))];
    const groups = groupNames.map(name => {
      const members = assignBadges(items.filter(it => it.groupName === name)).sort((a,b) => a.price - b.price);
      const allSamePrice = members.length > 1 && members.every(m => m.price === members[0].price);
      if (allSamePrice) members.forEach(m => m.samePriceNote = true);
      const order = members.find(m => m.groupOrder)?.groupOrder || 0;
      return { order, members };
    }).sort((a,b) => a.order - b.order);
    const ungrouped = assignBadges(items.filter(it => !it.groupName)).sort((a,b) => a.price - b.price);
    return [...groups.flatMap(g => g.members), ...ungrouped];
  }

  // sortAndBadgeItems already pins a "none"/"no doors" item first — grouping
  // only ever applies to the real, priced options after that.
  function sortBadgeAndGroupItems(items) {
    const sorted = sortAndBadgeItems(items);
    const noneItem = sorted.find(it => it.value === 'none');
    const rest = sorted.filter(it => it.value !== 'none');
    const grouped = applyItemGrouping(rest);
    return noneItem ? [noneItem, ...grouped] : grouped;
  }

  function pickerRow(selectId, items, extraOnChangeAttr, category, startUnselected) {
    const hasAnyGroup = items.some(it => it.groupName);
    // Preserves cluster order already established by sortBadgeAndGroupItems —
    // groups are contiguous in `items`, so first-seen order here is correct.
    const groupNames = hasAnyGroup ? [...new Set(items.filter(it => it.groupName).map(it => it.groupName))] : [];
    const hasOtherBucket = hasAnyGroup && items.some(it => it.value !== 'none' && !it.groupName);
    const groupDescOf = (name) => (items.find(it => it.groupName === name && it.groupDesc)?.groupDesc || '');
    const pickerLabel = ((window._mqCategoryPickerLabels||{})[category] || '').trim() || 'Pick a collection';
    const totalRealCount = items.filter(it => it.value !== 'none').length;
    const countOf = (name) => name === '__other__'
      ? items.filter(it => it.value !== 'none' && !it.groupName).length
      : items.filter(it => it.groupName === name).length;
    const countNote = (name) => `Showing ${countOf(name)} of ${totalRealCount} total — pick a different collection above to see the rest`;
    if (hasAnyGroup) {
      // Default to showing just the first collection until the customer
      // picks a different one — set here (during render) so the very first
      // visibility pass picks it up, same as any other default selection.
      window._mqGroupFilter = window._mqGroupFilter || {};
      window._mqGroupFilter[selectId] = groupNames[0];
    }
    const boxBorderColor = window._mqBoxBorder || '#93c5fd';
    const boxBgColor = window._mqBoxBg || '#d6e7fb';
    const boxTextColor = window._mqBoxText || '#1e40af';
    const chips = items.map((it,i)=>{
      if (it.photoUrl && it.label) (window._mqFxPhotos = window._mqFxPhotos || {})[String(it.label).replace(/\s+/g, ' ').trim().toLowerCase()] = it.photoUrl;
      const safePhoto = (it.photoUrl||'').replace(/'/g,"\\'");
      const safeLabel = (it.label||'').replace(/'/g,"\\'");
      const thumb = it.photoUrl
        ? `<img class="mq-vpicker-thumb" src="${it.photoUrl}" alt="${it.label}" onclick="event.stopPropagation();mqPhotoLightboxFromPickerChip('${selectId}','${(it.value||'').replace(/'/g,"\\'")}')" onerror="this.outerHTML='<div class=\\'mq-vpicker-thumb-placeholder\\'>${it.icon||'🎨'}</div>'"/>`
        : `<div class="mq-vpicker-thumb-placeholder">${it.icon||'🎨'}</div>`;
      const badgeHtml = it.badge ? `<span class="mq-vpicker-badge mq-vpicker-badge-${it.badge.length}">${it.badge}</span>` : '';
      const featuredBadgeHtml = it.featured ? `<span class="mq-vpicker-featured-badge" style="background:${window._mqBadgeColor||'#f59e0b'}">🏆 ${(window._mqBadgeLabel||'Best seller').replace(/</g,'&lt;')}</span>` : '';
      const selectedClass = (i===0 && !startUnselected) ? ' selected' : '';
      const selectBtnLabel = (i===0 && !startUnselected) ? '✓ Selected' : 'Select';
      const roomsAttr = JSON.stringify(it.visibleRooms||[]).replace(/"/g,'&quot;');
      const doorsAttr = JSON.stringify(it.linkedDoors||[]).replace(/"/g,'&quot;');
      const groupNote = it.samePriceNote ? `<span class="mq-vpicker-group-note">✓ Same price as other ${(it.groupName||'').replace(/'/g,"\\'")} options</span>` : '';
      // "none"/"no doors" always stays visible no matter which collection is
      // picked — it's an opt-out, not a style choice. Real ungrouped items
      // fall into the "Other" bucket instead.
      const groupAttr = it.value==='none' ? '__always__' : (it.groupName || (hasAnyGroup ? '__other__' : ''));
      // The whole card selects on click now (Jordan: "make it so that if
      // they click anywhere inside that card other than the image, it will
      // select... i still want images to zoom like they do now") -- only
      // the thumbnail is excluded, via its own existing
      // event.stopPropagation() (it opens the zoom lightbox instead). The
      // select button keeps its own onclick too (now also stopping
      // propagation) so a direct tap on it doesn't fire mqPickVisual twice
      // -- once from the button's own handler, once again as that click
      // bubbles up to the card's.
      return `<div class="mq-vpicker-chip${selectedClass}" data-vpicker-for="${selectId}" data-value="${it.value}" data-rooms="${roomsAttr}" data-doors="${doorsAttr}" data-group="${groupAttr}" onclick="mqPickVisual('${selectId}',this.querySelector('.mq-vpicker-select-btn'))" onmouseenter="mqHoverPreviewShow(this,'${safePhoto}','${safeLabel}')" onmouseleave="mqHoverPreviewHide()"><div style="position:relative">${thumb}${badgeHtml}${featuredBadgeHtml}</div><span class="mq-vpicker-label">${it.label}</span>${groupNote}<button type="button" class="mq-vpicker-select-btn" onclick="event.stopPropagation();mqPickVisual('${selectId}',this)">${selectBtnLabel}</button></div>`;
    }).join('');
    const vpickerWrap = `<div class="mq-vpicker-wrap"><button type="button" class="mq-vpicker-arrow mq-vpicker-arrow-left" id="mq-vparrow-left-${selectId}" onclick="mqScrollPickerRow('${selectId}',-1)" aria-label="Scroll left">‹</button><div class="mq-vpicker-row" id="mq-vprow-${selectId}" ${startUnselected?'data-no-auto-select="1"':''} onscroll="mqUpdatePickerArrow('${selectId}')">${chips}</div><button type="button" class="mq-vpicker-arrow" id="mq-vparrow-${selectId}" onclick="mqScrollPickerRow('${selectId}',1)" aria-label="Scroll right">›</button></div>`;
    if (!hasAnyGroup) return vpickerWrap;
    // Trying items nested inside the same collection box, rather than as a
    // separate block below it — reads as one unified "pick your style"
    // unit instead of two disconnected pieces.
    return `
      <div style="margin-bottom:10px;background:${boxBgColor};border:1.5px solid ${boxBorderColor};border-radius:10px;padding:12px 14px">
        <label style="font-size:14px;font-weight:700;color:${boxTextColor};display:flex;align-items:center;gap:6px;margin-bottom:8px">🗂️ ${pickerLabel}</label>
        <select id="mq-groupselect-${selectId}" onchange="mqFilterPickerByGroup('${selectId}',this.value,this.selectedOptions[0]?this.selectedOptions[0].dataset.desc:'',this.selectedOptions[0]?this.selectedOptions[0].dataset.count:'')" style="width:100%;padding:8px 10px;border-radius:6px;border:1px solid #d1d5db;font-size:14px;font-family:inherit;background:#fff">
          ${groupNames.map(g=>`<option value="${g.replace(/"/g,'&quot;')}" data-desc="${groupDescOf(g).replace(/"/g,'&quot;')}" data-count="${countOf(g)}">${g}</option>`).join('')}
          ${hasOtherBucket ? `<option value="__other__" data-desc="" data-count="${countOf('__other__')}">Other</option>` : ''}
        </select>
        <div id="mq-groupcount-${selectId}" style="font-size:12px;font-weight:600;color:${boxTextColor};margin-top:8px">${countNote(groupNames[0])}</div>
        <div id="mq-groupdesc-${selectId}" style="font-size:12px;color:#6b7280;margin:4px 0 10px;line-height:1.5">${groupDescOf(groupNames[0])}</div>
        ${vpickerWrap}
      </div>`;
  }

  // Shows a "more to scroll" arrow over the right (and now left) edge of a
  // picker row whenever its chips overflow the visible width and haven't
  // been scrolled all the way in that direction yet. Doubles as the visual
  // cue for mobile (where several chips routinely don't fit on screen) and
  // as the show/hide toggle for the clickable desktop arrows below.
  window.mqUpdatePickerArrow = function(selectId) {
    const row = document.getElementById(`mq-vprow-${selectId}`);
    const arrow = document.getElementById(`mq-vparrow-${selectId}`);
    const leftArrow = document.getElementById(`mq-vparrow-left-${selectId}`);
    if (!row || !arrow) return;
    const hasOverflow = row.scrollWidth > row.clientWidth + 4;
    const nearEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4;
    const nearStart = row.scrollLeft <= 4;
    arrow.classList.toggle('show', hasOverflow && !nearEnd);
    if (leftArrow) leftArrow.classList.toggle('show', hasOverflow && !nearStart);
  };
  // Desktop-only click-to-scroll — the row itself still scrolls fine with
  // a trackpad/mouse-wheel, this is just a faster, more obvious way to
  // move through a long row of chips without hunting for the scrollbar.
  window.mqScrollPickerRow = function(selectId, direction) {
    const row = document.getElementById(`mq-vprow-${selectId}`);
    if (!row) return;
    // Card-aligned: right → the first card cut off on the right lands
    // flush at the left edge; left → the card cut off on the left lands
    // flush at the right edge. Falls back to a plain page if cards are
    // wider than the row.
    const max = row.scrollWidth - row.clientWidth;
    const rr = row.getBoundingClientRect();
    const padL = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const cur = row.scrollLeft, w = row.clientWidth;
    const cards = Array.from(row.children).filter(c => c.offsetWidth > 0).map(c => {
      const r = c.getBoundingClientRect();
      const l = r.left - rr.left + cur - row.clientLeft;
      return { l, r: l + r.width };
    });
    let target = null;
    if (direction > 0) {
      const c = cards.find(c => c.r > cur + w + 1);
      if (c && c.l - padL > cur + 1) target = c.l - padL;
    } else {
      const left = cards.filter(c => c.l < cur + padL - 1);
      const c = left[left.length - 1];
      if (c && c.r + padL - w < cur - 1) target = c.r + padL - w;
    }
    if (target == null) target = cur + w * 0.85 * direction;
    target = Math.max(0, Math.min(max, Math.round(target)));
    row.scrollTo({ left: target, behavior: 'smooth' });
  };
  window.mqUpdateAllPickerArrows = function() {
    // Deferred a frame — scrollWidth/clientWidth need real layout to have
    // happened, which isn't guaranteed yet if this runs synchronously
    // right after an innerHTML swap.
    requestAnimationFrame(() => {
      document.querySelectorAll('.mq-vpicker-row[id]').forEach(row => {
        window.mqUpdatePickerArrow(row.id.replace(/^mq-vprow-/, ''));
        // mqBindAutoPeek(row); // spin preview disabled for now — code kept intact below in case it's wanted back later
      });
    });
  };
  window.addEventListener('resize', () => window.mqUpdateAllPickerArrows());

  // A brief, one-time "spin and settle" preview — a genuine multi-lap spin
  // (fast at first, easing to a stop), not a scrollLeft hack. Manually
  // driving scrollLeft frame-by-frame fought with the browser's own scroll
  // handling (especially scroll-snap on the measuring-guide carousel) and
  // looked glitchy — so instead this clones the row's content a few times
  // into a purely visual, non-interactive overlay and animates it with one
  // native CSS transition. No scroll state ever touched, nothing to fight,
  // and traveling an exact multiple of one full "lap" means it lands back
  // precisely at the start with no separate return step needed. Purely a
  // "hey, there's more here" cue; never repeats once played for a given row.
  function mqAutoPeekRow(row) {
    if (!row) return;
    const hasOverflow = row.scrollWidth > row.clientWidth + 4;
    if (!hasOverflow) return;
    const children = Array.from(row.children);
    if (!children.length) return;

    setTimeout(() => {
      // Works for both the picker rows (.mq-vpicker-wrap) and the measuring-
      // guide carousel (.mq-measure-carousel) without needing to know either
      // class name — in both cases the row/track's direct parent is exactly
      // the position:relative box the overlay needs to sit inside.
      const wrap = row.parentElement;
      if (!wrap) return;
      const setWidth = row.scrollWidth; // width of exactly one full lap
      const LAPS = 1; // one gentle pass through, same timeframe as before — less motion, easier on the eyes

      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#fff;z-index:3;pointer-events:none;border-radius:inherit';
      const track = document.createElement('div');
      track.style.cssText = 'display:flex;gap:8px;will-change:transform';
      // One extra copy of the set at the end so there's always real content
      // sliding into view right up until the moment it stops, then strip
      // every id from the clones so nothing collides with the real,
      // interactive row still sitting underneath, untouched.
      for (let lap = 0; lap <= LAPS; lap++) {
        children.forEach(child => {
          const clone = child.cloneNode(true);
          clone.removeAttribute('id');
          clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
          track.appendChild(clone);
        });
      }
      overlay.appendChild(track);
      wrap.appendChild(overlay);

      requestAnimationFrame(() => {
        track.style.transition = 'transform 2.835s cubic-bezier(0.1,0.7,0.25,1)';
        requestAnimationFrame(() => {
          track.style.transform = `translateX(-${setWidth * LAPS}px)`;
        });
      });
      track.addEventListener('transitionend', () => { overlay.remove(); }, { once: true });
    }, 450); // brief pause after coming into view before the spin starts
  }
  // Only plays once a row actually scrolls into view (no point animating
  // something off-screen the person hasn't reached yet), and only ever
  // once per row — re-renders that touch the same row won't replay it.
  function mqBindAutoPeek(row) {
    if (!row || row.dataset.peekBound) return;
    row.dataset.peekBound = '1';
    const target = row.closest('.mq-vpicker-wrap') || row;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          mqAutoPeekRow(row);
          observer.disconnect();
        }
      });
    }, { threshold: 0.4 });
    observer.observe(target);
  }

  // A much smaller, one-time nudge — just partway toward the 2nd image and
  // back, not a spin through everything. Used specifically for the
  // measuring-guide carousel, since it's important people notice there's
  // more than one image without the fuller spin effect (unplugged above)
  // being disorienting. Temporarily turns off scroll-snap for the moment
  // it's nudging, since snap fighting a programmatic scroll mid-flight is
  // exactly what made the full spin glitchy — restored once fully settled.
  function mqNudgeCarousel(track) {
    if (!track || track.dataset.nudged) return;
    const hasOverflow = track.scrollWidth > track.clientWidth + 4;
    if (!hasOverflow) return; // no real layout yet (e.g. still inside a collapsed section) — don't mark
                              // as done, so a later real attempt (once it's actually visible) can still fire
    track.dataset.nudged = '1';
    setTimeout(() => {
      const originalSnap = track.style.scrollSnapType;
      track.style.scrollSnapType = 'none';
      const nudgeDistance = track.clientWidth * 0.4; // partway toward the 2nd slide, not all the way
      track.scrollTo({ left: nudgeDistance, behavior: 'smooth' });
      setTimeout(() => {
        track.scrollTo({ left: 0, behavior: 'smooth' });
        setTimeout(() => {
          track.style.scrollSnapType = originalSnap || 'x mandatory';
        }, 500); // enough time for the return scroll to finish before restoring snap
      }, 550); // brief pause at the nudge point before returning
    }, 500); // brief pause after coming into view before nudging
  }
  function mqBindCarouselNudge(track) {
    if (!track || track.dataset.nudgeBound) return;
    track.dataset.nudgeBound = '1';
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          mqNudgeCarousel(track);
          observer.disconnect();
        }
      });
    }, { threshold: 0.4 });
    observer.observe(track);
  }

  // Fires when the "Pick a collection" dropdown changes — updates which
  // collection is active, refreshes its description text, and re-runs the
  // existing room-visibility pass, which also checks this filter (see
  // mqRefreshAllPickerVisibility).
  window.mqFilterPickerByGroup = function(selectId, groupValue, desc, count) {
    window._mqGroupFilter = window._mqGroupFilter || {};
    window._mqGroupFilter[selectId] = groupValue;
    const descEl = document.getElementById(`mq-groupdesc-${selectId}`);
    if (descEl) descEl.textContent = desc || '';
    const countEl = document.getElementById(`mq-groupcount-${selectId}`);
    if (countEl) {
      const row = document.getElementById(`mq-vprow-${selectId}`);
      const total = row ? row.querySelectorAll('.mq-vpicker-chip[data-value]:not([data-value="none"])').length : 0;
      countEl.textContent = `Showing ${count||0} of ${total} total — pick a different collection above to see the rest`;
    }
    const m = selectId.match(/^mq-(c|b)-/);
    if (m) window.mqRefreshAllPickerVisibility(m[1]);
  };

  window.mqPickVisual = function(selectId, btnEl) {
    const chipEl = btnEl.closest('.mq-vpicker-chip');
    const sel = document.getElementById(selectId);
    if (!sel || !chipEl) return;
    sel.value = chipEl.getAttribute('data-value');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelectorAll(`[data-vpicker-for="${selectId}"]`).forEach(c => {
      c.classList.remove('selected');
      const b = c.querySelector('.mq-vpicker-select-btn');
      if (b) b.textContent = 'Select';
    });
    chipEl.classList.add('selected');
    btnEl.textContent = '✓ Selected';
  };

  // Wraps any horizontal row of content (not just the main material/door/etc
  // pickers) in the exact same scroll-row + clickable-arrow structure —
  // reused here for specialty items (and for a specialty item's own variant
  // picker, when it has one) so they get the same desktop arrows and mobile
  // swipe behavior for free, with zero duplicated CSS or JS.
  function mqHscrollWrap(rowId, extraClass, innerHtml) {
    // mq-spec-scroll-wrap marks this as a specialty-items-style row — see
    // the touch-device media query below, which re-enables the "more
    // items" arrow just for these rows.
    // A specialty item's own variant picker (mq-spec-variant-picker) is
    // much narrower than the main photo/material picker — the round,
    // absolutely-positioned arrow the wide picker uses floats right over
    // the row's own edge, and at this width there's no scroll position
    // where that doesn't land on top of some chip's badge/label (confirmed
    // visually — see mq-spec-variant-wrap below for the fix). So this one
    // context gets an extra wrap class making both arrows real flex
    // siblings with their own reserved column instead, reusing the exact
    // same ids/classes mqUpdatePickerArrow/mqScrollPickerRow already
    // toggle and click — no JS logic changes needed, only CSS.
    const narrowVariantPicker = extraClass === 'mq-spec-variant-picker';
    const wrapClass = `mq-vpicker-wrap mq-spec-scroll-wrap${narrowVariantPicker ? ' mq-spec-variant-wrap' : ''}`;
    return `<div class="${wrapClass}"><button type="button" class="mq-vpicker-arrow mq-vpicker-arrow-left" id="mq-vparrow-left-${rowId}" onclick="mqScrollPickerRow('${rowId}',-1)" aria-label="Scroll left">‹</button><div class="mq-vpicker-row${extraClass?' '+extraClass:''}" id="mq-vprow-${rowId}" onscroll="mqUpdatePickerArrow('${rowId}')">${innerHtml}</div><button type="button" class="mq-vpicker-arrow" id="mq-vparrow-${rowId}" onclick="mqScrollPickerRow('${rowId}',1)" aria-label="Scroll right">›</button></div>`;
  }
  // A specialty item's own variant picker needs its scroll arrows to never
  // overlap a pill's text — at this narrow width there's no scroll position
  // where an absolutely-positioned round arrow (fine for the wide photo
  // pickers) doesn't land on top of some pill's label. Arrows here are real
  // flex siblings of the scroll row instead, each with its own reserved
  // column, so they can never sit on top of pill text at any scroll offset.
  // Reuses the exact same ids/classes mqUpdatePickerArrow/mqScrollPickerRow
  // already toggle and click — no JS logic needed changing, only where the
  // two arrow buttons live in the markup.
  function mqVariantScrollWrap(rowId, innerHtml) {
    return `<div class="mq-vpicker-wrap mq-spec-variant-picker" style="display:flex;align-items:center;gap:4px">
      <button type="button" class="mq-vpicker-arrow-inline mq-vpicker-arrow-left" id="mq-vparrow-left-${rowId}" onclick="mqScrollPickerRow('${rowId}',-1)" aria-label="Scroll left">‹</button>
      <div class="mq-vpicker-row mq-spec-variant-picker" id="mq-vprow-${rowId}" onscroll="mqUpdatePickerArrow('${rowId}')">${innerHtml}</div>
      <button type="button" class="mq-vpicker-arrow-inline" id="mq-vparrow-${rowId}" onclick="mqScrollPickerRow('${rowId}',1)" aria-label="Scroll right">›</button>
    </div>`;
  }
  // Builds the thumbnail+badges markup for one specialty item's current
  // "active" photo/badge/featured state — shared between specHTML's initial
  // render and mqPickSpecVariant's live update after the customer picks a
  // different variant, so there's only ever one implementation of this to
  // keep in sync. groupKey/itemDomId are only used to wire up the
  // tap-to-enlarge lightbox click handler.
  function mqSpecVisualHTML(s, groupKey, itemDomId) {
    if (s.photoUrl && s.label) (window._mqFxPhotos = window._mqFxPhotos || {})[String(s.label).replace(/\s+/g, ' ').trim().toLowerCase()] = s.photoUrl;
    const safePhoto = (s.photoUrl||'').replace(/'/g,"\\'");
    const safeLabel = (s.label||'').replace(/'/g,"\\'");
    const thumb = s.photoUrl
      ? `<img class="mq-spec-thumb" src="${s.photoUrl}" alt="${s.label}" onclick="event.stopPropagation();mqPhotoLightboxFromSpecItem('${groupKey}','${itemDomId}')" onmouseenter="mqHoverPreviewShow(this,'${safePhoto}','${safeLabel}')" onmouseleave="mqHoverPreviewHide()" onerror="this.outerHTML='<div class=\\'mq-spec-thumb-placeholder\\'>⭐</div>'"/>`
      : `<div class="mq-spec-thumb-placeholder">⭐</div>`;
    const badgeHtml = s.badge ? `<span class="mq-vpicker-badge mq-vpicker-badge-${s.badge.length}" style="position:absolute;top:-6px;right:-6px">${s.badge}</span>` : '';
    const featuredBadgeHtml = s.featured ? `<span class="mq-vpicker-featured-badge" style="background:${window._mqBadgeColor||'#f59e0b'}">🏆 ${(window._mqBadgeLabel||'Best seller').replace(/</g,'&lt;')}</span>` : '';
    return `${thumb}${badgeHtml}${featuredBadgeHtml}`;
  }
  // Builds one chip in a specialty item's variant picker (e.g. Maple/Oak/MDF
  // under one "Crown Molding" item) — deliberately much simpler than the
  // full material/door mq-vpicker-chip (no room/collection filtering, no
  // hidden <select> to keep in sync), but reuses the exact same visual
  // classes so it looks and slides identically.
  function mqSpecVariantChipHTML(s, prefix, i, v, vi, selected) {
    const safeLabel = (v.label||'').replace(/</g,'&lt;');
    const starHtml = v.featured ? `<span class="mq-vpicker-variant-star" title="${(window._mqBadgeLabel||'Best seller').replace(/"/g,'&quot;')}">🏆</span>` : '';
    return `<button type="button" class="mq-vpicker-variant-chip${selected?' selected':''}" onclick="mqPickSpecVariant('${prefix}',${i},${vi})">${starHtml}${safeLabel}</button>`;
  }
  function specHTML(specs, prefix) {
    if (!specs.length) return '<p style="font-size:14px;color:#4b5563">No specialty items configured yet.</p>';

    const buildCard = (s,i,groupKey,groupIndex) => {
      const itemDomId = `mq-sp-${prefix}-${i}`;
      const roomsAttr = JSON.stringify(s.visibleRooms||[]).replace(/"/g,'&quot;');
      // Variant picker (e.g. Maple/Oak/MDF under one "Crown Molding" item) —
      // renders as a scrollable chip row (same as the door/material picker,
      // arrows only appear once it actually overflows) and defaults to the
      // first variant, same convention as every other picker in the widget.
      // Selecting a different chip is handled entirely by mqPickSpecVariant,
      // which mutates this same `s` object's price/photo/badge in place —
      // so the existing quantity controls and calcCabinet's pricing loop
      // below need zero changes to work correctly with whichever variant is
      // currently active.
      const variantPickerHtml = (s.variants && s.variants.length) ? `
        <div class="mq-spec-variant-row" id="mq-spec-variants-${prefix}-${i}">
          ${mqVariantScrollWrap(`${prefix}-specvariant-${i}`,
            s.variants.map((v,vi) => mqSpecVariantChipHTML(s, prefix, i, v, vi, vi===0)).join(''))}
        </div>` : '';
      // Items offering a choice get a dropdown that starts on a
      // non-selectable "Choose one" placeholder — not defaulted to match
      // the project's overall setting, since the whole point here is
      // forcing an actual decision rather than letting people miss that
      // there was a choice at all. Trying to add quantity before choosing
      // shakes and highlights the dropdown instead of silently doing
      // nothing — see mqSpecModeChosen.
      // Install can be priced by a totally different method than supply
      // (e.g. $54.95/sqft to supply a door, but a flat $16.80/door to
      // install it) — when that's the case, picking "Supplied & Installed"
      // needs to ask for whatever quantity install actually needs, since
      // reusing the supply quantity (45 sqft) against a per-door rate would
      // massively overcharge. specUnitKind normalizes each side down to
      // 'linear' | 'sqft' | 'item' so they're comparable.
      const specUnitKind = (perFt, perSqFt, custom) => perFt ? 'linear' : (perSqFt ? 'sqft' : (custom ? 'custom:' + custom.toLowerCase() : 'item'));
      const installDiffers = s.offersInstallChoice && specUnitKind(s.perFt, s.perSqFt, s.customUnit) !== specUnitKind(s.installPerFt, s.installPerSqFt, s.installCustomUnit);
      // The actual supply/install CHOICE control (a real decision the
      // customer has to make) sits under the photo, left-aligned to match
      // the image's own width, above the variant pills — its own visually
      // distinct row rather than crammed into the description column, so
      // the image/dropdown/pills all line up cleanly down the left side of
      // the card. An item that only ever has ONE install mode (nothing to
      // choose) keeps its plain-text label inline with the description
      // instead — there's no decision to make, so it doesn't need the same
      // visual prominence.
      const installChoiceDropdownHtml = s.offersInstallChoice
        ? `<select id="mq-spec-mode-${prefix}-${i}" class="mq-spec-mode-select" style="font-size:11px;padding:4px 6px;border:1.5px solid #d1d5db;border-radius:5px;width:100%;background:#fff;color:#111;font-weight:600" onchange="mqSpecModeChanged('${prefix}',${i})">
            <option value="" selected disabled>Choose one</option>
            <option value="supply">Supply only</option>
            <option value="install">Supplied &amp; Installed</option>
          </select>`
        : '';
      const installModeLabelHtml = (!s.offersInstallChoice && s.installMode !== 'na')
        ? `<div style="font-size:11px;color:#6b7280;margin-top:10px">${s.installMode === 'installed' ? 'Supplied & Installed' : 'Supply only'}</div>`
        : '';
      const installQtyRowHtml = installDiffers ? `
        <div id="mq-spec-installqty-${prefix}-${i}" style="display:none;margin-top:6px;padding-top:6px;border-top:1px dashed #e5e7eb">
          <div style="font-size:11px;color:#6b7280;margin-bottom:4px">${s.installQtyLabel || 'How many of these need to be installed?'}</div>
          <div class="mq-qty-ctrl">
            <button class="mq-qty-btn" onclick="mqAdjInstallQty('${prefix}',${i},-1)">−</button>
            <input type="text" inputmode="${s.installPerFt||s.installPerSqFt||s.installCustomUnit?'decimal':'numeric'}" pattern="${s.installPerFt||s.installPerSqFt||s.installCustomUnit?'[0-9]*\\.?[0-9]*':'[0-9]*'}" id="mq-installqty-${prefix}-${i}" value="0" style="width:36px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none" oninput="mqSetInstallQty('${prefix}',${i},this.value)" onclick="this.select()"/>
            <button class="mq-qty-btn" onclick="mqAdjInstallQty('${prefix}',${i},1)">+</button>
            ${s.installPerSqFt ? calcBtn(`mq-installqty-${prefix}-${i}`,'sqft',s.label) : (s.installPerFt ? calcBtn(`mq-installqty-${prefix}-${i}`,'linear',s.label) : '')}
          </div>
          <span style="font-size:11px;font-weight:600;color:#6b7280">${s.installPerSqFt ? 'square feet' : (s.installPerFt ? 'linear feet' : (s.installCustomUnit ? mqEscUnit(s.installCustomUnit) : 'quantity'))}</span>
        </div>` : '';
      return `
      <div class="mq-spec-item${!installChoiceDropdownHtml && !variantPickerHtml && !installQtyRowHtml ? ' mq-spec-compact' : ''}" id="${itemDomId}" data-rooms="${roomsAttr}" data-item-id="${s.id}">
        <div class="mq-spec-top">
          <div style="position:relative;flex-shrink:0" id="mq-spec-visual-${prefix}-${i}" data-group-key="${groupKey}">${mqSpecVisualHTML(s, groupKey, itemDomId)}</div>
          <div style="flex:1;min-width:0">
            <span class="mq-spec-name">${s.label}</span>
            ${s.description ? `<div style="font-size:11px;color:#6b7280;margin-top:2px;line-height:1.3">${s.description}</div>` : ''}
            ${installModeLabelHtml}
          </div>
        </div>
        ${installChoiceDropdownHtml ? `<div style="width:100%" id="mq-spec-modewrap-${prefix}-${i}">${installChoiceDropdownHtml}</div>` : ''}
        ${variantPickerHtml}
        <div class="mq-spec-bottom${installQtyRowHtml ? '' : ' mq-solo'}">
          <div class="mq-qty-ctrl">
            <button class="mq-qty-btn" onclick="mqAdjQty('${prefix}',${i},-1)">−</button>
            <input type="text" inputmode="${(s.perSqFt||s.perFt||s.customUnit)?'decimal':'numeric'}" pattern="${(s.perSqFt||s.perFt||s.customUnit)?'[0-9]*\\.?[0-9]*':'[0-9]*'}" id="mq-qty-${prefix}-${i}" value="0" style="width:36px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none" oninput="mqSetQty('${prefix}',${i},this.value)" onclick="this.select()"/>
            <button class="mq-qty-btn" onclick="mqAdjQty('${prefix}',${i},1)">+</button>
            ${s.perSqFt ? calcBtn(`mq-qty-${prefix}-${i}`,'sqft',s.label) : (s.perFt ? calcBtn(`mq-qty-${prefix}-${i}`,'linear',s.label) : (s.customUnit && mqUnitEntry(s.customUnit) ? calcBtn(`mq-qty-${prefix}-${i}`, mqUnitEntry(s.customUnit), s.label) : ''))}
          </div>
          <span style="font-size:11px;font-weight:600;color:#6b7280">${s.perSqFt ? 'square feet' : (s.perFt ? 'linear feet' : (s.customUnit ? mqEscUnit(s.customUnit) : 'quantity'))}</span>
          ${installQtyRowHtml}
        </div>
      </div>`;
    };

    // No shop has assigned any categories yet — keep the exact same flat
    // layout it's always had, nothing changes for anyone who hasn't
    // adopted this.
    const hasAnyCategory = specs.some(s => (s.category||'').trim());
    if (!hasAnyCategory) {
      const flatKey = `${prefix}-spec-flat`;
      const photoSpecs = specs.filter(s => s.photoUrl);
      window._mqLightboxGroups[flatKey] = photoSpecs.map(s => ({ src: s.photoUrl, label: s.label }));
      return mqHscrollWrap(flatKey, 'mq-spec-flat-items', specs.map((s,i)=>buildCard(s,i,flatKey,photoSpecs.indexOf(s))).join(''));
    }

    // Group by category, preserving first-seen order. Anything without a
    // category gets swept into a trailing "Other" group instead of showing
    // up unlabeled above the organized ones — every visible section always
    // has a heading once categories are in use at all.
    const groups = {};
    const order = [];
    specs.forEach((s,i) => {
      const cat = (s.category||'').trim() || '__other__';
      if (!groups[cat]) { groups[cat] = []; order.push(cat); }
      groups[cat].push(i);
    });
    if (groups['__other__']) {
      order.splice(order.indexOf('__other__'), 1);
      order.push('__other__');
    }
    // Cheapest-to-priciest within each group — same total-cost metric the
    // $/$$/$$$ badge already uses, so ordering and badge always agree with
    // each other rather than one being sorted and the other left however
    // Airtable happened to return the rows.
    const badgePriceOf = idx => { const s = specs[idx]; return s.badgePrice != null ? s.badgePrice : s.price; };
    Object.values(groups).forEach(idxs => idxs.sort((a,b) => badgePriceOf(a) - badgePriceOf(b)));

    return order.map((cat, gi) => {
      const label = cat === '__other__' ? 'Other' : cat;
      const catKey = `${prefix}-spec-cat-${gi}`;
      const catSpecs = groups[cat].map(i => specs[i]);
      const photoSpecs = catSpecs.filter(s => s.photoUrl);
      window._mqLightboxGroups[catKey] = photoSpecs.map(s => ({ src: s.photoUrl, label: s.label }));
      const cardsHtml = groups[cat].map(i => buildCard(specs[i], i, catKey, photoSpecs.indexOf(specs[i]))).join('');
      // data-cat carries the raw category key (not the display label) so
      // mqReorderSpecCategoryGroups can match this group against a shop's
      // saved per-project-type order regardless of how "Other" is worded —
      // it's the same __other__ sentinel used to build `groups` above.
      const catAttr = cat.replace(/"/g,'&quot;');
      return `<div class="mq-spec-category-group" data-cat="${catAttr}" style="margin:${gi===0?'0':'14px'} 0 0">
        <div class="mq-spec-category-heading">${label}</div>
        ${mqHscrollWrap(catKey, 'mq-spec-category-items', cardsHtml)}
      </div>`;
    }).join('');
  }

  // The exact same blue calculator icon as the real button, sized for
  // sitting inline within guide text. Used directly in the built-in
  // defaults below, and available as a [calc] token in shop-owner-written
  // guide text (see renderSafeGuideText) since plain text/emoji can never
  // reliably render in the right color — it depends entirely on the
  // reader's device/font, which is exactly the confusion this avoids.
  function mqCalcIconInlineHTML() {
    return `<span style="display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;vertical-align:-6px;margin:0 2px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="2" width="16" height="20" rx="2" stroke="#1d4ed8" stroke-width="1.8"/><rect x="6.5" y="4.5" width="11" height="4" rx="0.5" fill="#1d4ed8"/><rect x="6.5" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="10.7" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="14.9" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="6.5" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="10.7" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="14.9" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="6.5" y="19" width="11" height="2" rx="0.4" fill="#1d4ed8"/></svg></span>`;
  }

  // The generic measuring guide every project type falls back to until a
  // shop owner sets custom "how to measure" text for that specific project
  // type (see mqRefreshMeasureGuide). Kept as its own function so both the
  // initial HTML render and the per-project-type swap can reuse the exact
  // same markup.
  //
  // CORRECTION (2026-09-27): this used to hand-roll its own HTML per room
  // type (separate Upper/Base/Island/Corner-cabinet copy, with its own
  // corner-cabinets.jpg baked in) instead of reusing the same
  // DEFAULT_MEASURE_GUIDE_TEXT_* strings dashboard.js's "↺ Use default
  // guide" button (`mqFillDefaultGuide`) inserts. The two had drifted apart
  // — most visibly, Bathroom's dashboard-side default mentions "DO NOT
  // include tall cabinets" (a newer feature) while this function's old
  // Bathroom branch never did — so a shop that left the field blank saw
  // materially different (and in Bathroom's case, outdated) instructions
  // than a shop who clicked "Use default guide" once and saved. Jordan
  // caught this via a live customer-facing kitchen guide still showing
  // Island/Corner-cabinet copy long dropped from the dashboard-side
  // default. Fixed by making leaving the field blank render the exact
  // same DEFAULT_MEASURE_GUIDE_TEXT_* string dashboard.js would fill the
  // textarea with, through the same renderSafeGuideText token parser a
  // shop's own custom text already goes through — one source of wording,
  // never two copies to keep in sync by hand again.
  //
  // Countertop project types get their own measuring guide entirely --
  // shape-based surfaces, not linear-foot cabinet runs, so the cabinet
  // wording below doesn't apply to them at all.
  const DEFAULT_MEASURE_GUIDE_TEXT_COUNTERTOP = "**Use the shape options to input your countertop sizes.** You may need more than one shape to complete your project. To add additional countertop shapes, click add another surface at the bottom.\n\n[tip]If your countertop is an odd shape, try your best to break it up into individual rectangle shapes. Use the [calc] to convert feet/mm into inches.[/tip]";
  const DEFAULT_MEASURE_GUIDE_TEXT_KITCHEN = "[tip]**All cabinet measurements will get converted into linear feet with the [calc]calculator.** When you're ready, use the calculator to easily add in multiple sections and automatically convert inches/mm to feet.[/tip]";
  const DEFAULT_MEASURE_GUIDE_TEXT_GENERAL = "[tip]**All cabinet measurements will get converted into linear feet with the [calc]calculator.** When you're ready, use the calculator to easily add in multiple sections and automatically convert inches/mm to feet.[/tip]";
  const DEFAULT_MEASURE_GUIDE_TEXT_BATHROOM = "[tip]**All cabinet measurements will get converted into linear feet with the [calc]calculator.** When you're ready, use the calculator to easily add in multiple sections and automatically convert inches/mm to feet.[/tip]\n\n**Upper cabinets:** A section for every place where uppers will go.\n\n**Base cabinets:** Same idea — a section for every run of base cabinets.\n\n**Tall Cabinets:** DO NOT include any tall cabinets in your measurements. They will be added in the tall cabinets section.";
  const DEFAULT_MEASURE_GUIDE_TEXT_SQFT = "[tip]**Skip the math** — tap the [calc] next to the field and enter each section's width and length in whatever unit is easiest (feet, inches, or mm). We'll convert and total the square footage for you automatically, no matter how many sections you have.[/tip]\n\n**Measure in sections:** Break your cabinets into individual runs — it's much easier to get an accurate total this way than trying to measure everything at once.\n\n**Not sure?** Just use your best guess — this is a ballpark estimate!";
  function defaultMeasureGuideHTML(roomId = 'kitchen', forCountertops) {
    const text = forCountertops ? DEFAULT_MEASURE_GUIDE_TEXT_COUNTERTOP
      : roomId === 'kitchen' ? DEFAULT_MEASURE_GUIDE_TEXT_KITCHEN
      : roomId === 'bathroom' ? DEFAULT_MEASURE_GUIDE_TEXT_BATHROOM
      // Refacing/Repainting/Restaining are priced per square foot, not
      // linear feet — no corner-cabinet concept for them, so they get their
      // own guide instead of falling through to the general one below.
      : (roomId === 'refacing' || roomId === 'repainting' || roomId === 'restaining') ? DEFAULT_MEASURE_GUIDE_TEXT_SQFT
      : DEFAULT_MEASURE_GUIDE_TEXT_GENERAL;
    return `
      <div style="font-weight:600;margin-bottom:18px;color:#111">📏 Quick measuring guide</div>
      ${renderSafeGuideText(text)}`;
  }

  // Renders shop-owner-supplied guide text safely: escapes everything first
  // (so no stray HTML/script can ever run), THEN allows exactly four
  // whitelisted, harmless transforms — **bold**, line breaks, a [calc]
  // token that expands to the real blue calculator icon, and a
  // [corner-img] token that expands to the standard corner-cabinets
  // measuring photo — so a shop owner can match the look of the default
  // guide without any real markup ever reaching the page.
  function renderSafeGuideText(raw) {
    // Dec 2026: the calculator says Width × Length now; older saved copies of
    // our standard guide text said "width and height" — keep them matching.
    raw = String(raw == null ? '' : raw).split("section's width and height in whatever unit").join("section's width and length in whatever unit");
    const esc = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    let html = esc(raw || '');
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\n/g, '<br>');
    html = html.replace(/\[calc\]/g, mqCalcIconInlineHTML());
    html = html.replace(/\[corner-img\]/g, '<img src="https://raw.githubusercontent.com/aceswin/midasquote-widget/main/measure-guides/corner-cabinets.jpg" alt="How to measure corner cabinets" onclick="mqPhotoLightbox(\'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/measure-guides/corner-cabinets.jpg\',\'How to measure corner cabinets\')" onerror="this.style.display=\'none\'" style="width:100%;max-width:280px;height:auto;border-radius:6px;margin-top:8px;cursor:zoom-in;display:block"/>');
    // [tip]...[/tip] wraps a line in the same yellow callout box the
    // built-in default guide uses for its "don't feel like converting"
    // note — lets a shop owner get that same visual treatment on their own
    // custom text, anywhere they want it, not just baked into one fixed spot.
    html = html.replace(/\[tip\](.+?)\[\/tip\]/gs, '<div style="background:#fffbeb;border-radius:6px;padding:8px 10px;margin-top:8px;color:#92400e;font-size:12px">💡 $1</div>');
    return html;
  }

  // ============================================================
  // MEASUREMENT CONVERSION CALCULATOR
  // ============================================================
  // Lets a customer measure each section of a wall/run in inches or mm,
  // add as many sections as they need, and have the total automatically
  // converted and dropped into whichever linear-ft or sq-ft field they
  // opened the calculator from.
  let _mqCalcMode = 'linear'; // 'linear' or 'sqft'
  let _mqCalcTargetId = null;
  let _mqCalcUnit = 'in'; // 'ft', 'in', or 'mm'
  let _mqCalcSections = []; // linear: [{val}]  ·  sqft: [{w,h}]
  let _mqCalcFieldLabel = ''; // shown in the modal so it's clear which field this fills in
  // Remembers the sections entered for each field (keyed by targetId), so
  // closing the calculator and reopening it later — even without ever
  // clicking "Use this total" — picks back up where it left off instead of
  // starting blank. Only restored if the field's current value still
  // matches what those sections would add up to; if it's changed since
  // (typed over directly, adjusted with the +/- steppers, etc.) the old
  // breakdown no longer reflects reality, so it starts fresh instead.
  let _mqCalcSavedSections = {};

  // The calculator's boxes accept fractions as well as decimals, e.g.
  // "36 3/4", "36-3/4", "3/8", "½", "36¾" or plain "36.75". Anything it
  // can't read counts as 0, same as an empty box always did.
  const MQ_CALC_UNICODE_FRACS = { '½': ' 1/2', '¼': ' 1/4', '¾': ' 3/4', '⅛': ' 1/8', '⅜': ' 3/8', '⅝': ' 5/8', '⅞': ' 7/8', '⅓': ' 1/3', '⅔': ' 2/3', '⅙': ' 1/6', '⅚': ' 5/6', '⅕': ' 1/5', '⅖': ' 2/5', '⅗': ' 3/5', '⅘': ' 4/5' };
  function mqCalcParse(val) {
    let t = String(val == null ? '' : val).toLowerCase();
    t = t.replace(/[½¼¾⅛⅜⅝⅞⅓⅔⅙⅚⅕⅖⅗⅘]/g, c => MQ_CALC_UNICODE_FRACS[c]);
    t = t.replace(/[″”"]/g, '').replace(/(inches|inch|in)\b/g, '');
    t = t.replace(/(\d)\s*-\s*(\d+\s*\/)/, '$1 $2');           // 36-3/4 -> 36 3/4
    t = t.replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
    let m = /^(\d*\.?\d+) (\d+)\/(\d+)$/.exec(t);               // mixed number
    if (m) return +m[3] ? (+m[1]) + (+m[2]) / (+m[3]) : 0;
    m = /^(\d+)\/(\d+)$/.exec(t);                               // plain fraction
    if (m) return +m[2] ? (+m[1]) / (+m[2]) : 0;
    const n = parseFloat(t);
    return isNaN(n) ? 0 : n;
  }

  function mqCalcToFeet(val, unit) {
    const n = mqCalcParse(val);
    if (unit === 'ft') return n;
    return unit === 'mm' ? n / 304.8 : n / 12;
  }

  // Same idea as mqCalcToFeet, but for fields that store inches instead of
  // feet (e.g. tall cabinet width, a single surface's width/depth) — lets
  // those fields reuse the exact same ft/in/mm calculator, just landing the
  // total in inches instead of feet.
  function mqCalcToInches(val, unit) {
    const n = mqCalcParse(val);
    if (unit === 'in') return n;
    return unit === 'mm' ? n / 25.4 : n * 12;
  }

  // Dec 6: the pieces (width × height) behind a sq ft box — only while the
  // box still holds the calculator's total (a typed-over number has no sizes).
  window.mqCalcPieces = function(targetId) {
    let saved = _mqCalcSavedSections[targetId];
    if (!saved) { const h = document.getElementById(targetId + '-sec'); try { saved = h && h.value ? JSON.parse(h.value) : null; } catch(e) { saved = null; } if (saved) _mqCalcSavedSections[targetId] = saved; }
    const el = document.getElementById(targetId);
    const cur = parseFloat(el && el.value) || 0;
    if (!saved || saved.mode !== 'sqft' || !Array.isArray(saved.sections)) return { typed: cur, pieces: [] };
    const tot = mqCalcComputeTotalFor(saved.sections, 'sqft', saved.unit);
    if (!(cur > 0) || (Math.abs(Math.round(tot * 100) / 100 - cur) >= 0.011 && Math.abs(Math.round(tot * 10) / 10 - cur) >= 0.011)) return { typed: cur, pieces: [] };
    return { typed: cur, unit: saved.unit, pieces: saved.sections.map((sc, i) => ({ i, w: String(sc.w).trim(), h: String(sc.h).trim(), wf: mqCalcToFeet(sc.w, saved.unit), hf: mqCalcToFeet(sc.h, saved.unit), q: mqCalcQty(sc) })).filter(x => x.wf > 0 && x.hf > 0) };
  };
  // Dec 18 (Jordan): "if I have 5 items that are 30 x 14, add it once".
  // Each section can say how many of that size there are (blank = 1).
  function mqCalcQty(s) {
    const n = parseInt(String(s && s.q != null ? s.q : '').replace(/[^\d]/g, ''), 10);
    return n > 0 ? Math.min(n, 999) : 1;
  }
  function mqCalcComputeTotalFor(sections, mode, unit) {
    if (mode === 'linear' || mode === 'inches') {
      const totalUnits = sections.reduce((sum, s) => sum + mqCalcParse(s.val) * (mode === 'inches' ? 1 : mqCalcQty(s)), 0);
      return mode === 'inches' ? mqCalcToInches(totalUnits, unit) : mqCalcToFeet(totalUnits, unit);
    }
    return sections.reduce((sum, s) => sum + mqCalcToFeet(s.w, unit) * mqCalcToFeet(s.h, unit) * mqCalcQty(s), 0);
  }

  function mqEnsureCalcModal() {
    let modal = document.getElementById('mq-measure-calc');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'mq-measure-calc';
    // z-index must beat #mq-sticky-bar (z-index:999999, position:fixed) —
    // same fix as the proposal modals in widgetpro.js — or the sticky bar
    // renders on top of and covers the bottom of this modal.
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:1000010;display:none;align-items:center;justify-content:center;padding:1rem;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';
    modal.innerHTML = `<div id="mq-calc-card" style="background:#fff;border-radius:16px;max-width:420px;width:100%;max-height:85vh;overflow-y:auto;padding:1.5rem;box-shadow:0 24px 60px rgba(0,0,0,0.25)"></div>`;
    // Click the dark backdrop (not the card itself) to close, same pattern
    // used by the showroom popup elsewhere in this file.
    modal.addEventListener('click', (e) => { if (e.target === modal) mqCloseMeasureCalc(); });
    document.body.appendChild(modal);
    return modal;
  }

  window.mqOpenMeasureCalc = function(targetId, mode, fieldLabel) {
    // If this is a specialty item's quantity field, and that item needs a
    // supply/install choice that hasn't been made yet, don't open the
    // calculator at all — shake the dropdown instead, same as trying to
    // type a number directly. Otherwise someone could spend a minute
    // entering all their measurements only to find out afterward they
    // still needed to make a choice first.
    const specMatch = targetId.match(/^mq-qty-([a-z]+)-(\d+)$/);
    if (specMatch && window.mqSpecModeChosen && !window.mqSpecModeChosen(specMatch[1], parseInt(specMatch[2], 10))) {
      return;
    }
    _mqCalcMode = mode;
    _mqCalcTargetId = targetId;
    _mqCalcFieldLabel = fieldLabel || '';
    const saved = _mqCalcSavedSections[targetId];
    const targetEl = document.getElementById(targetId);
    let restored = false;
    if (saved && saved.mode === mode && targetEl) {
      const savedTotal = mqCalcComputeTotalFor(saved.sections, saved.mode, saved.unit);
      const roundedSavedTotal = targetId.startsWith('mq-qty-') ? Math.round(savedTotal*10)/10 : Math.round(savedTotal*100)/100;
      const currentVal = parseFloat(targetEl.value) || 0;
      if (Math.abs(roundedSavedTotal - currentVal) < 0.01) {
        _mqCalcSections = saved.sections.map(s => ({ ...s })); // copy, not the same reference
        _mqCalcUnit = saved.unit;
        restored = true;
      }
    }
    if (!restored) {
      _mqCalcSections = (mode === 'linear' || mode === 'inches') ? [{ val: '' }] : [{ w: '', h: '' }];
    }
    mqEnsureCalcModal().style.display = 'flex';
    mqRenderCalc();
    // No need to collapse the sticky bar's breakdown here — the modal's
    // z-index (see mqEnsureCalcModal) already puts it above #mq-sticky-bar,
    // so it just renders on top regardless of the breakdown's state.
  };

  window.mqCloseMeasureCalc = function() {
    if (_mqCalcTargetId) {
      _mqCalcSavedSections[_mqCalcTargetId] = { mode: _mqCalcMode, unit: _mqCalcUnit, sections: _mqCalcSections.map(s => ({ ...s })) };
      const hs = document.getElementById(_mqCalcTargetId + '-sec');
      if (hs) try { hs.value = JSON.stringify(_mqCalcSavedSections[_mqCalcTargetId]); } catch(e) {}
      if (window.mqEdgeRecheckAll) setTimeout(() => window.mqEdgeRecheckAll(), 0);
    }
    const modal = document.getElementById('mq-measure-calc');
    if (modal) modal.style.display = 'none';
  };

  window.mqCalcSetUnit = function(unit) {
    _mqCalcUnit = unit;
    mqRenderCalc();
  };

  window.mqCalcAddSection = function() {
    _mqCalcSections.push((_mqCalcMode === 'linear' || _mqCalcMode === 'inches') ? { val: '' } : { w: '', h: '' });
    mqRenderCalc();
  };

  window.mqCalcRemoveSection = function(idx) {
    if (_mqCalcSections.length <= 1) return; // always keep at least one row
    _mqCalcSections.splice(idx, 1);
    mqRenderCalc();
  };

  window.mqCalcUpdateSection = function(idx, field, val) {
    _mqCalcSections[idx][field] = val;
    mqRenderCalcTotal();
  };
  window.mqCalcStepQty = function(idx, d) {
    const s = _mqCalcSections[idx]; if (!s) return;
    s.q = String(Math.max(1, Math.min(999, mqCalcQty(s) + d)));
    const inp = document.getElementById('mq-calc-q-' + idx); if (inp) inp.value = s.q;
    mqRenderCalcTotal();
  };
  function mqCalcQtyRowHTML(idx) {
    if (_mqCalcMode !== 'linear' && _mqCalcMode !== 'sqft') return '';
    const s = _mqCalcSections[idx] || {};
    const b = 'width:30px;height:30px;border-radius:6px;border:1px solid #d1d5db;background:#fff;color:#111;font-size:16px;font-weight:700;line-height:1;cursor:pointer;font-family:inherit;padding:0;flex-shrink:0';
    return `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:-2px 0 12px 72px;font-size:12.5px;color:#4b5563">
        <span>How many?</span>
        <button type="button" onclick="mqCalcStepQty(${idx},-1)" aria-label="One less" style="${b}">−</button>
        <input id="mq-calc-q-${idx}" type="text" inputmode="numeric" autocomplete="off" value="${mqCalcEsc(s.q == null || s.q === '' ? '1' : s.q)}" oninput="mqCalcUpdateSection(${idx},'q',this.value)" onblur="if(!(parseInt(this.value,10)>0)){this.value='1';mqCalcUpdateSection(${idx},'q','1')}" aria-label="How many this size" style="width:44px;font-size:16px;padding:4px 6px;border:1px solid #d1d5db;border-radius:6px;text-align:center;font-family:inherit;box-sizing:border-box">
        <button type="button" onclick="mqCalcStepQty(${idx},1)" aria-label="One more" style="${b}">+</button>
        <span id="mq-calc-sub-${idx}" style="font-weight:600;color:#166534"></span>
      </div>`;
  }

  function mqCalcComputeTotal() {
    return mqCalcComputeTotalFor(_mqCalcSections, _mqCalcMode, _mqCalcUnit);
  }

  function mqRenderCalcTotal() {
    const totalEl = document.getElementById('mq-calc-total');
    if (!totalEl) return;
    const total = mqCalcComputeTotal();
    totalEl.textContent = _mqCalcMode === 'linear' ? `${total.toFixed(2)} linear ft` : _mqCalcMode === 'inches' ? `${total.toFixed(2)} in` : `${total.toFixed(2)} sq ft`;
    // "× 5 = 14.58 sq ft" next to a section that has more than one.
    _mqCalcSections.forEach((s, i) => {
      const el = document.getElementById('mq-calc-sub-' + i); if (!el) return;
      const q = mqCalcQty(s);
      const one = mqCalcComputeTotalFor([{ val: s.val, w: s.w, h: s.h, q: 1 }], _mqCalcMode, _mqCalcUnit);
      el.textContent = q > 1 && one > 0 ? `= ${(one * q).toFixed(2)} ${_mqCalcMode === 'linear' ? 'linear ft' : 'sq ft'}` : '';
    });
  }

  // How-to-measure photos inside the calculator (Base / Upper / Island linear
  // feet only): the same pictures the Measuring step shows for the chosen
  // project type, as a small strip you can tap to zoom (shared lightbox).
  function mqCalcGuideInfo() {
    const m = /^mq-([a-z]+)-(bft|uft|islandft)$/.exec(_mqCalcTargetId || '');
    if (!m || _mqCalcMode !== 'linear') return null;
    const info = window._mqMeasurePhotos && window._mqMeasurePhotos[m[1]];
    if (!info || !info.photos || !info.photos.length) return null;
    return info;
  }
  function mqCalcGuideHTML() {
    const info = mqCalcGuideInfo();
    if (!info) return '';
    const esc = u => String(u).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const one = info.photos.length === 1;
    const imgs = info.photos.map((u, i) => `<img src="${esc(u)}" alt="Measuring guide photo ${i + 1}" loading="lazy" onclick="mqCalcOpenGuide(${i})" onerror="this.style.display='none'" style="height:${one ? 120 : 92}px;width:${one ? '100%' : 'auto'};max-width:${one ? '100%' : 'none'};object-fit:${one ? 'contain' : 'cover'};flex:0 0 auto;border-radius:8px;border:1px solid #e5e7eb;background:#f9fafb;cursor:zoom-in"/>`).join('');
    return `<div style="margin-bottom:14px">
        <div style="font-size:12px;font-weight:700;color:#2563eb;margin-bottom:6px">📸 How to measure — tap to zoom</div>
        <div style="display:flex;gap:8px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px">${imgs}</div>
      </div>`;
  }
  window.mqCalcOpenGuide = function(i) {
    const info = mqCalcGuideInfo();
    if (!info || !window.mqPhotoLightbox) return;
    const list = info.photos.map((src, k) => ({ src, label: info.roomName ? `${info.roomName} — measuring guide (${k + 1}/${info.photos.length})` : `Measuring guide (${k + 1}/${info.photos.length})` }));
    window.mqPhotoLightbox(list[i].src, list[i].label, list, i);
  };

  // Inches get the full keyboard (the number pad has no "/"); feet and mm
  // keep the number pad since fractions are rarely typed there.
  function mqCalcInputAttrs() {
    return `inputmode="${_mqCalcUnit === 'in' ? 'text' : 'decimal'}" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false"`;
  }
  function mqCalcEsc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function mqRenderCalc() {
    const card = document.getElementById('mq-calc-card');
    if (!card) return;
    const unitLabel = _mqCalcUnit === 'mm' ? 'mm' : (_mqCalcUnit === 'ft' ? 'feet' : 'inches');
    const rows = _mqCalcSections.map((s, idx) => (_mqCalcMode === 'linear' || _mqCalcMode === 'inches') ? `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
        ${_mqCalcMode === 'linear' ? `<span style="font-size:13px;color:#4b5563;width:64px;flex-shrink:0">Section ${idx + 1}</span>` : ''}
        <input type="text" ${mqCalcInputAttrs()} value="${mqCalcEsc(s.val)}" placeholder="0" oninput="mqCalcUpdateSection(${idx},'val',this.value)" style="flex:1;font-size:16px;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-family:inherit"/>
        <span style="font-size:13px;color:#4b5563;width:44px">${unitLabel}</span>
        ${_mqCalcMode === 'linear' && _mqCalcSections.length > 1 ? `<button type="button" onclick="mqCalcRemoveSection(${idx})" style="background:none;border:none;color:#dc2626;font-size:16px;cursor:pointer;padding:0 4px">✕</button>` : (_mqCalcMode === 'linear' ? '<span style="width:20px;flex-shrink:0"></span>' : '')}
      </div>` : `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
        <span style="font-size:13px;color:#4b5563;width:64px;flex-shrink:0">Section ${idx + 1}</span>
        <input type="text" ${mqCalcInputAttrs()} value="${mqCalcEsc(s.w)}" placeholder="Width" oninput="mqCalcUpdateSection(${idx},'w',this.value)" style="flex:1;min-width:0;font-size:16px;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-family:inherit"/>
        <span style="font-size:12px;color:#6b7280;flex-shrink:0">×</span>
        <input type="text" ${mqCalcInputAttrs()} value="${mqCalcEsc(s.h)}" placeholder="Length" oninput="mqCalcUpdateSection(${idx},'h',this.value)" style="flex:1;min-width:0;font-size:16px;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-family:inherit"/>
        <span style="font-size:13px;color:#4b5563;width:44px">${unitLabel}</span>
        ${_mqCalcSections.length > 1 ? `<button type="button" onclick="mqCalcRemoveSection(${idx})" style="background:none;border:none;color:#dc2626;font-size:16px;cursor:pointer;padding:0 4px">✕</button>` : '<span style="width:20px;flex-shrink:0"></span>'}
      </div>`
    ).map((h, idx) => h + mqCalcQtyRowHTML(idx)).join('');

    card.innerHTML = `
      <div style="font-size:16px;font-weight:700;color:#111;margin-bottom:4px">${_mqCalcMode === 'sqft' ? '📐 Square footage calculator' : '📏 Measurement calculator'}${_mqCalcFieldLabel ? ` <span style="font-weight:600;color:#2563eb">(${_mqCalcFieldLabel})</span>` : ''}</div>
      <div style="font-size:13px;color:#4b5563;margin-bottom:14px">${_mqCalcMode === 'linear' ? "Measure each section, and we'll add them all up and convert to feet for you." : _mqCalcMode === 'inches' ? "Enter the measurement in whatever unit is easiest, and we'll convert it to inches for you." : "Measure the width and length of each section, and we'll convert and total the square footage for you."}</div>
      ${mqCalcGuideHTML()}
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button type="button" onclick="mqCalcSetUnit('ft')" style="flex:1;padding:8px;border-radius:6px;border:1.5px solid ${_mqCalcUnit === 'ft' ? '#1a1a1a' : '#d1d5db'};background:${_mqCalcUnit === 'ft' ? '#1a1a1a' : '#fff'};color:${_mqCalcUnit === 'ft' ? '#fff' : '#374151'};font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Feet</button>
        <button type="button" onclick="mqCalcSetUnit('in')" style="flex:1;padding:8px;border-radius:6px;border:1.5px solid ${_mqCalcUnit === 'in' ? '#1a1a1a' : '#d1d5db'};background:${_mqCalcUnit === 'in' ? '#1a1a1a' : '#fff'};color:${_mqCalcUnit === 'in' ? '#fff' : '#374151'};font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Inches</button>
        <button type="button" onclick="mqCalcSetUnit('mm')" style="flex:1;padding:8px;border-radius:6px;border:1.5px solid ${_mqCalcUnit === 'mm' ? '#1a1a1a' : '#d1d5db'};background:${_mqCalcUnit === 'mm' ? '#1a1a1a' : '#fff'};color:${_mqCalcUnit === 'mm' ? '#fff' : '#374151'};font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Millimeters</button>
      </div>
      ${_mqCalcUnit === 'in' ? `<div style="font-size:12px;color:#6b7280;margin:-6px 0 10px">Fractions are fine — e.g. 36 3/4 or 3/8</div>` : ''}
      <div id="mq-calc-rows">${rows}</div>
      ${_mqCalcMode !== 'inches' ? `<button type="button" onclick="mqCalcAddSection()" style="width:100%;padding:8px;border-radius:6px;border:1.5px dashed #93c5fd;background:#eff6ff;color:#1e40af;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;margin-bottom:14px">+ Add another section</button>` : ''}
      <div style="background:#f0fdf4;border-radius:8px;padding:10px 12px;margin-bottom:14px;text-align:center">
        <div style="font-size:12px;color:#4b5563;margin-bottom:2px">Total</div>
        <div id="mq-calc-total" style="font-size:18px;font-weight:700;color:#166534"></div>
      </div>
      <div style="display:flex;gap:8px">
        <button type="button" onclick="mqCloseMeasureCalc()" style="flex:1;padding:10px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#374151;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Cancel</button>
        <button type="button" onclick="mqCalcApply()" style="flex:1;padding:10px;border-radius:8px;border:none;background:#1a1a1a;color:#fff;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Use this total</button>
      </div>`;
    mqRenderCalcTotal();
  }

  window.mqCalcApply = function() {
    const rawTotal = mqCalcComputeTotal();
    // Specialty item qty fields (per linear/sq ft), and inches-mode fields
    // (tall cabinet width, a surface's width/depth — cabinetry is normally
    // measured to the nearest fraction of an inch, not two decimals), keep
    // one decimal place; everything else (uft/bft/trim) supports full
    // decimals.
    const total = (_mqCalcTargetId && _mqCalcTargetId.startsWith('mq-qty-')) || _mqCalcMode === 'inches'
      ? (_mqCalcMode === 'inches' ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal * 10) / 10)
      : Math.round(rawTotal * 100) / 100;
    const targetEl = document.getElementById(_mqCalcTargetId);
    if (targetEl) {
      targetEl.value = total;
      // Fire both events — some target fields listen for 'input' (live
      // recalculation as you type), others for 'change'. Covers either.
      targetEl.dispatchEvent(new Event('input', { bubbles: true }));
      targetEl.dispatchEvent(new Event('change', { bubbles: true }));
      if (targetEl.classList.contains('mq-linft-input') && window.mqAutoSizeLinFtInput) window.mqAutoSizeLinFtInput(targetEl);
    }
    mqCloseMeasureCalc();
    // On mobile, this modal's own text inputs bring up the on-screen
    // keyboard — closing it dismisses that keyboard, which shrinks the
    // viewport back to full height and can make the browser shift the
    // scroll position on its own, often enough that the field someone was
    // just filling in ends up scrolled out of view. Nudge it back into a
    // visible spot once that settles, rather than leaving it wherever the
    // browser's own adjustment happened to land.
    if (targetEl) {
      setTimeout(() => {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 300);
    }
  };

  // Small button that opens the calculator above, for placement right next
  // to whichever field it should fill in.
  // Reusable header row for a collapsible section — title on the left,
  // "Open"/"Close" + arrow on the right. `key` must be unique per section
  // (used to build the mq-${key}-body / -arrow / -label ids mqToggleCollapse
  // and mqRenumberSteps both key off of).
  function collapsibleHeader(key, title, startOpen, titleId) {
    // stopPropagation so this doesn't also trigger the surrounding section's
    // own "click anywhere to open" handler (mqOpenIfClosed) — this header's
    // click already fully manages toggling both directions by itself. Since
    // that also blocks the step-focus "jump to this section" listener from
    // ever seeing the click, it's called explicitly here too, so clicking
    // the header clears the grey/upcoming state exactly like clicking
    // anywhere else in the section already does.
    // titleId is optional — a couple of sections (countertop "surfaces"
    // titles) have their text rewritten elsewhere by id (mqAddSurface's
    // scroll target, mqTogUseCab's label swap), so this lets the generic
    // header still carry that exact id instead of forcing every caller to
    // hand-roll its own <p class="mq-sec-title"> markup.
    return `<div class="mq-sec-header-row" onclick="event.stopPropagation();mqToggleCollapse('${key}');mqJumpToSectionIfNeeded(event.currentTarget.closest('.mq-sec'))">
      <p class="mq-sec-title"${titleId ? ` id="${titleId}"` : ''}>${title}</p>
      <span style="display:flex;align-items:center;gap:4px;flex-shrink:0">
        <span id="mq-${key}-label" style="font-size:12px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:0.04em">${startOpen ? 'Close' : 'Open'}</span>
        <span class="mq-collapse-arrow${startOpen ? ' open' : ''}" id="mq-${key}-arrow">▶</span>
      </span>
    </div>`;
  }

  (function () { // the blue calculator icon, for text that mentions the calculator
    if (document.getElementById('mq-calc-ico-css')) return;
    const st = document.createElement('style'); st.id = 'mq-calc-ico-css';
    st.textContent = '.mq-calc-ico{display:inline-block;width:1.05em;height:1.05em;vertical-align:-0.17em;background:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%3E%3Crect%20x%3D%224%22%20y%3D%222%22%20width%3D%2216%22%20height%3D%2220%22%20rx%3D%222%22%20stroke%3D%22%231d4ed8%22%20stroke-width%3D%221.8%22%2F%3E%3Crect%20x%3D%226.5%22%20y%3D%224.5%22%20width%3D%2211%22%20height%3D%224%22%20rx%3D%220.5%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%226.5%22%20y%3D%2211%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%2210.7%22%20y%3D%2211%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%2214.9%22%20y%3D%2211%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%226.5%22%20y%3D%2215%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%2210.7%22%20y%3D%2215%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%2214.9%22%20y%3D%2215%22%20width%3D%222.6%22%20height%3D%222.4%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3Crect%20x%3D%226.5%22%20y%3D%2219%22%20width%3D%2211%22%20height%3D%222%22%20rx%3D%220.4%22%20fill%3D%22%231d4ed8%22%2F%3E%3C%2Fsvg%3E") no-repeat center/contain}';
    (document.head || document.documentElement).appendChild(st);
  })();
  function calcBtn(targetId, mode, fieldLabel) {
    return mqCalcBtnRaw(targetId, mode, fieldLabel) + (mode === 'sqft' && /^mq-/.test(targetId) ? `<input type="hidden" id="${targetId}-sec" value=""/>` : '');
  }
  function mqCalcBtnRaw(targetId, mode, fieldLabel) {
    const icon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="4" y="2" width="16" height="20" rx="2" stroke="#1d4ed8" stroke-width="1.8"/>
      <rect x="6.5" y="4.5" width="11" height="4" rx="0.5" fill="#1d4ed8"/>
      <rect x="6.5" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="10.7" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="14.9" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="6.5" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="10.7" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="14.9" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/>
      <rect x="6.5" y="19" width="11" height="2" rx="0.4" fill="#1d4ed8"/>
    </svg>`;
    const safeLabel = (fieldLabel||'').replace(/'/g,"\\'");
    return `<button type="button" onclick="mqOpenMeasureCalc('${targetId}','${mode}','${safeLabel}')" title="Measurement calculator — add sections and convert mm, inches or feet" aria-label="Open the measurement calculator" style="background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;height:32px;cursor:pointer;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;gap:2px;margin-left:6px;padding:0 7px 0 6px;font-family:inherit">${icon}${mode === 'sqft' ? '<span style="color:#1d4ed8;font-size:13px;font-weight:700;line-height:1;margin-left:3px;white-space:nowrap">Enter sizes</span>' : '<span aria-hidden="true" style="color:#1d4ed8;font-size:17px;font-weight:800;line-height:1;margin-top:-1px">+</span>'}</button>`;
  }

  function cabinetForm(prefix, specs, data) {
    const { shop, li, hasDynamic, shopPhotos, shopFeatured, roomTypes } = data;
    // Which island panel options exist at all is per shop AND per door
    // style (see calcCabinet's island pricing comment) — the static markup
    // below always renders just the "Standard finished ends" option as a
    // safe default; whether "Decorative finished ends" is available, AND
    // whether "Standard finished ends" itself stays available, is decided
    // live in mqRefreshIslandPanelOption (wireWidget), which looks up which
    // island panel style (if any) the customer's currently-selected base
    // door is tagged to (`Island panel style`, set on the Pricing tab) and
    // checks whether THAT style offers decorative panels, flat panels, or
    // both. A style can be decorative-only now (Jordan 2026-10-03: "some
    // shops may be so fancy that they dont offer flat"), which is the one
    // case where "Standard finished ends" gets removed rather than just
    // "Decorative finished ends" staying absent. That function runs once
    // at initial setup and again on every base-door change, so it has to be
    // the sole place this gate is evaluated — doing it here too (statically,
    // at render time) would only reflect whichever door happened to be
    // selected first.
    const mOpts = makeOpts(li.materials, '<option value="melamine">Melamine</option><option value="plywood">Plywood</option>');
    const dOpts = `<option value="none">No doors</option>` + makeOpts(li.doorStyles, '<option value="slab">Slab</option><option value="shaker">Shaker</option>');
    const hingeOpts = makeOpts(li.hinges, '<option value="softclose">Soft-close</option><option value="regular">Regular</option>');
    const hasDrawers = li.drawers.length > 0;
    const hasHinges  = li.hinges.length > 0;
    const hasTrim    = (li.trimItems || []).length > 0;
    const hasCrown    = (li.trimItems || []).some(t => (t['Trim type']||'crown') === 'crown');
    const hasValance  = (li.trimItems || []).some(t => t['Trim type'] === 'valance');
    // Safety net: the pricing wizard auto-adds 4 default install line items
    // at $0 the first time a shop touches item setup, and tells them to
    // delete whichever they don't offer ("Supply-only shop? Delete all.").
    // If a shop skips that step, those $0 stubs would otherwise still count
    // as "has install" below — so require at least one to actually be priced.
    const hasInstall = MQ_BOFF.has('install') ? (mqCcCatsFor(prefix).some(c => (c.items || []).some(i => i.inst)) || (specs || []).some(s => s.offersInstallChoice)) : (!hasDynamic || li.installItems.some(i => (i['Rate']||0) > 0));
    const drawerConfigNames = [...new Set(li.drawers.map(d => d['Name'].replace(/\s*—\s*(some|mostly) drawers\s*$/i, '').trim()))];
    const drawerConfigOpts = drawerConfigNames.map((n,i) => `<option value="${i}">${n}</option>`).join('');
    const drawerConfigItems = sortBadgeAndGroupItems(drawerConfigNames.map((n,i)=>{
      const someRec = li.drawers.find(d => d['Name'].replace(/\s*—\s*(some|mostly) drawers\s*$/i,'').trim()===n && /some drawers/i.test(d['Name']));
      return {
        value:`${i}`, label:n, photoUrl:(shopPhotos||{})[photoKeyFor('drawer', n)]||'', featured:(shopFeatured||{})[photoKeyFor('drawer', n)]||false, icon:'🗄️',
        // Badge/sort by the "Some drawers" rate as the representative price for this config
        price: someRec?.['Rate'] || 0,
        visibleRooms: li.drawers.find(d => d['Name'].replace(/\s*—\s*(some|mostly) drawers\s*$/i,'').trim()===n)?.visibleRooms || [],
        groupName: (someRec?.['Group name']||'').trim(), groupOrder: someRec?.['Group sort order']||0, groupDesc: someRec?.['Group description']||'',
      };
    }));
    // Fixed order (none, some, mostly) rather than price-sorted — these are
    // tiers, not priced products, so no badge/sort helper here. "No
    // drawers" gets an icon-only chip (no photo needed to explain it);
    // Some/Mostly reuse the same reference photos the old dropdown's
    // image callouts used to show below it.
    const drawerTierItems = [
      {value:'none', label:'No drawers', icon:'🚫'},
      {value:'some', label:'Some drawers', icon:'🗄️', photoUrl:'https://widget.midasquote.com/drawer-guide/some-drawers.jpg'},
      {value:'mostly', label:'Mostly drawers', icon:'🗄️', photoUrl:'https://widget.midasquote.com/drawer-guide/mostly-drawers.jpg'},
    ];

    // Same value indexing as mOpts/dOpts/hingeOpts above (dyn_0, dyn_1... when
    // the shop has real pricing data, or the legacy fallback values when not)
    // so picking a chip always sets a value the existing calc logic already understands.
    // Sorted cheapest-first with $/$$/$$$ badges so customers can tell at a
    // glance which options cost more — "None" (where it exists) always stays
    // pinned first with no badge, since it's not really a "priced" choice.
    const mItems = li.materials.length > 0
      ? sortBadgeAndGroupItems(li.materials.map((m,i)=>{
          // li.materials only carries whichever row (uppers or bases) won
          // the earlier dedup pass — it never actually has a rateB/rateU
          // property of its own. Look up the real "bases" rate the same
          // way the price calculator does, so sorting reflects an actual
          // price instead of silently defaulting every material to 0
          // (which made them all tie and just show in whatever order
          // Airtable happened to store the rows in).
          const baseName = m._baseName || m['Name'].replace(/\s*—\s*(uppers|bases).*$/i,'').trim();
          const bItem = li.rawMaterials.find(r => r['Name'].replace(/\s*—\s*(uppers|bases).*$/i,'').trim() === baseName && r['Unit']?.includes('bases'));
          const priceRate = bItem ? (bItem['Rate']||0) : (m['Rate']||0);
          return {value:`dyn_${i}`, label:baseName, photoUrl:m.photoUrl, featured:m.featured||false, icon:'🪵', price:priceRate, visibleRooms:m.visibleRooms||[], groupName:(m['Group name']||'').trim(), groupOrder:m['Group sort order']||0, groupDesc:m['Group description']||''};
        }))
      : [{value:'melamine',label:'Melamine',icon:'🪵'},{value:'plywood',label:'Plywood',icon:'🪵'}];
    const dItems = sortBadgeAndGroupItems([{value:'none',label:'No doors',icon:'🚫'}].concat(
      li.doorStyles.length > 0
        ? li.doorStyles.map((d,i)=>({value:`dyn_${i}`, label:d['Name'], photoUrl:d.photoUrl, featured:d.featured||false, icon:'🚪', price:d['Rate']||0, visibleRooms:d.visibleRooms||[], groupName:(d['Group name']||'').trim(), groupOrder:d['Group sort order']||0, groupDesc:d['Group description']||''}))
        : [{value:'slab',label:'Slab',icon:'🚪'},{value:'shaker',label:'Shaker',icon:'🚪'}]
    ));
    const hingeItems = li.hinges.length > 0
      ? sortAndBadgeItems(li.hinges.map((h,i)=>({value:`dyn_${i}`, label:h['Name'], photoUrl:h.photoUrl, featured:h.featured||false, icon:'🔧', price:h['Rate']||0, visibleRooms:h.visibleRooms||[]})))
      : [{value:'softclose',label:'Soft-close',icon:'🔧'},{value:'regular',label:'Regular',icon:'🔧'}];
    const crownItems = sortBadgeAndGroupItems([{value:'none',label:'None',icon:'🚫'}].concat(
      Object.entries(TRIM).filter(([k,t])=>t.type==='crown').map(([k,t])=>({value:k, label:t.label, photoUrl:t.photoUrl, featured:t.featured||false, icon:'👑', price:(t.ps||0)+(t.pi||0), visibleRooms:t.visibleRooms||[], groupName:t.groupName||'', groupOrder:t.groupOrder||0, groupDesc:t.groupDesc||'', linkedDoors:t.linkedDoors||[]}))
    ));
    const valanceItems = sortBadgeAndGroupItems([{value:'none',label:'None',icon:'🚫'}].concat(
      Object.entries(TRIM).filter(([k,t])=>t.type==='valance').map(([k,t])=>({value:k, label:t.label, photoUrl:t.photoUrl, featured:t.featured||false, icon:'📏', price:(t.ps||0)+(t.pi||0), visibleRooms:t.visibleRooms||[], groupName:t.groupName||'', groupOrder:t.groupOrder||0, groupDesc:t.groupDesc||'', linkedDoors:t.linkedDoors||[]}))
    ));

    return `
      <div class="mq-sec">
        <p class="mq-sec-title">Project basics</p>
        <div class="mq-focal-box">
          <label class="mq-focal-box-label" style="display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;margin-bottom:8px">
            <span class="mq-step-badge" style="width:26px;height:26px;font-size:14px">1</span>
            ${data.shop['Project type title'] || 'Start here — choose your project type'}
          </label>
          <select id="mq-${prefix}-room" onfocus="window._mqPrevRoomId=window._mqPrevRoomId||{};window._mqPrevRoomId['${prefix}']=this.value" onchange="mqCommitCurrentConfig('${prefix}');mqTogVanityNote('${prefix}');mqTogDwOption('${prefix}');mqRefreshRoomVisibility('${prefix}');mqShowRoomDescription('${prefix}');mqRefreshMeasureGuide('${prefix}');mqRefreshAllPickerVisibility('${prefix}');mqOnProjectTypeChange('${prefix}')" style="font-size:15px;font-weight:600;padding:10px 12px">${mqRoomPh((roomTypes||[]).filter(r=>!r.proOnly && !r.forCountertops && !r.forQt))}${(roomTypes||[]).filter(r=>!r.proOnly && !r.forCountertops && !r.forQt).map(r=>`<option value="${r.id}">${r.name}</option>`).join('')}</select><div class="mq-room-req" id="mq-${prefix}-room-req" style="display:none">Please choose your project type to continue.</div>${mqRoomCards(`${prefix}`, (roomTypes||[]).filter(r=>!r.proOnly && !r.forCountertops && !r.forQt))}
          <p class="mq-hint mq-focal-box-label" style="display:block;margin-top:8px;font-weight:500">${data.shop['Project type hint'] || 'After calculating your first quote, you can continue adding other project types.'}</p>
          <p class="mq-hint mq-focal-box-label" id="mq-${prefix}-room-vanity-note" style="display:none;margin-top:8px"></p>
          <div id="mq-${prefix}-room-desc" style="display:none;margin-top:8px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;font-size:13px;color:#92400e;line-height:1.5"></div>
        </div>
      </div>
      <div class="mq-sec" id="mq-${prefix}-measuring-sec" onclick="mqOpenIfClosed('${prefix}-measuring')">
        ${collapsibleHeader(`${prefix}-measuring`, 'How to measure')}
        <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">
          📏 Tips for getting accurate measurements, plus a converter for inches/mm.
        </div>
        <div id="mq-${prefix}-measuring-body" style="display:none">
          <div id="mq-${prefix}-measure-guide" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#374151;line-height:1.7">${defaultMeasureGuideHTML()}</div>
        </div>
      </div>
      <div class="mq-sec" id="mq-${prefix}-si-field" onclick="mqOpenIfClosed('${prefix}-si')">
        ${collapsibleHeader(`${prefix}-si`, hasInstall ? 'Supply + install' : 'Supply')}
        <div id="mq-${prefix}-si-body" style="display:none">
        <div class="mq-focal-box">
          <div class="mq-field"><label class="mq-label mq-focal-box-label" style="font-size:14px;font-weight:700">${hasInstall ? 'Supply + install?' : 'Supply'}</label>
            <p class="mq-hint mq-focal-box-label" style="margin-bottom:8px">${hasInstall ? "Let us know if you just need the cabinets themselves (supply only), or if you'd also like us to install them for you (supply + install)." : 'This shop offers supply only — installation is not included.'}</p>
            <select id="mq-${prefix}-si" onchange="mqSyncCtSi('${prefix}')">${hasInstall ? '<option value="supply">Supply only</option><option value="install">Supply + install</option>' : '<option value="supply">Supply only</option>'}</select></div>
          <div class="mq-field" style="margin-top:0.75rem"><label class="mq-label mq-focal-box-label" style="font-size:14px;font-weight:700;margin-bottom:8px;display:block">Remove existing cabinets?</label>
            <select id="mq-${prefix}-removal"><option value="no">No removal needed</option><option value="yes">Yes — remove & dispose</option></select></div>
        </div>
        </div>
      </div>
      <div class="mq-sec" id="mq-${prefix}-cabinet-selections-sec" onclick="mqOpenIfClosed('${prefix}-cabinet-selections')">
        ${collapsibleHeader(`${prefix}-cabinet-selections`, 'Cabinet selections')}
        <div id="mq-${prefix}-cabinet-selections-body" style="display:none">
        <div class="mq-tog-row" onclick="mqTogDiff('${prefix}')">
          <div class="mq-tog" id="mq-${prefix}-diff-tog"></div>
          <label style="font-size:14px;cursor:pointer">Different styles for uppers and lowers</label>
        </div>
        <div id="mq-${prefix}-shared">
          <div class="mq-field"><label class="mq-label">Box material</label>
            ${pickerRow(`mq-${prefix}-mat`, mItems, null, 'material')}
            <select id="mq-${prefix}-mat" style="display:none">${mOpts}</select></div>
          <div class="mq-field" style="margin-top:10px"><label class="mq-label">Door style</label>
            ${pickerRow(`mq-${prefix}-door`, dItems, null, 'door')}
            <select id="mq-${prefix}-door" onchange="mqApplyLinkedTrim('${prefix}', this.value);mqRefreshIslandPanelOption('${prefix}')" style="display:none">${dOpts}</select></div>
          ${hasHinges?`<div class="mq-field" style="margin-top:10px"><label class="mq-label">Door hinges</label>
            ${pickerRow(`mq-${prefix}-hinge`, hingeItems)}
            <select id="mq-${prefix}-hinge" style="display:none">${hingeOpts}</select></div>`:''}
          <p class="mq-hint" style="margin-top:6px">These materials may not reflect our full inventory. If you don't see yours, please feel free to contact us.</p>
        </div>
        <div id="mq-${prefix}-diff" style="display:none">
          <div class="mq-sub-sec mq-sub-upper"><p class="mq-sub-title">🔼 Upper cabinets</p>
            <div class="mq-field"><label class="mq-label">Box material</label>
              ${pickerRow(`mq-${prefix}-u-mat`, mItems, null, 'material')}
              <select id="mq-${prefix}-u-mat" style="display:none">${mOpts}</select></div>
            <div class="mq-field" style="margin-top:10px"><label class="mq-label">Door style</label>
              ${pickerRow(`mq-${prefix}-u-door`, dItems, null, 'door')}
              <select id="mq-${prefix}-u-door" onchange="mqApplyLinkedTrim('${prefix}', this.value)" style="display:none">${dOpts}</select></div>
            ${hasHinges?`<div class="mq-field" style="margin-top:10px"><label class="mq-label">Door hinges</label>
              ${pickerRow(`mq-${prefix}-u-hinge`, hingeItems)}
              <select id="mq-${prefix}-u-hinge" style="display:none">${hingeOpts}</select></div>`:''}
          </div>
          <div class="mq-sub-sec mq-sub-base" style="margin-top:8px"><p class="mq-sub-title">🔽 Base cabinets</p>
            <div class="mq-field"><label class="mq-label">Box material</label>
              ${pickerRow(`mq-${prefix}-b-mat`, mItems, null, 'material')}
              <select id="mq-${prefix}-b-mat" style="display:none">${mOpts}</select></div>
            <div class="mq-field" style="margin-top:10px"><label class="mq-label">Door style</label>
              ${pickerRow(`mq-${prefix}-b-door`, dItems, null, 'door')}
              <select id="mq-${prefix}-b-door" onchange="mqRefreshIslandPanelOption('${prefix}')" style="display:none">${dOpts}</select></div>
            ${hasHinges?`<div class="mq-field" style="margin-top:10px"><label class="mq-label">Door hinges</label>
              ${pickerRow(`mq-${prefix}-b-hinge`, hingeItems)}
              <select id="mq-${prefix}-b-hinge" style="display:none">${hingeOpts}</select></div>`:''}
          </div>
        </div>
        </div>
      </div>
      <div class="mq-sec" id="mq-${prefix}-cabinet-measurements-sec" onclick="mqOpenIfClosed('${prefix}-cabinet-measurements')">
        ${collapsibleHeader(`${prefix}-cabinet-measurements`, 'Cabinet measurements')}
        <div id="mq-${prefix}-cabinet-measurements-body" style="display:none">
        ${Object.keys(TALL_CAB).length > 0 ? `<div style="background:#f0fdf4;border:2px solid #4ade80;border-radius:6px;padding:8px 12px;margin-bottom:10px;font-size:13px;color:#166534;line-height:1.5">📐 <strong>Note:</strong> Do not include tall cabinets (eg. Pantry cabinet, Tall oven unit, etc.) in your linear foot measurements. Add them in the tall cabinets section.</div>` : ''}
        <div class="mq-grid3">
          <div class="mq-field"><label class="mq-label" style="display:block;margin-bottom:8px">Base cabinets (lin ft)</label>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><div class="mq-qty-ctrl"><button class="mq-qty-btn" type="button" style="display:none" onmousedown="mqLinFtHoldStart('${prefix}','b',-0.5,event)" onmouseup="mqLinFtHoldStop()" onmouseleave="mqLinFtHoldStop()" ontouchstart="mqLinFtHoldStart('${prefix}','b',-0.5,event)" ontouchend="mqLinFtHoldStop()">−</button><div style="position:relative;display:inline-block"><input type="number" class="mq-linft-input" id="mq-${prefix}-bft" value="0" min="0" max="60" step="0.5" oninput="mqRefreshBsFt('${prefix}')" onclick="this.select()" style="text-align:center;padding-right:26px"/><span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:15px;font-weight:600;pointer-events:none">ft</span></div><button class="mq-qty-btn" type="button" style="display:none" onmousedown="mqLinFtHoldStart('${prefix}','b',0.5,event)" onmouseup="mqLinFtHoldStop()" onmouseleave="mqLinFtHoldStop()" ontouchstart="mqLinFtHoldStart('${prefix}','b',0.5,event)" ontouchend="mqLinFtHoldStop()">+</button></div>${calcBtn(`mq-${prefix}-bft`,'linear','Base cabinets')}</div>
            <div style="font-size:13px;color:#2563eb;font-weight:700;margin-top:4px">👉 Use the calculator to add up your sections & convert inches/mm to linear feet.</div>
          </div>
          <div class="mq-field"><label class="mq-label" style="display:block;margin-bottom:8px">Upper cabinets (lin ft)</label>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><div class="mq-qty-ctrl"><button class="mq-qty-btn" type="button" style="display:none" onmousedown="mqLinFtHoldStart('${prefix}','u',-0.5,event)" onmouseup="mqLinFtHoldStop()" onmouseleave="mqLinFtHoldStop()" ontouchstart="mqLinFtHoldStart('${prefix}','u',-0.5,event)" ontouchend="mqLinFtHoldStop()">−</button><div style="position:relative;display:inline-block"><input type="number" class="mq-linft-input" id="mq-${prefix}-uft" value="0" min="0" max="60" step="0.5" onclick="this.select()" style="text-align:center;padding-right:26px"/><span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:15px;font-weight:600;pointer-events:none">ft</span></div><button class="mq-qty-btn" type="button" style="display:none" onmousedown="mqLinFtHoldStart('${prefix}','u',0.5,event)" onmouseup="mqLinFtHoldStop()" onmouseleave="mqLinFtHoldStop()" ontouchstart="mqLinFtHoldStart('${prefix}','u',0.5,event)" ontouchend="mqLinFtHoldStop()">+</button></div>${calcBtn(`mq-${prefix}-uft`,'linear','Upper cabinets')}</div>
            <div style="font-size:13px;color:#2563eb;font-weight:700;margin-top:4px">👉 Use the calculator to add up your sections & convert inches/mm to linear feet.</div>
          </div>
          <div class="mq-field"><label class="mq-label" style="display:block;margin-bottom:8px">Height (uppers)</label>
            <select id="mq-${prefix}-ht"><option value="standard">Standard (30")</option><option value="tall">Extended (36–40")</option></select></div>
        </div>
        <div id="mq-${prefix}-island-btn-wrap" style="display:none;margin-top:4px">
          <button type="button" class="mq-add-surface-btn mq-island-btn" onclick="mqToggleIslandSection('${prefix}')">🏝️ + Add island</button>
        </div>
        <div id="mq-${prefix}-island-fields-wrap" style="display:none;margin-top:10px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
            <span style="font-size:14px;font-weight:700;color:#111">🏝️ Island cabinets</span>
            <button type="button" onclick="mqRemoveIslandSection('${prefix}')" style="background:none;border:none;color:#9ca3af;font-size:12px;cursor:pointer;text-decoration:underline;padding:0">Remove</button>
          </div>
          <div class="mq-field"><label class="mq-label" style="display:block;margin-bottom:8px">Island cabinets (lin ft)</label>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><div style="position:relative;display:inline-block"><input type="number" class="mq-linft-input" id="mq-${prefix}-islandft" value="0" min="0" max="40" step="0.5" oninput="mqRefreshBsFt('${prefix}')" onclick="this.select()" style="text-align:center;padding-right:26px"/><span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:15px;font-weight:600;pointer-events:none">ft</span></div>${calcBtn(`mq-${prefix}-islandft`,'linear','Island cabinets')}</div>
            <div style="font-size:13px;color:#2563eb;font-weight:700;margin-top:4px">👉 Use the calculator to add up your island's sections & convert inches/mm to linear feet.</div>
          </div>
          <div class="mq-field" id="mq-${prefix}-island-double-wrap" style="display:none;margin-top:10px">
            <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer">
              <input type="checkbox" id="mq-${prefix}-island-double" onchange="mqTogIslandDw('${prefix}')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
              This is a double-row (back-to-back) island <span style="color:#6b7280;font-weight:400">(No need to double measure, we will add it in for you)</span>
            </label>
          </div>
          <div class="mq-field" id="mq-${prefix}-island-dw-wrap" style="display:none;margin-top:10px">
            <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer">
              <input type="checkbox" id="mq-${prefix}-island-dw" onchange="mqTogIslandDw('${prefix}')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
              Is there a dishwasher in the island? <span style="color:#6b7280;font-weight:400">If checked, we will account for one.</span>
            </label>
          </div>
          <div class="mq-field" style="margin-top:10px">
            <label class="mq-label" style="display:block;margin-bottom:8px">Island panels</label>
            <select id="mq-${prefix}-island-panel">
              <option value="regular">Standard finished ends</option>
            </select>
          </div>
        </div>
        </div>
      </div>
      ${hasDrawers?`<div class="mq-sec" id="mq-${prefix}-drawers-sec" onclick="mqOpenIfClosed('${prefix}-drawers')">
        ${collapsibleHeader(`${prefix}-drawers`, 'Drawers')}
        <div id="mq-${prefix}-drawers-body" style="display:none">
        <div class="mq-field">
          <label class="mq-label">Drawer amount</label>
          <div style="font-size:13px;color:#4b5563;margin-bottom:6px;line-height:1.5">🗄️ <strong>Mostly drawers</strong> means that, aside from your sink and corner cabinets, 50% or more of your base cabinets are full drawer banks.</div>
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">🗄️ <strong>Some drawers</strong> means fewer than that — most are a standard door with just one drawer on top.</div>
          ${pickerRow(`mq-${prefix}-drawer-tier`, drawerTierItems, null, 'drawer-tier')}
          <select id="mq-${prefix}-drawer-tier" onchange="mqTogDrawerConfig('${prefix}')" style="display:none">
            <option value="none">No drawers</option>
            <option value="some">Some drawers</option>
            <option value="mostly">Mostly drawers</option>
          </select>
        </div>
        <div class="mq-field" id="mq-${prefix}-drawer-config-wrap" style="display:none;margin-top:10px">
          <label class="mq-label">Drawer type</label>
          ${pickerRow(`mq-${prefix}-drawer-config`, drawerConfigItems, null, 'drawer')}
          <select id="mq-${prefix}-drawer-config" style="display:none">${drawerConfigOpts}</select>
        </div>
        <div class="mq-field" id="mq-${prefix}-drawer-count-wrap" style="display:none;margin-top:10px">
          <label class="mq-label">About how many drawers?</label>
          <div id="mq-${prefix}-drawer-count-hint" style="font-size:13px;color:#4b5563;margin-bottom:8px;line-height:1.5"></div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <div class="mq-qty-ctrl">
              <button class="mq-qty-btn" type="button" aria-label="Fewer drawers" onclick="mqAdjDrawerCount('${prefix}',-1)">−</button>
              <input type="text" inputmode="numeric" pattern="[0-9]*" id="mq-${prefix}-drawer-count" value="0" oninput="mqDrawerCountTyped('${prefix}')" onblur="mqDrawerCountBlur('${prefix}')" onclick="this.select()" style="text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none"/>
              <button class="mq-qty-btn" type="button" aria-label="More drawers" onclick="mqAdjDrawerCount('${prefix}',1)">+</button>
            </div>
            <button type="button" id="mq-${prefix}-drawer-count-reset" onclick="mqResetDrawerCount('${prefix}')" style="display:none;background:none;border:none;color:#2563eb;text-decoration:underline;font-size:12px;cursor:pointer;padding:0;font-family:inherit">Reset to our estimate</button>
          </div>
          <input type="hidden" id="mq-${prefix}-drawer-manual" value="0"/>
        </div>
        </div>
      </div>`:''}
      ${Object.keys(TALL_CAB).length > 0 ? `
      <div class="mq-sec" id="mq-${prefix}-tallcabs-sec" onclick="mqOpenIfClosed('${prefix}-tallcabs')">
        ${collapsibleHeader(`${prefix}-tallcabs`, 'Tall cabinets')}
        <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">
          🏛️ Tap <strong>+</strong> on each tall cabinet you need, then set its width.
        </div>
        <div id="mq-${prefix}-tallcabs-body" style="display:none">
          <div id="mq-${prefix}-tallcabs" class="mq-tct-grid"></div>
        </div>
      </div>` : ''}
      ${hasTrim?`<div class="mq-sec" id="mq-${prefix}-trim-sec" onclick="mqOpenIfClosed('${prefix}-trim')">
        ${collapsibleHeader(`${prefix}-trim`, 'Crown moulding / valance')}
        <div id="mq-${prefix}-trim-auto-explainer" style="font-size:12px;color:#4b5563;margin-bottom:10px;line-height:1.5">📐 Crown and valance footage is calculated automatically from your upper cabinet measurements above — just pick the style.</div>
        <div id="mq-${prefix}-trim-noauto-explainer" style="display:none;font-size:12px;color:#4b5563;margin-bottom:10px;line-height:1.5">📐 This project type doesn't include cabinet measurements, so enter your crown/valance linear footage directly below.</div>
        <div id="mq-${prefix}-trim-auto-note" style="display:none;font-size:13px;font-weight:600;color:#166534;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:6px 10px;margin-bottom:8px"></div>
        <label id="mq-${prefix}-trim-use-cab-wrap" style="display:none;align-items:flex-start;gap:10px;margin-bottom:10px;cursor:pointer">
          <input type="checkbox" id="mq-${prefix}-trim-use-cab" onchange="mqTogTrimUseCab('${prefix}')" style="margin-top:2px;width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
          <span style="font-size:14px;font-weight:500;line-height:1.4">Use my upper cabinet measurements</span>
        </label>
        <div id="mq-${prefix}-trim-body" style="display:none">
        <label id="mq-${prefix}-trim-manual-toggle-wrap" style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;margin-bottom:10px;background:#f9fafb;border-radius:6px;padding:8px 10px">
          <input type="checkbox" id="mq-${prefix}-trim-manual-toggle" onchange="mqTogTrimManualFt('${prefix}')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
          Don't use upper cabinet linear footage — enter it myself
        </label>
        <div id="mq-${prefix}-trim-manual-wrap" style="display:none;margin-bottom:10px;align-items:center;gap:8px">
          <label style="font-size:14px;color:#374151">Linear feet</label>
          <input type="number" id="mq-${prefix}-trim-manual-ft" value="0" min="0" step="0.5" style="width:90px"/>
          ${calcBtn(`mq-${prefix}-trim-manual-ft`,'linear','Crown & valance')}
        </div>
        ${hasCrown?`<div id="mq-${prefix}-crown-field-wrap" style="margin-bottom:8px">
          <div class="mq-field"><label class="mq-label">Crown moulding</label>
            ${pickerRow(`mq-${prefix}-trim-crown`, crownItems, null, 'trim_crown')}
            <select id="mq-${prefix}-trim-crown" onchange="mqTogTrimReturns('${prefix}')" style="display:none">${trimOpts('crown')}</select>
          </div>
        </div>`:''}
        ${hasValance?`<div id="mq-${prefix}-valance-field-wrap">
          <div class="mq-field"><label class="mq-label">Valance</label>
            ${pickerRow(`mq-${prefix}-trim-valance`, valanceItems, null, 'trim_valance')}
            <select id="mq-${prefix}-trim-valance" onchange="mqTogTrimReturns('${prefix}')" style="display:none">${trimOpts('valance')}</select>
          </div>
        </div>`:''}
        </div>
      </div>`:''}
      <div class="mq-sec" id="mq-${prefix}-specialty-sec" onclick="mqOpenIfClosed('${prefix}-specialty')">
        ${collapsibleHeader(`${prefix}-specialty`, 'Details & Selections')}
        <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">
          ⭐ Optional extras and upgrades — browse and add anything you'd like. Items are priced as either flat rate, per square foot, or per linear foot. Some items may be supply only, supply + install only, or offer a choice of either.
        </div>
        <div id="mq-${prefix}-specialty-body" style="display:none">
          <div class="mq-spec-grid">${specHTML(specs, prefix)}</div>
        </div>
      </div>
      ${mqCcSectionsHTML(prefix)}`;
  }


  // ============================================================
  // CUSTOM PRICING CATEGORIES (Phase 1, Oct 2026)
  // ============================================================
  // A shop can make its own priced categories on the dashboard's Pricing tab
  // (e.g. "Finishing & extras", "Site access"). Each one shows up here as its
  // own numbered step in the Cabinets and Both tabs, right after Details &
  // Selections. The category settings live on the shop ('Custom categories'
  // JSON); its options are ordinary Line Items rows whose Category is the
  // category's id (cc_xxxx), so photos, groups, best-seller badges and
  // project-type visibility all come from My Products exactly like doors or
  // materials. Each option's pricing rule is in its 'Custom pricing' JSON:
  //   how: flat | each (customer enters a count, `unit` names it) |
  //        base_lf | upper_lf | all_lf (uses the cabinet measurements) |
  //        pct (% of the cabinet estimate before these extras)
  //   min: minimum charge, showIf: another option's id (pick-any only),
  //   proOnly: shows in MidasQuote Pro only.
  // A category is either "pick one" (photo chips like door styles, with an
  // optional None) or "pick any" (cards customers add, with a +/- count for
  // per-unit options). The category itself can also be Pro only, or shown
  // only when another option is picked.
  // Every control has an id starting mq-<prefix>-cc so the multi-project
  // cart's snapshot/restore (mqSnapshotFormState) carries it automatically.
  const MQ_CC_CSS = `<style>
    #midasquote-widget .mq-cc-add{margin-top:4px;font:inherit;font-size:13px;font-weight:700;padding:6px 14px;border-radius:6px;border:1.5px solid #d1d5db;background:#fff;color:#111;cursor:pointer}
    #midasquote-widget .mq-cc-card.on .mq-cc-add{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
    #midasquote-widget .mq-cc-group + .mq-cc-group{margin-top:12px}
    #midasquote-widget .mq-cc-group-title{font-size:12px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#374151;margin:0 0 6px}
    #midasquote-widget .mq-cc-vars{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 6px}
    #midasquote-widget .mq-cc-var{font:inherit;font-size:12px;font-weight:600;padding:4px 9px;border-radius:999px;border:1px solid #d1d5db;background:#fff;color:#374151;cursor:pointer;line-height:1.2}
    #midasquote-widget .mq-cc-var.on{background:#111;border-color:#111;color:#fff}
    #midasquote-widget .mq-cc-var-n{margin-left:5px;font-size:10px;font-weight:800;color:#1d4ed8}
    #midasquote-widget .mq-cc-var.on .mq-cc-var-n{color:#fbbf24}
    #midasquote-widget .mq-cc-si{font:inherit;font-size:12px;font-weight:600;padding:5px 8px;border:1.5px solid #d1d5db;border-radius:6px;background:#fff;color:#111;margin-top:6px;max-width:100%}
    #midasquote-widget .mq-cc-mnext{margin-top:12px;font-size:13.5px;font-weight:600;color:#1e40af;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:9px 12px;line-height:1.45}
    #midasquote-widget .mq-cc-req{margin-top:10px;font-size:13px;font-weight:600;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:8px 10px}
    #midasquote-widget .mq-cc-group-desc{font-size:12px;color:#6b7280;margin:-2px 0 8px;line-height:1.4}
  </style>`;
  function mqCcEsc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function mqCcAttr(s) { return mqCcEsc(s).replace(/'/g,'&#39;'); }
  function mqCcQtyText(n) { return (Math.round(n * 100) / 100).toString(); }

  // v2 (Oct 24): an option can be priced off almost anything the quote
  // already knows (`how`): flat | each (customer enters a count) | opt
  // (another option's count, `src`) | base_lf | upper_lf | all_lf |
  // island_lf | crown_lf | valance_lf | drawers | tallcabs | pct (% of the
  // cabinet estimate) | pct_all (% of the cabinet estimate incl. extras) |
  // pct_cc (% of one custom category, `pctCc`). An option can be linked to
  // the customer's other picks (`tie` = {cat:'door'|'material'|'drawer'|
  // 'hinge'|'crown'|'valance', names:[…]}), like crown is linked to door
  // styles: it only shows while one of those is picked, and it gets picked
  // automatically the moment one of them is chosen (Oct 25 — option level
  // only, per Jordan). A category's `after` says which built-in step it
  // follows (see MQ_CC_ANCHORS).
  const MQ_CC_HOWS = ['flat','each','sqft','lft','opt','meas','base_lf','upper_lf','all_lf','island_lf','crown_lf','valance_lf','drawers','tallcabs','pct','pct_all','pct_cc','ct_sqft','ct_lf'];
  const MQ_CC_PCT = ['pct','pct_all','pct_cc'];
  const MQ_CC_ANCHORS = ['measuring','si','selections','measurements','drawers','tallcabs','trim','specialty','countertops'];
  function mqCcTieClean(t) {
    if (!t || typeof t !== 'object' || !['door','material','drawer','hinge','crown','valance'].includes(t.cat) || !Array.isArray(t.names)) return null;
    const names = t.names.map(n => String(n || '').trim().toLowerCase()).filter(Boolean);
    return names.length ? { cat: t.cat, names } : null;
  }

  // Built once from the payload in loadShopData. `allowPro` = this is
  // MidasQuote Pro (Pro-only categories/options are kept).
  function mqCcBuild(shop, sortedLineItems, shopPhotos, shopFeatured, allowPro) {
    let defs = [];
    try { defs = shop['Custom categories'] ? JSON.parse(shop['Custom categories']) : []; } catch(e) { defs = []; }
    if (!Array.isArray(defs)) defs = [];
    const cats = defs
      .filter(c => c && typeof c.id === 'string' && /^cc_[a-z0-9]+$/i.test(c.id) && (allowPro || !c.proOnly))
      .map(c => {
        const items = sortedLineItems
          .filter(r => r.fields && r.fields['Category'] === c.id && r.fields['Active'] !== false)
          .map(r => {
            const f = r.fields;
            let cfg = {};
            try { cfg = f['Custom pricing'] ? JSON.parse(f['Custom pricing']) : {}; } catch(e) { cfg = {}; }
            if (!cfg || typeof cfg !== 'object') cfg = {};
            const key = photoKeyFor(c.id, f['Name'] || '');
            // Option photos can live on the option itself (cfg.ph: '' = the
            // option, 'v<id>' = a variant) -- Nov 2026, the shop's single
            // Photos field filled up. Same free-plan rule as shop photos.
            const ph = (!window._mqIsDemoPlan && cfg.ph && typeof cfg.ph === 'object') ? cfg.ph : {};
            return {
              id: r.id,
              name: (f['Name'] || '').trim(),
              desc: f['Description'] || '',
              rate: parseFloat(f['Rate']) || 0,
              // sqft / lft = square or linear feet the customer enters (like
              // specialty items): priced exactly like 'each' with a fixed unit,
              // plus the measuring calculator next to the box (`entry`).
              how: MQ_CC_HOWS.includes(cfg.how) ? (cfg.how === 'sqft' || cfg.how === 'lft' ? 'each' : cfg.how) : 'flat',
              // The measuring calculator also comes with a "custom unit" that's
              // really square or linear feet (e.g. a shop typed "sq ft").
              entry: cfg.how === 'sqft' ? 'sqft' : (cfg.how === 'lft' ? 'linear' : (cfg.how === 'each' ? mqUnitEntry(cfg.unit) : '')),
              src: typeof cfg.src === 'string' ? cfg.src : '',
              meas: typeof cfg.meas === 'string' ? cfg.meas : '',
              pctCc: typeof cfg.pctCc === 'string' ? cfg.pctCc : '',
              tie: mqCcTieClean(cfg.tie),
              unit: cfg.how === 'sqft' ? 'sq ft' : (cfg.how === 'lft' ? 'lin ft' : String(cfg.unit || '').trim()),
              min: parseFloat(cfg.min) || 0,
              // Dec 6 (Jordan): lin ft option whose length the customer can
              // tap from the edges of sizes they entered earlier.
              edges: (cfg.how === 'lft' && cfg.edges && typeof cfg.edges === 'object' && !(Array.isArray(cfg.variants) && cfg.variants.length))
                ? { from: typeof cfg.edges.from === 'string' ? cfg.edges.from : 'any', one: cfg.edges.one !== false } : null,
              later: !!cfg.later, // Nov 18: priced by a later step (no badge)
              showIf: typeof cfg.showIf === 'string' ? cfg.showIf : '',
              proOnly: !!cfg.proOnly,
              // Oct 25 (specialty-item parity): optional installation the
              // customer can add per option (defaults to their Supply +
              // install answer), project-type % adjustments, and variants
              // (incl. sized ones — their price is already worked out in the
              // dashboard) each with their own count, price, minimum and photo.
              inst: (cfg.install && typeof cfg.install === 'object' && (parseFloat(cfg.install.price) || 0) > 0)
                ? { price: parseFloat(cfg.install.price) || 0, how: ['flat', 'same', 'count', 'sqft', 'lft', 'meas'].includes(cfg.install.how) ? cfg.install.how : 'same', min: parseFloat(cfg.install.min) || 0,
                    meas: typeof cfg.install.meas === 'string' ? cfg.install.meas : '', unit: String(cfg.install.unit || '').trim(), label: String(cfg.install.label || '').trim() } : null,
              adj: !!cfg.adj,
              variants: (Array.isArray(cfg.variants) && ['each','sqft','lft'].includes(cfg.how) && c.answer !== 'one')
                ? cfg.variants.filter(v => v && v.id && String(v.label || '').trim()).map(v => ({
                    id: String(v.id), label: String(v.label).trim(), price: parseFloat(v.price) || 0, min: parseFloat(v.min) || 0,
                    photoUrl: (shopPhotos || {})[key + '_v' + v.id] || ph['v' + v.id] || '', featured: !!(shopFeatured || {})[key + '_v' + v.id],
                  })) : [],
              photoUrl: (shopPhotos || {})[key] || ph[''] || '',
              featured: !!(shopFeatured || {})[key],
              visibleRooms: effectiveVisibleRooms(parseVisibleRooms(f), c.id),
              groupName: (f['Group name'] || '').trim(),
              groupOrder: f['Group sort order'] || 0,
              groupDesc: f['Group description'] || '',
            };
          })
          .filter(it => it.name && (allowPro || !it.proOnly));
        // Nov 18 (Jordan): a measurement step -- the customer types a number
        // (one of the quote's measurements) right in this step. Its price
        // (optional, per unit) is one built-in option that's "picked"
        // whenever a number is entered, so totals and quote lines work as usual.
        const mstep = c.kind === 'meas' && typeof c.meas === 'string' && c.meas;
        if (mstep) items.splice(0, items.length, {
          id: c.id + '_m', name: String(c.priceName || c.name || 'Measurement').trim(), desc: '', rate: parseFloat(c.rate) || 0,
          how: 'meas', entry: '', src: '', meas: c.meas, pctCc: '', tie: mqCcTieClean(null), unit: '', min: parseFloat(c.min) || 0,
          showIf: '', proOnly: false, inst: null, adj: false, variants: [], photoUrl: '', featured: false,
          visibleRooms: effectiveVisibleRooms([], c.id), groupName: '', groupOrder: 0, groupDesc: '',
        });
        return {
          kind: mstep ? 'meas' : '',
          img: mstep && c.img ? String(c.img) : '',
          meas: mstep ? c.meas : '',
          id: c.id,
          name: String(c.name || 'Extras'),
          description: String(c.description || ''),
          answer: c.answer === 'one' && !mstep ? 'one' : 'any',
          required: !!c.required,
          // Pick-one steps list cheapest-first unless the shop has set its
          // own order with the arrows on the Pricing tab (Jordan, Nov 2026).
          manualOrder: !!c.manualOrder,
          showIf: typeof c.showIf === 'string' ? c.showIf : '',
          // A built-in step key, or 'cc:<id>' = right after another custom step.
          after: (MQ_CC_ANCHORS.includes(c.after) || /^cc:cc_[a-z0-9]+$/i.test(String(c.after || ''))) ? c.after : 'specialty',
          // Quote types (Oct 2026): a category assigned to one of the shop's
          // own quote types shows only in that quote, never in Cabinets/Both.
          qt: c.qt === 'ct' ? 'ct' : (typeof c.qt === 'string' && /^qt_[a-z0-9]+$/i.test(c.qt)) ? c.qt : '',
          items,
        };
      })
      .filter(c => c.items.length);
    // A step placed after another custom step that isn't on this widget
    // (Pro-only, or no options left) takes that step's spot instead.
    const defById = {};
    defs.forEach(d => { if (d && d.id) defById[d.id] = d; });
    const present = new Set(cats.map(c => c.id));
    cats.forEach(c => {
      let a = c.after, guard = 0;
      while (/^cc:/.test(a) && !present.has(a.slice(3)) && guard++ < 30) {
        const d = defById[a.slice(3)];
        a = d && typeof d.after === 'string' ? d.after : 'specialty';
      }
      if (/^cc:/.test(a) && (!present.has(a.slice(3)) || a.slice(3) === c.id)) a = 'specialty';
      c.after = (MQ_CC_ANCHORS.includes(a) || /^cc:/.test(a)) ? a : 'specialty';
    });
    return cats;
  }

  // Variant options keep one hidden count per variant (mq-<p>-ccv-<item>-<variant>)
  // plus which variant the +/- box is showing (mq-<p>-ccvs-<item>).
  function mqCcVarQty(p, it, vid) { return mqCcNum(`mq-${p}-ccv-${it.id}-${vid}`); }
  function mqCcVarCur(p, it) { const el = document.getElementById(`mq-${p}-ccvs-${it.id}`); const v = el && el.value; return it.variants.some(x => x.id === v) ? v : it.variants[0].id; }
  function mqCcSiKey(cat, it) { return cat.answer === 'one' ? cat.id : it.id; }
  function mqCcWantsInstall(p, cat, it) {
    if (!it.inst) return false;
    const el = document.getElementById(`mq-${p}-ccsi-${mqCcSiKey(cat, it)}`);
    return !!el && el.value === 'install';
  }
  function mqCcProjectSi(p) { const el = document.getElementById(`mq-${p}-si`); return el && el.value === 'install' ? 'install' : 'supply'; }
  function mqCcAnswered(p, cat) {
    const room = mqCcRoom(p);
    return cat.items.some(it => mqCcItemOn(p, cat, it, room, 0) && mqCcPickedRaw(p, cat, it) && (it.how !== 'each' || mqCcQty(p, cat, it, {}, room, 0) > 0));
  }

  function mqCcRoom(p) { const el = document.getElementById(`mq-${p}-room`); return el ? el.value : ''; }
  function mqCcRoomOk(it, room) { const v = it.visibleRooms || []; return !v.length || v.includes(room); }
  function mqCcNum(id) { const el = document.getElementById(id); const v = el ? parseFloat(el.value) : 0; return isNaN(v) ? 0 : v; }
  function mqCcFind(itemId) {
    for (const cat of (window._mqCustomCats || [])) {
      const it = cat.items.find(i => i.id === itemId);
      if (it) return { cat, it };
    }
    return null;
  }
  // What the customer currently has picked in a built-in category, by name
  // (lower case) — read from the hidden <select>s the photo pickers drive.
  // A step that's hidden for this project type counts as nothing picked.
  function mqCcSelNames(p, cat) {
    const hidden = id => { const e = document.getElementById(id); return !!e && e.style.display === 'none'; };
    const txt = id => {
      const s = document.getElementById(id);
      if (!s || s.selectedIndex < 0 || !s.value || s.value === 'none') return '';
      return String(s.options[s.selectedIndex].text || '').trim().toLowerCase();
    };
    const split = !!(window._mqDiffOn || {})[p];
    const both = k => split ? [txt(`mq-${p}-u-${k}`), txt(`mq-${p}-b-${k}`)] : [txt(`mq-${p}-${k}`)];
    let out = [];
    if (cat === 'material' || cat === 'door' || cat === 'hinge') {
      if (hidden(`mq-${p}-cabinet-selections-sec`)) return [];
      out = both(cat === 'material' ? 'mat' : cat);
    } else if (cat === 'drawer') {
      if (hidden(`mq-${p}-drawers-sec`) || !txt(`mq-${p}-drawer-tier`)) return [];
      out = [txt(`mq-${p}-drawer-config`)];
    } else if (cat === 'crown' || cat === 'valance') {
      if (hidden(`mq-${p}-trim-sec`)) return [];
      out = [txt(`mq-${p}-trim-${cat}`)];
    }
    return out.filter(Boolean);
  }
  function mqCcTieOk(p, tie) {
    if (!tie) return true;
    return mqCcSelNames(p, tie.cat).some(n => tie.names.includes(n));
  }
  // Is this option currently picked by the customer (ignores visibility)?
  function mqCcPickedRaw(p, cat, it) {
    if (cat.kind === 'meas') return mqCcNum(`mq-${p}-meas-${cat.meas}`) > 0;
    if (cat.answer === 'one') { const sel = document.getElementById(`mq-${p}-cc-${cat.id}`); return !!sel && sel.value === it.id; }
    if (it.variants && it.variants.length) return it.variants.some(v => mqCcVarQty(p, it, v.id) > 0);
    if (it.how === 'each') return mqCcNum(`mq-${p}-ccq-${it.id}`) > 0;
    const cb = document.getElementById(`mq-${p}-cck-${it.id}`);
    return !!cb && cb.checked;
  }
  // Picked AND actually showing — used by show-if rules, so a rule never
  // fires off an option the customer can't currently see.
  function mqCcPickedLive(p, itemId, room, depth) {
    const hit = mqCcFind(itemId);
    if (!hit || depth > 6) return false;
    return mqCcCatOn(p, hit.cat, room, depth + 1) && mqCcItemOn(p, hit.cat, hit.it, room, depth + 1) && mqCcPickedRaw(p, hit.cat, hit.it);
  }
  function mqCcItemOn(p, cat, it, room, depth) {
    if (!mqCcRoomOk(it, room) || !mqCcTieOk(p, it.tie)) return false;
    // A rule pointing at an option that no longer exists is ignored.
    if (cat.answer === 'any' && it.showIf && mqCcFind(it.showIf)) return mqCcPickedLive(p, it.showIf, room, (depth || 0) + 1);
    return true;
  }
  function mqCcCatOn(p, cat, room, depth) {
    if (cat.showIf && mqCcFind(cat.showIf) && !mqCcPickedLive(p, cat.showIf, room, (depth || 0) + 1)) return false;
    return cat.items.some(it => mqCcRoomOk(it, room) && mqCcTieOk(p, it.tie));
  }


  // ── Tap your edges (Dec 6, Jordan) ─────────────────────────────────────
  // A lin ft option (edging, eavestrough, borders…) can take its length from
  // the pieces the customer already sized in an earlier sq ft box: we draw
  // each piece and they tap the sides they want. Their picks live in a
  // hidden field (so saving / reopening a quote keeps them), and the quote
  // line says which edges, so the shop knows what to make.
  const MQ_EDGE_SIDES = ['top', 'right', 'bottom', 'left'];
  const mqEdgeR2 = v => Math.round(v * 100) / 100;
  function mqEdgeTarget(p, cat, it) { return cat.answer === 'one' ? `mq-${p}-ccq-${cat.id}` : `mq-${p}-ccq-${it.id}`; }
  function mqEdgeGet(p, itemId) { const h = document.getElementById(`mq-${p}-edges-${itemId}`); try { return (h && h.value) ? (JSON.parse(h.value) || {}) : {}; } catch(e) { return {}; } }
  function mqEdgeSet(p, itemId, v) { const h = document.getElementById(`mq-${p}-edges-${itemId}`); if (h) h.value = v && v.picks && Object.keys(v.picks).length ? JSON.stringify(v) : (v && v.stale ? JSON.stringify({ stale: 1 }) : ''); }
  function mqEdgeCtlHTML(p, cat, it) {
    return `<div class="mq-edge-ctl" style="margin-top:8px"><input type="hidden" id="mq-${p}-edges-${it.id}" value=""/>
      <button type="button" class="mq-edge-btn" onclick="event.stopPropagation();mqEdgeOpen('${p}','${cat.id}','${it.id}')" style="display:inline-flex;align-items:center;gap:6px;background:#eff6ff;border:1px solid #93c5fd;color:#1d4ed8;font-weight:700;font-size:13px;border-radius:8px;padding:6px 10px;cursor:pointer;font-family:inherit">📐 Choose edges</button>
      <div id="mq-${p}-edgest-${it.id}" style="font-size:11.5px;color:#4b5563;margin-top:5px;line-height:1.35"></div></div>`;
  }
  function mqEdgeMeasType(id) {
    for (const q of [...(window._mqQuoteTypes || []), { measures: window._mqCtMeasures || [] }, { measures: window._mqCabMeasures || [] }]) {
      const m = (q.measures || []).find(x => x.id === id); if (m) return m;
    }
    return null;
  }
  // Every sq ft box before this step that the option may use.
  function mqEdgeSources(p, cat, it, all) {
    const sec = document.getElementById(`mq-${p}-cc-${cat.id}-sec`);
    const before = el => !!sec && !!el && !!(el.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING);
    const shown = el => { let a = el; while (a && a !== document.body) { if (a.style && a.style.display === 'none' && !/-body$/.test(a.id || '')) return false; a = a.parentElement; } return true; };
    const from = (it.edges && it.edges.from) || 'any';
    const items = /^items:/.test(from) ? from.slice(6).split(',') : null;
    const out = [], seen = new Set();
    const add = (target, label) => {
      if (seen.has(target)) return; const el = document.getElementById(target); if (!el) return;
      seen.add(target); const pc = window.mqCalcPieces(target);
      if (all || pc.pieces.length || pc.typed > 0) out.push({ target, label, ...pc });
    };
    mqCcCatsFor(p).forEach(c => {
      if (c.id === cat.id) return;
      const cs = document.getElementById(`mq-${p}-cc-${c.id}-sec`);
      if (!cs || !before(cs) || !shown(cs)) return;
      if (c.kind === 'meas') {
        const m = mqEdgeMeasType(c.meas); if (!m || m.type !== 'sqft') return;
        if (from === 'any' || from === 'cat:' + c.id || from === 'meas:' + c.meas) add(`mq-${p}-meas-${c.meas}`, c.name);
        return;
      }
      c.items.forEach(x => {
        if (x.entry !== 'sqft' || (x.variants && x.variants.length)) return;
        if (!(from === 'any' || from === 'cat:' + c.id || (items && items.includes(x.id)))) return;
        if (c.answer === 'one') { const sel = document.getElementById(`mq-${p}-cc-${c.id}`); if (sel && (sel.value === x.id || all)) add(`mq-${p}-ccq-${c.id}`, x.name); }
        else add(`mq-${p}-ccq-${x.id}`, x.name);
      });
    });
    // Measurements typed on the quote's own Measurements screen.
    document.querySelectorAll(`[id^="mq-${p}-meas-"]`).forEach(el => {
      if (el.tagName !== 'INPUT' || /-sec$/.test(el.id) || el.closest('.mq-cc-sec') || !before(el) || !shown(el)) return;
      const id = el.id.slice(`mq-${p}-meas-`.length), m = mqEdgeMeasType(id);
      if (!m || m.type !== 'sqft' || !(from === 'any' || from === 'meas:' + id)) return;
      add(el.id, m.label);
    });
    return out;
  }
  const mqEdgeSig = pc => `${pc.w}|${pc.h}` + ((pc.q || 1) > 1 ? `|${pc.q}` : '');
  function mqEdgeLen(src, pc, side) { return side === 0 || side === 2 ? pc.wf : pc.hf; }
  // Drop picks whose piece changed or went away; total the rest.
  function mqEdgeTally(p, cat, it, keepStale) {
    const st = mqEdgeGet(p, it.id); const picks = st.picks || {};
    const srcs = mqEdgeSources(p, cat, it);
    let total = 0, n = 0, pieces = 0, dropped = false; const live = {};
    Object.keys(picks).forEach(k => {
      const [target, idx] = k.split('#'); const src = srcs.find(s => s.target === target);
      const pc = src && src.pieces.find(x => String(x.i) === idx);
      if (!pc || picks[k].sig !== mqEdgeSig(pc)) { dropped = true; return; }
      const e = (picks[k].e || []).map(Boolean); if (!e.some(Boolean)) return;
      live[k] = { sig: picks[k].sig, e: e.map(v => v ? 1 : 0) }; const pq = pc.q || 1; pieces += pq;
      e.forEach((on, si) => { if (on) { total += mqEdgeLen(src, pc, si) * pq; n += pq; } });
    });
    return { live, total: mqEdgeR2(total), n, pieces, dropped, had: Object.keys(picks).length > 0, srcs, st };
  }
  function mqEdgeStatus(p, itemId, html) { const el = document.getElementById(`mq-${p}-edgest-${itemId}`); if (el) el.innerHTML = html || ''; }
  // B (Dec 6): a sq ft box that a later "tap your edges" option can use
  // gets a one-line tip, so people enter their sizes instead of a total.
  function mqEdgeHints(p) {
    const feed = new Set();
    mqCcCatsFor(p).forEach(cat => cat.items.forEach(it => { if (!it.edges) return;
      const sec = document.getElementById(`mq-${p}-cc-${cat.id}-sec`); if (!sec || sec.style.display === 'none') return;
      mqEdgeSources(p, cat, it, true).forEach(sr => feed.add(sr.target)); }));
    document.querySelectorAll(`.mq-edge-hint[data-p="${p}"]`).forEach(h => { if (!feed.has(h.dataset.t)) h.remove(); });
    feed.forEach(t => {
      if (document.querySelector(`.mq-edge-hint[data-t="${t}"]`)) return;
      const el = document.getElementById(t); if (!el) return;
      const host = el.closest('.mq-cc-card') || el.closest('.mq-field') || (el.closest('[id*="-ccqw-"]') || {}).parentElement; if (!host) return;
      const d = document.createElement('div'); d.className = 'mq-edge-hint'; d.dataset.p = p; d.dataset.t = t;
      d.style.cssText = 'font-size:12px;color:#1d4ed8;font-weight:600;line-height:1.4;margin:8px ' + (host.classList.contains('mq-cc-card') ? '12px 12px' : '0 0') + ';flex-basis:100%';
      d.innerHTML = '📐 Enter your sizes with <span class="mq-calc-ico"></span> — next you can just tap the edges instead of measuring them.';
      host.appendChild(d);
    });
  }
  function mqEdgeRecheck(p) {
    mqCcCatsFor(p).forEach(cat => cat.items.forEach(it => {
      if (!it.edges) return;
      if (cat.answer === 'one') { // show the control for the picked option only
        const sel = document.getElementById(`mq-${p}-cc-${cat.id}`);
        document.querySelectorAll(`#mq-${p}-cc-${cat.id}-sec .mq-edge-one[data-edge-item="${it.id}"]`).forEach(w => { w.style.display = sel && sel.value === it.id ? '' : 'none'; });
        if (!sel || sel.value !== it.id) return;
      }
      const t = mqEdgeTally(p, cat, it);
      const box = document.getElementById(mqEdgeTarget(p, cat, it));
      if (!t.had) {
        if (t.st.stale && box && parseFloat(box.value) > 0) { mqEdgeSet(p, it.id, null); mqEdgeStatus(p, it.id, ''); } // they typed their own number
        else if (!t.st.stale) mqEdgeStatus(p, it.id, '');
        return;
      }
      // They typed their own number over ours → their number wins.
      if (box && t.st.tot != null && Math.abs((parseFloat(box.value) || 0) - t.st.tot) > 0.011) { mqEdgeSet(p, it.id, null); mqEdgeStatus(p, it.id, ''); return; }
      if (t.dropped) {
        mqEdgeSet(p, it.id, Object.keys(t.live).length ? { picks: t.live, tot: t.total, warn: 1 } : { stale: 1 });
        mqEdgeStatus(p, it.id, Object.keys(t.live).length ? `⚠️ Your sizes changed — check your edges. Now ${t.total} lin ft.` : '⚠️ Your sizes changed — tap your edges again.');
      } else mqEdgeStatus(p, it.id, t.st.warn ? `⚠️ Your sizes changed — check your edges. Now ${t.total} lin ft.` : `✓ ${t.n} edge${t.n === 1 ? '' : 's'} on ${t.pieces} piece${t.pieces === 1 ? '' : 's'} = <b>${t.total} lin ft</b>`);
      if (box && Math.abs((parseFloat(box.value) || 0) - t.total) > 0.011) {
        box.value = t.total; if (Object.keys(t.live).length) { const v = mqEdgeGet(p, it.id); v.picks = t.live; v.tot = t.total; mqEdgeSet(p, it.id, v); }
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }));
  }
  window.mqEdgeRecheckAll = function() { ['c', 'b', 'ct', ...((window._mqQuoteTypes || []).map(q => q.prefix))].forEach(p => { try { if (mqCcCatsFor(p).length) mqEdgeRecheck(p); } catch(e) {} }); };
  // "Polished: 3mm glass 4×4 #2 top, left" — for the quote line.
  function mqEdgeDesc(p, itemId) {
    const hit = mqCcFind(itemId); if (!hit) return '';
    const t = mqEdgeTally(p, hit.cat, hit.it); if (!Object.keys(t.live).length) return '';
    const parts = [];
    t.srcs.forEach(src => src.pieces.forEach(pc => {
      const pk = t.live[`${src.target}#${pc.i}`]; if (!pk) return;
      const sides = pk.e.every(Boolean) ? 'all edges' : MQ_EDGE_SIDES.filter((_, si) => pk.e[si]).join(', ');
      parts.push(`${src.label} ${pc.w}×${pc.h}${src.unit === 'ft' ? ' ft' : src.unit === 'mm' ? ' mm' : '"'}${(pc.q || 1) > 1 ? ` ×${pc.q}` : ''}${src.pieces.length > 1 ? ` #${pc.i + 1}` : ''}: ${sides}`);
    }));
    return parts.length ? ` — ${parts.join('; ')}` : '';
  }
  let _mqEdgeCur = null; // { p, catId, itemId, picks }
  function mqEdgeUsedByOthers(p, cat, it) {
    const used = {};
    if (!it.edges.one) return used;
    cat.items.forEach(o => {
      if (o.id === it.id || !o.edges || !o.edges.one) return;
      if (cat.answer === 'one') return; // only one option can be picked anyway
      const box = document.getElementById(mqEdgeTarget(p, cat, o));
      if (!(parseFloat(box && box.value) > 0)) return;
      const pk = mqEdgeGet(p, o.id).picks || {};
      Object.keys(pk).forEach(k => (pk[k].e || []).forEach((on, si) => { if (on) used[k + ':' + si] = o.name; }));
    });
    return used;
  }
  window.mqEdgeOpen = function(p, catId, itemId) {
    const hit = mqCcFind(itemId); if (!hit) return;
    const t = mqEdgeTally(p, hit.cat, hit.it);
    _mqEdgeCur = { p, catId, itemId, picks: JSON.parse(JSON.stringify(t.live)) };
    let m = document.getElementById('mq-edge-modal');
    if (!m) {
      m = document.createElement('div'); m.id = 'mq-edge-modal';
      m.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:1000010;display:none;align-items:center;justify-content:center;padding:1rem;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
      m.addEventListener('click', e => { if (e.target === m) mqEdgeClose(); });
      document.body.appendChild(m);
    }
    m.style.display = 'flex';
    mqEdgeRender();
  };
  window.mqEdgeClose = function() { const m = document.getElementById('mq-edge-modal'); if (m) m.style.display = 'none'; _mqEdgeCur = null; };
  function mqEdgeRender() {
    const c = _mqEdgeCur; if (!c) return;
    const hit = mqCcFind(c.itemId); const { cat, it } = hit;
    const srcs = mqEdgeSources(c.p, cat, it), used = mqEdgeUsedByOthers(c.p, cat, it);
    let total = 0, any = false;
    const pieceHTML = (src, pc) => {
      const k = `${src.target}#${pc.i}`; const cur = (c.picks[k] && c.picks[k].e) || [0, 0, 0, 0];
      const mx = Math.max(pc.wf, pc.hf), W = Math.max(30, Math.round(120 * pc.wf / mx)), H = Math.max(30, Math.round(120 * pc.hf / mx)), pad = 7;
      const pts = [[pad, pad, W + pad, pad], [W + pad, pad, W + pad, H + pad], [W + pad, H + pad, pad, H + pad], [pad, H + pad, pad, pad]];
      cur.forEach((on, si) => { if (on) total += (si % 2 ? pc.hf : pc.wf) * (pc.q || 1); });
      const lines = pts.map((q, si) => { const u = used[k + ':' + si]; const on = !!cur[si];
        return `<line x1="${q[0]}" y1="${q[1]}" x2="${q[2]}" y2="${q[3]}" stroke="${on ? '#2563eb' : u ? '#d1d5db' : '#94a3b8'}" stroke-width="${on ? 9 : 6}" stroke-linecap="round" ${u ? 'stroke-dasharray="4 5"' : ''} style="cursor:${u ? 'not-allowed' : 'pointer'}" ${u ? '' : `onclick="mqEdgeTap('${k}',${si})"`}><title>${u ? 'Already: ' + mqCcEsc(u) : MQ_EDGE_SIDES[si] + ' — ' + mqEdgeR2(si % 2 ? pc.hf : pc.wf) + ' ft'}</title></line>`; }).join('');
      const un = src.unit === 'ft' ? ' ft' : src.unit === 'mm' ? ' mm' : '"';
      const allOn = cur.every((v, si) => v || used[k + ':' + si]);
      return `<div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border:1px solid #e5e7eb;border-radius:10px;background:#fff">
        <div style="font-size:12px;font-weight:700;color:#111">${src.pieces.length > 1 ? `#${pc.i + 1} · ` : ''}${mqCcEsc(pc.w)} × ${mqCcEsc(pc.h)}${un}${(pc.q || 1) > 1 ? ` <span style="color:#166534">(×${pc.q})</span>` : ''}</div>
        <svg width="${W + pad * 2}" height="${H + pad * 2}" style="overflow:visible"><rect x="${pad}" y="${pad}" width="${W}" height="${H}" fill="#f1f5f9" rx="2"/>${lines}</svg>
        <button type="button" onclick="mqEdgeAll('${k}',${allOn ? 0 : 1})" style="font-size:12px;font-weight:600;border:1px solid #d1d5db;background:${allOn ? '#eff6ff' : '#fff'};border-radius:7px;padding:4px 9px;cursor:pointer;font-family:inherit">${allOn ? '✓ All edges' : 'All edges'}</button>
      </div>`;
    };
    const body = srcs.map(src => { if (src.pieces.length) any = true;
      return `<div style="margin:12px 0 4px;font-size:13px;font-weight:700;color:#374151">${mqCcEsc(src.label)}</div>` + (src.pieces.length
        ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px">${src.pieces.map(pc => pieceHTML(src, pc)).join('')}</div>`
        : `<div style="font-size:12.5px;color:#6b7280;line-height:1.45">You typed ${src.typed} sq ft here without sizes. Use the <span class="mq-calc-ico" aria-label="calculator"></span> calculator on that step to enter your sizes, then you can tap the edges.</div>`); }).join('');
    const card = `<div style="background:#fff;border-radius:16px;max-width:560px;width:100%;max-height:88vh;overflow-y:auto;padding:1.25rem 1.25rem 1rem;box-shadow:0 24px 60px rgba(0,0,0,.25)">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div style="font-size:18px;font-weight:800;color:#111">📐 ${mqCcEsc(it.name)}</div><button type="button" onclick="mqEdgeClose()" aria-label="Close" style="border:none;background:none;font-size:22px;line-height:1;cursor:pointer;color:#6b7280">×</button></div>
      <div style="font-size:13.5px;color:#4b5563;margin-top:4px;line-height:1.45">${any ? 'Tap each edge you want. We add up the lengths for you.' : ''}</div>
      ${any ? (() => { const sw = (c, dash) => `<svg width="26" height="8" style="flex:none"><line x1="3" y1="4" x2="23" y2="4" stroke="${c}" stroke-width="${c === '#2563eb' ? 7 : 5}" stroke-linecap="round" ${dash ? 'stroke-dasharray="4 5"' : ''}/></svg>`;
          const item = (svg, t) => `<span style="display:inline-flex;align-items:center;gap:6px">${svg}${t}</span>`;
          return `<div style="display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:12.5px;color:#4b5563">${item(sw('#94a3b8'), 'Not picked')}${item(sw('#2563eb'), 'Picked')}${Object.keys(used).length ? item(sw('#d1d5db', true), 'Already used by another option') : ''}</div>`; })() : ''}
      ${srcs.length ? body : `<div style="font-size:13.5px;color:#4b5563;margin-top:12px;line-height:1.5">Nothing was measured before this step yet. Enter your sizes in an earlier step (with the <span class="mq-calc-ico" aria-label="calculator"></span> calculator), or close this and type your lin ft.</div>`}
      <div style="position:sticky;bottom:-1rem;background:#fff;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;padding:10px 0 2px;border-top:1px solid #f1f5f9">
        <div style="font-size:15px;color:#111">Total: <b>${mqEdgeR2(total)} lin ft</b></div>
        <div style="display:flex;gap:8px">${any ? `<button type="button" onclick="mqEdgeClear()" style="font-size:13px;border:1px solid #d1d5db;background:#fff;border-radius:9px;padding:8px 12px;cursor:pointer;font-family:inherit">Clear</button>` : ''}<button type="button" onclick="${any ? 'mqEdgeDone()' : 'mqEdgeClose()'}" style="font-size:14px;font-weight:700;border:none;background:#2563eb;color:#fff;border-radius:9px;padding:9px 16px;cursor:pointer;font-family:inherit">${any ? 'Done' : 'OK'}</button></div>
      </div></div>`;
    document.getElementById('mq-edge-modal').innerHTML = card;
    c.srcs = srcs; c.used = used;
  }
  const mqEdgePieceSig = k => { const c = _mqEdgeCur; const [target, idx] = k.split('#'); const src = (c.srcs || []).find(s => s.target === target); const pc = src && src.pieces.find(x => String(x.i) === idx); return pc ? mqEdgeSig(pc) : ''; };
  window.mqEdgeTap = function(k, si) { const c = _mqEdgeCur; if (!c) return; const v = c.picks[k] || { sig: mqEdgePieceSig(k), e: [0, 0, 0, 0] }; v.e[si] = v.e[si] ? 0 : 1; c.picks[k] = v; mqEdgeRender(); };
  window.mqEdgeAll = function(k, on) { const c = _mqEdgeCur; if (!c) return; c.picks[k] = { sig: mqEdgePieceSig(k), e: [0, 1, 2, 3].map(si => on && !c.used[k + ':' + si] ? 1 : 0) }; mqEdgeRender(); };
  window.mqEdgeEvery = function() { const c = _mqEdgeCur; if (!c) return; (c.srcs || []).forEach(src => src.pieces.forEach(pc => { const k = `${src.target}#${pc.i}`; c.picks[k] = { sig: mqEdgeSig(pc), e: [0, 1, 2, 3].map(si => c.used[k + ':' + si] ? 0 : 1) }; })); mqEdgeRender(); };
  window.mqEdgeClear = function() { const c = _mqEdgeCur; if (!c) return; c.picks = {}; mqEdgeRender(); };
  window.mqEdgeDone = function() {
    const c = _mqEdgeCur; if (!c) return;
    const hit = mqCcFind(c.itemId); const { cat, it } = hit;
    let total = 0; const live = {};
    (c.srcs || []).forEach(src => src.pieces.forEach(pc => { const k = `${src.target}#${pc.i}`; const v = c.picks[k]; if (!v || !v.e.some(Boolean)) return; live[k] = { sig: mqEdgeSig(pc), e: v.e }; v.e.forEach((on, si) => { if (on) total += (si % 2 ? pc.hf : pc.wf) * (pc.q || 1); }); }));
    total = mqEdgeR2(total);
    mqEdgeSet(c.p, it.id, Object.keys(live).length ? { picks: live, tot: total } : null);
    const box = document.getElementById(mqEdgeTarget(c.p, cat, it));
    if (box) { box.value = total; box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true })); }
    if (cat.answer !== 'one') { const card = document.getElementById(`mq-${c.p}-ccc-${it.id}`); if (card) card.classList.toggle('on', total > 0); }
    const p = c.p; mqEdgeClose();
    try { window.mqCcSync(p); } catch(e) {}
  };

  function mqCcCardHTML(p, cat, it) {
    const safeName = mqCcEsc(it.name);
    const thumb = it.photoUrl
      ? `<img class="mq-spec-thumb" src="${mqCcAttr(it.photoUrl)}" alt="${safeName}" onmouseenter="mqHoverPreviewShow(this,'${mqCcAttr(it.photoUrl.replace(/\\/g,'\\\\').replace(/'/g,"\\'"))}','${mqCcAttr(it.name.replace(/\\/g,'\\\\').replace(/'/g,"\\'"))}')" onmouseleave="mqHoverPreviewHide()" onclick="event.stopPropagation();mqHoverPreviewHide();mqPhotoLightbox('${it.photoUrl.replace(/'/g,"\\'")}','${it.name.replace(/\\/g,'\\\\').replace(/'/g,"\\'")}')" onerror="this.outerHTML='<div class=\\'mq-spec-thumb-placeholder\\'>✨</div>'"/>`
      : `<div class="mq-spec-thumb-placeholder">✨</div>`;
    const featured = it.featured ? `<span class="mq-vpicker-featured-badge" style="background:${window._mqBadgeColor||'#f59e0b'}">🏆 ${(window._mqBadgeLabel||'Best seller').replace(/</g,'&lt;')}</span>` : '';
    const srcHit = it.how === 'opt' ? mqCcFind(it.src) : null;
    const auto = {
      base_lf: 'Uses your base cabinet length', upper_lf: 'Uses your upper cabinet length', all_lf: 'Uses your total cabinet length',
      island_lf: 'Uses your island length', crown_lf: 'Uses your crown moulding length', valance_lf: 'Uses your valance length',
      drawers: 'Uses your number of drawers', tallcabs: 'Uses your number of tall cabinets', ct_sqft: 'Uses your countertop square footage', ct_lf: 'Uses your countertop length',
      opt: srcHit ? `Uses your number of ${srcHit.it.unit || srcHit.it.name}` : '',
    }[it.how];
    const vars = it.variants || [];
    const varPills = vars.length ? `<div class="mq-cc-vars">${vars.map((v, vi) => `<button type="button" class="mq-cc-var${vi === 0 ? ' on' : ''}" id="mq-${p}-ccvb-${it.id}-${v.id}" onclick="event.stopPropagation();mqCcPickVariant('${p}','${it.id}','${v.id}')">${mqCcEsc(v.label)}<span class="mq-cc-var-n" id="mq-${p}-ccvn-${it.id}-${v.id}"></span></button>`).join('')}</div>
        <input type="hidden" id="mq-${p}-ccvs-${it.id}" value="${vars[0].id}"/>
        ${vars.map(v => `<input type="hidden" id="mq-${p}-ccv-${it.id}-${v.id}" value="0"/>`).join('')}` : '';
    const instHtml = it.inst ? `<select id="mq-${p}-ccsi-${it.id}" class="mq-cc-si" onclick="event.stopPropagation()" onchange="mqCcSiTouched('${p}','${it.id}')"><option value="supply">Supply only</option><option value="install">Supply + install</option></select>
        <input type="hidden" id="mq-${p}-ccsit-${it.id}" value=""/>${mqCcInstQtyHTML(p, it.id, it)}` : '';
    const control = vars.length
      ? `${varPills}<div class="mq-qty-ctrl">
          <button class="mq-qty-btn" type="button" aria-label="Less" onclick="event.stopPropagation();mqCcAdj('${p}','${it.id}',-1)">−</button>
          <input type="text" inputmode="decimal" id="mqcc-vq-${p}-${it.id}" value="0" oninput="mqCcVarTyped('${p}','${it.id}',this)" onclick="event.stopPropagation();this.select()" style="width:44px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none"/>
          <button class="mq-qty-btn" type="button" aria-label="More" onclick="event.stopPropagation();mqCcAdj('${p}','${it.id}',1)">+</button>
          ${it.entry ? calcBtn(`mqcc-vq-${p}-${it.id}`, it.entry, it.name) : ''}
        </div>
        <span style="font-size:11px;font-weight:600;color:#6b7280">${mqCcEsc(it.unit || 'quantity')}</span>${instHtml}`
      : it.how === 'each'
      ? `<div class="mq-qty-ctrl">
          <button class="mq-qty-btn" type="button" aria-label="Less" onclick="event.stopPropagation();mqCcAdj('${p}','${it.id}',-1)">−</button>
          <input type="text" inputmode="decimal" id="mq-${p}-ccq-${it.id}" value="0" onclick="event.stopPropagation();this.select()" style="width:44px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none"/>
          <button class="mq-qty-btn" type="button" aria-label="More" onclick="event.stopPropagation();mqCcAdj('${p}','${it.id}',1)">+</button>
          ${it.entry ? calcBtn(`mq-${p}-ccq-${it.id}`, it.entry, it.name) : ''}
        </div>
        <span style="font-size:11px;font-weight:600;color:#6b7280">${mqCcEsc(it.unit || 'quantity')}</span>${it.edges ? mqEdgeCtlHTML(p, cat, it) : ''}${instHtml}`
      : `<input type="checkbox" id="mq-${p}-cck-${it.id}" style="display:none"/>
        <button type="button" class="mq-cc-add" id="mq-${p}-cckb-${it.id}" onclick="event.stopPropagation();mqCcToggle('${p}','${it.id}')">+ Add</button>${instHtml}`;
    return `<div class="mq-spec-item mq-cc-card${!vars.length && !it.inst && !auto ? ' mq-spec-compact' : ''}" id="mq-${p}-ccc-${it.id}" data-cc-item="${it.id}">
        <div class="mq-spec-top">
          <div style="position:relative;flex-shrink:0" id="mq-${p}-ccimg-${it.id}">${thumb}${featured}</div>
          <div style="flex:1;min-width:0">
            <span class="mq-spec-name">${safeName}</span>
            ${it.desc ? `<div style="font-size:11px;color:#6b7280;margin-top:2px;line-height:1.3">${mqCcEsc(it.desc)}</div>` : ''}
            ${auto ? `<div style="font-size:11px;color:#166534;margin-top:6px;line-height:1.3">📐 ${auto}</div>` : ''}
          </div>
        </div>
        <div class="mq-spec-bottom${it.how === 'each' && !it.inst && !vars.length ? ' mq-solo' : ''}">${control}</div>
      </div>`;
  }

  // Every custom category step for one cabinet form (prefix 'c' or 'b').
  function mqCcSectionsHTML(p) {
    const cats = mqCcCatsFor(p);
    if (!cats.length) return '';
    const looseAt = mqBiLooseMap(p, cats);
    return MQ_CC_CSS + cats.map(cat => {
      const key = `${p}-cc-${cat.id}`;
      let body;
      if (cat.kind === 'meas') {
        // Nov 28 (Jordan): optional picture (e.g. how to measure) above the box; tap to zoom.
        const mimg = cat.img ? `<img class="mq-cc-mimg" src="${mqCcEsc(cat.img)}" alt="" loading="lazy" onerror="this.style.display='none'" onclick="window.mqPhotoLightbox && window.mqPhotoLightbox(this.src, ${mqCcEsc(JSON.stringify(cat.name))})" style="display:block;width:100%;max-width:420px;max-height:280px;object-fit:contain;border-radius:10px;border:1px solid #e5e7eb;background:#f9fafb;margin:0 0 14px;cursor:zoom-in"/>` : '';
        // A countertop step's box is built right in (no Measurements screen to move it from).
        const ctm = cat.qt === 'ct' ? (window._mqCtMeasures || []).find(m => m.id === cat.meas) : !cat.qt ? (window._mqCabMeasures || []).find(m => m.id === cat.meas) : null;
        body = `${mimg}<div class="mq-grid3 mq-cc-measstep" id="mq-${p}-ccm-${cat.id}">${ctm ? mqMeasFieldHTML(p, ctm) : ''}</div>${ctm ? '<div class="mq-meas-calchint" style="font-size:13px;color:#2563eb;font-weight:600;margin:12px 0 0;line-height:1.45"><span class="mq-calc-ico" aria-label="calculator"></span> Tap the calculator to add multiple sections and convert mm, inches or feet.</div>' : ''}`;
      } else if (cat.answer === 'one') {
        const opts = cat.items.map(it => ({
          value: it.id, label: it.name, photoUrl: it.photoUrl, featured: it.featured, icon: '✨', price: it.rate,
          visibleRooms: it.visibleRooms, groupName: it.groupName, groupOrder: it.groupOrder, groupDesc: it.groupDesc,
        }));
        let list = sortBadgeAndGroupItems(cat.required ? opts : [{ value: 'none', label: 'None', icon: '🚫' }, ...opts]);
        if (cat.manualOrder && !opts.some(o => o.groupName)) {
          const at = id => cat.items.findIndex(i => i.id === id);
          list = [...list.filter(o => o.value === 'none'), ...list.filter(o => o.value !== 'none').sort((a, b) => at(a.value) - at(b.value))];
        }
        // Badges ($/$$/$$$) only mean something for a plain price — a %
        // option's "rate" is a percentage, not dollars.
        list.forEach(o => { const hit = cat.items.find(i => i.id === o.value); if (hit && (hit.how === 'pct' || hit.later)) delete o.badge; });
        body = `${pickerRow(`mq-${p}-cc-${cat.id}`, list, null, cat.id)}
          <select id="mq-${p}-cc-${cat.id}" style="display:none">${list.map(o => `<option value="${o.value}">${mqCcEsc(o.label)}</option>`).join('')}</select>
          <div id="mq-${p}-ccdesc-${cat.id}" style="display:none;font-size:13.5px;color:#4b5563;margin-top:10px;line-height:1.45"></div>
          <div id="mq-${p}-ccqw-${cat.id}" style="display:none;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px">
            <label class="mq-label" id="mq-${p}-ccql-${cat.id}" style="margin:0">How many?</label>
            <div class="mq-qty-ctrl">
              <button class="mq-qty-btn" type="button" aria-label="Less" onclick="event.stopPropagation();mqCcAdj('${p}','${cat.id}',-1)">−</button>
              <input type="text" inputmode="decimal" id="mq-${p}-ccq-${cat.id}" value="0" onclick="event.stopPropagation();this.select()" style="width:44px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none"/>
              <button class="mq-qty-btn" type="button" aria-label="More" onclick="event.stopPropagation();mqCcAdj('${p}','${cat.id}',1)">+</button>
            </div>
            ${cat.items.some(i => i.entry === 'sqft') ? `<span id="mq-${p}-ccqc-sqft-${cat.id}" style="display:none">${calcBtn(`mq-${p}-ccq-${cat.id}`, 'sqft', cat.name)}</span>` : ''}
            ${cat.items.some(i => i.entry === 'linear') ? `<span id="mq-${p}-ccqc-linear-${cat.id}" style="display:none">${calcBtn(`mq-${p}-ccq-${cat.id}`, 'linear', cat.name)}</span>` : ''}
            <span id="mq-${p}-ccqu-${cat.id}" style="font-size:12px;font-weight:600;color:#6b7280"></span>
          </div>
          ${cat.items.filter(i => i.edges).map(i => `<div class="mq-edge-one" data-edge-item="${i.id}" style="display:none">${mqEdgeCtlHTML(p, cat, i)}</div>`).join('')}
          ${cat.items.some(i => i.inst) ? `<div id="mq-${p}-ccsiw-${cat.id}" style="display:none;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px">
            <label class="mq-label" style="margin:0">Installation</label>
            <select id="mq-${p}-ccsi-${cat.id}" class="mq-cc-si" style="margin:0" onclick="event.stopPropagation()" onchange="mqCcSiTouched('${p}','${cat.id}')"><option value="supply">Supply only</option><option value="install">Supply + install</option></select>
            <input type="hidden" id="mq-${p}-ccsit-${cat.id}" value=""/>
          </div>${cat.items.some(i => i.inst && ['count', 'sqft', 'lft'].includes(i.inst.how)) ? mqCcInstQtyHTML(p, cat.id, null) : ''}` : ''}`;
      } else {
        // Groups (from My Products) become small headings; ungrouped last.
        const names = [...new Set(cat.items.filter(i => i.groupName).sort((a, b) => (a.groupOrder || 0) - (b.groupOrder || 0)).map(i => i.groupName))];
        const buckets = names.map(n => ({ name: n, desc: (cat.items.find(i => i.groupName === n && i.groupDesc) || {}).groupDesc || '', items: cat.items.filter(i => i.groupName === n) }));
        const loose = cat.items.filter(i => !i.groupName);
        if (loose.length) buckets.push({ name: names.length ? 'Other' : '', desc: '', items: loose });
        body = buckets.map((b, bi) => `<div class="mq-cc-group" data-cc-group="${bi}">
            ${b.name ? `<div class="mq-cc-group-title">${mqCcEsc(b.name)}</div>${b.desc ? `<div class="mq-cc-group-desc">${mqCcEsc(b.desc)}</div>` : ''}` : ''}
            ${mqHscrollWrap(`${p}-cc-${cat.id}-g${bi}`, 'mq-cc-items', b.items.map(it => mqCcCardHTML(p, cat, it)).join(''))}
          </div>`).join('');
      }
      return `<div class="mq-sec mq-cc-sec" id="mq-${key}-sec" data-mq-cc="${cat.id}" onclick="mqOpenIfClosed('${key}')">
        ${collapsibleHeader(key, mqCcEsc(cat.name))}
        ${cat.description && !window._mqFxOn ? `<div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">${mqCcEsc(cat.description)}</div>` : ''}
        <div id="mq-${key}-body" style="display:none">${body}${(looseAt[cat.id] || []).length ? `<div class="mq-grid3" style="margin-top:14px">${looseAt[cat.id].map(m => mqMeasFieldHTML(p, m)).join('')}</div><div class="mq-meas-calchint" style="font-size:13px;color:#2563eb;font-weight:600;margin:12px 0 0;line-height:1.45"><span class="mq-calc-ico" aria-label="calculator"></span> Tap the calculator to add multiple sections and convert mm, inches or feet.</div>` : ''}
          <div class="mq-cc-req" id="mq-${p}-ccreq-${cat.id}" style="display:none">${cat.kind === 'meas' ? 'Please enter a number to continue.' : cat.answer === 'one' ? 'Please choose an option to continue.' : 'Please add at least one option to continue.'}</div>
        </div>
      </div>`;
    }).join('');
  }

  window.mqCcPickVariant = function(p, itemId, vid) {
    const el = document.getElementById(`mq-${p}-ccvs-${itemId}`);
    if (!el) return;
    el.value = vid;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  // Typing in (or the measuring calculator filling) a variant option's box
  // sets the count of whichever variant is showing.
  window.mqCcVarTyped = function(p, itemId, box) {
    const hit = mqCcFind(itemId);
    if (!hit) return;
    const h = document.getElementById(`mq-${p}-ccv-${itemId}-${mqCcVarCur(p, hit.it)}`);
    if (!h) return;
    const v = parseFloat(box.value);
    h.value = isNaN(v) || v < 0 ? '0' : mqCcQtyText(v);
    h.dispatchEvent(new Event('input', { bubbles: true }));
  };
  window.mqCcSiTouched = function(p, key) {
    const t = document.getElementById(`mq-${p}-ccsit-${key}`);
    if (t) t.value = '1';
    try { mqCcInstQtyShow(p); } catch (e) {}
  };
  // Nov 18 (Jordan): installation priced its own way -- per door the customer
  // counts, per sq ft / lin ft they enter, or per one of the quote's
  // measurements -- not only "the same count as the option".
  function mqCcInstOwn(inst) { return !!inst && (inst.how === 'count' || inst.how === 'sqft' || inst.how === 'lft'); }
  function mqCcInstWord(inst) { return inst.how === 'sqft' ? 'square feet' : inst.how === 'lft' ? 'linear feet' : (inst.unit || 'items'); }
  function mqCcInstAsk(inst, name) { return inst.label || (inst.how === 'sqft' ? 'How many square feet need installing?' : inst.how === 'lft' ? 'How many linear feet need installing?' : `How many ${inst.unit || 'of these'} need installing?`); }
  function mqCcInstQtyHTML(p, key, it) {
    if (it && !mqCcInstOwn(it.inst)) return '';
    const ask = it ? mqCcInstAsk(it.inst, it.name) : '';
    const word = it ? mqCcInstWord(it.inst) : '';
    const entry = it ? (it.inst.how === 'sqft' ? 'sqft' : it.inst.how === 'lft' ? 'linear' : '') : '';
    return `<div class="mq-cc-instq" id="mq-${p}-ccsiqw-${key}" style="display:none;margin-top:8px;padding-top:8px;border-top:1px dashed #e5e7eb" onclick="event.stopPropagation()">
        <div id="mq-${p}-ccsiql-${key}" style="font-size:12px;color:#4b5563;margin-bottom:5px">${mqCcEsc(ask)}</div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><div class="mq-qty-ctrl">
          <button class="mq-qty-btn" type="button" aria-label="Less" onclick="event.stopPropagation();mqCcInstAdj('${p}','${key}',-1)">−</button>
          <input type="text" inputmode="decimal" id="mq-${p}-ccsiq-${key}" value="0" onclick="event.stopPropagation();this.select()" style="width:52px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none"/>
          <button class="mq-qty-btn" type="button" aria-label="More" onclick="event.stopPropagation();mqCcInstAdj('${p}','${key}',1)">+</button>
        </div>${entry ? calcBtn(`mq-${p}-ccsiq-${key}`, entry, it.name) : ''}<span id="mq-${p}-ccsiqu-${key}" style="font-size:12px;font-weight:600;color:#6b7280">${mqCcEsc(word)}</span></div>
      </div>`;
  }
  window.mqCcInstAdj = function(p, key, delta) {
    const el = document.getElementById(`mq-${p}-ccsiq-${key}`); if (!el) return;
    el.value = mqCcQtyText(Math.max(0, Math.round(((parseFloat(el.value) || 0) + delta) * 100) / 100));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  function mqCcInstQtyShow(p) {
    mqCcCatsFor(p).forEach(cat => {
      if (cat.answer === 'one') {
        const box = document.getElementById(`mq-${p}-ccsiqw-${cat.id}`); if (!box) return;
        const sel = document.getElementById(`mq-${p}-cc-${cat.id}`);
        const it = cat.items.find(i => i.id === (sel && sel.value));
        const on = !!it && mqCcInstOwn(it.inst) && mqCcWantsInstall(p, cat, it);
        box.style.display = on ? 'block' : 'none';
        if (on) {
          const l = document.getElementById(`mq-${p}-ccsiql-${cat.id}`); if (l) l.textContent = mqCcInstAsk(it.inst, it.name);
          const u = document.getElementById(`mq-${p}-ccsiqu-${cat.id}`); if (u) u.textContent = mqCcInstWord(it.inst);
        }
        return;
      }
      cat.items.forEach(it => {
        const box = document.getElementById(`mq-${p}-ccsiqw-${it.id}`); if (!box) return;
        box.style.display = mqCcInstOwn(it.inst) && mqCcWantsInstall(p, cat, it) && mqCcPickedRaw(p, cat, it) ? 'block' : 'none';
      });
    });
  }
  window.mqCcAdj = function(p, id, delta) {
    const vh = mqCcFind(id);
    if (vh && vh.it.variants && vh.it.variants.length) {
      const h = document.getElementById(`mq-${p}-ccv-${id}-${mqCcVarCur(p, vh.it)}`);
      if (!h) return;
      h.value = mqCcQtyText(Math.max(0, Math.round(((parseFloat(h.value) || 0) + delta) * 100) / 100));
      h.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const el = document.getElementById(`mq-${p}-ccq-${id}`);
    if (!el) return;
    const next = Math.max(0, Math.round(((parseFloat(el.value) || 0) + delta) * 100) / 100);
    el.value = mqCcQtyText(next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  window.mqCcToggle = function(p, itemId) {
    const cb = document.getElementById(`mq-${p}-cck-${itemId}`);
    if (!cb) return;
    cb.checked = !cb.checked;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Brings everything on screen in line with the current answers and project
  // type: which steps/cards show (project type + show-if rules), the "added"
  // look on cards, and the count box for a per-unit pick-one option.
  function mqCcAnchorEl(p, key) {
    const ids = {
      measuring: [`mq-${p}-measuring-sec`], si: [`mq-${p}-si-field`],
      // Focused layout splits doors into their own step right after this one.
      selections: [`mq-${p}-cabinet-doors-sec`, `mq-${p}-cabinet-selections-sec`],
      measurements: [`mq-${p}-cabinet-measurements-sec`], drawers: [`mq-${p}-drawers-sec`],
      tallcabs: [`mq-${p}-tallcabs-sec`], trim: [`mq-${p}-trim-sec`], specialty: [`mq-${p}-specialty-sec`],
      // Both tab: after the whole countertop part. Cabinets tab has none, so
      // it falls back to the end of the cabinet steps.
      countertops: p === 'b' ? ['mq-b-countertop-details-sec'] : p === 'ct' ? ['mq-ct-surfaces-sec'] : [],
    }[key] || [];
    for (const id of ids) { const e = document.getElementById(id); if (e) return e; }
    return null;
  }
  // Puts each custom step right after the built-in step the shop picked.
  // Only moves a step when it's out of place, so normally this does nothing.
  function mqCcPlace(p) {
    const cats = mqCcCatsFor(p);
    const last = {};
    const placed = new Set();
    // Steps placed after a built-in step, each followed by any steps placed
    // after it (and so on), in the shop's Pricing-tab order.
    // Countertop steps on the Both tab always sit after the countertop part.
    const aftOf = c => (p === 'b' && c.qt === 'ct' && !String(c.after || '').startsWith('cc:')) ? 'countertops' : c.after;
    const chain = key => cats.filter(c => aftOf(c) === key && !placed.has(c.id)).flatMap(c => { placed.add(c.id); return [c, ...chain('cc:' + c.id)]; });
    MQ_CC_ANCHORS.forEach((key, ki) => {
      const group = chain(key);
      if (key === 'countertops') group.push(...cats.filter(c => !placed.has(c.id))); // anything left (e.g. a loop) goes last
      if (!group.length) return;
      let ref = null;
      for (let k = ki; k >= 0 && !ref; k--) ref = last[MQ_CC_ANCHORS[k]] || mqCcAnchorEl(p, MQ_CC_ANCHORS[k]);
      if (!ref || !ref.parentNode) return;
      group.forEach(c => {
        const node = document.getElementById(`mq-${p}-cc-${c.id}-sec`);
        if (!node) return;
        // Countertop measurements (if any) go just before the first countertop step.
        const cm = c.qt === 'ct' && !placed.has('__ctmeas') ? document.getElementById(`mq-${p}-ctmeas-sec`) : null;
        if (cm) { placed.add('__ctmeas'); if (ref.nextElementSibling !== cm) ref.parentNode.insertBefore(cm, ref.nextSibling); ref = cm; }
        if (ref.nextElementSibling !== node) ref.parentNode.insertBefore(node, ref.nextSibling);
        ref = node;
        // Its own Measurements step (if it has one) stays glued right after it.
        const ma = document.getElementById(`mq-${p}-measat-${c.id}-sec`);
        if (ma) { if (ref.nextElementSibling !== ma) ref.parentNode.insertBefore(ma, ref.nextSibling); ref = ma; }
      });
      last[key] = ref;
    });
  }
  // The built-in pickers re-show their own chips whenever they refresh
  // (project type, door change, collections) — run our tie rules after.
  function mqCcHookPickers() {
    if (window._mqCcHooked || typeof window.mqRefreshAllPickerVisibility !== 'function') return;
    const orig = window.mqRefreshAllPickerVisibility;
    window.mqRefreshAllPickerVisibility = function(p) {
      const r = orig.apply(this, arguments);
      try { if (p === 'c' || p === 'b' || p === 'ct' || mqIsQt(p)) window.mqCcSync(p); } catch(e) {}
      return r;
    };
    window._mqCcHooked = true;
  }

  // Nov 2026 (Jordan): a measurement and the step priced from it act as one
  // -- each measurement sits at the bottom of the first visible step whose
  // options use it ("Wall paint finishes" -> its "Wall area" box), and only
  // measurements no visible step uses stay on the Measurements screen (which
  // hides when it's empty). Same inputs/ids, just moved, so pricing, saved
  // quotes and the calculator don't change.
  function mqQtMeasPlace(p, cats, room) {
    const q = mqQtOfPrefix(p);
    const ms = (q && q.measures) || [];
    const msec = document.getElementById(`mq-${p}-meas-sec`);
    if (!ms.length || !msec) return;
    const home = msec.querySelector('.mq-grid3');
    if (!home) return;
    const shown = cats.filter(c => { const s = document.getElementById(`mq-${p}-cc-${c.id}-sec`); return s && s.style.display !== 'none'; })
      .map(c => ({ c, sec: document.getElementById(`mq-${p}-cc-${c.id}-sec`) }))
      .sort((a, b) => (a.sec.compareDocumentPosition(b.sec) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
    // Each step priced from a measurement gets its own "Measurements" step
    // right after it (its next step, always), built like the original one.
    const secOf = c => {
      const step = document.getElementById(`mq-${p}-cc-${c.id}-sec`);
      if (!step) return null;
      const key = `${p}-measat-${c.id}`;
      let ns = document.getElementById(`mq-${key}-sec`);
      if (!ns) {
        const tmp = document.createElement('div');
        tmp.innerHTML = `<div class="mq-sec mq-measat-sec" id="mq-${key}-sec" style="display:none" onclick="mqOpenIfClosed('${key}')">${collapsibleHeader(key, 'Measurements')}<div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">📐 Enter your measurements — your estimate is worked out from these.</div><div id="mq-${key}-body" style="display:none"><div class="mq-cc-measguide"></div><div class="mq-grid3"></div><div class="mq-meas-calchint" style="font-size:13px;color:#2563eb;font-weight:600;margin:12px 0 0;line-height:1.45"><span class="mq-calc-ico" aria-label="calculator"></span> Tap the calculator to add multiple sections and convert mm, inches or feet.</div></div></div>`;
        ns = tmp.firstElementChild;
      }
      if (step.nextElementSibling !== ns) step.after(ns);
      return ns;
    };
    // A measurement box only shows once an option that uses it is picked
    // (Jordan, Nov 2026: only Ceiling added -> don't ask for trim length).
    // Pick-one steps: only the chosen option's measurement — None asks for nothing.
    const usesM = (it, m) => ((it.how === 'meas' && it.meas === m.id) || (it.inst && it.inst.how === 'meas' && it.inst.meas === m.id)) && mqCcRoomOk(it, room);
    const wantsM = (c, m) => {
      if (c.answer === 'one') {
        const sel = document.getElementById(`mq-${p}-cc-${c.id}`);
        const v = sel ? sel.value : '';
        const picked = v && c.items.find(it => it.id === v);
        // "None" (or nothing picked yet) asks for nothing (Jordan, Dec 1).
        return picked ? usesM(picked, m) : false;
      }
      return c.items.some(it => usesM(it, m) && mqCcItemOn(p, c, it, room, 0) && mqCcPickedRaw(p, c, it));
    };
    const used = new Set();
    const nextLbl = {};
    let measChanged = false;
    ms.forEach(m => {
      const f = document.getElementById(`mq-${p}-measf-${m.id}`);
      if (!f) return;
      // Owned by a measurement step: always in that step.
      const own = cats.find(c => c.kind === 'meas' && c.meas === m.id);
      const ownBox = own && document.getElementById(`mq-${p}-ccm-${own.id}`);
      if (ownBox) { if (f.parentNode !== ownBox) ownBox.appendChild(f); f.style.display = ''; return; }
      const rel = shown.filter(x => x.c.items.some(it => usesM(it, m)));
      const hit = rel.find(x => wantsM(x.c, m)) || rel[0];
      const box = hit && secOf(hit.c);
      const dest = box ? box.querySelector('.mq-grid3') : home;
      if (f.parentNode !== dest) dest.appendChild(f);
      // Nov 29 (Jordan, Glass → Windshields asked for mirror/railing sizes):
      // a measurement that only options of OTHER project types (or hidden
      // steps) use isn't asked for. Only measurements no option uses at all
      // stay on the plain Measurements screen.
      const usedSomewhere = cats.some(c => (c.items || []).some(it => (it.how === 'meas' && it.meas === m.id) || (it.inst && it.inst.how === 'meas' && it.inst.meas === m.id)));
      // Dec 1 (Jordan): a measurement no option prices from isn't asked for at
      // all (it used to sit on the plain Measurements screen).
      const on = box ? wantsM(hit.c, m) : false;
      f.style.display = on ? '' : 'none';
      if (box && on) { used.add(box); (nextLbl[hit.c.id] = nextLbl[hit.c.id] || []).push(m.label || 'measurement'); }
    });
    // Dec 2026 (Jordan): when a pick means measurements come next, say so in
    // the step itself — "📏 Next, we'll ask for: Door area".
    cats.forEach(c => {
      const body = document.getElementById(`mq-${p}-cc-${c.id}-body`); if (!body) return;
      let n = document.getElementById(`mq-${p}-ccmn-${c.id}`);
      const L = nextLbl[c.id];
      if (!L || !L.length) { if (n) n.style.display = 'none'; return; }
      if (!n) { n = document.createElement('div'); n.id = `mq-${p}-ccmn-${c.id}`; n.className = 'mq-cc-mnext'; body.appendChild(n); }
      const txt = `📏 Next, we'll ask for your measurement${L.length > 1 ? 's' : ''}: ${L.join(', ')}.`;
      if (n.textContent !== txt) n.textContent = txt;
      n.style.display = '';
    });
    // Keep each one glued right after its step, and shown only when it has boxes.
    document.querySelectorAll(`[id^="mq-${p}-measat-"][id$="-sec"]`).forEach(b => {
      const step = document.getElementById(b.id.replace(`-measat-`, '-cc-'));
      if (step && step.nextElementSibling !== b) step.after(b);
      const disp = used.has(b) && [...b.querySelector('.mq-grid3').children].some(x => x.style.display !== 'none') ? '' : 'none';
      if (b.style.display !== disp) { b.style.display = disp; measChanged = true; }
    });
    // Focused layout: a Measurements step just came or went -> refresh the
    // "Step X of Y" count and side list (not while the customer is typing).
    if (measChanged && window._mqFxOn && typeof window.mqFxApply === 'function') setTimeout(() => window.mqFxApply(p), 0);
    // The "how to measure" pictures go with the first group of measurements.
    const guide = document.getElementById(`mq-${p}-meas-guide`);
    if (guide) {
      const homeHas = home.children.length > 0;
      const firstBox = homeHas ? null : [...used].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1)[0];
      const gDest = firstBox ? firstBox.querySelector('.mq-cc-measguide') : home.parentNode;
      if (guide.parentNode !== gDest) { if (firstBox) gDest.appendChild(guide); else home.parentNode.insertBefore(guide, home); }
      // ...and every later Measurements step shows the same pictures again.
      document.querySelectorAll(`[id^="mq-${p}-measat-"][id$="-sec"]`).forEach(b => {
        const h = b.querySelector('.mq-cc-measguide');
        if (!h) return;
        let cp = h.querySelector('.mq-mg-copy');
        if (b === firstBox || !used.has(b)) { if (cp) cp.remove(); return; }
        if (!cp) { cp = document.createElement('div'); cp.className = 'mq-mg-copy'; h.appendChild(cp); }
        if (cp.innerHTML !== guide.innerHTML) cp.innerHTML = guide.innerHTML;
        cp.style.cssText = guide.style.cssText;
      });
    }
    msec.style.display = [...home.children].some(x => x.style.display !== 'none') ? '' : 'none';
  }
  window.mqCcSync = function(p) {
    if (!(p === 'c' || p === 'b' || p === 'ct' || mqIsQt(p))) return;
    const cats = mqCcCatsFor(p);
    if (!cats.length) return;
    try { mqEdgeRecheck(p); } catch(e) { console.warn('edges', e); }
    mqCcHookPickers();
    const before = window.mqGetVisibleSections ? window.mqGetVisibleSections(p).map(s => s.id).join('|') : '';
    // Whatever the customer is typing in keeps the cursor even if a step moves.
    const focusEl = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) ? document.activeElement : null;
    let focusSel = null; try { focusSel = focusEl ? focusEl.selectionStart : null; } catch(e) { focusSel = null; }
    mqCcPlace(p);
    const room = mqCcRoom(p);
    let changed = false, reshow = false;
    // What each linked option last saw, so it's only auto-picked when the
    // customer's other pick actually changes. While the multi-project cart
    // puts a saved project back, just remember the state (`adopt`) so their
    // own earlier choices aren't overwritten.
    window._mqCcTieState = window._mqCcTieState || {};
    const tieState = window._mqCcTieState[p] = window._mqCcTieState[p] || {};
    const adopt = !!window._mqCcRestoring;
    cats.forEach(cat => {
      const sec = document.getElementById(`mq-${p}-cc-${cat.id}-sec`);
      if (!sec) return;
      const want = mqCcCatOn(p, cat, room, 0) ? '' : 'none';
      if (sec.style.display !== want) { sec.style.display = want; changed = true; }
      if (cat.answer === 'one') {
        const selId = `mq-${p}-cc-${cat.id}`;
        let sel = document.getElementById(selId);
        // Options tied to another pick (e.g. only with Cherry doors): hide
        // the chip, and move off it if it was the one selected.
        let selTiedOut = false;
        cat.items.forEach(it2 => {
          const chip = document.querySelector(`[data-vpicker-for="${selId}"][data-value="${it2.id}"]`);
          if (!chip) return;
          if (!mqCcTieOk(p, it2.tie)) {
            chip.style.display = 'none'; chip.dataset.mqCcTied = '1';
            if (sel && sel.value === it2.id) selTiedOut = true;
          } else if (chip.dataset.mqCcTied) { delete chip.dataset.mqCcTied; reshow = true; }
        });
        if (selTiedOut && window.mqPickVisual) {
          const chips = [...document.querySelectorAll(`[data-vpicker-for="${selId}"]`)];
          const next = chips.find(c => c.getAttribute('data-value') === 'none') || chips.find(c => c.style.display !== 'none');
          const btn = next && next.querySelector('.mq-vpicker-select-btn');
          if (btn) window.mqPickVisual(selId, btn);
        }
        // Like crown with doors: when the customer's pick (e.g. Maple doors)
        // makes a linked option available, choose it for them. Only when
        // that set changes, so they can still pick something else after.
        const linked = cat.items.filter(i => i.tie && mqCcRoomOk(i, room) && mqCcTieOk(p, i.tie)).map(i => i.id);
        const sig = linked.join(',');
        if (tieState[cat.id] !== sig) {
          tieState[cat.id] = sig;
          if (!adopt && linked.length && sel && sel.value !== linked[0] && window.mqPickVisual) {
            const chip = document.querySelector(`[data-vpicker-for="${selId}"][data-value="${linked[0]}"]`);
            const btn = chip && chip.querySelector('.mq-vpicker-select-btn');
            if (btn) window.mqPickVisual(selId, btn);
          }
        }
        const it = cat.items.find(i => i.id === (sel && sel.value));
        // The picked option's description (Nov 2026: pick-one options never
        // showed theirs) -- right above its "How many?".
        const dsc = document.getElementById(`mq-${p}-ccdesc-${cat.id}`);
        if (dsc) { dsc.textContent = (it && it.desc) || ''; dsc.style.display = it && it.desc ? 'block' : 'none'; }
        const qw = document.getElementById(`mq-${p}-ccqw-${cat.id}`);
        if (qw) qw.style.display = (it && it.how === 'each') ? 'flex' : 'none';
        const qu = document.getElementById(`mq-${p}-ccqu-${cat.id}`);
        if (qu) qu.textContent = (it && it.unit) || '';
        const siw = document.getElementById(`mq-${p}-ccsiw-${cat.id}`);
        if (siw) siw.style.display = (it && it.inst) ? 'flex' : 'none';
        mqCcSiFollow(p, cat.id);
        const ql = document.getElementById(`mq-${p}-ccql-${cat.id}`);
        if (ql) ql.textContent = it && it.entry === 'sqft' ? 'How many square feet?' : (it && it.entry === 'linear' ? 'How many linear feet?' : 'How many?');
        ['sqft', 'linear'].forEach(m => { const c = document.getElementById(`mq-${p}-ccqc-${m}-${cat.id}`); if (c) c.style.display = (it && it.entry === m) ? 'inline-flex' : 'none'; });
        const req1 = document.getElementById(`mq-${p}-ccreq-${cat.id}`);
        if (req1 && req1.style.display !== 'none' && mqCcAnswered(p, cat)) req1.style.display = 'none';
        return;
      }
      cat.items.forEach(it => {
        if (!it.tie) return;
        // Linked option: added for them when its pick appears, taken off
        // again when it goes away. Per-unit ones just appear with a count
        // of 0 (the customer enters how many) and are cleared when it goes.
        const ok = mqCcRoomOk(it, room) && mqCcTieOk(p, it.tie);
        const prev = tieState['i' + it.id];
        tieState['i' + it.id] = ok;
        if (adopt || prev === ok || (!ok && prev === undefined)) return;
        const el = it.how === 'each' ? document.getElementById(`mq-${p}-ccq-${it.id}`) : document.getElementById(`mq-${p}-cck-${it.id}`);
        if (!el) return;
        if (it.how === 'each') { if (ok || !(parseFloat(el.value) > 0)) return; el.value = '0'; }
        else { if (el.checked === ok) return; el.checked = ok; }
        el.dispatchEvent(new Event(it.how === 'each' ? 'input' : 'change', { bubbles: true }));
      });
      cat.items.forEach(it => {
        const card = document.getElementById(`mq-${p}-ccc-${it.id}`);
        if (!card) return;
        card.style.display = mqCcItemOn(p, cat, it, room, 0) ? '' : 'none';
        const on = mqCcPickedRaw(p, cat, it);
        card.classList.toggle('on', on);
        if (it.inst) mqCcSiFollow(p, it.id);
        if (it.variants && it.variants.length) {
          const cur = mqCcVarCur(p, it);
          it.variants.forEach(v => {
            const b = document.getElementById(`mq-${p}-ccvb-${it.id}-${v.id}`);
            if (b) b.classList.toggle('on', v.id === cur);
            const n = document.getElementById(`mq-${p}-ccvn-${it.id}-${v.id}`);
            const q = mqCcVarQty(p, it, v.id);
            if (n) n.textContent = q > 0 ? '×' + mqCcQtyText(q) : '';
          });
          const box = document.getElementById(`mqcc-vq-${p}-${it.id}`);
          if (box && document.activeElement !== box) box.value = mqCcQtyText(mqCcVarQty(p, it, cur));
          // The card shows the picked variant's own photo when it has one.
          const v = it.variants.find(x => x.id === cur);
          const wrap = document.getElementById(`mq-${p}-ccimg-${it.id}`);
          const url = (v && v.photoUrl) || it.photoUrl;
          if (wrap && wrap.dataset.shown !== url) {
            wrap.dataset.shown = url;
            wrap.innerHTML = url
              ? `<img class="mq-spec-thumb" src="${mqCcAttr(url)}" alt="" onclick="event.stopPropagation();mqPhotoLightbox('${url.replace(/'/g,"\\'")}','')" onerror="this.outerHTML='<div class=\\'mq-spec-thumb-placeholder\\'>✨</div>'"/>`
              : `<div class="mq-spec-thumb-placeholder">✨</div>`;
          }
        }
        const btn = document.getElementById(`mq-${p}-cckb-${it.id}`);
        if (btn) btn.textContent = on ? '✓ Added' : '+ Add';
      });
      const req = document.getElementById(`mq-${p}-ccreq-${cat.id}`);
      if (req && req.style.display !== 'none' && mqCcAnswered(p, cat)) req.style.display = 'none';
      sec.querySelectorAll('.mq-cc-group').forEach(g => {
        g.style.display = [...g.querySelectorAll('.mq-cc-card')].some(c => c.style.display !== 'none') ? '' : 'none';
      });
    });
    // A chip that was hidden only by a tie rule is shown again by the
    // pickers' own refresh (which knows about project types and collections).
    if (reshow && !window._mqCcReshowing && window.mqRefreshAllPickerVisibility) {
      window._mqCcReshowing = true;
      try { window.mqRefreshAllPickerVisibility(p); } finally { window._mqCcReshowing = false; }
    }
    try { mqCcInstQtyShow(p); } catch (e) {}
    if (mqIsQt(p)) { try { mqQtMeasPlace(p, cats, room); } catch(e) { console.warn('measurement placement', e); } }
    if (focusEl && document.activeElement !== focusEl && document.contains(focusEl)) { try { focusEl.focus({ preventScroll: true }); if (focusSel != null && focusEl.setSelectionRange) focusEl.setSelectionRange(focusSel, focusSel); } catch(e) {} }
    if (!changed && window.mqGetVisibleSections && window.mqGetVisibleSections(p).map(s => s.id).join('|') !== before) changed = true;
    if (changed && window.mqRenumberSteps) {
      window.mqRenumberSteps(p);
      if (window.mqUpdateStepFocus) window.mqUpdateStepFocus(p);
    }
    if (window.mqUpdateAllPickerArrows) window.mqUpdateAllPickerArrows();
  };

  // An option's Supply only / Supply + install box starts on whatever the
  // customer answered in the "Supply + install" step and keeps following
  // it until they change that option's box themselves.
  function mqCcSiFollow(p, key) {
    const sel = document.getElementById(`mq-${p}-ccsi-${key}`);
    const touched = document.getElementById(`mq-${p}-ccsit-${key}`);
    if (!sel || (touched && touched.value === '1')) return;
    const want = mqCcProjectSi(p);
    if (sel.value !== want) sel.value = want;
  }

  // Dec 2026 (Jordan): with 2+ project types the customer has to pick one
  // ("Please choose one…") instead of silently getting the first.
  function mqRoomPh(list) { return (list || []).length > 1 ? '<option value="" disabled selected>Please choose one…</option>' : ''; }
  window.mqRoomPh = mqRoomPh;
  // Project type CARDS (Dec 2026, Jordan): with 2–9 project types they're
  // shown as picture cards instead of the dropdown, nothing picked until
  // the customer taps one. The <select> stays (hidden) and is still what
  // every price / step / save reads — a card just sets it.
  function mqRoomCards(prefix, list) {
    list = list || [];
    if (list.length < 2 || list.length > 9) return '';
    const imgs = list.map(r => (window.mqRoomCover ? window.mqRoomCover(r) : '') || '');
    // No photo: the quote type's own icon on a soft brand-colour tile holds
    // the space (Jordan, Dec 2026), so every card keeps the same shape.
    const q = (typeof mqQtOfPrefix === 'function') ? mqQtOfPrefix(prefix) : null;
    const ph = `<span class="mq-room-card-ph">${mqQtIconSvg(q && q.icon ? q.icon : 'grid', 34)}</span>`;
    return `<div class="mq-room-cards mq-room-cards-${list.length}" id="mq-${prefix}-room-cards" role="radiogroup" aria-label="Project type">${list.map((r, i) => {
      const img = imgs[i];
      return `<button type="button" class="mq-room-card" role="radio" aria-checked="false" data-rid="${mqCcAttr(r.id)}" onclick="mqRoomCardPick('${prefix}','${mqCcAttr(r.id)}')"><span class="mq-room-card-img">${img ? `<img src="${mqCcAttr(img)}" alt="" loading="lazy" onerror="this.remove()"/>` : ''}${ph}<span class="mq-room-card-check" aria-hidden="true">✓</span></span><span class="mq-room-card-name">${mqCcEsc(r.name)}</span></button>`;
    }).join('')}</div>`;
  }
  window.mqRoomCardPick = function(prefix, id) {
    const sel = document.getElementById(`mq-${prefix}-room`);
    if (!sel || sel.value === id) { mqRoomCardsSync(prefix); return; }
    try { window._mqPrevRoomId = window._mqPrevRoomId || {}; window._mqPrevRoomId[prefix] = sel.value; } catch (e) {}
    sel.value = id;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    mqRoomCardsSync(prefix);
  };
  function mqRoomCardsSync(prefix) {
    const box = document.getElementById(`mq-${prefix}-room-cards`);
    const sel = document.getElementById(`mq-${prefix}-room`);
    if (!box || !sel) return;
    sel.classList.add('mq-room-sel-cards');
    // Photos: filled in here (the cover-photo rules load after the first draw).
    if (window.mqRoomCover && !box.dataset.imgs) {
      box.dataset.imgs = '1';
      let any = false;
      box.querySelectorAll('.mq-room-card').forEach(b => {
        const r = (window._mqRoomTypes || []).find(x => x.id === b.dataset.rid);
        const u = r ? window.mqRoomCover(r) : '';
        const holder = b.querySelector('.mq-room-card-img');
        if (u && holder && !holder.querySelector('img')) { const im = document.createElement('img'); im.alt = ''; im.loading = 'lazy'; im.onerror = () => im.remove(); im.src = u; holder.insertBefore(im, holder.firstChild); }
      });
    }
    box.querySelectorAll('.mq-room-card').forEach(b => { const on = b.dataset.rid === sel.value; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
    box.classList.toggle('mq-room-need', sel.classList.contains('mq-room-need'));
  }
  window.mqRoomCardsSync = mqRoomCardsSync;
  // true = a project type is chosen (or there's nothing to choose).
  window.mqRoomCheck = function(p, show) {
    const sel = document.getElementById(`mq-${p}-room`);
    if (!sel || sel.value || !sel.querySelector('option[value=""]')) return true;
    const wrap = sel.offsetParent || (sel.closest && sel.closest('.mq-sec'));
    if (!wrap) return true; // not on screen for this quote
    if (show !== false) {
      const req = document.getElementById(`mq-${p}-room-req`);
      if (req) req.style.display = 'block';
      sel.classList.add('mq-room-need');
      try { mqRoomCardsSync(p); const cb = document.getElementById(`mq-${p}-room-cards`); if (cb && window.mqScrollWithOffset) { window.mqScrollWithOffset(cb, 120); } } catch (e) {}
      try { sel.focus({ preventScroll: true }); } catch (e) {}
      if (window.mqScrollWithOffset) window.mqScrollWithOffset(sel, 120);
    }
    return false;
  };
  document.addEventListener('change', e => {
    const t = e.target;
    if (!t || !/^mq-.+-room$/.test(t.id || '') || !t.value) return;
    t.classList.remove('mq-room-need');
    try { mqRoomCardsSync(t.id.replace(/^mq-/, '').replace(/-room$/, '')); } catch (e) {}
    const req = document.getElementById(t.id + '-req'); if (req) req.style.display = 'none';
  }, true);

  // "Customers must answer" steps: Continue / Calculate stop on the first
  // unanswered one that's showing and say why.
  function mqCcRequiredMissing(p, onlySec) {
    const room = mqCcRoom(p);
    for (const cat of mqCcCatsFor(p)) {
      if (!cat.required) continue;
      const sec = document.getElementById(`mq-${p}-cc-${cat.id}-sec`);
      if (!sec || sec.style.display === 'none' || (onlySec && sec !== onlySec)) continue;
      if (!mqCcCatOn(p, cat, room, 0) || mqCcAnswered(p, cat)) continue;
      return { cat, sec };
    }
    return null;
  }
  function mqCcShowRequired(p, miss) {
    const msg = document.getElementById(`mq-${p}-ccreq-${miss.cat.id}`);
    const body = document.getElementById(`mq-${p}-cc-${miss.cat.id}-body`);
    if (body && body.style.display === 'none' && window.mqToggleCollapse) window.mqToggleCollapse(`${p}-cc-${miss.cat.id}`);
    if (msg) msg.style.display = 'block';
  }
  // Continue on one step (returns true = stop here).
  window.mqCcBlockContinue = function(p, sec) {
    if (!sec || !sec.classList || !sec.classList.contains('mq-cc-sec')) return false;
    const miss = mqCcRequiredMissing(p, sec);
    if (!miss) return false;
    mqCcShowRequired(p, miss);
    return true;
  };
  // Calculate (returns false = stop).
  window.mqCcCheckRequired = function(p) {
    if (!(p === 'c' || p === 'b' || p === 'ct' || mqIsQt(p))) return true;
    const miss = mqCcRequiredMissing(p, null);
    if (!miss) return true;
    mqCcShowRequired(p, miss);
    if (window.mqScrollWithOffset) window.mqScrollWithOffset(miss.sec, 80);
    return false;
  };

  // Back to a blank state (project type change, Reset quote).
  window.mqCcReset = function(p) {
    if (window._mqCcTieState) window._mqCcTieState[p] = {}; // linked options re-pick for the fresh form
    mqCcCatsFor(p).forEach(cat => {
      if (cat.answer === 'one') {
        const first = document.querySelector(`[data-vpicker-for="mq-${p}-cc-${cat.id}"] .mq-vpicker-select-btn`);
        if (first && window.mqPickVisual) window.mqPickVisual(`mq-${p}-cc-${cat.id}`, first);
        const q = document.getElementById(`mq-${p}-ccq-${cat.id}`);
        if (q) q.value = '0';
        const t1 = document.getElementById(`mq-${p}-ccsit-${cat.id}`);
        if (t1) t1.value = '';
        const r1 = document.getElementById(`mq-${p}-ccreq-${cat.id}`);
        if (r1) r1.style.display = 'none';
        return;
      }
      const r2 = document.getElementById(`mq-${p}-ccreq-${cat.id}`);
      if (r2) r2.style.display = 'none';
      cat.items.forEach(it => {
        const t2 = document.getElementById(`mq-${p}-ccsit-${it.id}`);
        if (t2) t2.value = '';
        (it.variants || []).forEach(v => { const h = document.getElementById(`mq-${p}-ccv-${it.id}-${v.id}`); if (h) h.value = '0'; });
        const vs = document.getElementById(`mq-${p}-ccvs-${it.id}`);
        if (vs && it.variants && it.variants.length) vs.value = it.variants[0].id;
        const q = document.getElementById(`mq-${p}-ccq-${it.id}`);
        if (q) q.value = '0';
        const cb = document.getElementById(`mq-${p}-cck-${it.id}`);
        if (cb) cb.checked = false;
      });
    });
    window.mqCcSync(p);
  };

  // The number an option is priced on (1 for flat/% options).
  // ctx = { uFt, bFt, base, crownFt, valanceFt, tallCount } from calcCabinet.
  function mqCcQty(p, cat, it, ctx, room, depth) {
    const show = el => !!el && el.style.display !== 'none';
    switch (it.how) {
      case 'each':
        if (it.variants && it.variants.length) return it.variants.reduce((a, v) => a + mqCcVarQty(p, it, v.id), 0);
        return mqCcNum(cat.answer === 'one' ? `mq-${p}-ccq-${cat.id}` : `mq-${p}-ccq-${it.id}`);
      case 'base_lf': return ctx.bFt || 0;
      case 'upper_lf': return ctx.uFt || 0;
      case 'all_lf': return (ctx.uFt || 0) + (ctx.bFt || 0);
      case 'island_lf': return show(document.getElementById(`mq-${p}-island-fields-wrap`)) ? mqCcNum(`mq-${p}-islandft`) : 0;
      case 'crown_lf': return ctx.crownFt || 0;
      case 'valance_lf': return ctx.valanceFt || 0;
      case 'drawers': {
        const tier = document.getElementById(`mq-${p}-drawer-tier`);
        const sec = document.getElementById(`mq-${p}-drawers-sec`);
        return (tier && tier.value && tier.value !== 'none' && !(sec && sec.style.display === 'none')) ? mqCcNum(`mq-${p}-drawer-count`) : 0;
      }
      case 'tallcabs': return ctx.tallCount || 0;
      case 'ct_sqft': return ctx.ctSqft || 0;
      case 'ct_lf': return ctx.ctLf || 0;
      case 'meas': return mqCcNum(`mq-${p}-meas-${it.meas}`);
      case 'opt': {
        const hit = mqCcFind(it.src);
        if (!hit || (depth || 0) > 6 || !mqCcPickedLive(p, it.src, room, 0)) return 0;
        return mqCcQty(p, hit.cat, hit.it, ctx, room, (depth || 0) + 1);
      }
      default: return 1;
    }
  }
  function mqCcQtyLabel(it, qty) {
    const q = mqCcQtyText(qty);
    switch (it.how) {
      case 'each': return `${q}${it.unit ? ' ' + it.unit : ''}`;
      case 'base_lf': case 'upper_lf': case 'all_lf': case 'island_lf': case 'crown_lf': case 'valance_lf': return `${q} lin ft`;
      case 'drawers': return `${q} drawer${qty === 1 ? '' : 's'}`;
      case 'tallcabs': return `${q} tall cabinet${qty === 1 ? '' : 's'}`;
      case 'ct_sqft': return `${q} sq ft of countertop`;
      case 'ct_lf': return `${q} lin ft of countertop`;
      case 'opt': { const hit = mqCcFind(it.src); if (hit && hit.it.how === 'meas') return mqCcQtyLabel(hit.it, qty); return `${q}${hit && hit.it.unit ? ' ' + hit.it.unit : ''}`; }
      case 'meas': { const m = [...(window._mqQuoteTypes || []), { measures: window._mqCtMeasures || [] }, { measures: window._mqCabMeasures || [] }].reduce((f, qq) => f || (qq.measures || []).find(x => x.id === it.meas), null); return `${q}${m ? ' ' + m.unit : ''}`; }
      default: return '';
    }
  }

  // Price lines for calcCabinet. Count-based options first; % options after,
  // since they can be a % of other options (a whole category, or the cabinet
  // estimate including extras).
  window.mqCcCost = function(p, ctx, scope) {
    const out = { total: 0, lines: [] };
    // scope 'cab' / 'ct' splits the Both tab's steps between its cabinet and
    // countertop totals.
    const cats = mqCcCatsFor(p).filter(c => scope === 'cab' ? c.qt !== 'ct' : scope === 'ct' ? c.qt === 'ct' : true);
    if (!cats.length || !(p === 'c' || p === 'b' || p === 'ct' || mqIsQt(p))) return out;
    ctx = ctx || {};
    const room = mqCcRoom(p);
    const picked = [];
    cats.forEach(cat => {
      if (!mqCcCatOn(p, cat, room, 0)) return;
      cat.items.forEach(it => { if (mqCcItemOn(p, cat, it, room, 0) && mqCcPickedRaw(p, cat, it)) picked.push({ cat, it }); });
    });
    const res = new Map();
    const catSum = {};
    let extras = 0;
    const finish = (min, cost) => (min > 0 && cost >= 0 && cost < min) ? min : cost;
    // Project type % adjustments (only for options set to use them):
    // materials % on the item price, install % on its installation.
    const mAdj = (100 + (parseFloat(ctx.matAdjPct) || 0)) / 100;
    const iAdj = (100 + (parseFloat(ctx.instAdjPct) || 0)) / 100;
    picked.filter(x => !MQ_CC_PCT.includes(x.it.how)).forEach(({ cat, it }) => {
      const qty = mqCcQty(p, cat, it, ctx, room, 0);
      if (it.how !== 'flat' && !(qty > 0)) return;
      const doInst = mqCcWantsInstall(p, cat, it);
      const sfx = it.inst ? (doInst ? ' — Supply' : ' — Supply only') : '';
      const ma = it.adj ? mAdj : 1, ia = it.adj ? iAdj : 1;
      const lines = [];
      if (it.variants && it.variants.length) {
        it.variants.forEach(v => {
          const q = mqCcVarQty(p, it, v.id);
          if (!(q > 0)) return;
          const c = finish(v.min, v.price * q) * ma;
          lines.push({ label: `${it.name} — ${v.label} (${mqCcQtyLabel(it, q)})${sfx}`, cost: c });
        });
      } else {
        const c = finish(it.min, it.how === 'flat' ? it.rate : it.rate * qty) * ma;
        // A free pick (e.g. "Main floor") still shows on the quote, so the
        // shop sees every answer.
        if (!c && it.later) lines.push({ label: it.name, cost: 0, included: true }); // priced by a later step
        else if (!c) lines.push({ label: `${it.how === 'flat' ? it.name : `${it.name} (${mqCcQtyLabel(it, qty)})`}${it.edges ? mqEdgeDesc(p, it.id) : ''} — no extra charge`, cost: 0, included: true });
        else lines.push({ label: (it.how === 'flat' ? it.name : `${it.name} (${mqCcQtyLabel(it, qty)})`) + sfx + (it.edges ? mqEdgeDesc(p, it.id) : ''), cost: c });
      }
      if (doInst) {
        const ih = it.inst.how;
        const perUnit = ih === 'same' && it.how !== 'flat';
        const own = mqCcInstOwn(it.inst);
        const iq = perUnit ? qty : own ? mqCcNum(`mq-${p}-ccsiq-${mqCcSiKey(cat, it)}`) : ih === 'meas' ? mqCcNum(`mq-${p}-meas-${it.inst.meas}`) : 1;
        const c = (own || ih === 'meas') && !(iq > 0) ? 0 : finish(it.inst.min, it.inst.price * iq) * ia;
        const word = own ? (ih === 'sqft' ? 'sq ft' : ih === 'lft' ? 'lin ft' : (it.inst.unit || 'units')) : ih === 'meas' ? (([...(window._mqQuoteTypes || []), { measures: window._mqCtMeasures || [] }, { measures: window._mqCabMeasures || [] }].reduce((f, qq) => f || (qq.measures || []).find(x => x.id === it.inst.meas), null)) || {}).unit || '' : '';
        if (c) lines.push({ label: perUnit ? `${it.name} (${mqCcQtyLabel(it, iq)}) — Install` : (own || ih === 'meas') ? `${it.name} (${mqCcQtyText(iq)}${word ? ' ' + word : ''}) — Install` : `${it.name} — Install`, cost: c });
      }
      if (!lines.length) return;
      const sum = lines.reduce((a, l) => a + l.cost, 0);
      res.set(it.id, lines);
      catSum[cat.id] = (catSum[cat.id] || 0) + sum;
      extras += sum;
    });
    picked.filter(x => MQ_CC_PCT.includes(x.it.how)).forEach(({ it }) => {
      const base = it.how === 'pct' ? (ctx.base || 0) : (it.how === 'pct_all' ? (ctx.base || 0) + extras : (catSum[it.pctCc] || 0));
      const cost = finish(it.min, base * it.rate / 100);
      if (!cost) return;
      res.set(it.id, [{ label: it.name, cost }]); // Nov 21 (Jordan): no "(15%)" on the customer's lines
    });
    picked.forEach(({ it }) => {
      (res.get(it.id) || []).forEach(r => {
        out.total += r.cost;
        out.lines.push(r.included ? { label: r.label, cost: 0, included: true } : { label: r.label, cost: Math.round(r.cost) });
      });
    });
    return out;
  };

  // Keeps the cards/steps in sync with every answer, including values put
  // back by the multi-project cart's restore (which fires input/change).
  // Capture phase so this runs before the live estimate recalculates.
  ['input', 'change'].forEach(evt => document.addEventListener(evt, e => {
    const id = (e.target && e.target.id) || '';
    // An option's own Supply only / Supply + install box: its onchange marks
    // it as the customer's choice (mqCcSiTouched) — syncing here first would
    // snap it back to their main answer before that happens.
    if (/^mq-(c|b|q\d+)-ccsi-/.test(id)) return;
    const m = id.match(/^mq-(c|b|q\d+)-(cc|room)/);
    if (m && window.mqCcSync) { window.mqCcSync(m[1]); return; }
    // Anything else in a cabinet form (door style, drawers, crown…) can
    // change which tied options show — check once the form has settled.
    const o = id.match(/^mq-(c|b|q\d+)-/);
    if (o && window.mqCcSync && (window._mqCustomCats || []).length) {
      window._mqCcPending = window._mqCcPending || {};
      if (!window._mqCcPending[o[1]]) {
        window._mqCcPending[o[1]] = true;
        setTimeout(() => { window._mqCcPending[o[1]] = false; window.mqCcSync(o[1]); }, 0);
      }
    }
  }, true));

  // ============================================================
  // QUOTE TYPES (Oct 2026)
  // ============================================================
  // Besides the built-in Full project / Cabinets only / Countertops only
  // quotes, a shop can add its own quote types on Shop Info (e.g.
  // "Refacing", "Closets"). Each one is its own tab (Classic) or card
  // (Focused) with its own project types (Room types with forQt = its id)
  // and its own steps: the custom pricing categories assigned to it on the
  // Pricing tab (cat.qt). Stored in the Shops field 'Hidden widget tabs'
  // next to the built-in toggles:
  //   {hidden:[…], applyToPro, quoteTypes:[{id:'qt_x', name, on, proOnly, sub, icon}]}
  // Each one gets a form prefix (q0, q1, …) so the existing per-prefix
  // machinery — numbered steps, the multi-project cart, the live price bar,
  // leads and Focused mode — works for it unchanged.
  const MQ_QT_ICONS = {
    grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 3.5v17"/><path d="M3.5 12h17"/>',
    cabinet: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 3.5v17"/><path d="M9.6 11v2M14.4 11v2"/>',
    door: '<rect x="5.5" y="2.5" width="13" height="19" rx="1.5"/><rect x="8" y="5.5" width="8" height="13" rx=".5"/><path d="M15.2 12h.01"/>',
    closet: '<path d="M4 3.5h16v17H4z"/><path d="M12 3.5v17"/><path d="M8 3.5v4M16 3.5v4"/><path d="M6.5 7.5h11"/>',
    counter: '<path d="M2.5 9.5h19v4h-19z"/><path d="M5 13.5v6.5M19 13.5v6.5"/><path d="M6 6.5h4"/>',
    brush: '<path d="M18.5 3.5l2 2-9 9-3-3z"/><path d="M8.5 11.5c-2.5 0-4 1.6-4 4 0 1.5-.6 2.6-1.5 3.5 3 0 7-.5 7-4.5"/>',
    tools: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L3.5 17.5l3 3 5.7-5.7a4 4 0 0 0 5.3-5.3l-2.6 2.6-2.4-.6-.6-2.4z"/>',
    home: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5h4v5"/>',
    shelf: '<path d="M4 4v16M20 4v16"/><path d="M4 8.5h16M4 14h16M4 19.5h16"/>',
    sparkle: '<path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    bolt: '<path d="M13 2L4.5 13.5H12L11 22l8.5-11.5H12z"/>',
    drop: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/>',
    fan: '<circle cx="12" cy="12" r="1.6"/><path d="M12 10.4C12 6 13.5 3.5 16 3.5c2 0 2.5 2.5.5 4.5-1.5 1.5-3 2.2-4.5 2.4"/><path d="M13.6 12c4.4 0 6.9 1.5 6.9 4 0 2-2.5 2.5-4.5.5-1.5-1.5-2.2-3-2.4-4.5"/><path d="M12 13.6c0 4.4-1.5 6.9-4 6.9-2 0-2.5-2.5-.5-4.5 1.5-1.5 3-2.2 4.5-2.4"/><path d="M10.4 12C6 12 3.5 10.5 3.5 8c0-2 2.5-2.5 4.5-.5 1.5 1.5 2.2 3 2.4 4.5"/>',
    flame: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-8.3.5 1.8 1.4 2.9 2.6 3.4.3-2.7 1.5-5 3.3-6.9.4 3.2 3.5 6 3.5 10.6 0 4-2.6 7.4-6.5 7.4z"/>',
    roof: '<path d="M2 14l10-9 10 9"/><path d="M5.6 10.8h12.8M8.9 7.9h6.2"/><path d="M5 13.5V20h14v-6.5"/>',
    siding: '<path d="M3 5h18v15H3z"/><path d="M3 9h18M3 13h18M3 16.5h18"/>',
    window: '<rect x="4.5" y="3.5" width="15" height="17" rx="1"/><path d="M12 3.5v17M4.5 12h15"/>',
    fence: '<path d="M5 21V6l2-2.5L9 6v15M15 21V6l2-2.5L19 6v15"/><path d="M3 10h18M3 16h18"/>',
    garage: '<path d="M3 10l9-6 9 6v11H3z"/><path d="M7 21v-8h10v8M7 16h10M7 18.5h10"/>',
    leaf: '<path d="M5 19c0-8 5-14 15-15-.5 10-6.5 15-14 15z"/><path d="M5 19l8-8"/>',
    bricks: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9.3h18M3 14.7h18M9 4v5.3M15 9.3v5.4M9 14.7V20"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 16.5l9 5 9-5"/>',
    stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/><path d="M3 20h18"/>',
    sofa: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4H3z"/><path d="M5 17v2M19 17v2"/>',
    // Nov 29 — more icons
    glass: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8.5 9.5l4-4M8.5 14l7-7M12.5 17.5l3-3"/>',
    shower: '<path d="M4 21V8a4.5 4.5 0 0 1 9 0"/><path d="M9.5 8h7l-1.2 3h-4.6z"/><path d="M11 14v1M13 14.5v1M15 14v1M12 17.5v1M14 17.5v1"/>',
    bath: '<path d="M3 12h18v2.5a5.5 5.5 0 0 1-5.5 5.5h-7A5.5 5.5 0 0 1 3 14.5z"/><path d="M6 12V6.5a2.5 2.5 0 0 1 5 0"/><path d="M7 20l-1 1.5M17 20l1 1.5"/>',
    stove: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16"/><path d="M8 6.2h.01M11 6.2h.01M14 6.2h.01"/><rect x="7.5" y="12" width="9" height="5.5" rx="1"/>',
    fridge: '<rect x="5.5" y="2.5" width="13" height="19" rx="2"/><path d="M5.5 9.5h13M9 5.3v2M9 12.5v3.5"/>',
    roller: '<rect x="3" y="3.5" width="14" height="5" rx="1.5"/><path d="M17 6h3v5h-9v3"/><rect x="9.5" y="14" width="3" height="7" rx="1"/>',
    hammer: '<path d="M14.5 3.5l5.5 5.5-2.5 2.5L12 6z"/><path d="M13.2 7.3L3.8 16.7a1.4 1.4 0 0 0 0 2l1.5 1.5a1.4 1.4 0 0 0 2 0l9.4-9.4"/>',
    ruler: '<path d="M3.5 15.5L15.5 3.5l5 5-12 12z"/><path d="M7.5 11.5l2 2M10 9l1.5 1.5M12.5 6.5l2 2"/>',
    truck: '<path d="M2.5 6.5h11v10h-11z"/><path d="M13.5 9.5h4.2l2.8 3.6v3.4h-7"/><circle cx="6.5" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
    car: '<path d="M4.5 15.5V12l2-5h11l2 5v3.5"/><path d="M3 15.5h18V19H3z"/><path d="M7.5 12.5h.01M16.5 12.5h.01"/><path d="M5 19v1.5M19 19v1.5"/>',
    snow: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4.2L12 6.5l2.5-2.3M9.5 19.8l2.5-2.3 2.5 2.3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
    pool: '<path d="M2.5 17c1.6 0 1.6-1.2 3.2-1.2s1.6 1.2 3.2 1.2 1.6-1.2 3.2-1.2 1.6 1.2 3.2 1.2 1.6-1.2 3.2-1.2"/><path d="M2.5 20.5c1.6 0 1.6-1.2 3.2-1.2s1.6 1.2 3.2 1.2 1.6-1.2 3.2-1.2 1.6 1.2 3.2 1.2 1.6-1.2 3.2-1.2"/><path d="M8 13.5V5.5a2 2 0 0 1 4 0M14 13.5V5.5a2 2 0 0 1 4 0M8 8.5h6M8 11.5h6"/>',
    tree: '<path d="M12 21v-4.5"/><path d="M12 2.5l5.5 7h-3l4 6.5H5.5l4-6.5h-3z"/>',
    broom: '<path d="M20 3.5l-7.5 7.5"/><path d="M12.5 11l2.5 2.5L12.5 21 3 11.5z"/><path d="M6.5 15.5l2-2M9.5 18.5l2-2"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>',
    thermo: '<path d="M14 14.8V4.5a2 2 0 0 0-4 0v10.3a4 4 0 1 0 4 0z"/><path d="M12 9.5v6.5"/>',
    key: '<circle cx="8" cy="15.5" r="4.5"/><path d="M11.2 12.3L20 3.5M17 6.5l2.5 2.5M14.5 9l2 2"/>',
    shield: '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.9-4.3-1.9-7.5-5.4-7.5-9.9V6z"/><path d="M9 12l2 2 4-4"/>',
    camera: '<path d="M3.5 7.5h4L9 5h6l1.5 2.5h4v12h-17z"/><circle cx="12" cy="13.5" r="3.8"/>',
    bed: '<path d="M3 19V6M21 19v-5"/><path d="M3 14h18"/><path d="M3 14v-2.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V14"/><path d="M10 11h7.5a3.5 3.5 0 0 1 3.5 3.5"/>',
    rug: '<rect x="4.5" y="5" width="15" height="14" rx="1"/><rect x="7.5" y="8" width="9" height="8" rx=".5"/><path d="M6 3v2M9 3v2M12 3v2M15 3v2M18 3v2M6 19v2M9 19v2M12 19v2M15 19v2M18 19v2"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  };
  function mqQtIconSvg(key, size) {
    const s = size || 30;
    return `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MQ_QT_ICONS[key] || MQ_QT_ICONS.grid}</svg>`;
  }
  function mqIsQt(p) { return /^q\d+$/.test(String(p || '')); }
  // The tab content element's id for a form prefix, and the other way round.
  function mqTabIdOfPrefix(p) {
    if (p === 'b') return 'mq-tab-both';
    if (p === 'ct') return 'mq-tab-countertops';
    if (p === 'c') return 'mq-tab-cabinets';
    return mqIsQt(p) ? 'mq-tab-' + p : null;
  }
  function mqPrefixOfTabEl(tab) {
    if (!tab || !tab.id) return null;
    if (tab.id === 'mq-tab-cabinets') return 'c';
    if (tab.id === 'mq-tab-both') return 'b';
    if (tab.id === 'mq-tab-countertops') return 'ct';
    const m = /^mq-tab-(q\d+)$/.exec(tab.id);
    return m ? m[1] : null;
  }
  // mqSwitchTab ids: 'both' | 'cabinets' | 'countertops' | a quote type's prefix.
  function mqPrefixOfTabId(id) { return id === 'both' ? 'b' : (id === 'countertops' ? 'ct' : (mqIsQt(id) ? id : 'c')); }
  function mqQtOfPrefix(p) { return (window._mqQuoteTypes || []).find(q => q.prefix === p) || null; }
  // Which custom pricing categories belong on a form: a quote type's own,
  // or (Cabinets / Both) every category not assigned to a quote type.
  function mqCcCatsFor(p) {
    const cats = window._mqCustomCats || [];
    if (mqIsQt(p)) { const q = mqQtOfPrefix(p); return q ? cats.filter(c => c.qt === q.id) : []; }
    // Dec 5 (Jordan): countertop steps (qt 'ct') show on the Countertops tab
    // and, with the cabinet steps, on the Cabinets + countertops tab.
    if (p === 'ct') return cats.filter(c => c.qt === 'ct');
    if (p === 'b') return cats.filter(c => !c.qt || c.qt === 'ct');
    return cats.filter(c => !c.qt);
  }

  // Built once in loadShopData, after the custom categories (a quote type
  // with no priced steps yet isn't shown). allowPro = MidasQuote Pro.
  // A quote type's measurements: [{id:'m_…', label, type:'sqft'|'lft'|'count', unit}].
  // "sq ft" / "square feet" → area calculator; "lin ft" / "ft" / "feet" → linear.
  function mqUnitEntry(u) {
    const t = String(u || '').trim().toLowerCase().replace(/\./g, '');
    if (/^(sq ?ft|sqft|square ?f(ee|oo)t|sf|ft2|ft²)$/.test(t)) return 'sqft';
    if (/^(lin ?ft|linft|linear ?f(ee|oo)t|lf|ft|feet|foot)$/.test(t)) return 'linear';
    return '';
  }
  function mqQtMeasClean(list) {
    return (Array.isArray(list) ? list : []).filter(m => m && /^m_[a-z0-9]+$/i.test(String(m.id || '')) && String(m.label || '').trim()).map(m => ({
      id: String(m.id), label: String(m.label).trim(), type: ['sqft', 'lft'].includes(m.type) ? m.type : 'count',
      unit: m.type === 'sqft' ? 'sq ft' : (m.type === 'lft' ? 'lin ft' : (String(m.unit || '').trim() || 'units')),
    }));
  }
  function mqQtMeasFind(p, measId) { const q = mqQtOfPrefix(p); return q && (q.measures || []).find(m => m.id === measId) || null; }
  // Dec 5 (Jordan): Cabinets / Countertops measurements that no measurement
  // step holds sit at the bottom of the first step whose options price from
  // them (e.g. "Floating shelves" -> its "Shelf length" box). {catId: [meas]}
  function mqBiLooseMap(p, cats) {
    const out = {}, done = new Set();
    const listOf = qt => qt === 'ct' ? (window._mqCtMeasures || []) : !qt ? (window._mqCabMeasures || []) : [];
    cats.forEach(c => { if (c.kind === 'meas' && c.meas) done.add(c.meas); });
    cats.forEach(c => {
      if (c.kind === 'meas' || (c.qt && c.qt !== 'ct')) return;
      const L = listOf(c.qt);
      c.items.forEach(it => [it.how === 'meas' ? it.meas : '', it.inst && it.inst.how === 'meas' ? it.inst.meas : ''].forEach(id => {
        if (!id || done.has(id)) return; const m = L.find(x => x.id === id); if (!m) return;
        done.add(id); (out[c.id] = out[c.id] || []).push(m);
      }));
    });
    return out;
  }
  function mqCtLooseMeasHTML(p, cats) {
    if (p !== 'ct' && p !== 'b') return '';
    const ctCats = cats.filter(c => c.qt === 'ct');
    const used = new Set(); ctCats.forEach(c => c.items.forEach(it => { if (it.how === 'meas' && it.meas) used.add(it.meas); }));
    const loose = (window._mqCtMeasures || []).filter(m => used.has(m.id) && !ctCats.some(c => c.kind === 'meas' && c.meas === m.id));
    if (!loose.length) return '';
    const key = `${p}-ctmeas`;
    return `<div class="mq-sec" id="mq-${key}-sec" data-mq-ctmeas="1" onclick="mqOpenIfClosed('${key}')">${collapsibleHeader(key, 'Countertop measurements')}<div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">📐 Enter these measurements — your countertop estimate uses them.</div><div id="mq-${key}-body" style="display:none"><div class="mq-grid3">${loose.map(m => mqMeasFieldHTML(p, m)).join('')}</div><div class="mq-meas-calchint" style="font-size:13px;color:#2563eb;font-weight:600;margin:12px 0 0;line-height:1.45"><span class="mq-calc-ico" aria-label="calculator"></span> Tap the calculator to add multiple sections and convert mm, inches or feet.</div></div></div>`;
  }
  // One measurement box (label, number, calculator) — same look as a quote
  // type's Measurements screen.
  function mqMeasFieldHTML(p, m) {
    return `<div class="mq-field" id="mq-${p}-measf-${m.id}"><label class="mq-label" style="display:block;margin-bottom:8px">${mqCcEsc(m.label)}${m.label.toLowerCase().includes(m.unit.toLowerCase()) ? '' : ` (${mqCcEsc(m.unit)})`}</label>
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><div style="position:relative;display:inline-block"><input type="number" class="mq-linft-input" id="mq-${p}-meas-${m.id}" value="0" min="0" step="any" onclick="this.select()" oninput="window.mqCcSync && window.mqCcSync('${p}')" style="text-align:center;width:130px;padding-right:${m.type === 'count' ? '8' : '40'}px"/>${m.type === 'count' ? '' : `<span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:13px;font-weight:600;pointer-events:none">${m.type === 'sqft' ? 'sq ft' : 'ft'}</span>`}</div>${m.type === 'count' ? (mqUnitEntry(m.unit) ? calcBtn(`mq-${p}-meas-${m.id}`, mqUnitEntry(m.unit), m.label) : '') : calcBtn(`mq-${p}-meas-${m.id}`, m.type === 'sqft' ? 'sqft' : 'linear', m.label)}</div>
    </div>`;
  }
  function mqQtMeasHTML(q) {
    const p = q.prefix, ms = q.measures || [];
    if (!ms.length) return '';
    return `<div class="mq-sec" id="mq-${p}-meas-sec" onclick="mqOpenIfClosed('${p}-meas')">
          ${collapsibleHeader(`${p}-meas`, 'Measurements')}
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">📐 Enter your measurements — your estimate is worked out from these.</div>
          <div id="mq-${p}-meas-body" style="display:none">${q.measGuide ? `<div id="mq-${p}-meas-guide" style="display:none"></div>` : ''}<div class="mq-grid3">
            ${ms.map(m => `<div class="mq-field" id="mq-${p}-measf-${m.id}"><label class="mq-label" style="display:block;margin-bottom:8px">${mqCcEsc(m.label)}${m.label.toLowerCase().includes(m.unit.toLowerCase()) ? '' : ` (${mqCcEsc(m.unit)})`}</label>
              <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><div style="position:relative;display:inline-block"><input type="number" class="mq-linft-input" id="mq-${p}-meas-${m.id}" value="0" min="0" step="any" onclick="this.select()" style="text-align:center;width:130px;padding-right:${m.type === 'count' ? '8' : '40'}px"/>${m.type === 'count' ? '' : `<span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:13px;font-weight:600;pointer-events:none">${m.type === 'sqft' ? 'sq ft' : 'ft'}</span>`}</div>${m.type === 'count' ? (mqUnitEntry(m.unit) ? calcBtn(`mq-${p}-meas-${m.id}`, mqUnitEntry(m.unit), m.label) : '') : calcBtn(`mq-${p}-meas-${m.id}`, m.type === 'sqft' ? 'sqft' : 'linear', m.label)}</div>
            </div>`).join('')}
          </div><div class="mq-meas-calchint" style="font-size:13px;color:#2563eb;font-weight:600;margin:12px 0 0;line-height:1.45"><span class="mq-calc-ico" aria-label="calculator"></span> Tap the calculator to add multiple sections and convert mm, inches or feet.</div></div>
        </div>`;
  }
  // Project types of a quote type ticked on any active countertop material
  // (My Products → Countertops) — none while the business doesn't offer
  // countertops (Business info tick off).
  function mqQtCtRoomIds(qtId, rooms, ctItems, cfg) {
    const off = cfg && cfg.business && Array.isArray(cfg.business.off) ? cfg.business.off : [];
    if (off.includes('countertops')) return [];
    const hiddenCat = (window._mqCategoryRooms || {})['countertop'] || [];
    const mine = (rooms || []).filter(r => r.forQt === qtId).map(r => r.id);
    const ticked = new Set();
    (ctItems || []).filter(it => it && it['Active'] !== false).forEach(it => (parseVisibleRooms(it) || []).forEach(id => { if (!hiddenCat.includes(id)) ticked.add(id); }));
    return mine.filter(id => ticked.has(id));
  }
  function mqFxBuiltinCard(id) {
    try { const c = JSON.parse(((window._mqShopData || {})['Hidden widget tabs']) || '{}'); const b = (c && c.builtinCards) || {}; return (b[id] && typeof b[id] === 'object') ? b[id] : {}; } catch (e) { return {}; }
  }
  function mqQtBuild(shop, allowPro, specs, rooms, ctItems) {
    let cfg = null;
    try { cfg = shop['Hidden widget tabs'] ? JSON.parse(shop['Hidden widget tabs']) : null; } catch(e) { cfg = null; }
    const list = (cfg && Array.isArray(cfg.quoteTypes)) ? cfg.quoteTypes : [];
    // Dec 5 (Jordan): the Countertops quote's own measurements.
    window._mqCtMeasures = mqQtMeasClean(cfg && cfg.ctQuote && cfg.ctQuote.measures);
    // Dec 6 (Jordan): quotes that show the price live from the first step.
    window._mqLiveCfg = { qt: list.filter(q => q && q.livePrice).map(q => q.id), cab: !!(cfg && cfg.livePriceBuiltin && cfg.livePriceBuiltin.cab), ct: !!(cfg && cfg.livePriceBuiltin && cfg.livePriceBuiltin.ct) };
    window._mqCabMeasures = mqQtMeasClean(cfg && cfg.cabQuote && cfg.cabQuote.measures);
    const cats = window._mqCustomCats || [];
    return list
      .filter(q => q && /^qt_[a-z0-9]+$/i.test(String(q.id || '')) && String(q.name || '').trim() && q.on !== false && (allowPro || !q.proOnly))
      .map((q, i) => ({
        id: q.id, prefix: 'q' + i,
        name: String(q.name).trim(),
        sub: String(q.sub || '').trim(),
        icon: MQ_QT_ICONS[q.icon] ? q.icon : 'grid',
        proOnly: !!q.proOnly,
        card: q.card && typeof q.card === 'object' ? q.card : null, // Nov 29: card picture choice
        // Building blocks the shop ticked on Project types: the countertop
        // step (same surfaces builder as the Countertops tab).
        countertops: mqQtCtRoomIds(q.id, rooms, ctItems, cfg).length > 0,
        // Phase 4: its own Measurements step (e.g. "Wall area", "Rooms").
        measures: mqQtMeasClean(q.measures),
        // Oct 30: show the project type's how-to-measure pictures again,
        // small and tap-to-zoom, on its Measurements screen.
        measGuide: !!q.measGuide,
      }))
      // Shown once it has something to price: a custom pricing step of its
      // own, or a specialty item picked for one of its project types.
      .filter(q => {
        if (q.countertops || cats.some(c => c.qt === q.id)) return true;
        const ids = (rooms || []).filter(r => r.forQt === q.id).map(r => r.id);
        return (specs || []).some(s => (s.visibleRooms || []).some(id => ids.includes(id)));
      });
  }

  function mqQtCss(bc) {
    const c = /^#[0-9a-f]{6}$/i.test(bc || '') ? bc : '#1a1a1a';
    // Arrow buttons: brand -> lighter brand gradient, brand-tinted shadow,
    // white (or dark, on a light brand) chevron.
    const aMix = (hex, t, to) => '#' + [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + (to - v) * t).toString(16).padStart(2, '0'); }).join('');
    const aLin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const aLum = 0.2126 * aLin(parseInt(c.slice(1, 3), 16)) + 0.7152 * aLin(parseInt(c.slice(3, 5), 16)) + 0.0722 * aLin(parseInt(c.slice(5, 7), 16));
    const aB = aMix(c, 0.4, 255), aFg = aLum > 0.5 ? '#111827' : '#ffffff';
    return `<style>
    #midasquote-widget .mq-tab-icon-svg{display:inline-flex;align-items:center;justify-content:center}
    #midasquote-widget .mq-sec:not(:has(button[onclick^="mqOpenMeasureCalc"])) .mq-meas-calchint{display:none}
    #midasquote-widget .mq-tab-bar.mq-tab-bar-scroll{align-items:center;gap:6px}
    #midasquote-widget .mq-tab-track{position:relative;flex:1 1 auto;min-width:0;display:flex;gap:8px;overflow-x:auto;scroll-behavior:smooth;scroll-snap-type:x mandatory;scrollbar-width:none;padding:6px 2px 14px;margin:-6px 0 -14px}
    #midasquote-widget .mq-tab-track::-webkit-scrollbar{display:none}
    #midasquote-widget .mq-tab-track .mq-tab{flex:0 0 calc((100% - 16px) / 3);min-width:0;scroll-snap-align:start}
    #midasquote-widget .mq-tab-track .mq-tab-label{min-width:0;max-width:100%;overflow:hidden}
    #midasquote-widget .mq-tab-track .mq-tab-title,#midasquote-widget .mq-tab-track .mq-tab-sub{display:block;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.15}
    #midasquote-widget .mq-tab-arrow{flex:0 0 34px;width:34px;height:34px;border-radius:50%;border:none;background:linear-gradient(135deg,${c} 0%,${aB} 100%);color:${aFg};display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:0 6px 14px -4px ${c}99,0 2px 4px ${c}33,inset 0 1px 0 rgba(255,255,255,.35);font-family:inherit;transition:transform .15s,box-shadow .15s,opacity .2s}
    @media (hover:hover){#midasquote-widget .mq-tab-arrow:not(:disabled):hover{transform:translateY(-1px) scale(1.06);box-shadow:0 10px 20px -6px ${c}b3,0 3px 6px ${c}40,inset 0 1px 0 rgba(255,255,255,.4)}}
    #midasquote-widget .mq-tab-arrow:not(:disabled):active{transform:scale(.94)}
    #midasquote-widget .mq-tab-arrow:disabled{opacity:.28;cursor:default;box-shadow:none;filter:saturate(.4)}
    #midasquote-widget .mq-tab-arrow svg{width:16px;height:16px}
    @media (max-width:600px){
      #midasquote-widget .mq-tab-track{gap:5px}
      #midasquote-widget .mq-tab-track .mq-tab{flex-basis:calc((100% - 5px) / 2);gap:6px;justify-content:flex-start;padding-left:8px;padding-right:8px}
      #midasquote-widget .mq-tab-track .mq-tab-icon{font-size:16px}
      #midasquote-widget .mq-tab-arrow{flex-basis:28px;width:28px;height:28px}
    }
  </style>`;
  }

  // One quote type's whole tab: project type, measuring guide, Supply +
  // install (only when one of its options offers installation), its own
  // steps, then Calculate and the results panel — the same pieces, ids and
  // classes the Cabinets tab uses, so every shared function finds them.
  function mqQtTabHTML(q, data, disc, roomOk) {
    const p = q.prefix;
    const shop = data.shop || {};
    const rooms = (data.roomTypes || []).filter(r => r.forQt === q.id && roomOk(r));
    const cats = mqCcCatsFor(p);
    const roomIds = rooms.map(r => r.id);
    // Specialty items picked (in Specialty items) for one of its project types.
    const hasSpec = (data.specs || []).some(s => (s.visibleRooms || []).some(id => roomIds.includes(id)));
    // Nov 19 (Jordan): your own steps' options carry their own Supply only /
    // Supply + install choice (starting on Supply only) -- no separate question.
    const hasInst = q.countertops || (hasSpec && (data.specs || []).some(s => s.offersInstallChoice && (s.visibleRooms || []).some(id => roomIds.includes(id))));
    const single = rooms.length <= 1;
    const pw = `<div class="mq-powered-by"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div>`;
    return `
      <!-- QUOTE TYPE: ${mqCcEsc(q.name)} -->
      <div class="mq-tab-content" id="mq-tab-${p}" data-mq-qt="${q.id}">
        ${priceLegendHTML()}
        <div class="mq-sec">
          <p class="mq-sec-title">Project basics</p>
          <div class="mq-focal-box">
            <label class="mq-focal-box-label" style="display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;margin-bottom:8px">
              <span class="mq-step-badge" style="width:26px;height:26px;font-size:14px">1</span>
              ${single ? mqCcEsc(q.name) : (shop['Project type title'] || 'Start here — choose your project type')}
            </label>
            <select id="mq-${p}-room" onfocus="window._mqPrevRoomId=window._mqPrevRoomId||{};window._mqPrevRoomId['${p}']=this.value" onchange="mqCommitCurrentConfig('${p}');mqRefreshRoomVisibility('${p}');mqShowRoomDescription('${p}');mqRefreshMeasureGuide('${p}');mqRefreshAllPickerVisibility('${p}');mqOnProjectTypeChange('${p}')" style="font-size:15px;font-weight:600;padding:10px 12px${single ? ';display:none' : ''}">${mqRoomPh(rooms)}${rooms.map(r => `<option value="${mqCcAttr(r.id)}">${mqCcEsc(r.name)}</option>`).join('')}</select><div class="mq-room-req" id="mq-${p}-room-req" style="display:none">Please choose your project type to continue.</div>${mqRoomCards(`${p}`, rooms)}
            ${single
              ? (q.sub ? `<p class="mq-hint mq-focal-box-label" style="display:block;margin-top:2px;font-weight:500">${mqCcEsc(q.sub)}</p>` : '')
              : `<p class="mq-hint mq-focal-box-label" style="display:block;margin-top:8px;font-weight:500">${shop['Project type hint'] || 'After calculating your first quote, you can continue adding other project types.'}</p>`}
            <div id="mq-${p}-room-desc" style="display:none;margin-top:8px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;font-size:13px;color:#92400e;line-height:1.5"></div>
          </div>
        </div>
        <div class="mq-sec" id="mq-${p}-measuring-sec" onclick="mqOpenIfClosed('${p}-measuring')">
          ${collapsibleHeader(`${p}-measuring`, 'How to measure')}
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">📏 Tips for getting accurate measurements.</div>
          <div id="mq-${p}-measuring-body" style="display:none">
            <div id="mq-${p}-measure-guide" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#374151;line-height:1.7"></div>
          </div>
        </div>
        ${mqQtMeasHTML(q)}
        ${hasInst ? `<div class="mq-sec" id="mq-${p}-si-field" onclick="mqOpenIfClosed('${p}-si')">
          ${collapsibleHeader(`${p}-si`, 'Supply + install')}
          <div id="mq-${p}-si-body" style="display:none">
            <div class="mq-focal-box">
              <div class="mq-field"><label class="mq-label mq-focal-box-label" style="font-size:14px;font-weight:700">Supply + install?</label>
                <p class="mq-hint mq-focal-box-label" style="margin-bottom:8px">Let us know if you just need the products themselves (supply only), or if you'd also like us to install them for you (supply + install).</p>
                <select id="mq-${p}-si"><option value="supply">Supply only</option><option value="install">Supply + install</option></select></div>
            </div>
          </div>
        </div>` : ''}
        ${hasSpec ? `<div class="mq-sec" id="mq-${p}-specialty-sec" onclick="mqOpenIfClosed('${p}-specialty')">
          ${collapsibleHeader(`${p}-specialty`, 'Details & Selections')}
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">⭐ Pick what you'd like — add quantities or sizes where asked.</div>
          <div id="mq-${p}-specialty-body" style="display:none">
            <div class="mq-spec-grid">${specHTML(data.specs || [], p)}</div>
          </div>
        </div>` : ''}
        ${mqCcSectionsHTML(p)}
        ${q.countertops ? `<div class="mq-sec" id="mq-${p}-ct-surfaces-sec" onclick="mqOpenIfClosed('${p}-ct-surfaces')">
          ${collapsibleHeader(`${p}-ct-surfaces`, 'Countertops', false, `mq-${p}-ct-surfaces-title`)}
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">🪨 Need countertops too? Add each counter you'd like priced — or just continue if you don't need any.</div>
          <div id="mq-${p}-ct-surfaces-body" style="display:none">
            <div id="mq-${p}-ct-surfaces"></div>
            <button class="mq-add-surface-btn" onclick="mqAddSurface('${p}')">+ Add another surface</button>
            <div class="mq-empty-calc-msg" id="mq-${p}-surface-add-msg" style="display:none"></div>
            <p class="mq-hint" style="margin-top:10px">These materials may not reflect our full inventory. If you don't see yours, please feel free to contact us.</p>
          </div>
        </div>` : ''}
        <button class="mq-calc-btn" id="mq-${p}-calc-btn" onclick="mqCalcQt('${p}')">Calculate my estimate</button>
        <div class="mq-empty-calc-msg" id="mq-${p}-empty-calc-msg" style="display:none">Nothing has been picked yet — please choose at least one option before calculating.</div>
        <div class="mq-loading" id="mq-${p}-loading">Building your estimate...</div>
        <div class="mq-result" id="mq-${p}-result">
          <div class="mq-res-hdr">
            <div><p class="mq-res-title" id="mq-${p}-res-title">${mqCcEsc(q.name)} estimate</p><p class="mq-res-sub" id="mq-${p}-res-sub">—</p></div>
            <div><div class="mq-res-range-lbl" id="mq-${p}-res-range-lbl">Estimated range</div><div class="mq-res-range" id="mq-${p}-res-range">—</div></div>
          </div>
          <ul class="mq-line-items" id="mq-${p}-line-items"></ul>
          <div class="mq-financing-box" id="mq-${p}-financing-box" style="display:none">
            <div class="mq-financing-box-topstrip"><div class="mq-financing-box-label">💳 Financing available</div></div>
            <div class="mq-financing-box-body">
              <div class="mq-financing-box-val" id="mq-${p}-financing-val">—</div>
              <div class="mq-financing-box-sub">*Estimated payment only — subject to approval and final terms.</div>
            </div>
          </div>
          <div class="mq-disclaimer" id="mq-${p}-disclaimer">⚠ ${disc}</div>
          <div class="mq-travel-note">${mqTravelNote()}</div>
          ${pw}
        </div>
      </div>`;
  }

  // The quote type's button in the Classic tab bar.
  // Dec 18 (Jordan): "rearrange the order of my quote types". Sorts any
  // list by the shop's saved tab order; idOf(item) gives the widget tab id
  // (both / cabinets / countertops / q0, q1… for their own quote types).
  function mqTabOrderKey(tabId) {
    const q = (window._mqQuoteTypes || []).find(x => x.prefix === tabId);
    return q ? q.id : tabId;
  }
  function mqSortByTabOrder(list, idOf) {
    const ord = window._mqTabOrder || [];
    if (!ord.length) return list;
    const rank = it => { const i = ord.indexOf(mqTabOrderKey(idOf(it))); return i < 0 ? 1e6 : i; };
    return list.map((it, n) => ({ it, n, r: rank(it) })).sort((a, b) => a.r - b.r || a.n - b.n).map(x => x.it);
  }
  window.mqSortByTabOrder = mqSortByTabOrder;
  function mqTabIdOfBtn(btn) {
    const m = ((btn && btn.getAttribute('onclick')) || '').match(/mqSwitchTab\('([^']+)'/);
    return m ? m[1] : '';
  }
  // Re-orders the tab buttons in the bar. True when the order changed.
  function mqApplyTabOrder() {
    const bar = document.querySelector('#midasquote-widget .mq-tab-bar');
    if (!bar || !(window._mqTabOrder || []).length) return false;
    const btns = [...bar.querySelectorAll(':scope > .mq-tab')];
    const sorted = mqSortByTabOrder(btns, mqTabIdOfBtn);
    if (sorted.every((b, i) => b === btns[i])) return false;
    sorted.forEach(b => bar.appendChild(b));
    return true;
  }
  // The first tab in the bar is the one a customer lands on.
  function mqActivateFirstTab() {
    const first = document.querySelector('#midasquote-widget .mq-tab-bar > .mq-tab');
    const id = mqTabIdOfBtn(first);
    if (!id) return;
    const content = document.getElementById('mq-tab-' + id);
    if (!content || content.classList.contains('active')) return;
    document.querySelectorAll('#midasquote-widget .mq-tab-content').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('#midasquote-widget .mq-tab-bar .mq-tab').forEach(t => t.classList.remove('active'));
    content.classList.add('active');
    first.classList.add('active');
    window._mqActiveTabPrefix = mqPrefixOfTabId(id);
  }

  function mqQtTabBtnHTML(q) {
    return `<button class="mq-tab" onclick="mqSwitchTab('${q.prefix}',this)">
          <span class="mq-tab-icon mq-tab-icon-svg">${mqQtIconSvg(q.icon, 20)}</span>
          <span class="mq-tab-label"><span class="mq-tab-title">${mqCcEsc(q.name)}</span><span class="mq-tab-sub">${mqCcEsc(q.sub || q.name + ' quote')}</span></span>
        </button>`;
  }

  // Classic tab bar with 4 or more tabs: the same pills, three at a time
  // (about two and a half on a phone), with arrows either side to move
  // through them. Fewer tabs keep the original full-width layout untouched.
  function mqTabBarSetup() {
    const bar = document.querySelector('#midasquote-widget .mq-tab-bar');
    if (!bar || bar.dataset.mqScroll) return;
    const tabs = [...bar.querySelectorAll(':scope > .mq-tab')];
    if (tabs.length < 4) return;
    bar.dataset.mqScroll = '1';
    bar.classList.add('mq-tab-bar-scroll');
    bar.style.justifyContent = '';
    bar.querySelectorAll('.mq-tab-ghost').forEach(g => g.remove());
    const track = document.createElement('div');
    track.className = 'mq-tab-track';
    tabs.forEach(t => { t.classList.remove('mq-tab-lone'); track.appendChild(t); });
    const ARR = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
    const mk = dir => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mq-tab-arrow';
      b.setAttribute('aria-label', dir < 0 ? 'Previous tabs' : 'More tabs');
      b.innerHTML = ARR(dir < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6');
      b.onclick = () => {
        const first = track.querySelector('.mq-tab');
        const step = first ? first.getBoundingClientRect().width + 8 : track.clientWidth / 3;
        track.scrollBy({ left: dir * step, behavior: 'smooth' });
      };
      return b;
    };
    const prev = mk(-1), next = mk(1);
    bar.appendChild(prev); bar.appendChild(track); bar.appendChild(next);
    const upd = () => {
      const max = track.scrollWidth - track.clientWidth - 2;
      prev.disabled = track.scrollLeft <= 2;
      next.disabled = track.scrollLeft >= max;
    };
    track.addEventListener('scroll', upd, { passive: true });
    window.addEventListener('resize', upd);
    setTimeout(upd, 60);
    upd();
    const act = track.querySelector('.mq-tab.active');
    if (act) setTimeout(() => mqTabScrollIntoView(act, true), 30);
    // Same one-time "there's more" nudge as the focused cards -- after the
    // first-visit tips popup is closed, and only from the start of the row.
    const waitTips = () => { if (document.getElementById('mq-tips-popup')) return setTimeout(waitTips, 400); if (track.scrollLeft <= 2) mqBindCarouselNudge(track); };
    setTimeout(waitTips, 600);
  }
  // Keeps the chosen tab fully in view inside the scrolling tab row.
  function mqTabScrollIntoView(btn, instant) {
    const track = btn && btn.closest('.mq-tab-track');
    if (!track) return;
    const l = btn.offsetLeft, w = btn.offsetWidth, sl = track.scrollLeft, tw = track.clientWidth;
    let to = null;
    if (l < sl) to = l - 2;
    else if (l + w > sl + tw) to = l + w - tw + 2;
    if (to != null) track.scrollTo({ left: Math.max(0, to), behavior: instant ? 'auto' : 'smooth' });
  }

  function mqTravelNote() {
    const radius = window._mqLocalRadius || 15;
    const unitLabel = window._mqLocalRadiusUnit === 'mi' ? 'miles' : 'km';
    return `🚗 This estimate is based on local delivery (${radius} ${unitLabel}). Jobs outside our local area may be subject to additional travel charges — your final quote will confirm the exact amount.`;
  }

  // Reference images for trade terms most customers won't recognize
  // ("return", "side splash") — shared across every shop since these look
  // the same regardless of who's doing the quote, so no per-shop upload
  // system needed, just one fixed set.
  const MQ_TERM_IMAGES = {
    crownReturn:   'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/term-images/crown-return.png',
    valanceReturn: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/term-images/valance-return.png',
    sidesplash:    'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/term-images/sidesplash.png',
  };
  function termHelpThumb(imgUrl, label, size = 48, showCaption = true) {
    const safeLabel = label.replace(/'/g, "\\'");
    return `<div style="display:flex;flex-direction:column;align-items:center;flex-shrink:0;margin-right:8px">
      <img src="${imgUrl}" alt="${label}" onclick="event.stopPropagation();mqPhotoLightbox('${imgUrl}','${safeLabel}')" onerror="this.parentElement.style.display='none'" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:6px;cursor:zoom-in;border:1px solid #93c5fd"/>
      ${showCaption ? '<span style="font-size:9px;font-weight:800;color:#1d4ed8;margin-top:3px;white-space:nowrap">Click to view</span>' : ''}
    </div>`;
  }

  // A function, not a precomputed const — CUR() needs to read the shop's
  // currency symbol, which isn't loaded yet when this file first parses.
  function priceLegendHTML() { return `
    <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;margin-bottom:1rem;font-size:13px;color:#4b5563;line-height:1.6">
      Options below are listed <strong>cheapest to most expensive</strong>. Tap any photo to see it up close.
      <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:6px;align-items:center">
        <span style="display:inline-flex;align-items:center;gap:5px"><span class="mq-vpicker-badge mq-vpicker-badge-1" style="position:static;display:inline-block">${CUR()}</span> Budget-friendly</span>
        <span style="display:inline-flex;align-items:center;gap:5px"><span class="mq-vpicker-badge mq-vpicker-badge-2" style="position:static;display:inline-block">${CUR().repeat(2)}</span> Mid-range</span>
        <span style="display:inline-flex;align-items:center;gap:5px"><span class="mq-vpicker-badge mq-vpicker-badge-3" style="position:static;display:inline-block">${CUR().repeat(3)}</span> Premium</span>
      </div>
    </div>`; }

  function buildWidgetHTML(shop, specs, data) {
    const hasCtInstall = hasCountertopInstall();
    const { roomTypes } = data;
    const bcSafe = (shop['Brand colour']||'#1a1a1a').replace(/'/g,"\\'");
    const letterSafe = ((shop['Shop name']||'S').charAt(0)||'S').replace(/'/g,"\\'").replace(/"/g,'&quot;');
    const logoHTML = shop['Logo URL'] ? `<div class="mq-logo-real"><img src="${shop['Logo URL']}" alt="${shop['Shop name']}" onerror="mqHandleLogoError(this,'${bcSafe}','${letterSafe}')"/></div>` : `<div class="mq-logo"><span>${(shop['Shop name']||'S').charAt(0)}</span></div>`;
    const disc = shop['Disclaimer text'] || 'Ballpark estimate only. Contact us for a full quote.';
    // Only the default wording gets swapped out for project types with the
    // range toggled off — a shop's own custom disclaimer is left exactly as
    // they wrote it, regardless of that setting.
    window._mqUsingDefaultDisclaimer = !(shop['Disclaimer text']||'').trim();
    const financingOn = shop['Offers financing'] === 'Yes';
    const financingHTML = financingOn
      ? `<div class="mq-financing-note">💳 Financing available</div>`
      : '';
    const financingLink = (shop['Financing link'] || '').trim();
    const askQuestionBtn = (financingOn && financingLink)
      ? `<button onclick="window.open('${financingLink}','_blank')">Get pre-approved ↗</button>`
      : `<button onclick="mqShowConsultModal()">Ask a question ↗</button>`;
    window._mqAskQuestionBtn = askQuestionBtn;
    window._mqFinancingOn = financingOn;
    // Optional monthly-payment estimate: only kicks in once the shop has
    // entered BOTH an interest rate and a term — a shop that's just turned
    // financing on without either still gets the plain badge, no number.
    const financingAPRRaw = parseFloat(shop['Financing APR']);
    const financingTermRaw = parseInt(shop['Financing term months'], 10);
    const financingHasTerms = financingOn && !isNaN(financingAPRRaw) && financingAPRRaw >= 0 && !isNaN(financingTermRaw) && financingTermRaw > 0;
    window._mqFinancingAPR = financingHasTerms ? financingAPRRaw : null;
    window._mqFinancingTermMonths = financingHasTerms ? financingTermRaw : null;
    // Optional floor on the payment number specifically (not the badge) —
    // a shop can set this so a $400 specialty-item quote doesn't show "as
    // low as $9/mo" next to it. Unset/blank means no floor, same as today.
    const financingMinRaw = parseFloat(shop['Financing minimum amount']);
    window._mqFinancingMinAmount = !isNaN(financingMinRaw) && financingMinRaw > 0 ? financingMinRaw : 0;
    // Nov 19 (Jordan): optional MAX the lender will finance (e.g. $100k).
    // Saved in the 'Hidden widget tabs' JSON (financingMax) — no new field.
    // Estimates above it show the payment for the max, with a note.
    let financingMaxRaw = NaN; try { financingMaxRaw = parseFloat((JSON.parse(shop['Hidden widget tabs'] || '{}') || {}).financingMax); } catch (e) {}
    window._mqFinancingMaxAmount = !isNaN(financingMaxRaw) && financingMaxRaw > 0 ? financingMaxRaw : 0;

    // Showroom button destination — where the "🖼️ See our showroom" link
    // right below sends customers. Added 2026-09-10, alongside the new
    // showroom <iframe> embed option: a shop that's embedded the showroom
    // on their own site can now point this button there instead of popping
    // open widget.midasquote.com. Defaults to the popup (unchanged behavior)
    // unless the shop has explicitly picked "my own page" on the Showroom
    // tab AND filled in a URL — see mqShowroomSetButtonTarget in
    // dashboard.js. Stored inside the same 'Showroom category settings' JSON
    // blob the showroom style (mode/order/names/hidden) already lives in, so
    // no new Airtable field was needed for this.
    let showroomSettings = {};
    try { showroomSettings = shop['Showroom category settings'] ? JSON.parse(shop['Showroom category settings']) : {}; } catch(e) { showroomSettings = {}; }
    const showroomPopupUrl = `https://widget.midasquote.com/showroom.html?shop=${shop['Shop token']}`;
    const showroomOwnUrl = (showroomSettings.buttonTarget === 'own_page' && typeof showroomSettings.buttonUrl === 'string') ? showroomSettings.buttonUrl.trim() : '';
    const showroomHref = showroomOwnUrl || showroomPopupUrl;

    // Nov 29 (Jordan): Business info can hide the logo, shop name and/or
    // city + phone in the widget's top bar (saved as header:{logo,name,
    // contact} = false in 'Hidden widget tabs'). With all three off and no
    // showroom link, the top bar disappears. Pieces are hidden by class (not
    // removed) so Focused full-screen's side panel, which copies them, still
    // shows the shop's branding over the page.
    let hdrCfg = {}; try { hdrCfg = (JSON.parse(shop['Hidden widget tabs'] || '{}') || {}).header || {}; } catch (e) { hdrCfg = {}; }
    const hdrX = k => hdrCfg[k] === false ? ' mq-hdr-x' : '';
    const hdrShowroom = shop['Show showroom'] !== 'Hide' && !!shop['Shop token'];
    const hdrAllOff = hdrCfg.logo === false && hdrCfg.name === false && hdrCfg.contact === false && !hdrShowroom;
    const hdrContact = [shop['City'] || '', shop['Phone'] || ''].map(x => String(x).trim()).filter(Boolean).join(' &nbsp;·&nbsp; ');
    return `
      <div class="mq-header${hdrAllOff ? ' mq-hdr-off' : ''}">
        <div class="mq-hdr-logo${hdrX('logo')}" style="display:contents">${logoHTML}</div>
        <div style="flex:1">
          <div class="mq-shop-name${hdrX('name')}">${shop['Shop name']||''}</div>
          <div class="mq-shop-sub${hdrX('contact')}">${hdrContact}</div>
        </div>
        ${shop['Show showroom'] !== 'Hide' && shop['Shop token'] ? `<a href="${showroomHref}" target="_blank" style="font-size:13px;font-weight:600;color:${mqBrandInk(shop['Brand colour'])};text-decoration:none;background:${shop['Brand colour']||'#1a1a1a'};border-radius:8px;padding:7px 14px;white-space:nowrap;flex-shrink:0;display:flex;align-items:center;gap:6px;transition:opacity 0.15s;box-shadow:0 8px 24px rgba(0,0,0,0.30),0 2px 6px rgba(0,0,0,0.15);margin-left:auto" onmouseover="this.style.opacity='0.85'" onmouseout="this.style.opacity='1'">🖼️ See our showroom</a>` : ''}
      </div>
      <div class="mq-powered-by" style="margin-top:10px;padding-top:0;border-top:none;margin-bottom:6px"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div>
      <div class="mq-tab-bar">
        <button class="mq-tab active" onclick="mqSwitchTab('both',this)">
          <span class="mq-tab-icon">✨</span>
          <span class="mq-tab-label"><span class="mq-tab-title">Both</span><span class="mq-tab-sub">Full project quote</span></span>
        </button>
        <button class="mq-tab" onclick="mqSwitchTab('cabinets',this)">
          <span class="mq-tab-icon">🪵</span>
          <span class="mq-tab-label"><span class="mq-tab-title">Cabinets</span><span class="mq-tab-sub">Cabinet quote only</span></span>
        </button>
        <button class="mq-tab" onclick="mqSwitchTab('countertops',this)">
          <span class="mq-tab-icon">🪨</span>
          <span class="mq-tab-label"><span class="mq-tab-title">Countertops</span><span class="mq-tab-sub">Countertop quote only</span></span>
        </button>
        ${(window._mqQuoteTypes || []).map(mqQtTabBtnHTML).join('')}
      </div>
      ${(window._mqQuoteTypes || []).length ? mqQtCss(shop['Brand colour']) : ''}

      <!-- CABINET TAB -->
      <div class="mq-tab-content" id="mq-tab-cabinets">
        ${priceLegendHTML()}
        ${cabinetForm('c', specs, data)}
        <button class="mq-calc-btn" id="mq-c-calc-btn" onclick="mqCalcCabinets()">Calculate cabinet estimate</button>
        <div class="mq-empty-calc-msg" id="mq-c-empty-calc-msg" style="display:none">No selections have been made, or no linear feet was entered — please double-check before calculating.</div>
        <div class="mq-loading" id="mq-c-loading">Building your estimate...</div>
        <div class="mq-result" id="mq-c-result">
          <div class="mq-res-hdr">
            <div><p class="mq-res-title" id="mq-c-res-title">Cabinet estimate</p><p class="mq-res-sub" id="mq-c-res-sub">—</p><p class="mq-hint" id="mq-c-vanity-note" style="display:none;color:#1d4ed8"></p></div>
            <div><div class="mq-res-range-lbl" id="mq-c-res-range-lbl">Estimated range</div><div class="mq-res-range" id="mq-c-res-range">—</div></div>
          </div>
          <ul class="mq-line-items" id="mq-c-line-items"></ul>
          <div class="mq-financing-box" id="mq-c-financing-box" style="display:none">
            <div class="mq-financing-box-topstrip">
              <div class="mq-financing-box-label">💳 Financing available</div>
            </div>
            <div class="mq-financing-box-body">
              <div class="mq-financing-box-val" id="mq-c-financing-val">—</div>
              <div class="mq-financing-box-sub">*Estimated payment only — subject to approval and final terms.</div>
            </div>
          </div>
          <div class="mq-disclaimer" id="mq-c-disclaimer">⚠ ${disc}</div>
          <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:6px;padding:10px 12px;margin-top:8px;font-size:13px;color:#92400e;line-height:1.5">🔧 <strong>Handles & knobs not included</strong> in this estimate unless listed as a specialty item above.</div>
          <div class="mq-travel-note">${mqTravelNote()}</div>
          <div class="mq-powered-by"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div>
        </div>
      </div>

      <!-- COUNTERTOP TAB -->
      <div class="mq-tab-content" id="mq-tab-countertops">
        ${priceLegendHTML()}
        <div class="mq-sec">
          <p class="mq-sec-title">Project basics</p>
          <div class="mq-focal-box">
            <label class="mq-focal-box-label" style="display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;margin-bottom:8px">
              <span class="mq-step-badge" style="width:26px;height:26px;font-size:14px">1</span>
              ${shop['Project type title'] || 'Start here — choose your project type'}
            </label>
            <select id="mq-ct-room" onfocus="window._mqPrevRoomId=window._mqPrevRoomId||{};window._mqPrevRoomId['ct']=this.value" onchange="mqCommitCurrentConfig('ct');mqTogVanityNote('ct');mqTogDwOption('ct');mqRefreshRoomVisibility('ct');mqShowRoomDescription('ct');mqRefreshMeasureGuide('ct');mqRefreshAllPickerVisibility('ct');mqOnProjectTypeChange('ct')" style="font-size:15px;font-weight:600;padding:10px 12px">${mqRoomPh((roomTypes||[]).filter(r=>r.forCountertops))}${(roomTypes||[]).filter(r=>r.forCountertops).map(r=>`<option value="${r.id}">${r.name}</option>`).join('')}</select><div class="mq-room-req" id="mq-ct-room-req" style="display:none">Please choose your project type to continue.</div>${mqRoomCards(`ct`, (roomTypes||[]).filter(r=>r.forCountertops))}
            <p class="mq-hint mq-focal-box-label" style="display:block;margin-top:8px;font-weight:500">${shop['Project type hint'] || 'After calculating your first quote, you can continue adding other project types.'}</p>
            <div id="mq-ct-room-desc" style="display:none;margin-top:8px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;font-size:13px;color:#92400e;line-height:1.5"></div>
          </div>
        </div>
        <div class="mq-sec" id="mq-ct-measuring-sec" onclick="mqOpenIfClosed('ct-measuring')">
          ${collapsibleHeader('ct-measuring', 'How to measure')}
          <div style="font-size:13px;color:#4b5563;margin-bottom:10px;line-height:1.5">
            📏 Tips for getting accurate measurements, plus a converter for inches/mm.
          </div>
          <div id="mq-ct-measuring-body" style="display:none">
            <div id="mq-ct-measure-guide" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#374151;line-height:1.7">${defaultMeasureGuideHTML()}</div>
          </div>
        </div>
        <div class="mq-sec" id="mq-ct-surfaces-sec" onclick="mqOpenIfClosed('ct-surfaces')">
          ${collapsibleHeader('ct-surfaces', 'Countertop surfaces', false, 'mq-ct-surfaces-title')}
          <div id="mq-ct-surfaces-body" style="display:none">
          <div id="mq-ct-surfaces"></div>
          <button class="mq-add-surface-btn" onclick="mqAddSurface('ct')">+ Add another surface</button>
          <div class="mq-empty-calc-msg" id="mq-ct-surface-add-msg" style="display:none"></div>
          <p class="mq-hint" style="margin-top:10px">These materials may not reflect our full inventory. If you don't see yours, please feel free to contact us.</p>
          </div>
        </div>
        ${mqCcSectionsHTML('ct')}
        <button class="mq-calc-btn mq-calc-btn-both" id="mq-ct-calc-btn" onclick="mqCalcCountertops()">Calculate countertop estimate</button>
        <div class="mq-empty-calc-msg" id="mq-ct-empty-calc-msg" style="display:none">No selections have been made, or no linear feet was entered — please double-check before calculating.</div>
        <div class="mq-loading" id="mq-ct-loading">Building your estimate...</div>
        <div class="mq-result" id="mq-ct-result">
          <div class="mq-res-hdr">
            <div><p class="mq-res-title">Countertop estimate</p><p class="mq-res-sub" id="mq-ct-res-sub">—</p></div>
            <div><div class="mq-res-range-lbl">Estimated range</div><div class="mq-res-range" id="mq-ct-res-range">—</div></div>
          </div>
          <ul class="mq-line-items" id="mq-ct-line-items"></ul>
          <div class="mq-financing-box" id="mq-ct-financing-box" style="display:none">
            <div class="mq-financing-box-topstrip">
              <div class="mq-financing-box-label">💳 Financing available</div>
            </div>
            <div class="mq-financing-box-body">
              <div class="mq-financing-box-val" id="mq-ct-financing-val">—</div>
              <div class="mq-financing-box-sub">*Estimated payment only — subject to approval and final terms.</div>
            </div>
          </div>
          <div class="mq-disclaimer">⚠ Stone slabs vary by lot. Final pricing requires templating.</div>
          <div class="mq-travel-note">${mqTravelNote()}</div>
          <div class="mq-powered-by"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div>
        </div>
      </div>

      <!-- BOTH TAB -->
      <div class="mq-tab-content active" id="mq-tab-both">
        ${priceLegendHTML()}
        <div class="mq-both-divider" id="mq-b-cabinet-divider"><div class="mq-both-divider-line"></div><div class="mq-both-divider-label">🪵 Cabinet details</div><div class="mq-both-divider-line"></div></div>
        ${cabinetForm('b', specs, data)}
        <div id="mq-b-countertop-details-sec">
        <div class="mq-both-divider"><div class="mq-both-divider-line"></div><div class="mq-both-divider-label">🪨 Countertop details</div><div class="mq-both-divider-line"></div></div>
        <div class="mq-sec" id="mq-b-ct-options-sec" onclick="mqOpenIfClosed('b-ct-options')">
          ${collapsibleHeader('b-ct-options', 'Countertop options')}
          <div id="mq-b-ct-options-body" style="display:none">
          <div class="mq-grid2">
            <div class="mq-field"><label class="mq-label">${hasCtInstall ? 'Supply + install?' : 'Supply'}</label>
              ${hasCtInstall ? '' : '<p class="mq-hint" style="margin-bottom:6px">This shop offers supply only — installation is not included.</p>'}
              <select id="mq-b-ct-si">${hasCtInstall ? '<option value="supply">Supply only</option><option value="install">Supply + install</option>' : '<option value="supply">Supply only</option>'}</select></div>
          </div>
          ${hasCtRemoval() ? `<div class="mq-field" style="margin-top:0.75rem"><label class="mq-label">Removal of existing countertop?</label>
            <select id="mq-b-ct-removal"><option value="no">No removal needed</option><option value="yes">Yes — remove &amp; dispose</option></select></div>` : ''}
          <label id="mq-b-use-cab-wrap" style="display:flex;align-items:flex-start;gap:10px;margin-top:0.75rem;cursor:pointer">
            <input type="checkbox" id="mq-b-use-cab" checked onchange="mqTogUseCab('b')" style="margin-top:2px;width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
            <span style="font-size:14px;font-weight:500;line-height:1.4">Use my base cabinet measurements <span style="font-weight:400;color:#6b7280">(assumes standard depth counter)</span></span>
          </label>
          <div id="mq-b-cab-mat" style="display:block;margin-top:0.75rem">
            <div class="mq-field" style="margin-bottom:0.75rem"><label class="mq-label">Countertop material</label>
              ${pickerRow('mq-b-ct-mat-cab', ctMatItems(), null, 'countertop')}
              <select id="mq-b-ct-mat-cab" onchange="mqRefreshBsOpts('mq-b-ct-mat-cab','mq-b-cab-bs');mqRefreshCutoutOpts('mq-b-ct-mat-cab','mq-b-cab-cuts');mqRefreshCtAddons('mq-b-ct-mat-cab','mq-b-cab-edge','mq-b-cab-addons');mqRefreshBsFt('b')" style="display:none">${ctMatOpts()}</select></div>
            <div id="mq-b-cab-edge"></div>
            <div id="mq-b-cab-addons"></div>
            <div style="background:#f9fafb;border-radius:6px;padding:10px 12px;margin-bottom:0.75rem">
            <div id="mq-b-cab-dw-wrap">
                <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;margin-bottom:8px">
                  <input type="checkbox" id="mq-b-cab-dw" onchange="mqRefreshBsFt('b')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/> Add extra space for a dishwasher <span style="color:#6b7280;font-weight:400">(+24")</span>
                </label>
              </div>
              <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer">
                <input type="checkbox" id="mq-b-cab-extra-toggle" onchange="mqTogCabExtra('b')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/> <span>Add additional counter space <span style="color:#6b7280;font-weight:400">(makes your countertop longer)</span></span>
              </label>
              <div id="mq-b-cab-extra-wrap" style="display:none;margin-top:8px;align-items:center;gap:8px;flex-wrap:wrap">
                <label style="font-size:14px;color:#374151">Additional length (feet)</label>
                <input type="number" id="mq-b-cab-extra-ft" value="0" min="0" step="0.5" oninput="mqRefreshBsFt('b')" style="width:80px"/>
                ${calcBtn('mq-b-cab-extra-ft', 'linear', 'Additional counter space')}
                <div style="flex-basis:100%;font-size:12.5px;color:#4b5563;line-height:1.5">This adds to the <strong>length</strong> of your countertop run, on top of your base cabinets. It's priced at the same standard 25.5" depth as the rest of your counter. Need a different depth or shape? Use "Additional countertop surfaces" below instead.</div>
              </div>
              <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;margin-top:8px">
                <input type="checkbox" id="mq-b-cab-co" onchange="mqTogCabCuts('b')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/> Cutouts needed (sink, etc.)
              </label>
              <div id="mq-b-cab-cuts" style="display:none;margin-top:8px;padding:10px 12px;background:#fff;border-radius:6px"></div>
              <div style="font-size:14px;color:#166534;margin-top:10px;padding-top:10px;border-top:1px solid #e5e7eb">
                📐 Countertop area: <strong id="mq-b-cab-ctft">0</strong> lin ft &nbsp;·&nbsp; <strong id="mq-b-cab-ctsqft">0</strong> sqft
                <div id="mq-b-cab-ctbreakdown" style="display:none;font-size:12.5px;color:#4b5563;margin-top:4px;line-height:1.5"></div>
              </div>
            </div>
            <div style="margin-bottom:0.75rem">
              <div class="mq-field" style="margin-bottom:0">
                <label class="mq-label">Backsplash</label>
                <select id="mq-b-cab-bs" style="min-width:160px" onchange="mqRefreshBsFt('b')"><option value="none">None</option></select>
              </div>
            </div>
            <div id="mq-b-cab-bsft-block" style="display:none;padding:10px 12px;background:#f0fdf4;border:1px solid #86efac;border-radius:6px;margin-bottom:0.75rem">
              <div style="font-size:14px;color:#166534;margin-bottom:8px">Backsplash linear footage (auto): <strong id="mq-b-cab-bsft-auto">0</strong> ft — based on your base cabinet measurement above.</div>
              <div style="font-size:14px;color:#166534;margin-top:8px">Backsplash footage used: <strong id="mq-b-cab-bsft-net">0</strong> ft</div>
            </div>
          </div>
          </div>
        </div>
        <div class="mq-sec" id="mq-b-ct-surfaces-sec" onclick="mqOpenIfClosed('b-ct-surfaces')">
          ${collapsibleHeader('b-ct-surfaces', 'Additional countertop surfaces', false, 'mq-b-ct-surfaces-title')}
          <div id="mq-b-ct-surfaces-body" style="display:none">
          <div id="mq-b-ct-surfaces"></div>
          <button class="mq-add-surface-btn" onclick="mqAddSurface('b')">+ Add another surface</button>
          <div class="mq-empty-calc-msg" id="mq-b-surface-add-msg" style="display:none"></div>
          </div>
        </div>
        </div>
        <button class="mq-calc-btn mq-calc-btn-both" id="mq-b-calc-btn" onclick="mqCalcBoth()">Calculate full project estimate ✨</button>
        <div class="mq-empty-calc-msg" id="mq-b-empty-calc-msg" style="display:none">No selections have been made, or no linear feet was entered — please double-check before calculating.</div>
        <div class="mq-loading" id="mq-b-loading">Building your full project estimate...</div>
        <div class="mq-combined-result" id="mq-b-result">
          <div class="mq-combined-title">✨ Full project estimate</div>
         <div class="mq-combined-section">
            <div class="mq-combined-section-title">🪵 Cabinets</div>
            <p class="mq-hint" id="mq-b-vanity-note" style="display:none;color:#1d4ed8;margin-bottom:6px"></p>
            <div id="mq-b-cab-rows"></div>
          </div>
          <div class="mq-combined-section">
            <div class="mq-combined-section-title">🪨 Countertops</div>
            <div id="mq-b-ct-rows"></div>
          </div>
          <div class="mq-grand-total">
            <div><div class="mq-grand-label">Total project estimate</div><div class="mq-grand-sub" id="mq-b-grand-sub">Before tax · Ballpark estimate only</div></div>
            <div class="mq-grand-val" id="mq-b-grand">—</div>
          </div>
          <div class="mq-financing-box" id="mq-b-financing-box" style="display:none">
            <div class="mq-financing-box-topstrip">
              <div class="mq-financing-box-label">💳 Financing available</div>
            </div>
            <div class="mq-financing-box-body">
              <div class="mq-financing-box-val" id="mq-b-financing-val">—</div>
              <div class="mq-financing-box-sub">*Estimated payment only — subject to approval and final terms.</div>
            </div>
          </div>
          <div class="mq-disclaimer" id="mq-b-disclaimer" style="margin-top:1rem">⚠ ${disc}</div>
          <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:6px;padding:10px 12px;margin-top:8px;font-size:13px;color:#92400e;line-height:1.5">🔧 <strong>Handles & knobs not included</strong> in this estimate unless listed as a specialty item above.</div>
          <div class="mq-travel-note" style="margin-top:8px">${mqTravelNote()}</div>
          <div class="mq-powered-by"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div>
        </div>
      </div>
      ${(window._mqQuoteTypes || []).map(q => mqQtTabHTML(q, data, disc, r => !r.proOnly)).join('')}`;
  }

  // ============================================================
  // WIRE LOGIC
  // ============================================================
  function wireWidget(data) {
    const { shop, pricing, specs, li, hasDynamic, shopPhotos } = data;

    // Hide whichever top-level tabs (Both/Cabinets/Countertops) the shop has
    // turned off on Shop Info — added 2026-09-09. Applied here as a DOM
    // patch right after buildWidgetHTML's markup is already in the
    // container, rather than baked into that huge template itself: every
    // shop that's never touched the new toggles has window._mqHiddenTabs
    // === [], so this returns immediately and nothing about the rendered
    // widget changes for them at all. Needs to re-run every time wireWidget
    // does (including mqStartNewEstimate, which rebuilds
    // container.innerHTML from scratch each time) — same reasoning as
    // mqInjectDemoWatermark being applied this same way elsewhere in init().
    (function mqApplyHiddenTabs() {
      const hidden = window._mqHiddenTabs || [];
      const qtPrefixes = (window._mqQuoteTypes || []).map(q => q.prefix);
      // Dec 18: put the tabs in the shop's chosen order first.
      const ordered = mqApplyTabOrder();
      if (!hidden.length) { if (ordered) mqActivateFirstTab(); return; }
      const ALL_TAB_IDS = ['both', 'cabinets', 'countertops'];
      ALL_TAB_IDS.forEach(id => {
        if (!hidden.includes(id)) return;
        const btn = document.querySelector(`.mq-tab[onclick^="mqSwitchTab('${id}'"]`);
        if (btn) btn.remove();
      });
      // .mq-tab is flex:1 in its flex:flex .mq-tab-bar. With 2 tabs left
      // that's exactly the 50/50 split Jordan wants, so it's left alone —
      // no override needed. With only 1 tab left, flex:1 would stretch it
      // to the full width instead (tried and rejected — looked like a
      // giant single bar). An earlier version filled the other half with a
      // blank placeholder pill to keep that 50/50 width, but that read as
      // left-aligned rather than centered ("id like the one to be centered
      // on the widget... keep the size it is though. i like the half width
      // size it is now"). So instead: pin the lone tab's width to that same
      // half-width size via the .mq-tab-lone class (flex:0 0 auto overrides
      // the flex:1 stretch; the CSS rule itself accounts for the tab bar's
      // gap so the width matches exactly what it'd be next to a second
      // tab), then center the now-shorter bar with justify-content.
      const visibleCount = ALL_TAB_IDS.length - hidden.length + qtPrefixes.length;
      if (visibleCount === 1) {
        const tabBar = document.querySelector('.mq-tab-bar');
        const loneTab = document.querySelector('.mq-tab');
        if (tabBar) tabBar.style.justifyContent = 'center';
        if (loneTab) loneTab.classList.add('mq-tab-lone');
        // Jordan: with just one tab showing, add two brand-colour
        // lines (vertically centered) on either side of it to fill the empty space (tab keeps
        // its half-width size). Purely decorative -- aria-hidden, no clicks.
        if (tabBar && loneTab) {
          const ghostL = document.createElement('span');
          ghostL.className = 'mq-tab-ghost';
          ghostL.setAttribute('aria-hidden', 'true');
          const ghostR = ghostL.cloneNode(false);
          tabBar.insertBefore(ghostL, loneTab);
          tabBar.appendChild(ghostR);
        }
      }
      if (ordered) { mqActivateFirstTab(); return; }
      const firstVisible = ALL_TAB_IDS.find(id => !hidden.includes(id)) || qtPrefixes[0];
      const activeContent = document.querySelector('.mq-tab-content.active');
      const activeContentId = activeContent ? activeContent.id.replace('mq-tab-', '') : null;
      // If the tab that would normally default to active just got hidden,
      // move "active" over to whichever tab is now first in line instead —
      // otherwise the customer lands on a quote form with no tab button
      // highlighting it (or, for Both specifically, no button at all).
      if (activeContentId && hidden.includes(activeContentId) && firstVisible) {
        document.querySelectorAll('.mq-tab-content').forEach(t => t.classList.remove('active'));
        const newContent = document.getElementById('mq-tab-' + firstVisible);
        if (newContent) newContent.classList.add('active');
        const newBtn = document.querySelector(`.mq-tab[onclick^="mqSwitchTab('${firstVisible}'"]`);
        if (newBtn) newBtn.classList.add('active');
        window._mqActiveTabPrefix = mqPrefixOfTabId(firstVisible);
      }
    })();
    // 4+ tabs (the shop's own quote types): arrows + a sliding row of pills.
    mqTabBarSetup();
    if (!window._mqFxOn && window.mqAddqTabHint) window.mqAddqTabHint();

    // Exposed globally so the sticky estimate bar (which lives outside this
    // closure — wireWidget runs fresh on every render/new estimate) can call
    // the exact same pure calculation functions Calculate itself uses, for
    // live updates as the customer tweaks anything. Safe to reference here
    // even though calcCabinet/calcCountertop are defined further down in
    // this function's body — function declarations are fully hoisted
    // within their enclosing scope, so they're already callable by this point.
    window._mqCalcCabinet = calcCabinet;
    window._mqCalcCountertop = calcCountertop;

    // Seed the "room being left" tracker from each room dropdown's actual
    // starting value, right after it's in the DOM — don't rely solely on the
    // dropdown's onfocus handler to populate this. mqCommitCurrentConfig
    // needs to know the PREVIOUS room whenever the dropdown changes, so it
    // can price the project type being left correctly instead of the one
    // just switched to. Normally onfocus (which always fires before a real
    // click/tap opens a native select) sets this in time. But if the very
    // first project-type switch of a session ever happens without a prior
    // focus event on the dropdown, this would otherwise still be undefined,
    // mqCommitCurrentConfig would skip the rewind, and the committed entry
    // would silently get tagged with the NEW room's id instead of the old
    // one — which mqOnProjectTypeChange then mistakes for an existing cart
    // entry for the new room and deletes, dropping the first project type
    // from the cart with no error. Seeding it here (re-run on every full
    // widget render, including mqStartNewEstimate) closes that gap.
    window._mqPrevRoomId = window._mqPrevRoomId || {};
    ['b', 'c', ...(window._mqQuoteTypes || []).map(q => q.prefix)].forEach(p => {
      const roomEl = document.getElementById(`mq-${p}-room`);
      if (roomEl) window._mqPrevRoomId[p] = roomEl.value;
    });

    const drawerConfigNames = [...new Set(
      li.drawers.map(d => d['Name'].replace(/\s*—\s*(some|mostly) drawers\s*$/i, '').trim())
    )];

    function P() {
      const mat={}, door={}, drawer={}, hinge={};
      let installUWithDoors=0, installUNoDoors=0, installBWithDoors=0, installBNoDoors=0, installBSome=0, installBMostly=0, removalRate=0, taxRate=0;
      // Which `mat` key is the shop's actual pinned baseline material — per
      // Jordan 2026-09-12: the Tall Cabinet material-upcharge calc below
      // used to grab `Object.keys(mat)[0]` (whichever material happens to
      // be first by "Sort order", completely ignoring the real "Is
      // baseline" pin every other category already respects via
      // getBaselineRates() in pricing-helper-v2.js). Those two can easily
      // disagree — that's the whole reason the pin exists instead of just
      // trusting Sort order — so Tall Cabinet quotes could silently use the
      // wrong reference material for any shop where they don't match. Set
      // here, inside the same loop that already has each material's `Is
      // baseline` field, so it's available wherever `mat` is used downstream.
      let blMatKey = null;

      if (hasDynamic) {
        li.materials.forEach((m,i) => {
          const baseName = m._baseName || m['Name'].replace(/\s*—\s*(uppers|bases).*$/i,'').trim();
          const uItem = li.rawMaterials.find(r => r['Name'].replace(/\s*—\s*(uppers|bases).*$/i,'').trim() === baseName && r['Unit']?.includes('uppers'));
          const bItem = li.rawMaterials.find(r => r['Name'].replace(/\s*—\s*(uppers|bases).*$/i,'').trim() === baseName && r['Unit']?.includes('bases'));
          const fallbackRate = m['Rate'] || 0;
          mat[`dyn_${i}`] = { label:baseName, rateU:uItem?uItem['Rate']||0:fallbackRate, rateB:bItem?bItem['Rate']||0:fallbackRate };
          // 'Is baseline' is written on both the uppers and bases rows of
          // the pinned material together (see pricing-helper-v2.js), so
          // either one being true here is enough to mark this material key.
          if (m['Is baseline'] || uItem?.['Is baseline'] || bItem?.['Is baseline']) blMatKey = `dyn_${i}`;
        });
        li.doorStyles.forEach((d,i) => { door[`dyn_${i}`] = { label:d['Name'], rate:d['Rate']||0 }; });
        li.drawers.forEach(d => {
          const name = d['Name'];
          const baseName = name.replace(/\s*—\s*(some|mostly) drawers\s*$/i, '').trim();
          const tier = name.match(/—\s*(some|mostly) drawers\s*$/i)?.[1]?.toLowerCase();
          if (baseName && tier) {
            if (!drawer[baseName]) drawer[baseName] = {};
            drawer[baseName][tier] = d['Rate'] || 0;
          }
        });
        li.hinges.forEach((h,i) => { hinge[`dyn_${i}`] = { label:h['Name'], rate:h['Rate']||0 }; });

        // Install rates need to match whether doors are actually present — a
        // generic "upper" match (ignoring door status) or a hardcoded "with
        // doors" assumption for bases both silently used the wrong rate.
        // Look for explicit no-doors/with-doors variants first, and fall back
        // to a generic match only for shops that haven't split their pricing
        // that way, so nothing breaks for existing setups.
        const iuGeneric   = li.installItems.find(i=>i['Name']?.toLowerCase().includes('upper') && !i['Name']?.toLowerCase().includes('drawer'));
        const iuWithDoors = li.installItems.find(i=>i['Name']?.toLowerCase().includes('upper') && i['Name']?.toLowerCase().includes('with doors')) || iuGeneric;
        const iuNoDoors   = li.installItems.find(i=>i['Name']?.toLowerCase().includes('upper') && i['Name']?.toLowerCase().includes('no doors')) || iuGeneric;
        const ibWithDoors = li.installItems.find(i=>i['Name']?.toLowerCase().includes('base') && i['Name']?.toLowerCase().includes('with doors'));
        const ibNoDoors   = li.installItems.find(i=>i['Name']?.toLowerCase().includes('base') && i['Name']?.toLowerCase().includes('no doors')) || ibWithDoors;
        const ibSome   = li.installItems.find(i=>i['Name']?.toLowerCase().includes('some drawers'));
        const ibMostly = li.installItems.find(i=>i['Name']?.toLowerCase().includes('mostly drawers'));
        const rem      = li.otherItems.find(i=>i['Name']?.toLowerCase().includes('removal')) ||
                         li.installItems.find(i=>i['Name']?.toLowerCase().includes('removal'));
        const tax      = li.taxItems[0];
        installUWithDoors = iuWithDoors?iuWithDoors['Rate']||0:0;
        installUNoDoors   = iuNoDoors?iuNoDoors['Rate']||0:0;
        installBWithDoors = ibWithDoors?ibWithDoors['Rate']||0:0;
        installBNoDoors   = ibNoDoors?ibNoDoors['Rate']||0:0;
        installBSome   = ibSome?ibSome['Rate']||0:installBWithDoors;
        installBMostly = ibMostly?ibMostly['Rate']||0:installBWithDoors;
        removalRate    = rem?rem['Rate']||0:0;
        taxRate        = tax?(tax['Rate']||0)/100:0;
      } else {
        mat['melamine'] = {label:'Melamine', rateU:pricing['Melamine price']||280, rateB:pricing['Melamine price']||280};
        mat['plywood']  = {label:'Plywood',  rateU:pricing['Plywood price'] ||380, rateB:pricing['Plywood price'] ||380};
        door['slab']    = {label:'Slab',   rate:0};
        door['shaker']  = {label:'Shaker', rate:pricing['Shaker multiplier']||0};
        hinge['softclose'] = {label:'Soft-close', rate:pricing['Soft close hinges']||12};
        hinge['regular']   = {label:'Regular',    rate:0};
        installUWithDoors = installUNoDoors = pricing['Install rate uppers']||85;
        installBWithDoors = installBNoDoors = installUWithDoors;
        installBSome   = Math.round(installBWithDoors*1.10*100)/100;
        installBMostly = Math.round(installBWithDoors*1.15*100)/100;
        removalRate    = pricing['Removal rate']||18;
        taxRate        = (pricing['Tax rate']||5)/100;
      }
      // No pin found (shop never migrated, or is on the hardcoded-catalog
      // fallback branch above, which has no 'Is baseline' concept at all) —
      // fall back to the old first-by-Sort-order behavior rather than
      // leaving blMatKey null, same defensive fallback getBaselineRates()
      // itself uses in pricing-helper-v2.js.
      if (!blMatKey) blMatKey = Object.keys(mat)[0];
      // Built-in steps switched off price at $0.
      if (MQ_BOFF.has('materials')) Object.values(mat).forEach(m => { m.rateU = 0; m.rateB = 0; });
      if (MQ_BOFF.has('doors')) Object.values(door).forEach(d => { d.rate = 0; });
      if (MQ_BOFF.has('install')) { installUWithDoors = installUNoDoors = installBWithDoors = installBNoDoors = installBSome = installBMostly = 0; }
      if (MQ_BOFF.has('removal')) removalRate = 0;
      return { mat, door, drawer, hinge, blMatKey, installUWithDoors, installUNoDoors, installBWithDoors, installBNoDoors, installBSome, installBMostly, removalRate };
    }

    // Legacy global fallback rates (used only if a material has no per-material
    // pricing yet — e.g. shop hasn't loaded the pricing helper to trigger migration).
    const legacyBsItem   = li.countertopItems.find(i=>(i['Description']||'').includes('type:backsplash'));
    const legacyBsInstallRate = legacyBsItem ? (legacyBsItem['Install rate']||0) : (pricing['Backsplash rate']||12);
    const legacySinkItem = li.countertopItems.find(i=>(i['Description']||'').includes('type:cutout')&&i['Name']?.toLowerCase().includes('sink'));
    const legacyCookItem = li.countertopItems.find(i=>(i['Description']||'').includes('type:cutout')&&(i['Name']?.toLowerCase().includes('cooktop')||i['Name']?.toLowerCase().includes('cook')));
    const legacySinkR = legacySinkItem ? (legacySinkItem['Rate']||180) : (pricing['Sink cutout']||180);
    const legacyCookR = legacyCookItem ? (legacyCookItem['Rate']||220) : (pricing['Cooktop cutout']||220);

    // Per-material backsplash options — falls back to a single legacy 4" option
    // if this material hasn't been migrated to per-material pricing yet.
    function bsOptionsFor(m) {
      if (m && Array.isArray(m.bsOptions) && m.bsOptions.length) return m.bsOptions;
      return [{label:'4" standard', heightIn:4, installRate:legacyBsInstallRate}];
    }
    // Per-material cutout options — falls back to legacy Sink/Cooktop globals
    // if this material hasn't been migrated to per-material pricing yet.
    function cutoutOptionsFor(m) {
      if (m && Array.isArray(m.cutoutOptions) && m.cutoutOptions.length) return m.cutoutOptions;
      return [{label:'Sink cutout', rate:legacySinkR}, {label:'Cooktop cutout', rate:legacyCookR}];
    }
    // Edge profiles (single-select per counter, always priced per linear
    // foot) vs stackable addons (any pricing method, own quantity each) —
    // both live in the same 'Addon options' list, split by the isEdge flag.
    function edgeOptionsFor(m) {
      return (m && Array.isArray(m.addonOptions) ? m.addonOptions : []).filter(a => a.isEdge);
    }
    function addonOptionsFor(m) {
      return (m && Array.isArray(m.addonOptions) ? m.addonOptions : []).filter(a => !a.isEdge);
    }
    // Shared by both countertop paths (standalone Surfaces cards and the
    // cabinet-tied "Both" tab flow) — each just passes in its own already-
    // computed linFt/sqft/depth so the actual edge/addon math stays in one
    // place. Edges are always linear-foot priced: counter linear feet plus
    // 2 returns' worth of depth, approximating the sides we can't otherwise
    // measure per-surface. Addons use whichever pricing method was set and
    // are stackable by quantity.
    function ctAddonsCost(m, edgeSelectId, addonIdPrefix, linFt, sqft, depthIn) {
      let cost = 0;
      const labelParts = [];
      const edgeVal = gv(edgeSelectId);
      if (edgeVal && edgeVal !== 'none') {
        const edge = edgeOptionsFor(m)[parseInt(edgeVal, 10)];
        if (edge) {
          const edgeLinFt = linFt + 2 * ((depthIn || ctDepth) / 12);
          cost += (edge.rate||0) * edgeLinFt;
          labelParts.push(`${edge.label} edge`);
        }
      }
      addonOptionsFor(m).forEach((a,i) => {
        if (!document.getElementById(`${addonIdPrefix}-${i}`)?.checked) return;
        const qty = gn(`${addonIdPrefix}-qty-${i}`, 1);
        const unitCost = a.pricingType==='flat' ? (a.rate||0) : a.pricingType==='sqft' ? (a.rate||0)*sqft : (a.rate||0)*linFt;
        cost += unitCost * qty;
        labelParts.push(qty>1 ? `${a.label} ×${qty}` : a.label);
      });
      return { cost, labelParts };
    }
    function bsOptsHtml(m) {
      return bsOptionsFor(m).map((o,i)=>`<option value="${i}">${(o.label||'Backsplash').replace(/"/g,'&quot;')}</option>`).join('');
    }
    function cutoutRowsHtml(m, idPrefix) {
      return cutoutOptionsFor(m).map((o,i)=>
        `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <label style="font-size:14px;color:#4b5563;min-width:110px">${(o.label||'Cutout').replace(/"/g,'&quot;')}</label>
          <div class="mq-qty-ctrl">
            <button class="mq-qty-btn" type="button" onclick="mqAdjCutoutQty('${idPrefix}',${i},-1)">−</button>
            <input type="text" inputmode="numeric" pattern="[0-9]*" id="${idPrefix}-${i}" value="0" style="width:36px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none" onclick="this.select()"/>
            <button class="mq-qty-btn" type="button" onclick="mqAdjCutoutQty('${idPrefix}',${i},1)">+</button>
          </div>
        </div>`
      ).join('');
    }
    window.mqAdjCutoutQty = function(idPrefix, i, delta) {
      const input = document.getElementById(`${idPrefix}-${i}`);
      if (!input) return;
      const next = Math.max(0, Math.min(10, (parseInt(input.value,10)||0) + delta));
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // Edge profile — single-select, defaults to a $0 "Standard edge" when a
    // material has no edge options configured (or none at all), so this is
    // fully invisible/no-op for any shop that hasn't touched the feature.
    // Rendered as photo chips (like every other picker in the widget) with a
    // hidden input tracking the actual chosen value for the price calc.
    function edgeSelectHtml(m, containerId) {
      const edges = edgeOptionsFor(m);
      if (!edges.length) return '';
      const items = sortAndBadgeItems([{value:'none', label:'Standard', icon:'🚫', photoUrl:(shopPhotos||{})['addon_standard_edge']||''}].concat(
        edges.map((e,i)=>({value:String(i), label:e.label||'Edge', photoUrl:e.photoUrl, icon:'📐', price:e.rate||0}))
      ));
      const opts = items.map(it=>`<option value="${it.value}">${it.label}</option>`).join('');
      return `<div class="mq-field" style="margin-bottom:0.75rem"><label class="mq-label">Edge</label>
        ${pickerRow(`${containerId}-sel`, items)}
        <select id="${containerId}-sel" style="display:none">${opts}</select>
      </div>`;
    }
    // Addons — stackable, own quantity each, any pricing method. Same card
    // shape as the edge chips (56px thumbnail) and the same +/- quantity
    // control style used by specialty items, so quantity sits right next to
    // the item instead of stretched across the full row width.
    function addonRowsHtml(m, idPrefix) {
      const addons = addonOptionsFor(m);
      if (!addons.length) return '';
      const photoAddons = addons.filter(a => a.photoUrl);
      window._mqLightboxGroups[idPrefix] = photoAddons.map(a => ({ src: a.photoUrl, label: a.label }));
      return `<div style="margin-bottom:0.75rem"><label class="mq-label" style="display:block;margin-bottom:6px">Add-ons</label>
        <div style="display:flex;flex-direction:column;gap:8px">
        ${addons.map((a,i)=>{
          const safePhoto = (a.photoUrl||'').replace(/'/g,"\\'");
          const safeLabel = (a.label||'').replace(/'/g,"\\'");
          const thumb = a.photoUrl
            ? `<img src="${a.photoUrl}" alt="${(a.label||'').replace(/"/g,'&quot;')}" onclick="event.stopPropagation();mqPhotoLightboxFromGroup('${idPrefix}',${photoAddons.indexOf(a)})" onmouseenter="mqHoverPreviewShow(this,'${safePhoto}','${safeLabel}')" onmouseleave="mqHoverPreviewHide()" style="width:56px;height:56px;object-fit:contain;border-radius:6px;background:#f3f4f6;flex-shrink:0;cursor:zoom-in"/>`
            : `<div style="width:56px;height:56px;border-radius:6px;background:#f3f4f6;display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">➕</div>`;
          return `<div style="display:flex;align-items:flex-start;gap:10px;padding:8px;border:1px solid #e5e7eb;border-radius:8px">
            ${thumb}
            <div style="flex:1;min-width:0">
              <label style="display:flex;align-items:center;gap:6px;font-size:14px;color:#374151;font-weight:600;cursor:pointer">
                <input type="checkbox" id="${idPrefix}-${i}" onchange="document.getElementById('${idPrefix}-qtywrap-${i}').style.display=this.checked?'flex':'none';if(!this.checked){document.getElementById('${idPrefix}-qty-${i}').value=1}" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/>
                ${(a.label||'Addon').replace(/"/g,'&quot;')}
              </label>
              <div class="mq-qty-ctrl" id="${idPrefix}-qtywrap-${i}" style="display:none;margin-top:6px">
                <button class="mq-qty-btn" type="button" onclick="mqAdjAddonQty('${idPrefix}',${i},-1)">−</button>
                <input type="text" inputmode="numeric" pattern="[0-9]*" id="${idPrefix}-qty-${i}" value="1" style="width:36px;text-align:center;font-size:16px;font-weight:500;border:1px solid #d1d5db;border-radius:4px;padding:2px 4px;font-family:inherit;box-shadow:none" onclick="this.select()"/>
                <button class="mq-qty-btn" type="button" onclick="mqAdjAddonQty('${idPrefix}',${i},1)">+</button>
              </div>
            </div>
          </div>`;
        }).join('')}
        </div>
      </div>`;
    }
    window.mqAdjAddonQty = function(idPrefix, i, delta) {
      const input = document.getElementById(`${idPrefix}-qty-${i}`);
      if (!input) return;
      input.value = Math.max(1, (parseInt(input.value,10)||1) + delta);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const ctDepth  = 25.5;

    const diffOn={},specQty={},installQty={},specVariant={},surfCounts={},surfs={},tallCabs={},tallCabCounts={};
    window._mqDiffOn = diffOn; // custom pricing ties read upper/base split state
    let pendingCb=null;
    // specVariant tracks which variant index is currently active for each
    // specialty item with variants (0 = the default, same convention as
    // every other picker in the widget). Positional, same as specQty/
    // installQty above — index i lines up with specs[i].
    // specQty[prefix][i] is a plain number for an item with no variants
    // (unchanged, original behavior) — but for an item WITH variants, it's
    // now an array of numbers, one slot per variant, so each variant can
    // carry its own separate quantity (Jordan, 2026-09-12: "each variant
    // to be treated as their own items" — e.g. 2 recycling pullouts + 1
    // garbage pullout under one "Pullouts" specialty item, each priced and
    // quoted separately). Before this, picking a different variant chip
    // just swapped which price was "active" against one shared quantity.
    ['c','ct','b',...(window._mqQuoteTypes||[]).map(q=>q.prefix)].forEach(p=>{diffOn[p]=false;specQty[p]=specs.map(s=>(s.variants&&s.variants.length)?new Array(s.variants.length).fill(0):0);installQty[p]=new Array(specs.length).fill(0);specVariant[p]=new Array(specs.length).fill(0);surfCounts[p]=0;surfs[p]={};tallCabs[p]={};tallCabCounts[p]=0;});

    // --- specQty per-item helpers -------------------------------------
    // Centralize every read/write of a specialty item's quantity so the
    // "plain number, or array-per-variant" shape above only has to be
    // handled correctly once. mqSpecQtyGet/Set operate on whichever
    // variant is currently the ACTIVE one in the UI (i.e. whichever chip
    // was last clicked) — this is what the single quantity input box
    // under the chips reads from and writes to, per Jordan's pick: same
    // chip picker as before, but each chip now remembers its own number.
    function mqSpecActiveVi(prefix, i) { return (specVariant[prefix] && specVariant[prefix][i]) || 0; }
    function mqSpecQtyGet(prefix, i) {
      const q = specQty[prefix] && specQty[prefix][i];
      if (Array.isArray(q)) return q[mqSpecActiveVi(prefix, i)] || 0;
      return q || 0;
    }
    function mqSpecQtySet(prefix, i, val) {
      if (!specQty[prefix]) return;
      const q = specQty[prefix][i];
      if (Array.isArray(q)) q[mqSpecActiveVi(prefix, i)] = val;
      else specQty[prefix][i] = val;
    }
    // Total quantity across every variant of this item (or just the plain
    // number for a non-variant item) — used anywhere the OLD code checked
    // "is this item selected at all" (highlighting the card, the empty-
    // quote validation message, the install-qty validation gate) — those
    // checks need to know about every variant, not just whichever one
    // happens to be showing in the qty box right now.
    function mqSpecQtyTotal(prefix, i) {
      const q = specQty[prefix] && specQty[prefix][i];
      if (Array.isArray(q)) return q.reduce((a,b)=>a+(b||0), 0);
      return q || 0;
    }
    function mqSpecQtyResetAll(prefix, i) {
      if (!specQty[prefix]) return;
      const q = specQty[prefix][i];
      if (Array.isArray(q)) { for (let k=0;k<q.length;k++) q[k]=0; }
      else specQty[prefix][i] = 0;
    }
    // Small "12 sf" / "2×" badge shown on a variant chip once it has a
    // quantity entered, so a customer switching between chips can see at a
    // glance which ones they've already added to this quote, instead of
    // having to click through every chip to check. Updates just the one
    // badge span rather than re-rendering the whole chip row, so it never
    // resets that row's own scroll position mid-typing.
    function mqUpdateSpecVariantBadge(prefix, i) {
      const s = specs[i];
      if (!s || !s.variants || !s.variants.length) return;
      const row = document.getElementById(`mq-spec-variants-${prefix}-${i}`);
      if (!row) return;
      const qtyArr = specQty[prefix] && specQty[prefix][i];
      row.querySelectorAll('.mq-vpicker-variant-chip').forEach((chip, vi) => {
        const q = Array.isArray(qtyArr) ? (qtyArr[vi] || 0) : 0;
        let badge = chip.querySelector('.mq-spec-variant-qty-badge');
        if (q > 0) {
          const unitSuffix = s.perSqFt ? ' sf' : (s.perFt ? ' ft' : (s.customUnit ? ' ' + s.customUnit : '×'));
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'mq-spec-variant-qty-badge';
            badge.style.cssText = 'display:inline-block;margin-left:4px;padding:1px 5px;border-radius:8px;background:#111;color:#fff;font-size:10px;font-weight:700;vertical-align:middle';
            chip.appendChild(badge);
          }
          badge.textContent = `${q}${unitSuffix}`;
        } else if (badge) {
          badge.remove();
        }
      });
    }

    function fmt(n){return CUR() +Math.round(n).toLocaleString('en-US');}
    function gv(id){const e=document.getElementById(id);return e?e.value:'';}
    function gn(id,d=0){const v=parseFloat(gv(id));return isNaN(v)?d:v;}

    window._mqActiveTabPrefix = window._mqActiveTabPrefix || 'b';
    window.mqSwitchTab=(id,el)=>{
      const newPrefix = mqPrefixOfTabId(id);
      const tabActuallyChanged = newPrefix !== window._mqActiveTabPrefix;
      if (tabActuallyChanged) {
        const committed = mqCommitCurrentConfig(window._mqActiveTabPrefix);
        if (committed) {
          // Reset the tab being left too, since it's now folded into the
          // cart — otherwise switching back to it later would show stale,
          // already-counted selections still sitting in the form.
          if (window._mqActiveTabPrefix === 'ct') mqResetCountertopStandalone('ct');
          else if (mqIsQt(window._mqActiveTabPrefix)) mqResetQtForm(window._mqActiveTabPrefix);
          else mqResetCabinetForm(window._mqActiveTabPrefix);
        }
      }
      window._mqActiveTabPrefix = newPrefix;
      document.querySelectorAll('.mq-tab-content').forEach(t=>t.classList.remove('active'));
      document.querySelectorAll('.mq-tab').forEach(t=>t.classList.remove('active'));
      document.getElementById('mq-tab-'+id).classList.add('active');
      el.classList.add('active');
      mqTabScrollIntoView(el);
      if (mqIsQt(id)) {
        // Same as the Countertops tab below: coming back to a quote type
        // that was already priced puts that project back on the form.
        if (tabActuallyChanged) {
          const roomNow = gv(`mq-${id}-room`);
          const idx = (window._mqQuoteCart||[]).findIndex(e => e.prefix === id && (e.roomId || '') === (roomNow || ''));
          if (idx >= 0) {
            const entry = window._mqQuoteCart[idx];
            window._mqQuoteCart.splice(idx, 1);
            mqRenderQuoteCart();
            mqRestoreFormState(id, entry.formSnapshot);
          }
        }
        mqRefreshSectionVisibility(id);
      }
      else if (id === 'cabinets') { mqRenumberSteps('c'); window.mqUpdateStepFocus('c'); }
      else if (id === 'both') { window.mqTogUseCab('b', {scroll:false}); mqRenumberSteps('b'); window.mqUpdateStepFocus('b'); }
      else if (id === 'countertops') {
        if (tabActuallyChanged) {
          // The standalone Countertops tab has no room dropdown, so it never
          // gets the "reselect your room — mqOnProjectTypeChange finds the
          // matching cart entry and restores it" treatment Cabinets/Both get.
          // Without this, a committed Countertops quote — which
          // mqResetCountertopStandalone wipes from the form the instant it's
          // committed, a few lines up — had NO way back: switching to
          // another tab and back showed a genuinely empty tab (just the
          // "+ Add another surface" button), with surfCounts still climbing
          // from whatever surfaces existed before. This is that same
          // restore, just triggered by re-entering the tab instead of by a
          // room change, since Countertops only ever has one "instance" to
          // restore (no per-room entries to choose between).
          const idx = (window._mqQuoteCart||[]).findIndex(e => e.prefix === 'ct');
          if (idx >= 0) {
            const entry = window._mqQuoteCart[idx];
            window._mqQuoteCart.splice(idx, 1);
            mqRenderQuoteCart();
            mqRestoreFormState('ct', entry.formSnapshot);
          }
        }
        // Same guided step-focus treatment Cabinets/Both already get on
        // every click into their tab (dimmed done/upcoming sections, the
        // Continue/Back footer, auto-opening the current collapsed step,
        // and re-arming the scroll-spy) -- previously only wired for 'c'
        // and 'b' here, so the Countertops tab never got any of it.
        mqRenumberSteps('ct');
        window.mqUpdateStepFocus('ct');
      }
      // Once the customer has calculated anything at all, the sticky bar's
      // live-typing tracker (window._mqStickyPrefix) needs to follow
      // whichever tab is now active — otherwise it stays locked to
      // whatever tab was active when Calculate was last pressed, so typing
      // on a freshly-switched-to tab silently does nothing to the estimate
      // until THAT tab gets its own explicit Calculate. Retarget + recalc
      // right away so the number updates the moment you land on the new
      // tab, not on the next keystroke.
      if (tabActuallyChanged && window._mqStickyPrefix) {
        window._mqStickyPrefix = newPrefix;
        mqLiveRecalcSticky();
      }
    };

    window.mqTogDiff=(prefix)=>{
      diffOn[prefix]=!diffOn[prefix];
      document.getElementById(`mq-${prefix}-diff-tog`).classList.toggle('on',diffOn[prefix]);
      document.getElementById(`mq-${prefix}-shared`).style.display=diffOn[prefix]?'none':'block';
      document.getElementById(`mq-${prefix}-diff`).style.display=diffOn[prefix]?'block':'none';
      // Same fix as mqTogDrawerConfig below — the upper/lower box material,
      // door style, and hinge picker rows inside #mq-${prefix}-diff are
      // already built, just hidden until "Different styles for uppers and
      // lowers" is switched on, so their overflow arrows never got a real
      // scrollWidth/clientWidth to measure until now.
      if (diffOn[prefix] && window.mqUpdateAllPickerArrows) window.mqUpdateAllPickerArrows();
      // Switching "Different styles for uppers and lowers" on/off swaps
      // which <select> is authoritative for the base door (mq-${prefix}-
      // b-door vs the shared mq-${prefix}-door — see calcCabinet's own
      // diffOn[prefix]?...:... ternary for bDoorKey), and the two selects
      // aren't kept in sync with each other while hidden, so the
      // decorative-island-panel gate has to be re-checked against whichever
      // one just became authoritative.
      mqRefreshIslandPanelOption(prefix);
    };
    // Which island panel options show up at all is gated by which island
    // panel STYLE (per Jordan 2026-10-03 rework — see calcCabinet's island
    // pricing comment for the full story) the customer's currently-selected
    // BASE door is tagged to, and whether THAT style offers decorative
    // panels, flat panels, or both. No door, or a door tagged to no style
    // (or a since-removed one), means flat-only, same as a style that was
    // never calibrated — never hide BOTH options at once. Re-derives this
    // fresh every call rather than once, and has to run on every base-door
    // change, not just at initial setup, since the door selection obviously
    // changes after first render.
    //
    // "Base door" here means whichever <select> calcCabinet itself treats
    // as authoritative for bDoorRate: mq-${prefix}-b-door when "different
    // styles for uppers/lowers" is on, otherwise the shared mq-${prefix}-
    // door. Decorative panel cost is explicitly priced off bDoorRate (see
    // islandPanelCost in calcCabinet), never the upper door, so the upper
    // door select intentionally isn't wired to call this at all.
    window.mqRefreshIslandPanelOption = function(prefix) {
      const sel = document.getElementById(`mq-${prefix}-island-panel`);
      if (!sel) return;
      let islandPanelStyles = [];
      try { islandPanelStyles = shop['Island panel styles'] ? JSON.parse(shop['Island panel styles']) : []; } catch(e) { islandPanelStyles = []; }
      const bDoorKey = diffOn[prefix] ? gv(`mq-${prefix}-b-door`) : gv(`mq-${prefix}-door`);
      const m = /^dyn_(\d+)$/.exec(bDoorKey || '');
      // Legacy/fallback shops (hasDynamic===false) use hardcoded keys like
      // 'slab'/'shaker' instead of dyn_N, so this regex never matches and
      // this always falls back to flat-only for them — consistent with the
      // whole feature depending on real per-door line items plus a style
      // actually calibrated for them anyway. Same for bDoorKey==='none' (no
      // door selected) — panel cost is already $0 with no door picked
      // regardless (bDoorRate===0), so defaulting to flat-only there too is
      // just honest.
      const doorRec = m ? (li.doorStyles||[])[parseInt(m[1], 10)] : null;
      const matchedStyle = (doorRec && doorRec['Island panel style']) ? islandPanelStyles.find(s => s.id === doorRec['Island panel style']) : null;
      const showDecorative = !!matchedStyle && matchedStyle.offersDecorative === true && matchedStyle.decorativePct != null;
      // A style saved before this flag existed (or no style matched at all)
      // defaults to offering flat, same as always — only an EXPLICIT false
      // (a shop that deliberately set up a decorative-only style, e.g. "too
      // fancy to offer flat") hides it (Jordan 2026-10-03).
      const showRegular = !matchedStyle || matchedStyle.offersFlat !== false;

      const existingDecorative = sel.querySelector('option[value="decorative"]');
      if (showDecorative && !existingDecorative) {
        sel.insertAdjacentHTML('beforeend', `<option value="decorative">Decorative finished ends</option>`);
      } else if (!showDecorative && existingDecorative) {
        // Falls back to 'regular' rather than leaving the select on a value
        // that no longer has a matching <option> — an orphaned selected
        // value on a native <select> silently reverts to whichever option
        // IS still there anyway, but doing it explicitly keeps gv() and the
        // live price in sync with what the customer now actually sees.
        if (sel.value === 'decorative') sel.value = 'regular';
        existingDecorative.remove();
      }

      const existingRegular = sel.querySelector('option[value="regular"]');
      // Never remove BOTH options — if a style somehow offers neither (bad
      // config; pricing-helper-v2.js's own save-time validation shouldn't
      // ever let this happen), keep 'regular' so the customer always has at
      // least one usable choice rather than a dead/empty select.
      const keepRegular = showRegular || !showDecorative;
      if (!keepRegular && existingRegular) {
        if (sel.value === 'regular') sel.value = 'decorative';
        existingRegular.remove();
      } else if (keepRegular && !existingRegular) {
        sel.insertAdjacentHTML('afterbegin', `<option value="regular">Standard finished ends</option>`);
      }
    };
    // Islands — "+ Add island" just reveals the fields block in place (no
    // repeatable cards like Tall cabinets; a kitchen gets one island
    // measurement, single- or double-row — see the Mixed islands decision
    // 2026-09-30). Setting a value's cleared via "Remove" below rather than
    // just hiding the block, so a hidden-then-reopened section never comes
    // back with a stale leftover number still quietly priced in.
    window.mqToggleIslandSection=(prefix)=>{
      const btnWrap = document.getElementById(`mq-${prefix}-island-btn-wrap`);
      const fieldsWrap = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      if (btnWrap) btnWrap.style.display = 'none';
      if (fieldsWrap) fieldsWrap.style.display = 'block';
      if (window.mqRefreshBsFt) window.mqRefreshBsFt(prefix); // countertop-area readout includes the island
    };
    window.mqRemoveIslandSection=(prefix)=>{
      const btnWrap = document.getElementById(`mq-${prefix}-island-btn-wrap`);
      const fieldsWrap = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      if (fieldsWrap) fieldsWrap.style.display = 'none';
      if (btnWrap) btnWrap.style.display = '';
      const ftEl = document.getElementById(`mq-${prefix}-islandft`);
      if (ftEl) ftEl.value = 0;
      const doubleEl = document.getElementById(`mq-${prefix}-island-double`);
      if (doubleEl) doubleEl.checked = false;
      const panelEl = document.getElementById(`mq-${prefix}-island-panel`);
      // 'regular' isn't guaranteed to exist anymore (a decorative-only
      // style removes it, see mqRefreshIslandPanelOption) — fall back to
      // whatever option IS there rather than setting a value with no
      // matching <option>, which a native <select> just silently ignores.
      if (panelEl) panelEl.value = panelEl.querySelector('option[value="regular"]') ? 'regular' : (panelEl.options[0]?.value || 'regular');
      const dwEl = document.getElementById(`mq-${prefix}-island-dw`);
      if (dwEl) dwEl.checked = false;
      const dwWrap = document.getElementById(`mq-${prefix}-island-dw-wrap`);
      if (dwWrap) dwWrap.style.display = 'none';
      if (window.mqTogDwOption) window.mqTogDwOption(prefix); // island dw cleared — restore the countertop "add space for dishwasher" checkbox if this room uses it
      // Programmatic value changes above don't fire 'input'/'change' on
      // their own — the container's delegated listener (which normally
      // drives live recalc) never sees them, so the price would otherwise
      // keep showing the removed island's cost until the next unrelated
      // edit. Trigger it directly.
      if (window.mqRefreshBsFt) window.mqRefreshBsFt(prefix);
      mqScheduleLiveRecalc();
    };
    // Island "double-row (back-to-back)" + "dishwasher in the island" work
    // together: the dw question only makes sense for a double-row island
    // (a single row's dishwasher doesn't create a mismatched back row), so
    // toggling double-row shows/hides it, and it self-clears if double-row
    // gets unchecked while it was on. Checking it also hides the separate
    // "Add extra space for a dishwasher" checkbox in the Both tab's
    // countertop section (mqTogDwOption, below) — that one's for a
    // dishwasher along the wall run, which would double-count the same
    // appliance if both were checked at once.
    window.mqTogIslandDw=(prefix)=>{
      const doubleEl = document.getElementById(`mq-${prefix}-island-double`);
      const dwWrap = document.getElementById(`mq-${prefix}-island-dw-wrap`);
      const isDouble = doubleEl?.checked === true;
      if (dwWrap) dwWrap.style.display = isDouble ? '' : 'none';
      if (!isDouble) {
        const dwEl = document.getElementById(`mq-${prefix}-island-dw`);
        if (dwEl) dwEl.checked = false;
      }
      if (window.mqTogDwOption) window.mqTogDwOption(prefix);
      if (window.mqRefreshBsFt) window.mqRefreshBsFt(prefix);
      mqScheduleLiveRecalc();
    };
    window.mqTogVanityNote=(prefix)=>{
      // Intentionally hidden from customers — the % adjustment itself still
      // fully applies in calcCabinet, this just stops announcing it on the
      // widget. Kept as a no-op function (rather than removing every call
      // site) so nothing else breaks.
      const note = document.getElementById(`mq-${prefix}-room-vanity-note`);
      if (note) note.style.display = 'none';
    };
    // Shows/hides specialty items based on the currently selected room. An
    // item with an empty visibleRooms list is visible everywhere it's
    // ELIGIBLE to be -- except a countertop project type, which is the one
    // case that's opt-in only rather than backward-compatible-default-on.
    // Per Jordan: "The only things that should be able to show in
    // countertops are specialty items that have been selected to. By
    // default any of the prepopulated ones shouldnt show in countertops...
    // if someone adds a new one it can be shown in there if they want" --
    // so an empty/never-configured visibleRooms list still means "every
    // cabinet-side project type" same as always, but never implicitly
    // includes a countertop one; a shop has to explicitly check a
    // countertop project type's box (Products tab) for an item to show
    // there. This applies uniformly to every specialty item, prepopulated
    // defaults and shop-added ones alike -- there's no separate "is this a
    // prepopulated item" flag to key off, and none is needed.
    // If a previously-selected item gets hidden by the room switch, its
    // quantity resets to 0 so nothing stays silently "charged" for a room
    // it no longer applies to.
    window.mqRefreshRoomVisibility=(prefix)=>{
      const roomId = gv(`mq-${prefix}-room`);
      const roomIsCountertop = (window._mqRoomTypes||[]).find(r => r.id === roomId)?.forCountertops === true;
      document.querySelectorAll(`[id^="mq-sp-${prefix}-"]`).forEach(el=>{
        let rooms=[];
        try { rooms = JSON.parse(el.getAttribute('data-rooms')||'[]'); } catch(e) { rooms=[]; }
        // No project types picked = every cabinet project type — not
        // countertop ones, and not the shop's own quote types (those are
        // picked one by one in Specialty items).
        const visible = rooms.length ? rooms.includes(roomId) : (!roomIsCountertop && !mqIsQt(prefix));
        el.style.display = visible ? '' : 'none';
        if (!visible) {
          const idx = parseInt(el.id.split('-').pop(), 10);
          if (mqSpecQtyTotal(prefix, idx) > 0) {
            mqSpecQtyResetAll(prefix, idx);
            const qtyInput = document.getElementById(`mq-qty-${prefix}-${idx}`);
            if (qtyInput) qtyInput.value = 0;
            el.classList.remove('on');
            mqUpdateSpecVariantBadge(prefix, idx);
          }
          if (installQty[prefix] && installQty[prefix][idx] > 0) {
            installQty[prefix][idx] = 0;
            const installQtyInput = document.getElementById(`mq-installqty-${prefix}-${idx}`);
            if (installQtyInput) installQtyInput.value = 0;
          }
        }
      });
      // If every item in a whole category capsule just got filtered out
      // above, hide the whole capsule (heading included) — otherwise you'd
      // see an empty, orphaned category box with nothing inside it for this
      // project type.
      const specBody = document.getElementById(`mq-${prefix}-specialty-body`);
      let anySpecItemVisible = false;
      if (specBody) {
        specBody.querySelectorAll('.mq-spec-category-group').forEach(group => {
          const anyVisible = [...group.querySelectorAll('.mq-spec-item')].some(item => item.style.display !== 'none');
          group.style.display = anyVisible ? '' : 'none';
          if (anyVisible) anySpecItemVisible = true;
        });
        // A shop with no groups configured at all still renders its items
        // as plain .mq-spec-item cards directly in the body (no
        // .mq-spec-category-group wrapper) — check those too, same rule.
        if (!specBody.querySelector('.mq-spec-category-group')) {
          anySpecItemVisible = [...specBody.querySelectorAll('.mq-spec-item')].some(item => item.style.display !== 'none');
        }
      }
      // Same "nothing left, so don't show an empty step" rule already
      // applied above to Crown moulding/valance -- if this project type has
      // zero visible specialty items (Jordan: "if its empty for a project
      // type, it shouldnt show on the widget for that project type"), hide
      // the entire "Details & Selections" section rather than leaving an
      // empty box on the page. Renumber so later steps close the gap.
      const specSec = document.getElementById(`mq-${prefix}-specialty-sec`);
      if (specSec) {
        specSec.style.display = anySpecItemVisible ? '' : 'none';
        if (window.mqRenumberSteps) window.mqRenumberSteps(prefix);
      }
      if (window.mqCcSync) window.mqCcSync(prefix);
      mqReorderSpecCategoryGroups(prefix, roomId);
      mqReorderSpecItemsWithinCategories(prefix, roomId);
    };

    // All of a shop's specialty categories are built into the page once, up
    // front, covering every project type at the same time — switching
    // project types only ever shows/hides individual items and their parent
    // category capsules above (mqRefreshRoomVisibility), it never re-renders
    // them. So a per-project-type category order can't be baked in at build
    // time the way item order can; instead this physically re-stacks the
    // already-built category capsules in the DOM every time the customer
    // switches project type, according to that room's saved order (falling
    // back to whatever order they'd otherwise be in for any category that
    // room hasn't customized). Margins are re-applied by actual visible
    // position rather than left as originally rendered, so a category that's
    // hidden entirely for this room never leaves a stray gap above whichever
    // capsule now comes first.
    window.mqReorderSpecCategoryGroups = function(prefix, roomId) {
      const specBody = document.getElementById(`mq-${prefix}-specialty-body`);
      const grid = specBody ? specBody.querySelector('.mq-spec-grid') : null;
      if (!grid) return;
      const groups = [...grid.children].filter(el => el.classList.contains('mq-spec-category-group'));
      if (groups.length > 1) {
        const roomOrder = (window._mqSpecCategoryOrder || {})[roomId] || [];
        if (roomOrder.length) {
          const pos = new Map(roomOrder.map((c, i) => [c, i]));
          // Anything not explicitly placed for this room keeps its current
          // relative order, sorted in after everything that IS placed.
          groups
            .map((g, i) => ({ g, p: pos.has(g.dataset.cat) ? pos.get(g.dataset.cat) : (1000 + i) }))
            .sort((a, b) => a.p - b.p)
            .forEach(({ g }) => grid.appendChild(g));
        }
      }
      let seenVisible = false;
      [...grid.children].filter(el => el.classList.contains('mq-spec-category-group')).forEach(g => {
        if (g.style.display === 'none') return;
        g.style.margin = (seenVisible ? '14px' : '0') + ' 0 0';
        seenVisible = true;
      });
    };
    // Same idea, one level deeper — items are also all built into the page
    // once, up front, covering every project type at once, so a
    // per-project-type-AND-category item order can't be baked in at build
    // time either. Each category's cards live in their own horizontally
    // scrolling row (.mq-spec-category-items when the shop has categories
    // at all, .mq-spec-flat-items for a shop with none configured at all) —
    // this physically re-stacks the cards WITHIN each row independently
    // (repositioning within "Doors" never touches "Hardware", or "Doors" in
    // a different project type) according to that room+category's saved
    // order, falling back to whatever order they'd otherwise be in
    // (cheapest-to-priciest, same as mqReorderSpecCategoryGroups falls back
    // to render order) for anything not explicitly repositioned.
    window.mqReorderSpecItemsWithinCategories = function(prefix, roomId) {
      const specBody = document.getElementById(`mq-${prefix}-specialty-body`);
      if (!specBody) return;
      const orderByRoom = (window._mqSpecItemOrder || {})[roomId] || {};
      specBody.querySelectorAll('.mq-spec-category-items, .mq-spec-flat-items').forEach(row => {
        // A row's own category comes from its parent capsule's data-cat (the
        // same raw key, including __other__, mqReorderSpecCategoryGroups
        // already matches categories with). A shop with no categories at
        // all has exactly one such row and no wrapping capsule — there's
        // nowhere else for its (necessarily uncategorized) order to live,
        // so it falls back to the same __other__ key.
        const group = row.closest('.mq-spec-category-group');
        const cat = group ? group.dataset.cat : '__other__';
        const roomOrder = orderByRoom[cat] || [];
        if (!roomOrder.length) return;
        const items = [...row.children].filter(el => el.classList.contains('mq-spec-item'));
        if (items.length < 2) return;
        const pos = new Map(roomOrder.map((id, i) => [id, i]));
        items
          .map((el, i) => ({ el, p: pos.has(el.dataset.itemId) ? pos.get(el.dataset.itemId) : (1000 + i) }))
          .sort((a, b) => a.p - b.p)
          .forEach(({ el }) => row.appendChild(el));
      });
    };
    // Shows the shop owner's custom guidance note for whichever project type
    // is selected — e.g. "For door refacing, skip the box materials below,
    // just add square footage under Specialty Items instead."
    // Per-room fallback images — used whenever a shop's own room data has this
  // field blank (not just when the whole Room types array is empty), so
  // clearing a single field on an already-customized shop still falls back
  // sensibly instead of just showing nothing. Only the 6 project types with
  // real default assets are covered; anything else (Refacing/Repainting/
  // Restaining, or a shop's own custom-named project type) has no fallback
  // and simply shows blank, same as before.
  const MQ_DEFAULT_COVER_IMAGES = {
    kitchen: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/kitchen.jpg',
    bathroom: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/bathroom.jpg',
    laundry: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/laundry.jpg',
    garage: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/garage.jpg',
    commercial: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/commercial.jpg',
    other: 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/other.jpg',
    // These three live on a different domain (aceswin.github.io vs
    // raw.githubusercontent.com) — a pre-existing inconsistency, kept as-is
    // and just mirrored here so there's finally a real fallback for them.
    refacing: 'https://aceswin.github.io/midasquote-widget/cover-images/refacing.jpg',
    repainting: 'https://aceswin.github.io/midasquote-widget/cover-images/repainting.jpg',
    restaining: 'https://aceswin.github.io/midasquote-widget/cover-images/restaining.jpg',
  };
  const MQ_MEASURE_IMAGE_BASE = 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/measure-guides/';
  const MQ_DEFAULT_MEASURE_IMAGE_SET = ['how-to-measure1.jpg', 'how-to-measure.jpg', 'things-to-remember.jpg', 'island.jpg', 'corner-cabinets.jpg'].map(f => MQ_MEASURE_IMAGE_BASE + f);
  const MQ_DEFAULT_MEASURE_IMAGES = {
    kitchen: MQ_DEFAULT_MEASURE_IMAGE_SET,
    bathroom: [MQ_MEASURE_IMAGE_BASE + 'bathroom11.jpg'],
    laundry: MQ_DEFAULT_MEASURE_IMAGE_SET,
    garage: MQ_DEFAULT_MEASURE_IMAGE_SET,
    commercial: MQ_DEFAULT_MEASURE_IMAGE_SET,
    other: MQ_DEFAULT_MEASURE_IMAGE_SET,
    // Same domain inconsistency as the cover images above — these three
    // live on aceswin.github.io, not raw.githubusercontent.com. Kept as-is,
    // just finally given a real fallback entry here.
    refacing: ['https://aceswin.github.io/midasquote-widget/measure-guides/refacing.jpg'],
    repainting: ['https://aceswin.github.io/midasquote-widget/measure-guides/repainting.jpg'],
    restaining: ['https://aceswin.github.io/midasquote-widget/measure-guides/restaining.jpg'],
    // Countertop project types (forCountertops:true) get their own single
    // default image, resolved directly off room.forCountertops below rather
    // than through mqDefaultImageKey's id/name matching -- a countertop room
    // named e.g. "Kitchen counters" would otherwise incorrectly match the
    // cabinet-context 'kitchen' key above (name.includes('kitchen')).
    countertop: [MQ_MEASURE_IMAGE_BASE + 'countertops.jpg'],
  };

  // Matches a room to one of the 6 default-image keys above. Tries the id
  // first (the normal, fast path for anything using the standard ids), but
  // falls back to matching on the room's NAME too — since a room can end up
  // with a mismatched id (renamed from something else, or added as a custom
  // row that got an auto-generated room_<timestamp> id) while still clearly
  // being "Garage" or "Commercial" by name.
  function mqDefaultImageKey(room) {
    if (!room) return null;
    const id = (room.id||'').toLowerCase();
    if (MQ_DEFAULT_COVER_IMAGES[id]) return id;
    const name = (room.name||'').toLowerCase();
    if (name.includes('kitchen')) return 'kitchen';
    if (name.includes('bathroom')) return 'bathroom';
    if (name.includes('laundry')) return 'laundry';
    if (name.includes('garage')) return 'garage';
    if (name.includes('commercial')) return 'commercial';
    if (name.includes('refacing')) return 'refacing';
    if (name.includes('repainting')) return 'repainting';
    if (name.includes('restaining')) return 'restaining';
    if (name.includes('other')) return 'other';
    return null;
  }

  window.mqRoomCover = function(room) { return room ? ((((window._mqIsDemoPlan ? (room.packCover||'') : ((room.coverImage||'').trim() || room.packCover||''))).trim() || MQ_DEFAULT_COVER_IMAGES[mqDefaultImageKey(room)] || '')) : ''; };
  const mqRoomCover = window.mqRoomCover;
  setTimeout(() => { try { document.querySelectorAll('[id$="-room-cards"]').forEach(b => window.mqRoomCardsSync && window.mqRoomCardsSync(b.id.slice(3, -11))); } catch (e) {} }, 0);
  window.mqShowRoomDescription=(prefix)=>{
      try { mqRoomCardsSync(prefix); } catch (e) {}
      const descEl = document.getElementById(`mq-${prefix}-room-desc`);
      if (!descEl) return;
      const roomId = gv(`mq-${prefix}-room`);
      const room = (window._mqRoomTypes||[]).find(r=>r.id===roomId);
      const desc = room ? (room.description||'').trim() : '';
      // Free Demo tier never shows a shop's own cover photo, even if one is
      // still saved on the room — always the standard library image instead.
      // Starter-pack photos (packCover / packMeasure, Nov 2026) count as
      // MidasQuote defaults: they show on the free plan too.
      const coverImg = (room && !document.getElementById(`mq-${prefix}-room-cards`)) ? mqRoomCover(room) : '';
      if (!desc && !coverImg) { descEl.style.display = 'none'; return; }
      descEl.innerHTML = ''; // clear previous content before rebuilding
      if (coverImg) {
        const img = document.createElement('img');
        if (window._mqFxOn) img.loading = 'lazy';
        img.src = coverImg;
        img.style.cssText = 'width:100%;max-height:160px;object-fit:cover;border-radius:6px;margin-bottom:8px;display:block;cursor:zoom-in';
        img.onerror = () => { img.style.display = 'none'; };
        // Same tap-to-zoom lightbox as every other photo in the widget — a
        // lot of people instinctively try to click project type photos too.
        img.onclick = () => mqPhotoLightbox(coverImg, room && room.name ? room.name : 'Project photo');
        descEl.appendChild(img);
      }
      if (desc) {
        // textContent (not innerHTML) so the shop owner's own description
        // text can never be interpreted as markup, even by accident.
        const textDiv = document.createElement('div');
        textDiv.textContent = desc;
        descEl.appendChild(textDiv);
      }
      descEl.style.display = 'block';
    };
    // Swaps the "How to measure your space" guide to match whichever project
    // type is currently selected. Falls back to the standard generic guide
    // whenever that project type hasn't had its own custom text set — so
    // nothing changes for any shop/project type that's never touched this.
    // Image and text fall back independently of each other, so a shop that's
    // set one but not the other still gets the default for whichever one
    // they haven't touched.
    // Lets a shop drop a video link into the exact same "measure guide
    // image" field(s) they already use for photos, in whatever order they
    // like — no separate upload path, no separate field, nothing new in
    // the dashboard. Returns null for a plain image URL; otherwise
    // {embedSrc} for a provider embeddable via iframe, or {directFile:true}
    // for a direct video file link (rendered with a native <video> tag
    // instead). Deliberately only recognizes a handful of well-known
    // providers with clean, stable embed URLs — anything else just stays a
    // plain image URL (and if it isn't actually one, the existing
    // onerror-hide behavior already covers that failure gracefully).
    function mqVideoEmbedInfo(url) {
      if (!url) return null;
      const u = String(url).trim();
      let m;
      // Dec 12 (Jordan): videos no longer autoplay muted. They wait for the
      // customer to press play, and then play WITH sound (a click is what
      // browsers need to allow sound).
      if ((m = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/i))) {
        return { embedSrc: `https://www.youtube.com/embed/${m[1]}?rel=0&playsinline=1` };
      }
      if ((m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/i))) {
        return { embedSrc: `https://player.vimeo.com/video/${m[1]}` };
      }
      if ((m = u.match(/loom\.com\/share\/([a-zA-Z0-9]+)/i))) {
        return { embedSrc: `https://www.loom.com/embed/${m[1]}` };
      }
      if (/\.(mp4|webm|mov|m4v)(\?.*)?(#.*)?$/i.test(u)) {
        return { directFile: true };
      }
      return null;
    }
    // Builds a 16:9 video slide — an iframe for an embeddable provider, or
    // a native <video> for a direct file link. Used both inside the
    // carousel and for the single-item (no-carousel) case.
    function mqBuildVideoEmbedEl(video, originalUrl) {
      const holder = document.createElement('div');
      holder.style.cssText = 'position:relative;width:100%;padding-top:56.25%;background:#000;border-radius:6px;overflow:hidden';
      if (video.directFile) {
        const v = document.createElement('video');
        v.src = originalUrl;
        v.controls = true;
        // Autoplay + muted + playsinline is the combination every mobile
        // and desktop browser actually honors on a customer's first visit
        // (unmuted autoplay is blocked outright — see the comment in
        // mqVideoEmbedInfo above). `controls` stays on, so the browser's
        // own native volume/unmute button is right there in the player —
        // sound is one tap away, not hidden behind anything custom-built.
        // Dec 12 (Jordan): no autoplay -- the customer presses play and
        // hears it (a click lets the browser play with sound).
        v.preload = 'metadata';
        v.playsInline = true;
        v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000';
        holder.appendChild(v);
      } else {
        const iframe = document.createElement('iframe');
        iframe.src = video.embedSrc;
        iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
        iframe.setAttribute('allowfullscreen', '');
        iframe.loading = 'lazy';
        holder.appendChild(iframe);
      }
      return holder;
    }
    // Builds a swipeable image carousel for the measuring guide — only ever
    // called when there's more than one image, so the plain single-image
    // path in mqRefreshMeasureGuide is completely untouched for every shop
    // that hasn't added extra images. A video URL in the mix gets its own
    // embedded-player slide instead of an <img> — see mqVideoEmbedInfo.
    function mqBuildMeasureCarousel(images, room) {
      const outer = document.createElement('div');

      const wrap = document.createElement('div');
      wrap.className = 'mq-measure-carousel';
      wrap.style.cssText = 'position:relative;margin-bottom:4px';

      const track = document.createElement('div');
      track.className = 'mq-measure-carousel-track';
      track.style.cssText = 'display:flex;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;border-radius:6px;scrollbar-width:none';

      // Each slide may be a photo or a video link — classify once up front so
      // the lightbox (which only ever makes sense for photos) gets a
      // photos-only array with correctly remapped indices.
      const videoInfos = images.map(src => mqVideoEmbedInfo(src));
      const hasVideo = videoInfos.some(Boolean);
      const photoIndexMap = {}; // slide index -> index within lightboxImages
      const lightboxImages = [];
      images.forEach((src, i) => {
        if (videoInfos[i]) return;
        photoIndexMap[i] = lightboxImages.length;
        lightboxImages.push({
          src,
          label: room && room.name ? `${room.name} — measuring guide (${i+1}/${images.length})` : `Measuring guide (${i+1}/${images.length})`
        });
      });
      images.forEach((src, i) => {
        const slide = document.createElement('div');
        slide.style.cssText = 'flex:0 0 100%;scroll-snap-align:center;min-width:0';
        const video = videoInfos[i];
        if (video) {
          slide.appendChild(mqBuildVideoEmbedEl(video, src));
        } else {
          const img = document.createElement('img');
          if (window._mqFxOn) img.loading = 'lazy';
          img.src = src;
          img.style.cssText = 'width:100%;height:auto;max-height:480px;object-fit:contain;display:block;cursor:zoom-in;border-radius:6px';
          img.onerror = () => { slide.style.display = 'none'; };
          const lbIdx = photoIndexMap[i];
          img.onclick = () => mqPhotoLightbox(lightboxImages[lbIdx].src, lightboxImages[lbIdx].label, lightboxImages, lbIdx);
          slide.appendChild(img);
        }
        track.appendChild(slide);
      });
      wrap.appendChild(track);

      const dots = document.createElement('div');
      dots.style.cssText = 'display:flex;justify-content:center;gap:6px;margin-top:8px';
      const dotEls = images.map((_, i) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.setAttribute('aria-label', `Go to image ${i+1}`);
        dot.style.cssText = `width:7px;height:7px;border-radius:50%;border:none;padding:0;cursor:pointer;background:${i===0?'#2563eb':'#d1d5db'};transition:background 0.15s;flex-shrink:0`;
        dot.onclick = () => { track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }); };
        dots.appendChild(dot);
        return dot;
      });

      if (images.length > 1) {
        const arrowStyle = 'position:absolute;top:50%;transform:translateY(-50%);width:32px;height:32px;border-radius:50%;border:none;background:rgba(255,255,255,0.92);box-shadow:0 2px 8px rgba(0,0,0,0.22);font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#111;z-index:1';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button'; prevBtn.innerHTML = '‹'; prevBtn.setAttribute('aria-label','Previous image');
        prevBtn.style.cssText = arrowStyle + ';left:6px';
        prevBtn.onclick = () => { track.scrollBy({ left: -track.clientWidth, behavior: 'smooth' }); };
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button'; nextBtn.innerHTML = '›'; nextBtn.setAttribute('aria-label','Next image');
        nextBtn.style.cssText = arrowStyle + ';right:6px';
        nextBtn.onclick = () => { track.scrollBy({ left: track.clientWidth, behavior: 'smooth' }); };
        wrap.appendChild(prevBtn);
        wrap.appendChild(nextBtn);
      }

      // Debounced so this fires once per swipe/scroll settle, not on every
      // intermediate scroll event.
      let scrollTimer;
      track.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const idx = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
          dotEls.forEach((d,i) => { d.style.background = i===idx ? '#2563eb' : '#d1d5db'; });
        }, 80);
      });

      outer.appendChild(wrap);
      outer.appendChild(dots);
      const caption = document.createElement('div');
      caption.textContent = hasVideo
        ? `Swipe for more (${images.length})`
        : `🔍 Tap to enlarge · Swipe for more (${images.length} photos)`;
      caption.style.cssText = 'text-align:center;font-size:12px;font-weight:700;color:#2563eb;margin-top:6px;margin-bottom:10px';
      outer.appendChild(caption);
      // mqBindAutoPeek(track); // full spin preview disabled for now — code kept intact above in case it's wanted back later
      mqBindCarouselNudge(track); // instead: a small one-time nudge, just to make sure people notice there's more than one image
      return outer;
    }
    // The project type's measuring-guide photos, small and tap-to-zoom, on a
    // quote type's Measurements screen (when the shop ticked that box).
    window.mqQtMeasGuideFill = (prefix) => {
      const box = document.getElementById(`mq-${prefix}-meas-guide`);
      if (!box) return;
      const room = (window._mqRoomTypes || []).find(r => r.id === gv(`mq-${prefix}-room`));
      const ownList = (room && !room.hideMeasureGuide && !window._mqIsDemoPlan) ? [room.measureImage, ...(Array.isArray(room.measureImages) ? room.measureImages : [])].map(u => String(u || '').trim()).filter(Boolean) : [];
      const own = ownList.length ? ownList : ((room && !room.hideMeasureGuide && Array.isArray(room.packMeasure)) ? room.packMeasure.filter(Boolean) : []);
      const photos = own.filter(u => !mqVideoEmbedInfo(u));
      const copies = () => document.querySelectorAll(`[id^="mq-${prefix}-measat-"] .mq-mg-copy`).forEach(cp => { cp.innerHTML = box.innerHTML; cp.style.cssText = box.style.cssText; });
      if (!photos.length) { box.style.display = 'none'; box.innerHTML = ''; copies(); return; }
      const nm = room && room.name ? room.name : '';
      window._mqMeasGuideMini = window._mqMeasGuideMini || {};
      window._mqMeasGuideMini[prefix] = photos.map((src, k) => ({ src, label: nm ? `${nm} — measuring guide (${k + 1}/${photos.length})` : `Measuring guide (${k + 1}/${photos.length})` }));
      const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      box.innerHTML = `<div style="font-size:12px;font-weight:700;color:#2563eb;margin-bottom:6px">📸 How to measure — tap to zoom</div>
        <div style="display:flex;gap:8px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px">${photos.map((u, k) => `<img src="${esc(u)}" alt="How to measure ${k + 1}" loading="lazy" onclick="event.stopPropagation();mqQtMeasGuideZoom('${prefix}',${k})" onerror="this.style.display='none'" style="height:${photos.length === 1 ? 110 : 84}px;width:auto;max-width:${photos.length === 1 ? '100%' : 'none'};object-fit:contain;flex:0 0 auto;border-radius:8px;border:1px solid #e5e7eb;background:#f9fafb;cursor:zoom-in"/>`).join('')}</div>`;
      box.style.cssText = 'display:block;margin-bottom:14px';
      copies();
    };
    window.mqQtMeasGuideZoom = (prefix, i) => {
      const list = (window._mqMeasGuideMini || {})[prefix] || [];
      if (list[i] && window.mqPhotoLightbox) window.mqPhotoLightbox(list[i].src, list[i].label, list, i);
    };
    window.mqRefreshMeasureGuide=(prefix)=>{
      setTimeout(() => window.mqQtMeasGuideFill(prefix), 0);
      const guideEl = document.getElementById(`mq-${prefix}-measure-guide`);
      if (!guideEl) return;
      const roomId = gv(`mq-${prefix}-room`);
      const room = (window._mqRoomTypes||[]).find(r=>r.id===roomId);
      const customText = room ? (room.measureText||'').trim() : '';
      // Free Demo tier: same rule as the cover image above — a Demo shop's
      // own measure-guide photos/videos, even if still saved, never show;
      // this forces the library-default fallback below unconditionally.
      // Custom measuring TEXT still works (it's typed, not an upload, so it
      // costs nothing and isn't part of what Demo restricts).
      const packM = (room && Array.isArray(room.packMeasure)) ? room.packMeasure.map(u=>(u||'').trim()).filter(Boolean) : [];
      const hasOwnM = room && !window._mqIsDemoPlan && ((room.measureImage||'').trim() || (Array.isArray(room.measureImages) && room.measureImages.some(u => (u||'').trim())));
      const customPrimary = hasOwnM ? (room.measureImage||'').trim() : (packM[0] || '');
      // Extra images are entirely opt-in — a shop that's never touched this
      // just has an empty/absent array.
      const customExtra = hasOwnM ? (Array.isArray(room.measureImages) ? room.measureImages.map(u=>(u||'').trim()).filter(Boolean) : []) : packM.slice(1);
      // A shop that's customized ANYTHING (even just adding extra images with
      // no primary set) gets exactly what they set, no default mixed in. Only
      // a shop that's never touched either field falls back to the full
      // default set for that room type — which may be several images, not
      // just one, now that most rooms ship with a small default gallery.
      const allImages = customPrimary
        ? [customPrimary, ...customExtra]
        : (customExtra.length ? customExtra : (room ? (room.forCountertops ? MQ_DEFAULT_MEASURE_IMAGES.countertop : (MQ_DEFAULT_MEASURE_IMAGES[mqDefaultImageKey(room)] || [])) : []));
      // Remember the guide's PHOTOS (videos can't be zoomed) per tab so the
      // measurement calculator can show the same pictures. A project type
      // that hides the measuring guide gets none.
      window._mqMeasurePhotos = window._mqMeasurePhotos || {};
      window._mqMeasurePhotos[prefix] = {
        roomName: room && room.name ? room.name : '',
        photos: (room && room.hideMeasureGuide) ? [] : allImages.filter(u => u && !mqVideoEmbedInfo(u))
      };
      // Dec 12 (Jordan): his video "turned its sound off" while watching --
      // rebuilding the guide reloads the video player. Nothing changed ->
      // leave it alone so a playing video keeps going.
      const gKey = JSON.stringify([roomId, allImages, customText, !!(room && room.hideMeasureGuide)]);
      if (guideEl.dataset.mqKey === gKey && guideEl.childNodes.length) return;
      guideEl.dataset.mqKey = gKey;
      guideEl.innerHTML = ''; // clear before rebuilding
      if (mqIsQt(prefix)) guideEl.dataset.empty = (!customText && !allImages.length) ? '1' : '';
      if (allImages.length > 1) {
        guideEl.appendChild(mqBuildMeasureCarousel(allImages, room));
      } else if (allImages.length === 1) {
        const singleVideo = mqVideoEmbedInfo(allImages[0]);
        if (singleVideo) {
          // A lone video link gets the embedded player directly — no
          // lightbox/zoom affordance, since there's nothing to zoom into.
          guideEl.appendChild(mqBuildVideoEmbedEl(singleVideo, allImages[0]));
        } else {
        const img = document.createElement('img');
        if (window._mqFxOn) img.loading = 'lazy';
        img.src = allImages[0];
        img.className = 'mq-measure-guide-img';
        // height:auto + object-fit:contain (not cover) so the whole image
        // always shows, never cropped — a fixed max-height with "cover" was
        // cropping top/bottom on wide desktop screens even though the same
        // image displayed fully on narrow mobile ones.
        img.style.cssText = 'width:100%;height:auto;max-height:480px;object-fit:contain;border-radius:6px;margin-bottom:4px;display:block;cursor:zoom-in';
        img.onerror = () => { img.style.display = 'none'; };
        // Same tap-to-zoom lightbox already used for every other photo in the
        // widget (materials, doors, specialty items, etc.) — works identically
        // on mobile and desktop.
        img.onclick = () => mqPhotoLightbox(allImages[0], room && room.name ? `${room.name} — measuring guide` : 'Measuring guide');
        guideEl.appendChild(img);
        const caption = document.createElement('div');
        caption.textContent = '🔍 Tap to enlarge';
        caption.style.cssText = 'text-align:center;font-size:12px;font-weight:700;color:#2563eb;margin-bottom:10px';
        guideEl.appendChild(caption);
        }
      }
      if (!customText) {
        if (mqIsQt(prefix)) return; // the standard text is about cabinets — a quote type uses its own or none
        const defaultBody = document.createElement('div');
        defaultBody.innerHTML = defaultMeasureGuideHTML(roomId, room && room.forCountertops);
        guideEl.appendChild(defaultBody);
        return;
      }
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;margin-bottom:18px;color:#111';
      title.textContent = '📏 How to measure for this project';
      guideEl.appendChild(title);
      // Safe renderer (escapes everything, then allows only **bold** and line
      // breaks) so shop owners can format their guide like the default one
      // without any real markup ever reaching the page — see renderSafeGuideText.
      const body = document.createElement('div');
      body.innerHTML = renderSafeGuideText(customText);
      guideEl.appendChild(body);
    };
    // Covers every picker at once — materials, doors, hinges, drawer configs,
    // crown, valance, tall cabinets, and countertop materials — since they
    // all render as the same .mq-vpicker-row/.mq-vpicker-chip structure.
    // Scoped to just this tab's section so changing the room on the Cabinets
    // tab doesn't affect the Both tab's independently-set room, and vice versa.
    // If the currently selected option in any row becomes hidden, the first
    // still-visible option gets auto-selected instead of silently leaving a
    // hidden (and possibly still-priced) choice active.
    window.mqRefreshAllPickerVisibility=(prefix)=>{
      try { mqTcTilesVis(prefix); } catch(e) {}
      if (prefix === 'c' || prefix === 'b' || prefix === 'ct' || mqIsQt(prefix)) {
        const roomId = gv(`mq-${prefix}-room`);
        // Crown/valance are the only picker rows where a door-style match
        // matters — everything else ignores currentDoorName entirely.
        const doorKey = gv(`mq-${prefix}-door`);
        let currentDoorName = '';
        if (doorKey && doorKey !== 'none') {
          const doorItem = (li.doorStyles||[])[parseInt(doorKey.replace('dyn_',''),10)];
          currentDoorName = doorItem ? doorItem['Name'] : '';
        }
        const scope = document.getElementById(mqTabIdOfPrefix(prefix));
        if (scope) {
          // First pass, crown/valance only: hide any "Pick a collection"
          // option whose group has zero members eligible for the current
          // door — otherwise a customer can land on a group like "Maple
          // crowns" that shows completely empty once an MDF door filters
          // every member out. Done as its own separate pass (not folded
          // into the chip-visibility loop below) so switching away from an
          // invalidated group here doesn't recursively re-enter this same
          // function via mqFilterPickerByGroup.
          scope.querySelectorAll('.mq-vpicker-row').forEach(row=>{
            const rowSelectId = row.id.replace(/^mq-vprow-/, '');
            if (!(rowSelectId.endsWith('-trim-crown') || rowSelectId.endsWith('-trim-valance'))) return;
            const groupHasDoorEligibleMember = {};
            row.querySelectorAll('.mq-vpicker-chip').forEach(chip=>{
              if (chip.getAttribute('data-value') === 'none') return;
              const chipGroup = chip.getAttribute('data-group');
              if (!chipGroup) return;
              let rooms=[];
              try { rooms = JSON.parse(chip.getAttribute('data-rooms')||'[]'); } catch(e) { rooms=[]; }
              const roomOk = !rooms.length || rooms.includes(roomId);
              let doors=[];
              try { doors = JSON.parse(chip.getAttribute('data-doors')||'[]'); } catch(e) { doors=[]; }
              const doorOk = !doors.length || !currentDoorName || doors.includes(currentDoorName);
              if (roomOk && doorOk) groupHasDoorEligibleMember[chipGroup] = true;
            });
            const selectEl = document.getElementById(`mq-groupselect-${rowSelectId}`);
            if (!selectEl) return;
            let currentValueStillValid = false;
            [...selectEl.options].forEach(opt => {
              if (opt.value === '__other__') { opt.hidden = false; opt.disabled = false; if (opt.value === selectEl.value) currentValueStillValid = true; return; }
              const hasEligible = !!groupHasDoorEligibleMember[opt.value];
              opt.hidden = !hasEligible;
              opt.disabled = !hasEligible;
              if (hasEligible && opt.value === selectEl.value) currentValueStillValid = true;
            });
            if (!currentValueStillValid) {
              const firstValidOption = [...selectEl.options].find(o => !o.hidden);
              if (firstValidOption) {
                selectEl.value = firstValidOption.value;
                window._mqGroupFilter = window._mqGroupFilter || {};
                window._mqGroupFilter[rowSelectId] = firstValidOption.value;
                const descEl = document.getElementById(`mq-groupdesc-${rowSelectId}`);
                if (descEl) descEl.textContent = firstValidOption.dataset.desc || '';
                const countEl = document.getElementById(`mq-groupcount-${rowSelectId}`);
                if (countEl) {
                  const total = row.querySelectorAll('.mq-vpicker-chip[data-value]:not([data-value="none"])').length;
                  countEl.textContent = `Showing ${firstValidOption.dataset.count||0} of ${total} total — pick a different collection above to see the rest`;
                }
              }
            }
          });
          // null = shop has no such field at all; true/false set below once
          // that row is actually processed — used after the loop to decide
          // whether to collapse the whole Crown moulding/valance section.
          let crownHasRealOptions = null, valanceHasRealOptions = null;
          scope.querySelectorAll('.mq-vpicker-row').forEach(row=>{
            const rowSelectId = row.id.replace(/^mq-vprow-/, '');
            const isTrimRow = rowSelectId.endsWith('-trim-crown') || rowSelectId.endsWith('-trim-valance');
            const groupFilter = (window._mqGroupFilter||{})[rowSelectId];
            let anyVisibleSelected=false, firstVisibleChip=null, selectedHiddenByGroupOnly=false, anyRealVisible=false;
            row.querySelectorAll('.mq-vpicker-chip').forEach(chip=>{
              let rooms=[];
              try { rooms = JSON.parse(chip.getAttribute('data-rooms')||'[]'); } catch(e) { rooms=[]; }
              // A quote type's countertop step offers every countertop material
              // (those are set up for countertop project types, not this one's).
              const roomOk = !rooms.length || rooms.includes(roomId);
              const chipGroup = chip.getAttribute('data-group');
              const groupOk = !groupFilter || chipGroup === groupFilter || chipGroup === '__always__';
              // "None" stays available regardless of door — it's an opt-out,
              // not a style tied to a particular door. An item with no
              // linkedDoors at all (never touched since this feature
              // shipped) also stays visible for everything, rather than
              // suddenly disappearing for shops who haven't reviewed it yet.
              let doorOk = true;
              if (isTrimRow && chip.getAttribute('data-value') !== 'none') {
                let doors=[];
                try { doors = JSON.parse(chip.getAttribute('data-doors')||'[]'); } catch(e) { doors=[]; }
                doorOk = !doors.length || !currentDoorName || doors.includes(currentDoorName);
              }
              const visible = roomOk && groupOk && doorOk;
              chip.style.display = visible ? '' : 'none';
              if (visible && !firstVisibleChip) firstVisibleChip = chip;
              if (visible && chip.classList.contains('selected')) anyVisibleSelected = true;
              if (visible && chip.getAttribute('data-value') !== 'none') anyRealVisible = true;
              // The actual selection should persist across a collection
              // switch even though it's momentarily out of view — only a
              // room change (a genuinely unavailable item) should force a
              // new pick, never just browsing a different group.
              if (!visible && roomOk && !groupOk && chip.classList.contains('selected')) selectedHiddenByGroupOnly = true;
            });
            // A door style with nothing linked for this field means there's
            // no real choice to make at all — hide the whole field (label
            // included) rather than showing a picker with just "None" in
            // it. Tracked so the outer section below can also collapse if
            // BOTH crown and valance end up with nothing.
            if (isTrimRow) {
              const isCrown = rowSelectId.endsWith('-trim-crown');
              const wrapEl = document.getElementById(isCrown ? `mq-${prefix}-crown-field-wrap` : `mq-${prefix}-valance-field-wrap`);
              if (wrapEl) wrapEl.style.display = anyRealVisible ? '' : 'none';
              if (isCrown) crownHasRealOptions = anyRealVisible; else valanceHasRealOptions = anyRealVisible;
            }
            if (!anyVisibleSelected && firstVisibleChip && !row.dataset.noAutoSelect && !selectedHiddenByGroupOnly) {
              const selectId = firstVisibleChip.getAttribute('data-vpicker-for');
              const btn = firstVisibleChip.querySelector('.mq-vpicker-select-btn');
              if (selectId && btn) window.mqPickVisual(selectId, btn);
            }
          });
          // If this shop has crown and/or valance configured at all, but
          // neither one has a single real option for the currently selected
          // door, there's nothing left in this section worth showing —
          // collapse the whole "Crown moulding / valance" step away, same
          // as any other section that ends up with zero real choices.
          const trimSec = document.getElementById(`mq-${prefix}-trim-sec`);
          if (trimSec && (crownHasRealOptions !== null || valanceHasRealOptions !== null)) {
            const anyTrimAvailable = crownHasRealOptions === true || valanceHasRealOptions === true;
            trimSec.style.display = anyTrimAvailable ? '' : 'none';
            if (window.mqRenumberSteps) window.mqRenumberSteps(prefix);
          }
        }
      }
      // Runs for every tab/prefix, not just Cabinets/Both — a picker's chips
      // can overflow on the standalone Countertops tab too, and that tab has
      // no room selector to have triggered this function via the branch above.
      window.mqUpdateAllPickerArrows();
    };
    // If a whole category has zero real (non-"None") options left for the
    // current project type, hide the entire section — not just the empty
    // picker, since e.g. a "Cabinet measurements" section with no box
    // material available doesn't make sense to show at all.
    // Gives the "Start here" feel a life beyond just the entrance — every
    // section after it gets a small matching numbered badge next to its
    // title, renumbered live as sections show/hide per project type (e.g.
    // Refacing skips box materials, some shops have no drawers configured,
    // etc.) so there are never gaps or a "step 4" appearing out of nowhere.
    function mqEnsureStepBadge(titleEl) {
      let badge = titleEl.querySelector('.mq-step-badge');
      if (badge) return badge;
      const text = titleEl.textContent;
      titleEl.innerHTML = '';
      titleEl.style.display = 'flex';
      titleEl.style.alignItems = 'center';
      titleEl.style.gap = '8px';
      badge = document.createElement('span');
      badge.className = 'mq-step-badge';
      titleEl.appendChild(badge);
      const label = document.createElement('span');
      label.textContent = text;
      titleEl.appendChild(label);
      return badge;
    }

    window.mqToggleCollapse = function(key) {
      const body = document.getElementById(`mq-${key}-body`);
      const arrow = document.getElementById(`mq-${key}-arrow`);
      const label = document.getElementById(`mq-${key}-label`);
      if (!body) return;
      const opening = body.style.display === 'none';
      body.style.display = opening ? 'block' : 'none';
      if (arrow) arrow.classList.toggle('open', opening);
      if (label) label.textContent = opening ? 'Close' : 'Open';
      // Marks that this section has been opened at least once — lets the
      // bottom-of-page auto-open below (mqInitBottomBounceAutoOpen) tell
      // "still closed because it's never been looked at" apart from "was
      // opened, then deliberately closed again," so it only ever forces
      // open a section nobody has seen yet, never one someone chose to
      // close back up.
      if (opening) body.dataset.mqEverOpened = '1';
      // Anything with a scroll-row (specialty items, doors, materials, etc.)
      // inside a section that was just display:none couldn't have had a real
      // scrollWidth/clientWidth to measure — both read as 0 while hidden, so
      // the arrow-overflow check always came back false. Now that it's
      // actually laid out, re-check so the arrows catch up.
      if (opening && window.mqUpdateAllPickerArrows) window.mqUpdateAllPickerArrows();
      // Same underlying issue for the measuring-guide carousel's nudge — it's
      // built while "How to measure" is still collapsed, so its
      // IntersectionObserver has nothing to intersect with yet. Rather than
      // hope the observer catches the display:none→block transition on its
      // own, explicitly give it a real chance to fire now that it's visible.
      if (opening) {
        requestAnimationFrame(() => {
          body.querySelectorAll('.mq-measure-carousel-track').forEach(track => mqNudgeCarousel(track));
        });
      }
    };

    // Clicking anywhere in a closed section opens it (bigger, more forgiving
    // tap target than just the header row) — but closing stays deliberate,
    // only the header row itself does that, so clicking around inside an
    // already-open section (fields, buttons, etc.) never accidentally
    // collapses it back.
    window.mqOpenIfClosed = function(key) {
      const body = document.getElementById(`mq-${key}-body`);
      if (body && body.style.display === 'none') {
        window.mqToggleCollapse(key);
      }
    };

    // Shared by numbering, step-focus, and anything else that needs "every
    // currently-visible .mq-sec in this tab, in order" — one place to keep
    // that logic consistent.
    // Scrolls so the target sits a bit below the very top of the page,
    // rather than flush against it. Many shop websites have their own
    // sticky header, which would otherwise cover part of whatever the
    // widget just scrolled to.
    function mqScrollWithOffset(el, offsetPx) {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const top = rect.top + window.pageYOffset - (offsetPx || 80);
      window.scrollTo({ top, behavior: 'smooth' });
    }
    // Used for step Continue/Back — puts the section's TOP edge a bit above
    // the viewport's vertical center (not the section's own midpoint at
    // center, which is what scrollIntoView({block:'center'}) does and
    // pushes a tall section's top well above center). Landing the top just
    // above center keeps this consistent with the scroll-spy's centerline
    // trigger regardless of how tall or short the section is.
    function mqScrollTopNearCenter(el, aboveCenterPx) {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewportCenter = window.innerHeight / 2;
      const top = rect.top + window.pageYOffset - (viewportCenter - (aboveCenterPx == null ? 80 : aboveCenterPx));
      window.scrollTo({ top, behavior: 'smooth' });
    }
    // Used right after Calculate — rather than anchoring the TOP of the
    // results panel to the viewport (which is where a short vs. long
    // breakdown ends up landing at wildly different spots depending on how
    // many items were selected), this anchors the BOTTOM instead: the
    // "Powered by MidasQuote" line always ends up sitting a fixed few
    // pixels above the sticky bar, no matter how tall the breakdown is.
    // Keeps the brand line reliably visible every single time.
    //
    // Retries and re-measures rather than trusting a single calculation —
    // there are several things that can still shift the layout right around
    // this moment (the lead-capture modal closing, the body padding
    // settling, the browser's own scroll-anchoring fighting an explicit
    // scroll), so this keeps nudging toward the target and re-checking
    // until it actually lands there, instead of assuming one shot got it
    // right.
    // Scrolls a freshly-generated estimate into view so its price (and the
    // financing box right under it, when shown) lands near the TOP of the
    // screen. This used to anchor on the "Powered by" footer instead,
    // aligning it just above the sticky bar — but that broke once the
    // financing box made results panels taller: on a short/mobile viewport,
    // pinning the footer near the bottom pushed the price itself off the
    // top of the screen. Anchoring on the price/total block's own top edge
    // is robust regardless of how tall the rest of the panel grows.
    function mqScrollResultsIntoView(prefix) {
      const resultId = `mq-${prefix}-result`;
      const anchorSelector = prefix === 'b' ? '.mq-grand-total' : '.mq-res-hdr';
      let attempts = 0;
      function tryScroll() {
        if (window._mqFxFull) { const fc = document.getElementById('midasquote-widget'); if (fc) fc.scrollTo({ top: 0, behavior: 'smooth' }); return; } // full-screen layer scrolls itself, from the top
        attempts++;
        const resultEl = document.getElementById(resultId);
        // Focused mode: land on the results screen's own top bar (Edit my answers) so the whole breakdown reads top-down, rather than pinning just the price block.
        const fxBar = (window._mqFxOn && resultEl) ? resultEl.closest('.mq-tab-content')?.querySelector(':scope > .mq-fx-resbar') : null;
        const anchorEl = fxBar || (resultEl ? resultEl.querySelector(anchorSelector) : null);
        if (!anchorEl || anchorEl.offsetParent === null) return; // hidden (e.g. customer already went back to edit)
        const topGap = 16; // small breathing room above the price block
        const rect = anchorEl.getBoundingClientRect();
        const scrollAmount = rect.top - topGap;
        if (Math.abs(scrollAmount) <= 2 || attempts >= 12) return; // close enough, or give up cleanly
        window.scrollBy({ top: scrollAmount, behavior: attempts === 1 ? 'smooth' : 'auto' });
        setTimeout(tryScroll, attempts === 1 ? 450 : 120);
      }
      mqAdjustWidgetBottomPadding(() => {
        requestAnimationFrame(() => { setTimeout(tryScroll, 50); });
      });
    }
    // Exposed globally so mqStartNewEstimate — a sibling function declared
    // outside wireWidget's scope — can actually reach this instead of
    // throwing a ReferenceError when the "Start a New Estimate" button
    // tries to call it.
    window.mqScrollWithOffset = mqScrollWithOffset;

    function mqGetVisibleSections(prefix) {
      const scopeId = mqTabIdOfPrefix(prefix);
      const scope = scopeId && document.getElementById(scopeId);
      if (!scope) return [];
      return [...scope.querySelectorAll('.mq-sec')].filter(sec => sec.offsetParent !== null);
    }
    // Exposed globally for the same reason as mqScrollWithOffset above —
    // mqCheckBottomBounceAutoOpen (a sibling function declared outside
    // wireWidget's scope) needs to check a section's position against the
    // current guided step without being able to reach these closure-local
    // names directly.
    window.mqGetVisibleSections = mqGetVisibleSections;

    window.mqRenumberSteps = function(prefix) {
      const sections = mqGetVisibleSections(prefix);
      let stepNum = 2; // "1" stays reserved for Project basics' own big badge
      sections.forEach((sec, i) => {
        if (i === 0) return; // first visible section = Project basics
        const titleEl = sec.querySelector('.mq-sec-title');
        if (!titleEl) return;
        mqEnsureStepBadge(titleEl).textContent = stepNum;
        stepNum++;
      });
    };

    // ── Guided step focus ──
    // Every numbered section gets one of three looks: the CURRENT step is
    // fully lit up with a Continue/Back footer; DONE steps stay visible
    // (not hidden — someone might want to scroll back and double check
    // something) but dimmed with a small checkmark; UPCOMING steps are
    // dimmed too. Nothing is actually locked — a confident user can click
    // straight into an upcoming section and it just becomes the new current
    // step. Changing project type restarts the flow at step 1, since
    // section visibility itself may have changed.
    let _mqStepIndex = { c: 0, b: 0 };
    // Same reasoning as mqGetVisibleSections just above — exposed as a
    // reference (not copied) so mqCheckBottomBounceAutoOpen always sees
    // whatever the guided-step flow has mutated this to, without owning a
    // second, driftable copy of it.
    window._mqStepIndex = _mqStepIndex;

    function mqEnsureStepFooter(sec, prefix, index, total) {
      const current = _mqStepIndex[prefix] || 0;
      let footer = sec.querySelector('.mq-step-footer');
      if (!footer) {
        footer = document.createElement('div');
        footer.className = 'mq-step-footer';
        sec.appendChild(footer);
      }
      if (index === current && window._mqFxOn) {
        footer.style.display = 'flex';
        footer.innerHTML = window.mqFxFooterHTML(prefix, index, total);
      } else if (index === current) {
        footer.style.display = 'flex';
        footer.innerHTML = `
          ${index > 0 ? `<button type="button" class="mq-step-back-btn" onclick="event.stopPropagation();mqStepBack('${prefix}')">← Back</button>` : '<span></span>'}
          <button type="button" class="mq-step-continue-btn" onclick="event.stopPropagation();mqStepContinue('${prefix}')">${index < total - 1 || (window.mqRoomCheck && !window.mqRoomCheck(prefix, false)) ? 'Continue →' : 'Done ✓'}</button>`;
      } else if (index < current) {
        footer.style.display = 'flex';
        footer.innerHTML = `<span></span><span class="mq-step-done-badge">✓ Done</span>`;
      } else {
        footer.style.display = 'none';
        footer.innerHTML = '';
      }
    }

    window.mqUpdateStepFocus = function(prefix) {
      const sections = mqGetVisibleSections(prefix);
      const current = _mqStepIndex[prefix] || 0;
      sections.forEach((sec, i) => {
        sec.classList.remove('mq-step-current', 'mq-step-done', 'mq-step-upcoming');
        sec.classList.add(i < current ? 'mq-step-done' : i === current ? 'mq-step-current' : 'mq-step-upcoming');
        mqEnsureStepFooter(sec, prefix, i, sections.length);
      });
      // If the current step is a collapsible section that's still closed,
      // open it automatically — no point being "the focused step" if its
      // content is hidden.
      const cur = sections[current];
      if (cur) {
        const body = cur.querySelector('[id$="-body"]');
        if (body && body.style.display === 'none') {
          const key = body.id.replace(/^mq-/, '').replace(/-body$/, '');
          window.mqToggleCollapse(key);
        }
      }
      if (window._mqFxOn && window.mqFxApply) window.mqFxApply(prefix);
      mqObserveSectionsForScrollSpy();
    };

    // Highlights whichever Calculate button belongs to this tab — used when
    // someone clicks "Done" on the last guided step, since there's nothing
    // left in the step flow itself to scroll to at that point. Scrolls to
    // it, pulses it, then actually clicks it after a short delay so the
    // scroll animation has time to land first — "Done" means done, not
    // "now go find and click a second button yourself."
    function mqHighlightCalcButton(prefix) {
      const btnId = `mq-${prefix}-calc-btn`;
      const btn = document.getElementById(btnId);
      if (!btn) return;
      // Focused mode: the Calculate button is hidden — the last step's own
      // "See my estimate" button is the call to action, so just press it.
      if (window._mqFxOn) { if (!btn.disabled) btn.click(); return; }
      btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      btn.classList.remove('mq-calc-btn-pulse');
      void btn.offsetWidth; // restart the animation if it's already mid-pulse
      btn.classList.add('mq-calc-btn-pulse');
      setTimeout(() => btn.classList.remove('mq-calc-btn-pulse'), 1600);
      setTimeout(() => { if (!btn.disabled) btn.click(); }, 500);
    }

    // Continue/Back trigger a smooth scroll toward the newly-current
    // section. While that animation is in flight, the section it's
    // scrolling AWAY FROM (now collapsed and much shorter than before —
    // that's the whole point of the new accordion behavior) can briefly
    // cross the scroll-spy's center trigger line on the way past, which
    // would otherwise call mqJumpToSectionIfNeeded and snap the step index
    // right back to wherever the scroll started from. This short lock tells
    // the scroll-spy to sit out any crossings that happen while an explicit
    // Continue/Back is still settling, so the step index this function just
    // set is the one that sticks. Clicking directly into a section (the
    // document click listener below) is unaffected — only the passive
    // scroll-triggered observer checks this flag.
    // Tracks, per tab, how long to distrust a BACKWARD scroll-spy
    // correction after an explicit Continue/Back just set the step index.
    // The section being scrolled AWAY FROM just collapsed (much shorter
    // now than before — the whole point of the accordion), and when the
    // target is near the end of a now much shorter page there may not be
    // enough room left to actually scroll it to center; the resulting
    // smooth-scroll animation (clamped, bouncing, settling) can cross the
    // centerline back over that previous section one or more times before
    // it's done, which would otherwise make the passive scroll-spy snap
    // the step right back to where it just came from. A flat "ignore
    // everything for Nms" lock was tried first but a fixed window either
    // raced (too short) or blocked a genuine subsequent scroll (too long);
    // this is narrower — it only ever suppresses a correction that would
    // move the index BACKWARD from what Continue/Back just set, so a real
    // forward scroll during the window still works immediately, and a
    // direct click (handled separately, never gated by this) always wins.
    let _mqStepNavLockUntil = {};
    function mqLockStepNav(prefix) {
      _mqStepNavLockUntil[prefix] = Date.now() + 1800;
    }

    window.mqStepContinue = function(prefix) {
      const sections = mqGetVisibleSections(prefix);
      // A custom pricing step the shop marked "must answer" stops here until answered.
      if (window.mqCcBlockContinue && window.mqCcBlockContinue(prefix, sections[_mqStepIndex[prefix] || 0])) return;
      { const cur = sections[_mqStepIndex[prefix] || 0], rs = document.getElementById(`mq-${prefix}-room`); if (cur && rs && cur.contains(rs) && window.mqRoomCheck && !window.mqRoomCheck(prefix)) return; }
      const wasLast = (_mqStepIndex[prefix] || 0) >= sections.length - 1;
      _mqStepIndex[prefix] = Math.min((_mqStepIndex[prefix] || 0) + 1, sections.length - 1);
      if (window._mqFxOn) window._mqFxDir = wasLast ? null : 'next';
      window.mqUpdateStepFocus(prefix);
      if (wasLast) { mqHighlightCalcButton(prefix); return; }
      if (window._mqFxOn) { window.mqFxScrollToStep(); return; }
      mqLockStepNav(prefix);
      const next = sections[_mqStepIndex[prefix]];
      if (next) mqScrollTopNearCenter(next);
    };

    window.mqStepBack = function(prefix) {
      _mqStepIndex[prefix] = Math.max((_mqStepIndex[prefix] || 0) - 1, 0);
      if (window._mqFxOn) window._mqFxDir = 'back';
      window.mqUpdateStepFocus(prefix);
      if (window._mqFxOn) { window.mqFxScrollToStep(); return; }
      mqLockStepNav(prefix);
      const sections = mqGetVisibleSections(prefix);
      const cur = sections[_mqStepIndex[prefix]];
      if (cur) mqScrollTopNearCenter(cur);
    };

    // Clicking directly into any other section (ahead or already-done)
    // jumps the flow straight to it — nothing here is actually gated, this
    // just keeps the visual state honest for anyone navigating on their own,
    // in either direction (e.g. jumping back from Specialty Items to Doors
    // by tapping that section directly, same as scrolling up would).
    window.mqJumpToSectionIfNeeded = function(sec) {
      if (window._mqFxOn) return; // Focused mode: only Continue/Back/swipe move the step
      const tab = sec.closest('.mq-tab-content');
      if (!tab) return;
      const prefix = mqPrefixOfTabEl(tab);
      if (!prefix) return;
      const sections = mqGetVisibleSections(prefix);
      const idx = sections.indexOf(sec);
      if (idx !== -1 && idx !== (_mqStepIndex[prefix] || 0)) {
        _mqStepIndex[prefix] = idx;
        window.mqUpdateStepFocus(prefix);
      }
    }


    document.addEventListener('click', (e) => {
      const sec = e.target.closest('#midasquote-widget .mq-sec');
      if (!sec) return;
      const tab = sec.closest('.mq-tab-content');
      const prefix = mqPrefixOfTabEl(tab);
      mqJumpToSectionIfNeeded(sec);
    });

    // Scrolling counts as "arriving" at a section too, not just clicking
    // Continue or tapping into it — a shrunk-viewport IntersectionObserver
    // (top and bottom both pulled in 50%) leaves only a thin trigger line
    // at the exact vertical center of the screen; whichever section is
    // crossing that line becomes the current step. This is passive only: it
    // updates which step is highlighted/open and NEVER scrolls the page
    // itself (the catch-up walk that used to step through skipped sections
    // with a smooth scroll to each one was removed -- it fought the user's
    // own scrolling and made the page jerk when scrolling fast). Only
    // Continue/Back/Done move the page.
    let _mqScrollSpyObserver = null;
    function mqObserveSectionsForScrollSpy() {
      if (!_mqScrollSpyObserver) {
        _mqScrollSpyObserver = new IntersectionObserver((entries) => {
          // Resolve the batch per tab first: if several sections crossed the
          // centerline in one tick (fast scroll), land on whichever is
          // farthest from where the flow started -- where the scroll ended
          // up -- with ONE instant jump, instead of hopping through each
          // entry in order.
          const startIdx = {};
          const farthest = {};
          entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const tab = entry.target.closest('.mq-tab-content');
            const prefix = mqPrefixOfTabEl(tab);
            if (!prefix) { mqJumpToSectionIfNeeded(entry.target); return; }
            if (!(prefix in startIdx)) startIdx[prefix] = _mqStepIndex[prefix] || 0;
            const sections = mqGetVisibleSections(prefix);
            const idx = sections.indexOf(entry.target);
            if (idx === -1) return;
            const dist = Math.abs(idx - startIdx[prefix]);
            if (!farthest[prefix] || dist > farthest[prefix].dist) {
              farthest[prefix] = { target: entry.target, idx, dist };
            }
          });
          Object.keys(farthest).forEach(prefix => {
            const { target, idx } = farthest[prefix];
            const current = startIdx[prefix];
            // See mqLockStepNav above — only a BACKWARD correction gets
            // suppressed, and only while that lock is still active.
            if (idx < current && Date.now() < (_mqStepNavLockUntil[prefix] || 0)) return;
            mqJumpToSectionIfNeeded(target);
          });
        }, { rootMargin: '-50% 0px -50% 0px', threshold: 0 });
      }
      document.querySelectorAll('#midasquote-widget .mq-sec').forEach(sec => _mqScrollSpyObserver.observe(sec));
    }

    window.mqRefreshSectionVisibility=(prefix)=>{
      if (mqIsQt(prefix)) {
        // A quote type: "How to measure" shows unless the project type hides
        // it or has nothing to show (no guide text or pictures of its own);
        // its steps follow the custom pricing rules.
        const room = (window._mqRoomTypes||[]).find(r => r.id === gv(`mq-${prefix}-room`));
        const guide = document.getElementById(`mq-${prefix}-measure-guide`);
        const ms = document.getElementById(`mq-${prefix}-measuring-sec`);
        if (ms) ms.style.display = ((room && room.hideMeasureGuide) || !guide || guide.dataset.empty === '1') ? 'none' : '';
        // "Need countertops too?" only for project types ticked on a material.
        const ctSec = document.getElementById(`mq-${prefix}-ct-surfaces-sec`);
        if (ctSec) ctSec.style.display = (room && Object.values(CT_MAT).some(m => (m.visibleRooms || []).includes(room.id))) ? '' : 'none';
        if (window.mqCcSync) window.mqCcSync(prefix);
        mqRenumberSteps(prefix);
        window.mqUpdateStepFocus(prefix);
        return;
      }
      if (prefix !== 'c' && prefix !== 'b') return;
      const roomId = gv(`mq-${prefix}-room`);
      function rowHasReal(selectId) {
        const row = document.getElementById(`mq-vprow-${selectId}`);
        if (!row) return false;
        let found = false;
        row.querySelectorAll('.mq-vpicker-chip').forEach(chip=>{
          if (chip.getAttribute('data-value')==='none') return; // "None" isn't a real option
          let rooms=[];
          try { rooms = JSON.parse(chip.getAttribute('data-rooms')||'[]'); } catch(e) { rooms=[]; }
          if (!rooms.length || rooms.includes(roomId)) found = true;
        });
        return found;
      }
      // Still decided by which project types the box materials are ticked for,
      // even while built-in pricing is switched off (they're only hidden) --
      // so Refacing/Repainting etc. keep skipping it, same as always.
      const selActive = rowHasReal(`mq-${prefix}-mat`);
      // Cabinet measurements show when a box material is ticked for this
      // project type (My Products) — as always. (The Oct 27 "Ask for cabinet
      // measurements" override was removed Oct 28.)
      const cabActive = selActive;
      const cabSec = document.getElementById(`mq-${prefix}-cabinet-measurements-sec`);
      if (cabSec) cabSec.style.display = cabActive ? '' : 'none';
      const cabSelSec = document.getElementById(`mq-${prefix}-cabinet-selections-sec`);
      if (cabSelSec) cabSelSec.style.display = (cabActive && selActive) ? '' : 'none';
      const cabDoorSec = document.getElementById(`mq-${prefix}-cabinet-doors-sec`); // Focused layout only (split off the selections step)
      if (cabDoorSec) cabDoorSec.style.display = (cabActive && selActive) ? '' : 'none';
      // Measuring shows for most project types — each one can have its own
      // tailored guide (set in the dashboard) — but a shop owner can flag a
      // specific project type (e.g. a flat-rate-only "Odd jobs" type) to
      // skip it entirely, since there's nothing to measure at all there.
      const roomObjForMeasuring = (window._mqRoomTypes||[]).find(r=>r.id===roomId);
      const measuringSec = document.getElementById(`mq-${prefix}-measuring-sec`);
      if (measuringSec) measuringSec.style.display = (roomObjForMeasuring && roomObjForMeasuring.hideMeasureGuide) ? 'none' : '';
      // Island button — per-project-type opt-in (set in Project Types, off
      // by default except the built-in Kitchen type). Switching to a project
      // type that doesn't support islands hides BOTH the "+ Add island"
      // button and, if it was already open, the fields themselves — and
      // zeroes them out so a stale island entry from a previous project
      // type can't silently keep charging after the switch (same guard
      // calcCabinet below relies on, same pattern cabSectionActive already
      // uses for Upper/Base).
      const islandAllowed = !MQ_BOFF.has('island') && cabActive && !!(roomObjForMeasuring && roomObjForMeasuring.showIslandButton);
      const islandBtnWrap = document.getElementById(`mq-${prefix}-island-btn-wrap`);
      const islandFieldsWrap = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      if (!islandAllowed) {
        if (islandFieldsWrap) islandFieldsWrap.style.display = 'none';
        if (islandBtnWrap) islandBtnWrap.style.display = 'none';
        const islandFtEl = document.getElementById(`mq-${prefix}-islandft`);
        if (islandFtEl) islandFtEl.value = 0;
        const islandDoubleEl = document.getElementById(`mq-${prefix}-island-double`);
        if (islandDoubleEl) islandDoubleEl.checked = false;
        const islandDwElOff = document.getElementById(`mq-${prefix}-island-dw`);
        if (islandDwElOff) islandDwElOff.checked = false;
        if (window.mqRefreshBsFt) window.mqRefreshBsFt(prefix); // island zeroed — keep the countertop-area readout in step
      } else if (islandFieldsWrap && islandFieldsWrap.style.display === 'none') {
        // Island supported here but not currently opened — show the button,
        // keep the fields collapsed (don't force it open just because the
        // project type supports it).
        if (islandBtnWrap) islandBtnWrap.style.display = '';
      }
      const islandDoubleWrap = document.getElementById(`mq-${prefix}-island-double-wrap`);
      const islandDoubleShown = islandAllowed && roomObjForMeasuring.islandAllowDoubleRow;
      if (islandDoubleWrap) islandDoubleWrap.style.display = islandDoubleShown ? '' : 'none';
      // Dishwasher-in-island question only makes sense while double-row is
      // both offered and actually checked — same dependency mqTogIslandDw
      // enforces on a live toggle, re-applied here so a project-type switch
      // (which can silently flip islandDoubleShown or the checkbox itself)
      // can't leave it shown with nothing to depend on, or hidden-but-still-
      // checked-and-priced.
      const islandDoubleElNow = document.getElementById(`mq-${prefix}-island-double`);
      const islandDwWrapNow = document.getElementById(`mq-${prefix}-island-dw-wrap`);
      const islandDoubleCheckedNow = islandDoubleShown && islandDoubleElNow?.checked === true;
      if (islandDwWrapNow) islandDwWrapNow.style.display = islandDoubleCheckedNow ? '' : 'none';
      if (!islandDoubleCheckedNow) {
        const islandDwElNow = document.getElementById(`mq-${prefix}-island-dw`);
        if (islandDwElNow) islandDwElNow.checked = false;
      }
      if (window.mqTogDwOption) window.mqTogDwOption(prefix); // keep the wall-run dishwasher checkbox's visibility in sync with the above, regardless of call order
      // The "Cabinet details" divider only exists on the Both tab
      const cabDivider = document.getElementById(`mq-${prefix}-cabinet-divider`);
      if (cabDivider) cabDivider.style.display = cabActive ? '' : 'none';
      // Supply+install is now its own section — hide it the same way, keeping
      // Project type/Measuring visible.
      const siField = document.getElementById(`mq-${prefix}-si-field`);
      if (siField) siField.style.display = cabActive ? '' : 'none';
      mqApplyBuiltinOffUI(prefix);
      // Measurements asked ("Yes, always") but no box material for this
      // project type: no built-in install/removal, so the removal question
      // goes, and "Supply + install?" only stays if one of the shop's own
      // options offers installation.
      if (cabActive && !selActive) {
        const remField = document.getElementById(`mq-${prefix}-removal`);
        const remF = remField && remField.closest('.mq-field');
        if (remF) remF.style.display = 'none';
        const ccInst = mqCcCatsFor(prefix).some(c => (c.items || []).some(i => i.inst));
        if (siField && !ccInst) siField.style.display = 'none';
      } else {
        const remField = document.getElementById(`mq-${prefix}-removal`);
        const remF = remField && remField.closest('.mq-field');
        if (remF && !MQ_BOFF.has('removal')) remF.style.display = '';
      }

      const drawSec = document.getElementById(`mq-${prefix}-drawers-sec`);
      if (drawSec) drawSec.style.display = rowHasReal(`mq-${prefix}-drawer-config`) ? '' : 'none';

      const tcSec = document.getElementById(`mq-${prefix}-tallcabs-sec`);
      if (tcSec) {
        // Checked against the shop's master tall-cabinet list (TALL_CAB)
        // rather than whatever cards happen to be rendered right now —
        // cards are cleared and rebuilt on every project-type switch
        // (mqResetCabinetForm empties #mq-${prefix}-tallcabs, and nothing
        // re-adds a starter card afterward), so between switches there can
        // legitimately be zero cards on screen even though this room fully
        // supports tall cabinets. Checking rendered cards for that state
        // used to hide the whole section — including its "+ Add a tall
        // cabinet" button — with no way back short of a page refresh.
        const anyReal = Object.values(TALL_CAB).some(t => !t.visibleRooms || !t.visibleRooms.length || t.visibleRooms.includes(roomId));
        tcSec.style.display = anyReal ? '' : 'none';
      }

      const trimSec = document.getElementById(`mq-${prefix}-trim-sec`);
      if (trimSec) {
        const crownReal = rowHasReal(`mq-${prefix}-trim-crown`);
        const valanceReal = rowHasReal(`mq-${prefix}-trim-valance`);
        trimSec.style.display = (crownReal || valanceReal) ? '' : 'none';
      }
      // If there are no cabinet measurements to draw from, the "don't use
      // upper cabinet footage" checkbox doesn't make sense to show (there's
      // nothing to opt out of) — hide it and default straight to manual entry.
      const toggleWrap = document.getElementById(`mq-${prefix}-trim-manual-toggle-wrap`);
      const useCabWrap = document.getElementById(`mq-${prefix}-trim-use-cab-wrap`);
      const autoExplainer = document.getElementById(`mq-${prefix}-trim-auto-explainer`);
      const noAutoExplainer = document.getElementById(`mq-${prefix}-trim-noauto-explainer`);
      const manualWrap = document.getElementById(`mq-${prefix}-trim-manual-wrap`);
      const manualToggleCb = document.getElementById(`mq-${prefix}-trim-manual-toggle`);
      const useCabCb = document.getElementById(`mq-${prefix}-trim-use-cab`);
      if (toggleWrap) toggleWrap.style.display = cabActive ? 'flex' : 'none';
      if (useCabWrap) useCabWrap.style.display = cabActive ? 'flex' : 'none';
      if (autoExplainer) autoExplainer.style.display = cabActive ? 'block' : 'none';
      if (noAutoExplainer) noAutoExplainer.style.display = cabActive ? 'none' : 'block';
      if (!cabActive) {
        if (manualWrap) manualWrap.style.display = 'flex';
        if (manualToggleCb) manualToggleCb.checked = true; // keeps it consistent even though it's hidden
        if (useCabCb) useCabCb.checked = false;
      } else {
        // Cabinet boxes ARE part of this project type — default to using
        // those measurements for crown/valance too, since re-typing footage
        // that's already been measured once is exactly the busywork this
        // checkbox exists to skip. Unconditional, same as the no-cabinets
        // branch above — this re-asserts the sensible default whenever
        // project type/room changes, rather than only on first load.
        if (useCabCb) useCabCb.checked = true;
        if (manualToggleCb) manualToggleCb.checked = false;
        if (manualWrap) manualWrap.style.display = 'none';
      }

      // Countertop details — Both tab only (the standalone Countertops tab has
      // no room selector, so this never applies there). All countertop
      // material pickers (the main one + any added surfaces) share the same
      // underlying item list, so checking just the main one is representative.
      if (prefix === 'b') {
        const ctSec = document.getElementById('mq-b-countertop-details-sec');
        if (ctSec) ctSec.style.display = rowHasReal('mq-b-ct-mat-cab') ? '' : 'none';

        // Same idea as the crown/valance "use my upper cabinet measurements"
        // toggle above — if there are no base cabinets to pull footage from
        // at all, offering a checkbox to "use" them doesn't make sense.
        // Hide it and default straight to the countertop's own manual/
        // independent surface entry instead — and make that section look
        // and behave exactly like the standalone Countertops tab's own
        // "Surfaces" section (same title, same auto-added first card),
        // rather than the more sparse "Additional surfaces" add-on framing
        // that only makes sense when there IS a base cabinet run already
        // covering the main countertop.
        const useCabWrapCt = document.getElementById('mq-b-use-cab-wrap');
        const useCabCbCt = document.getElementById('mq-b-use-cab');
        const surfTitle = document.getElementById('mq-b-ct-surfaces-title');
        const surfContainer = document.getElementById('mq-b-ct-surfaces');
        if (useCabWrapCt) useCabWrapCt.style.display = cabActive ? 'flex' : 'none';
        if (!cabActive && useCabCbCt && useCabCbCt.checked) {
          useCabCbCt.checked = false;
          // Marks that THIS is why it's unchecked — there's no cabinet
          // run to measure from, not a deliberate customer choice — so
          // it can tell the difference below from someone who unchecked
          // it themselves while cabinets were already present.
          useCabCbCt.dataset.forcedOffByNoCabinets = 'true';
          window.mqTogUseCab('b', {scroll:false});
        } else if (cabActive && useCabCbCt && !useCabCbCt.checked && useCabCbCt.dataset.forcedOffByNoCabinets === 'true') {
          // Cabinets are back (room switched again) and this box is only
          // unchecked because of that earlier no-cabinets forcing, not
          // because the customer chose that themselves — put it back the
          // way it'd normally default, rather than leaving it stuck off.
          useCabCbCt.checked = true;
          useCabCbCt.dataset.forcedOffByNoCabinets = 'false';
          window.mqTogUseCab('b', {scroll:false});
        }
        if (surfTitle) surfTitle.textContent = (cabActive && useCabCbCt?.checked) ? 'Additional countertop surfaces' : 'Countertop surfaces';
        if (!cabActive && surfContainer && !surfContainer.children.length) {
          // Only fires when there's truly nothing there yet — marked so we
          // know to clean it back up if a project type WITH cabinets gets
          // picked afterward, rather than leaving a stray auto-added card
          // behind once "Use my base cabinet measurements" is back and
          // this section should go back to being genuinely empty/optional.
          addSurfaceInternal('b');
          surfContainer.dataset.autoAdded = 'true';
        } else if (cabActive && surfContainer && surfContainer.dataset.autoAdded === 'true') {
          surfContainer.innerHTML = '';
          surfContainer.dataset.autoAdded = 'false';
        }

        // With no cabinets, there's no cabinet-level Supply/Install setting
        // left to ask about at all — each surface already asks the question
        // itself. Hide the whole Countertop Options section rather than
        // just the "use my measurements" checkbox within it.
        const ctOptionsSec = document.getElementById('mq-b-ct-options-sec');
        if (ctOptionsSec) ctOptionsSec.style.display = cabActive ? '' : 'none';

        // "Same as project" on each surface's own Install dropdown only
        // means something when Countertop Options is actually visible to
        // set that project-level value — with it hidden, strip that choice
        // out entirely so nothing points at an invisible, unreachable
        // setting. Restored automatically if cabinets come back.
        document.querySelectorAll('[id^="mqssi-"]').forEach(sel => {
          const inheritOpt = sel.querySelector('option[value="inherit"]');
          if (!cabActive) {
            if (inheritOpt) {
              if (sel.value === 'inherit') sel.value = 'supply';
              inheritOpt.remove();
            }
          } else if (cabActive && !inheritOpt && sel.closest('#mq-b-ct-surfaces')) {
            const opt = document.createElement('option');
            opt.value = 'inherit';
            opt.textContent = 'Same as project';
            sel.insertBefore(opt, sel.firstChild);
          }
        });
      }
      mqRenumberSteps(prefix);
      window.mqUpdateStepFocus(prefix);
    };

    // Resets a visual picker (Material/Door/Hinge/Crown/Valance chips) back
    // to its first option, reusing the exact same selection logic a real
    // click would trigger — so the underlying hidden select, the chip
    // highlighting, and anything wired to that select's change event all
    // update correctly, rather than re-implementing that by hand.
    function mqResetPicker(selectId) {
      const firstChip = document.querySelector(`[data-vpicker-for="${selectId}"]`);
      if (!firstChip) return;
      const btn = firstChip.querySelector('.mq-vpicker-select-btn');
      if (btn) window.mqPickVisual(selectId, btn);
    }

    // Resets literally everything in this cabinet form back to its
    // defaults — every measurement, every picker, every checkbox — so
    // switching project types always starts completely fresh rather than
    // carrying over numbers or selections that may not even make sense for
    // the newly picked type.
    function mqResetCabinetForm(prefix) {
      if (window.mqCcReset) window.mqCcReset(prefix);
      const siSel = document.getElementById(`mq-${prefix}-si`);
      if (siSel) siSel.selectedIndex = 0;

      const uftEl = document.getElementById(`mq-${prefix}-uft`);
      if (uftEl) uftEl.value = 0;
      const bftEl = document.getElementById(`mq-${prefix}-bft`);
      if (bftEl) bftEl.value = 0;
      const htEl = document.getElementById(`mq-${prefix}-ht`);
      if (htEl) htEl.selectedIndex = 0;

      mqResetPicker(`mq-${prefix}-mat`);
      mqResetPicker(`mq-${prefix}-door`);
      mqResetPicker(`mq-${prefix}-hinge`);
      mqResetPicker(`mq-${prefix}-u-door`);

      mqResetPicker(`mq-${prefix}-drawer-tier`);
      mqResetPicker(`mq-${prefix}-drawer-config`);
      window.mqTogDrawerConfig(prefix);

      // Tall cabinets — clear every added card entirely, not just their quantities
      const tcContainer = document.getElementById(`mq-${prefix}-tallcabs`);
      if (tcContainer) tcContainer.innerHTML = '';
      tallCabs[prefix] = {};
      // Re-seed one empty starter card for whichever room we're on now —
      // same as the very first page load — so the section looks the same
      // as it did on load instead of sitting empty with just the "+ Add a
      // tall cabinet" button until the customer clicks it themselves.
      // addTallCabInternal calls mqRefreshAllPickerVisibility/mqRefreshSectionVisibility
      // itself, so the new card's Type picker is already filtered correctly
      // for the room now selected.
      if (Object.keys(TALL_CAB).length > 0) addTallCabInternal(prefix);

      const useCabTrimCb = document.getElementById(`mq-${prefix}-trim-use-cab`);
      if (useCabTrimCb) useCabTrimCb.checked = false;
      mqResetPicker(`mq-${prefix}-trim-crown`);
      mqResetPicker(`mq-${prefix}-trim-valance`);
      const crownReturns = document.getElementById(`mq-${prefix}-trim-crown-returns`);
      if (crownReturns) crownReturns.value = 0;
      const valanceReturns = document.getElementById(`mq-${prefix}-trim-valance-returns`);
      if (valanceReturns) valanceReturns.value = 0;
      // Manual crown/valance linear footage ("Don't use upper cabinet
      // linear footage — enter it myself") is a plain number input with no
      // dependency on the crown/valance style pickers above, so nothing
      // above ever touched it — it silently carried its old value into
      // whichever project type came next. Reset directly (not via
      // mqTogTrimManualFt) since that helper also flips trim-use-cab, which
      // useCabTrimCb above already sets deliberately.
      const trimManualToggle = document.getElementById(`mq-${prefix}-trim-manual-toggle`);
      if (trimManualToggle) trimManualToggle.checked = false;
      const trimManualFt = document.getElementById(`mq-${prefix}-trim-manual-ft`);
      if (trimManualFt) trimManualFt.value = 0;
      const trimManualWrap = document.getElementById(`mq-${prefix}-trim-manual-wrap`);
      if (trimManualWrap) trimManualWrap.style.display = 'none';
      window.mqTogTrimReturns(prefix);

      const removalEl = document.getElementById(`mq-${prefix}-removal`);
      if (removalEl) removalEl.selectedIndex = 0;

      if (prefix === 'b') {
        const useCabCt = document.getElementById('mq-b-use-cab');
        if (useCabCt) useCabCt.checked = true;
        window.mqTogUseCab('b', {scroll:false});
        // Countertop material, backsplash, dishwasher/extra-space toggles,
        // and cutouts were never reset here — mqResetCountertopStandalone
        // covers this exact same set of fields for the standalone
        // Countertops tab ('ct'), but this Both-tab countertop section uses
        // its own id scheme (mq-b-cab-*/mq-b-ct-mat-cab) and was never
        // wired into any reset path, so switching project types (or
        // hitting "Reset quote," which calls this same function) silently
        // carried the countertop material, backsplash, and additional
        // counter space over from whichever project type was set up last.
        mqResetPicker('mq-b-ct-mat-cab');
        const ctBs = document.getElementById('mq-b-cab-bs');
        if (ctBs) ctBs.selectedIndex = 0;
        const ctDw = document.getElementById('mq-b-cab-dw');
        if (ctDw) ctDw.checked = false;
        const ctCo = document.getElementById('mq-b-cab-co');
        if (ctCo && ctCo.checked) { ctCo.checked = false; ctCo.dispatchEvent(new Event('change')); }
        const ctExtraToggle = document.getElementById('mq-b-cab-extra-toggle');
        if (ctExtraToggle && ctExtraToggle.checked) { ctExtraToggle.checked = false; ctExtraToggle.dispatchEvent(new Event('change')); }
        const ctExtraFt = document.getElementById('mq-b-cab-extra-ft');
        if (ctExtraFt) ctExtraFt.value = 0;
        const ctSurfaces = document.getElementById('mq-b-ct-surfaces');
        if (ctSurfaces) { ctSurfaces.innerHTML = ''; ctSurfaces.dataset.autoAdded = 'false'; }
        const ctSi = document.getElementById('mq-b-ct-si');
        if (ctSi) ctSi.selectedIndex = 0;
        const ctRemoval = document.getElementById('mq-b-ct-removal');
        if (ctRemoval) ctRemoval.selectedIndex = 0;
      }

      window.mqRefreshAllPickerVisibility(prefix);
      window.mqRefreshBsFt(prefix);
    }

    // Countertop-specific fields the function above doesn't already cover
    // for the STANDALONE Countertops tab — its cabinet-measurement fields
    // (like uft/bft) are shared with the cabinet form by id and so already
    // get reset there; these are unique to the "use cabinet measurements"
    // countertop path plus any added surfaces (islands, peninsulas, etc.).
    // A quote type's form back to blank: its steps' answers and the
    // Supply + install question.
    function mqResetQtForm(prefix) {
      if (window.mqCcReset) window.mqCcReset(prefix);
      // Measurements step: back to 0 for the next project type.
      document.querySelectorAll(`[id^="mq-${prefix}-meas-m_"]`).forEach(e => { e.value = 0; });
      mqResetSpecItems(prefix);
      // Countertop step (if the quote type has one): back to one blank surface.
      const surfC = document.getElementById(`mq-${prefix}-ct-surfaces`);
      if (surfC) { surfC.innerHTML = ''; surfs[prefix] = {}; addSurfaceInternal(prefix); }
      const siSel = document.getElementById(`mq-${prefix}-si`);
      if (siSel) siSel.selectedIndex = 0;
      window.mqRefreshAllPickerVisibility(prefix);
    }

    function mqResetCountertopStandalone(prefix) {
      const siEl = document.getElementById(`mq-${prefix}-si`);
      if (siEl) siEl.selectedIndex = 0;
      mqResetPicker(`mq-${prefix}-ct-mat-cab`);
      const bsEl = document.getElementById(`mq-${prefix}-cab-bs`);
      if (bsEl) bsEl.selectedIndex = 0;
      const coEl = document.getElementById(`mq-${prefix}-cab-co`);
      if (coEl && coEl.checked) { coEl.checked = false; coEl.dispatchEvent(new Event('change')); }
      const dwEl = document.getElementById(`mq-${prefix}-cab-dw`);
      if (dwEl) dwEl.checked = false;
      const extraToggleEl = document.getElementById(`mq-${prefix}-cab-extra-toggle`);
      if (extraToggleEl && extraToggleEl.checked) { extraToggleEl.checked = false; extraToggleEl.dispatchEvent(new Event('change')); }
      const extraFtEl = document.getElementById(`mq-${prefix}-cab-extra-ft`);
      if (extraFtEl) extraFtEl.value = 0;
      const edgeSelEl = document.getElementById(`mq-${prefix}-cab-edge-sel`);
      if (edgeSelEl) edgeSelEl.selectedIndex = 0;
      const removalEl = document.getElementById(`mq-${prefix}-ct-removal`);
      if (removalEl) removalEl.selectedIndex = 0;
      const surfacesContainer = document.getElementById(`mq-${prefix}-surfaces`);
      if (surfacesContainer) { surfacesContainer.innerHTML = ''; surfacesContainer.dataset.autoAdded = 'false'; }
      if (surfs[prefix]) surfs[prefix] = {};
      // Re-add a fresh starter surface, same as the very first page load
      // does (addSurfaceInternal('ct') during init) -- otherwise switching
      // project types leaves the section empty with nothing but "+ Add
      // another surface" and no obvious way back in.
      addSurfaceInternal(prefix);
    }

    // ===================== Snapshot / restore a project type's form state =====================
    // Lets someone switch BACK to a project type they already committed to
    // the cart and pick up exactly where they left off, instead of it
    // resetting to blank and any new number just tacking on as a second,
    // duplicate entry alongside the original.

    // Restores one field's value — using the same visual-chip mechanism a
    // real click on a picker row uses (so the visible selection AND any
    // onchange-triggered follow-up logic both stay correct), or a direct
    // value/checked assignment for plain inputs that have no picker UI.
    function mqRestoreFieldValue(id, value) {
      const el = document.getElementById(id);
      if (!el || value === undefined) return;
      if (el.tagName === 'SELECT') {
        const chips = document.querySelectorAll(`[data-vpicker-for="${id}"]`);
        const chip = [...chips].find(c => c.getAttribute('data-value') === value);
        const btn = chip ? chip.querySelector('.mq-vpicker-select-btn') : null;
        if (btn) { window.mqPickVisual(id, btn); return; }
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el.type === 'checkbox') {
        if (el.checked !== value) { el.checked = value; el.dispatchEvent(new Event('change', { bubbles: true })); }
      } else {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    // Captures everything about the CURRENT form for `prefix` needed to put
    // it back exactly as it was later — every plain input/select value,
    // whether upper/base are split, every specialty item's quantity, and
    // each tall cabinet card's type/width/quantity (those are dynamically
    // built elements, not simple fields, so they need their own handling
    // rather than falling out of the generic field capture below).
    function mqSnapshotFormState(prefix) {
      const fields = {};
      document.querySelectorAll(`[id^="mq-${prefix}-"]`).forEach(el => {
        if (el.id === `mq-${prefix}-room`) return; // being switched away from — not part of "the config"
        if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          fields[el.id] = (el.type === 'checkbox') ? el.checked : el.value;
        }
      });
      // Specialty items' supply/install mode selector uses a different id
      // shape (mq-spec-mode-PREFIX-i, not mq-PREFIX-spec-mode-i) so it
      // doesn't fall under the generic query above — captured separately.
      document.querySelectorAll(`[id^="mq-spec-mode-${prefix}-"]`).forEach(el => {
        fields[el.id] = el.value;
      });
      const tallCabSnaps = [];
      Object.keys(tallCabs[prefix] || {}).forEach(id => {
        const qty = tallCabs[prefix][id];
        if (!qty) return; // an empty, just-added card isn't worth restoring
        const typeEl = document.getElementById(`mq-tc-type-${id}`);
        const widthEl = document.getElementById(`mq-tc-width-${id}`);
        tallCabSnaps.push({ type: typeEl ? typeEl.value : 'none', width: widthEl ? widthEl.value : '24', qty });
      });
      // Additional countertop surface cards ("+ Add another surface") are
      // also dynamically built, not simple fields — same reason as tall
      // cabinets above. Each card's every input/select is captured, scoped
      // to that card's own DOM subtree (#mqsc-ID) so there's no risk of
      // pulling in another surface's fields. The card's own id (e.g. "sb2")
      // gets swapped out for a placeholder in each field's id so the
      // captured shape can be replayed onto whatever NEW id the card gets
      // when it's recreated on restore (surface ids are a running counter,
      // so a restored card never reuses its original id).
      const surfaceSnaps = [];
      Object.keys(surfs[prefix] || {}).forEach(id => {
        const card = document.getElementById(`mqsc-${id}`);
        if (!card) return;
        const surfFields = [];
        card.querySelectorAll('input, select').forEach(el => {
          if (!el.id) return;
          surfFields.push({
            template: el.id.split(id).join('§'),
            value: (el.type === 'checkbox') ? el.checked : el.value,
          });
        });
        surfaceSnaps.push(surfFields);
      });
      return {
        fields,
        diffOn: !!diffOn[prefix],
        // Whether the "+ Add island" section was OPEN. The island's own values
        // (lin ft, double-row, dishwasher, panels) are captured by the generic
        // field pass above, but the open/closed state of the section is just
        // a show/hide on a wrapper div, not a field — without this, jumping
        // to another project type and back restored every island input into
        // a still-HIDDEN section, and calcCabinet/calcCountertop only price an
        // island while that section is open, so the island silently dropped
        // out of the quote until "+ Add island" was clicked again.
        islandOpen: (() => { const fw = document.getElementById(`mq-${prefix}-island-fields-wrap`); return !!fw && fw.style.display !== 'none'; })(),
        // A per-variant entry is itself an array, so a plain shallow spread
        // would hand back the SAME nested arrays the live form keeps
        // mutating — cloning one level deep here keeps this snapshot a
        // true point-in-time copy, same as every other field captured
        // above.
        specQty: (specQty[prefix] || []).map(q => Array.isArray(q) ? [...q] : q),
        installQty: [...(installQty[prefix] || [])],
        specVariant: [...(specVariant[prefix] || [])],
        tallCabs: tallCabSnaps,
        surfaces: surfaceSnaps,
      };
    }

    // Applies a snapshot captured above back onto the (already freshly
    // reset) form for `prefix`.
    function mqRestoreFormState(prefix, snapshot) {
      if (!snapshot) return;
      window._mqCcRestoring = true; // custom pricing: don't auto-pick linked options over restored answers
      // Split upper/base first — it changes which fields are even visible
      // before the rest of the values get restored into them.
      if (!!diffOn[prefix] !== !!snapshot.diffOn) window.mqTogDiff(prefix);
      Object.keys(snapshot.fields).forEach(id => mqRestoreFieldValue(id, snapshot.fields[id]));
      // Specialty items: restore the underlying tracking data directly,
      // bypassing mqSetQty's "a mode must already be chosen" guard — this
      // is known-valid prior state being put back, not new input that
      // still needs validating — then keep the visible quantity box and
      // "on" highlight in sync by hand.
      (snapshot.specQty || []).forEach((qty, i) => {
        if (!specQty[prefix]) return;
        if (Array.isArray(qty)) {
          if (!qty.some(v => v > 0)) return;
          specQty[prefix][i] = [...qty];
        } else {
          if (!qty) return;
          specQty[prefix][i] = qty;
        }
        // Restores whichever variant happens to be the currently-active
        // one at this point (still index 0, until the specVariant restore
        // below runs) — the specVariant pass right after this corrects the
        // box to show whichever variant was actually last selected.
        const el = document.getElementById(`mq-qty-${prefix}-${i}`);
        if (el) el.value = mqSpecQtyGet(prefix, i);
        document.getElementById(`mq-sp-${prefix}-${i}`)?.classList.toggle('on', mqSpecQtyTotal(prefix, i) > 0);
        mqUpdateSpecVariantBadge(prefix, i);
      });
      (snapshot.installQty || []).forEach((qty, i) => {
        if (!qty || !installQty[prefix]) return;
        installQty[prefix][i] = qty;
        const el = document.getElementById(`mq-installqty-${prefix}-${i}`);
        if (el) el.value = qty;
      });
      // Specialty item variants: only worth restoring anything other than
      // the default (index 0), since mqPickSpecVariant already applies the
      // full price/photo/badge/UI update in one call — no separate manual
      // sync needed like specQty/installQty above.
      (snapshot.specVariant || []).forEach((vi, i) => {
        if (!vi || !specs[i] || !specs[i].variants || !specs[i].variants[vi]) return;
        window.mqPickSpecVariant(prefix, i, vi);
      });
      // Tall cabinets are dynamically-created cards, not simple fields —
      // the reset that already ran before this cleared any old ones, so
      // recreate one fresh card per saved cabinet, then set it to match.
      // Tall cabinets: one tile per type now — put each saved cabinet's
      // quantity (and width) back on its type's tile.
      addTallCabInternal(prefix);
      (snapshot.tallCabs || []).forEach(tc => {
        if (!tc || !tc.type || tc.type === 'none' || !tc.qty) return;
        const newId = mqTcId(prefix, tc.type);
        if (!document.getElementById(`mq-tc-card-${newId}`)) return;
        const widthEl = document.getElementById(`mq-tc-width-${newId}`);
        if (widthEl) widthEl.value = tc.width;
        tallCabs[prefix][newId] = (tallCabs[prefix][newId] || 0) + tc.qty;
        mqTcPaint(prefix, newId);
      });
      // Additional countertop surfaces: recreate one fresh card per saved
      // surface, then replay its captured fields onto the new card's own
      // id. The material field has to go first — its onchange cascade is
      // what (re)builds the edge/addon/cutout sub-fields inside the card,
      // so every other captured field for those needs that structure to
      // already exist before it can find its element by id. A surface's
      // section-length inputs (mqsw-ID-0, -1, -2, ...) are similarly
      // dynamically built — a fresh card always starts with just 1 (see
      // addSurfaceInternal), so an L/U/multi-section surface needs its
      // section-row count restored FIRST too, before those fields exist
      // to restore values into.
      // Suppress the "stored" toast/highlight for the whole replay below —
      // mqAddSurface collapses whichever surface was open right before it,
      // so recreating 2+ saved surfaces here would otherwise flash several
      // "stored" confirmations the customer never actually triggered.
      if (mqIsQt(prefix) && (snapshot.surfaces || []).length) {
        const surfC = document.getElementById(`mq-${prefix}-ct-surfaces`);
        if (surfC) { surfC.innerHTML = ''; surfs[prefix] = {}; }
      }
      window._mqRestoringSurfaces = true;
      (snapshot.surfaces || []).forEach(surfFields => {
        // Goes through mqAddSurface (not the raw internal call) so that,
        // same as a customer clicking "+ Add another surface" by hand,
        // restoring 2+ surfaces after a tab switch collapses each one back
        // to its one-line summary row once the NEXT one is created —
        // leaving only the last restored surface open, matching how the
        // list would look if the customer had just finished building it.
        window.mqAddSurface(prefix, true); // bypass validation — see comment in mqAddSurface
        const newId = `s${prefix}${surfCounts[prefix]}`;
        const legIdxes = surfFields
          .map(f => (f.template.match(/^mqsw-§-(\d+)$/) || [])[1])
          .filter(v => v !== undefined)
          .map(Number);
        mqSurfRenderLegs(newId, legIdxes.length ? Math.max(...legIdxes) + 1 : 1);
        const matField = surfFields.find(f => f.template.startsWith('mqsm-'));
        const restoreOne = f => mqRestoreFieldValue(f.template.split('§').join(newId), f.value);
        if (matField) restoreOne(matField);
        surfFields.filter(f => f !== matField).forEach(restoreOne);
        window.mqRefreshSurfBsFt(newId);
      });
      window._mqRestoringSurfaces = false;
      // Re-open the island section if it was open when this was captured
      // (see islandOpen in mqSnapshotFormState). The "+ Add island" button's
      // wrapper is only visible when the room being restored actually
      // supports islands (mqRefreshSectionVisibility, run just before this
      // on a project-type switch, hides it otherwise) — so only reopen in
      // that case, never force an island into a room that doesn't allow one.
      if (snapshot.islandOpen) {
        const islandFields = document.getElementById(`mq-${prefix}-island-fields-wrap`);
        const islandBtn = document.getElementById(`mq-${prefix}-island-btn-wrap`);
        if (islandFields && islandFields.style.display === 'none' && islandBtn && islandBtn.style.display !== 'none') {
          window.mqToggleIslandSection(prefix);
        }
      }
      mqRefreshAllPickerVisibility(prefix);
      if (!mqIsQt(prefix)) {
        mqRefreshBsFt(prefix);
        if (window.mqRefreshDrawerCount) window.mqRefreshDrawerCount(prefix);
      }
      if (window.mqCcSync) window.mqCcSync(prefix);
      window._mqCcRestoring = false;
    }
    // Dec 2026: every answer the customer gave, saved with their lead, so the
    // shop can open it in MidasQuote Pro (📥 Open a customer's quote), tweak it
    // and turn it into a proposal. Same format Pro saves with its proposals.
    const MQ_QI_TAB = p => p === 'b' ? 'both' : (p === 'ct' ? 'countertops' : (p === 'c' ? 'cabinets' : p));
    window.mqBuildQuoteInputs = function() {
      const p = window._mqActiveTabPrefix;
      // Pro can list Pro-only quote types and specialty items the widget
      // leaves out, so its q0/q1… prefixes and specialty item order can
      // differ: each section carries its quote type's id, and the specialty
      // item ids are saved in order, so Pro can line everything back up.
      const qtOf = pp => { const q = (window._mqQuoteTypes || []).find(x => x.prefix === pp); return q ? q.id : ''; };
      const cart = (window._mqQuoteCart || []).map(e => ({ prefix: e.prefix, qt: qtOf(e.prefix), roomId: e.roomId, label: e.label, formSnapshot: e.formSnapshot }));
      let active = null;
      try {
        if (p) active = { prefix: p, qt: qtOf(p), tab: MQ_QI_TAB(p), roomId: (document.getElementById(`mq-${p}-room`) || {}).value ?? null, formSnapshot: mqSnapshotFormState(p) };
      } catch(e) { console.warn('quote inputs', e); }
      let specIds = [];
      try { specIds = (typeof specs !== 'undefined' && Array.isArray(specs)) ? specs.map(x => x.id) : []; } catch(e) {}
      return { v: 1, at: new Date().toISOString(), from: 'widget', specIds, cart, active };
    };
    // ===================== end snapshot / restore =====================

    // ===================== Multi-project-type quote cart =====================
    // Lets a customer configure one project type, then switch to a totally
    // different one (or a different tab entirely) and keep building toward
    // one combined quote, instead of losing what they already priced out.
    window._mqQuoteCart = window._mqQuoteCart || [];

    // Captures whatever is currently configured on `prefix` into the running
    // cart, if it amounts to anything real — called right before that tab's
    // form gets reset, whether that's from switching project type within it
    // or switching away to a different tab. Returns true if it committed
    // something, so callers can tell whether the cart actually changed.
    window.mqCommitCurrentConfig = function(prefix) {
      const roomEl = (prefix === 'b' || prefix === 'c' || prefix === 'ct' || mqIsQt(prefix)) ? document.getElementById(`mq-${prefix}-room`) : null;
      const actualValue = roomEl ? roomEl.value : null;

      try {
        if (!window._mqCalcCabinet || !window._mqCalcCountertop) return false;

        // calcCabinet/calcCountertop and mqShouldShowRange all read the room
        // dropdown's CURRENT live value to decide which project type's price
        // adjustments (and range/no-range setting) apply — but by the time
        // this runs (called from inside the room dropdown's own onchange),
        // the dropdown has already switched to the NEW room. Without
        // correcting for this, whatever's being committed would silently get
        // priced using the NEW project type's percentages instead of the one
        // actually being left. Temporarily rewind the dropdown to its
        // previous value for the whole calculation, then restore it to the
        // actual new selection once done.
        const prevRoomId = (window._mqPrevRoomId || {})[prefix];
        const needsRewind = !!(roomEl && prevRoomId != null && prevRoomId !== actualValue);
        if (needsRewind) roomEl.value = prevRoomId;

        let result, label, showRange, linePrices, formSnapshot, roomId;
        try {
          if (prefix === 'b') {
            const cab = window._mqCalcCabinet('b');
            const ct = window._mqCalcCountertop('b');
            const low = (cab.low||0) + (ct.low||0), high = (cab.high||0) + (ct.high||0), total = (cab.total||0) + (ct.total||0);
            if (low <= 0 && high <= 0 && total <= 0) return false;
            result = { low, high, total, lines: [...cab.lines.filter(l=>!l.bold), ...ct.lines.filter(l=>!l.bold)] };
            label = cab.roomLabel || 'Cabinets + Countertops';
          } else if (prefix === 'ct') {
            const r = window._mqCalcCountertop('ct');
            if ((r.low||0) <= 0 && (r.high||0) <= 0 && (r.total||0) <= 0) return false;
            result = r;
            label = 'Countertops';
          } else if (mqIsQt(prefix)) {
            const r = window._mqCalcQt ? window._mqCalcQt(prefix) : null;
            if (!r || ((r.low||0) <= 0 && (r.high||0) <= 0 && (r.total||0) <= 0)) return false;
            result = r;
            label = r.cartLabel;
          } else {
            const r = window._mqCalcCabinet('c');
            if ((r.low||0) <= 0 && (r.high||0) <= 0 && (r.total||0) <= 0) return false;
            result = r;
            label = r.roomLabel || 'Cabinets';
          }
          showRange = mqShouldShowRange(prefix);
          linePrices = mqShouldShowLinePrices(prefix);
          roomId = roomEl ? roomEl.value : null;
          formSnapshot = mqSnapshotFormState(prefix);
        } finally {
          if (needsRewind) roomEl.value = actualValue;
        }

        window._mqQuoteCart.push({
          id: 'cart_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          label, prefix, roomId, formSnapshot,
          showRange, linePrices,
          low: result.low, high: result.high, total: result.total,
          lines: result.lines,
        });
        // The value just committed above is now a real cart entry — clear
        // the live preview immediately rather than waiting for the next
        // debounced recalc, or the breakdown would briefly double-count it
        // as both the new entry AND the stale still-showing preview.
        window._mqLivePreview = null;
        mqRenderQuoteCart();
        return true;
      } finally {
        // ALWAYS keep this in sync with the dropdown's actual current value,
        // regardless of whether a commit happened — this is what the NEXT
        // switch rewinds to, so it must reflect reality even on a switch
        // that had nothing to commit. A native <select> that already has
        // focus does NOT refire the 'focus' event on later selections, so
        // relying on that alone (the original approach) went stale after
        // the very first switch — every switch after that would silently
        // rewind to the wrong room, corrupting both the price (wrong
        // room's adjustment %) and the label on every entry from then on.
        if (roomEl) {
          window._mqPrevRoomId = window._mqPrevRoomId || {};
          window._mqPrevRoomId[prefix] = actualValue;
        }
      }
    }

    window.mqRemoveFromQuoteCart = function(cartId) {
      window._mqQuoteCart = (window._mqQuoteCart || []).filter(e => e.id !== cartId);
      mqRenderQuoteCart();
    };

    window.mqRenderQuoteCart = function() {
      const cart = window._mqQuoteCart || [];
      const preview = window._mqLivePreview || null;
      // Combined for display/total purposes only — the live preview is
      // never added to the real cart array itself, so a room that never
      // ends up with any value never gets committed just for being looked
      // at, and switching away from an empty tab correctly commits nothing.
      const allEntries = preview ? [...cart, preview] : cart;

      const buildRows = (textColor, mutedColor) => allEntries.map(entry => {
        const priceText = entry.showRange ? fmtRange(entry.low, entry.high) : (CUR() + Math.round(entry.total).toLocaleString('en-US'));
        const isPreview = !entry.id; // committed entries always have an id; the live preview never does
        const removeBtn = isPreview ? '' : `<button type="button" onclick="mqRemoveFromQuoteCart('${entry.id}')" title="Remove" style="background:none;border:none;color:${mutedColor};cursor:pointer;font-size:13px;padding:0 2px;line-height:1">✕</button>`;
        return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;font-size:13.5px;color:${textColor}${isPreview ? ';font-style:italic;opacity:0.85' : ''}">
          <span>${entry.label}</span>
          <span style="display:flex;align-items:center;gap:8px">
            <strong>${priceText}</strong>
            ${removeBtn}
          </span>
        </div>`;
      }).join('');

      const totalLow = allEntries.reduce((s,e) => s + (e.low||0), 0);
      const totalHigh = allEntries.reduce((s,e) => s + (e.high||0), 0);
      const totalExact = allEntries.reduce((s,e) => s + (e.total||0), 0);
      // If every entry (committed AND the live preview) is on a no-range
      // project type, show one clean combined number. If even one has a
      // range, fall back to a combined range — mixing a bare number with
      // ranged entries would be misleading either way, so a combined range
      // is the safer default once more than one project type is involved.
      const allNoRange = allEntries.length > 0 && allEntries.every(e => !e.showRange);
      const totalText = allNoRange ? (CUR() + Math.round(totalExact).toLocaleString('en-US')) : fmtRange(totalLow, totalHigh);

      // Focused layout: hand the per-project rows + combined total to its
      // side panel / phone price strip (no-op in Classic).
      if (window.mqFxRenderBreakdown) {
        window.mqFxRenderBreakdown(allEntries.map(e => ({
          id: e.id || '',
          label: e.label,
          price: e.showRange ? fmtRange(e.low, e.high) : (CUR() + Math.round(e.total).toLocaleString('en-US')),
          empty: !((e.high || 0) > 0 || (e.total || 0) > 0),
        })), totalText);
      }

      // The sticky bar is created lazily (only once a Calculate has ever
      // run), so these elements may not exist yet the first time this runs
      // — that's fine, mqShowStickyBar re-triggers this once they do.
      const stickyToggle = document.getElementById('mq-sticky-breakdown-toggle');
      const stickyBreakdown = document.getElementById('mq-sticky-breakdown');
      const stickyPrice = document.getElementById('mq-sticky-price');
      if (stickyToggle) stickyToggle.style.display = allEntries.length ? 'flex' : 'none';
      if (stickyBreakdown) {
        if (!allEntries.length) {
          stickyBreakdown.style.display = 'none';
          stickyBreakdown.innerHTML = '';
          // Nothing in the breakdown to show a total in, so the top-left
          // price is the only number on screen — keep it visible.
          if (stickyPrice) stickyPrice.style.display = 'inline-block';
        } else {
          // Jordan: "lets start with the breakdown hidden by default." This
          // used to unconditionally force stickyBreakdown open on every
          // single call — which fires on every recalculation, i.e. on
          // basically any input change — so a customer's manual collapse
          // click never actually stuck; it silently popped back open the
          // moment anything else changed. Now this only refreshes the
          // breakdown's CONTENT and reads whatever visibility it already
          // had — closed the first time entries ever appear (its starting
          // display:none, same as always), open only if the customer (or
          // mqToggleStickyBreakdown) explicitly opened it — rather than
          // forcing a particular state every render. ▴/▾ (not text) per
          // Jordan: a bigger, obvious chevron read better than the words
          // "Hide breakdown"/"Show breakdown" ever did.
          const isOpen = stickyBreakdown.style.display === 'block';
          if (stickyToggle) stickyToggle.textContent = isOpen ? '▴' : '▾';
          // The breakdown's own Total row (below) shows the same number as
          // the top-left price — once the breakdown is open that would be
          // a duplicate, so hide the top-left one and let the Total row do
          // the job as the one visible total. mqToggleStickyBreakdown keeps
          // this in sync if the customer manually collapses the panel.
          if (stickyPrice) stickyPrice.style.display = isOpen ? 'none' : 'inline-block';
          stickyBreakdown.innerHTML = buildRows('rgba(255,255,255,0.92)', 'rgba(255,255,255,0.5)')
            + `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 0 0;margin-top:6px;border-top:1px solid rgba(255,255,255,0.25);color:#fff"><span style="font-size:13.5px;font-weight:700">Total</span><span style="font-size:20px;font-weight:800">${totalText}</span></div>`
            + `<div style="display:flex;align-items:center;justify-content:space-between;padding-top:6px"><button type="button" onclick="mqScrollToTop()" style="background:none;border:none;font-size:11px;color:rgba(255,255,255,0.6);text-decoration:underline;cursor:pointer;font-family:inherit;padding:0">↑ Back to top</button><button type="button" onclick="mqResetEntireQuote()" style="background:none;border:none;font-size:11px;color:rgba(255,255,255,0.6);text-decoration:underline;cursor:pointer;font-family:inherit;padding:0">↺ Reset quote</button></div>`;
        }
        mqAdjustWidgetBottomPadding();
      }
    }

    // "Back to top" link on the sticky bar's breakdown, next to Reset quote.
    // Jumps to the active tab's project-type picker (Project basics, step
    // 1) when that tab has one — Cabinets and Both both do; Countertops
    // doesn't, so it falls back to the top of that tab's own content.
    // Reuses mqScrollWithOffset so a shop site's own sticky header doesn't
    // cover the landing spot.
    window.mqScrollToTop = function() {
      if (window._mqFxFull) { const fc = document.getElementById('midasquote-widget'); if (fc) fc.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      const prefix = window._mqActiveTabPrefix || 'b';
      const tabId = mqTabIdOfPrefix(prefix) || 'mq-tab-cabinets';
      const target = document.getElementById(`mq-${prefix}-room`) || document.getElementById(tabId) || document.getElementById('midasquote-widget');
      mqScrollWithOffset(target, 80);
    };

    // Clears the whole running quote and resets every tab's form back to
    // its starting state, so the customer can start completely over.
    // Clears every specialty item on one tab: quantities (every variant),
    // the selected card highlight, supply/install mode, install quantity,
    // and the chosen variant. Same steps mqOnProjectTypeChange already runs
    // on a project-type switch — Reset quote (and widget.js's "clear this
    // project") never did, so specialty items silently survived a reset
    // and came straight back into the next estimate (Oct 2026).
    function mqResetSpecItems(prefix) {
      if (!specQty[prefix]) return;
      Object.keys(specQty[prefix]).forEach(i => {
        mqSpecQtyResetAll(prefix, i);
        const qtyInput = document.getElementById(`mq-qty-${prefix}-${i}`);
        if (qtyInput) qtyInput.value = 0;
        document.getElementById(`mq-sp-${prefix}-${i}`)?.classList.remove('on');
        mqUpdateSpecVariantBadge(prefix, i);
        const modeSel = document.getElementById(`mq-spec-mode-${prefix}-${i}`);
        if (modeSel) modeSel.selectedIndex = 0;
        if (installQty[prefix]) installQty[prefix][i] = 0;
        const installQtyInput = document.getElementById(`mq-installqty-${prefix}-${i}`);
        if (installQtyInput) installQtyInput.value = 0;
        const installQtyRow = document.getElementById(`mq-spec-installqty-${prefix}-${i}`);
        if (installQtyRow) installQtyRow.style.display = 'none';
        if (specVariant[prefix] && specVariant[prefix][i] !== 0 && specs[i] && specs[i].variants && specs[i].variants.length) {
          window.mqPickSpecVariant(prefix, i, 0);
        }
      });
    }
    window.mqResetEntireQuote = function() {
      if ((window._mqQuoteCart||[]).length && !confirm('Clear your whole quote and start over?')) return;
      window._mqQuoteCart = [];
      window._mqLivePreview = null;
      mqRenderQuoteCart();
      mqResetCabinetForm('c');
      mqResetCabinetForm('b');
      mqResetCountertopStandalone('ct');
      ['c','b','ct'].forEach(mqResetSpecItems);
      (window._mqQuoteTypes || []).forEach(q => {
        mqResetQtForm(q.prefix);
        document.getElementById(`mq-${q.prefix}-result`)?.classList.remove('show');
      });
      // Hide every tab's already-calculated result panel too -- resetting
      // the form fields above doesn't do this on its own, so without this
      // a tab that had a result showing before "Reset quote" was clicked
      // just kept showing it (stale numbers, "Get full project quote"
      // button and all) instead of going back to looking like a fresh,
      // never-calculated tab.
      document.getElementById('mq-c-result')?.classList.remove('show');
      document.getElementById('mq-b-result')?.classList.remove('show');
      document.getElementById('mq-ct-result')?.classList.remove('show');
      const sticky = document.getElementById('mq-sticky-bar');
      if (sticky) sticky.classList.remove('show');
    };
    // Focused layout's "clear this project" (side panel): wipes just the
    // project currently being configured on `prefix` — its form, live
    // preview and results panel — and sends it back to step 1. Committed
    // cart entries (other project types already added) are untouched.
    window.mqResetCurrentProject = function(prefix) {
      if (prefix === 'ct') { mqResetCountertopStandalone(prefix); } else if (mqIsQt(prefix)) { mqResetQtForm(prefix); } else { mqResetCabinetForm(prefix); }
      mqResetSpecItems(prefix);
      window._mqLivePreview = null;
      _mqStepIndex[prefix] = 0;
      document.getElementById(`mq-${prefix}-result`)?.classList.remove('show');
      mqRenderQuoteCart();
    };
    // ===================== end quote cart =====================

    // Only an actual project type change restarts the guided flow at step 1
    // — mqRefreshSectionVisibility itself gets called from other places too
    // (like adding a tall cabinet card), which should refresh what's showing
    // without yanking someone back to the beginning of the flow.
    window.mqOnProjectTypeChange = function(prefix) {
      // mqCommitCurrentConfig already ran for this switch — it's the FIRST
      // thing in the room dropdown's onchange, specifically so it captures
      // the old room's full state (including specialty items) before
      // mqRefreshRoomVisibility gets a chance to zero out anything not
      // visible in the new room. Calling it again here would just find an
      // already-reset form with nothing left to commit.
      _mqStepIndex[prefix] = 0;

      // If the project type being switched TO already has a committed cart
      // entry, pull it back out and restore exactly what was configured
      // instead of resetting to blank — otherwise typing in a new number
      // here would just tack on as a second, duplicate entry rather than
      // actually editing the original one.
      const newRoomId = gv(`mq-${prefix}-room`);
      const existingIdx = (window._mqQuoteCart||[]).findIndex(e => e.prefix === prefix && e.roomId != null && e.roomId === newRoomId);
      const restoreSnapshot = existingIdx >= 0 ? window._mqQuoteCart[existingIdx].formSnapshot : null;
      if (existingIdx >= 0) {
        window._mqQuoteCart.splice(existingIdx, 1);
        mqRenderQuoteCart();
      }

      if (prefix === 'ct') { mqResetCountertopStandalone(prefix); } else if (mqIsQt(prefix)) { mqResetQtForm(prefix); } else { mqResetCabinetForm(prefix); }
      // Reset every specialty item on an actual project type change — not
      // just the ones that become hidden by the room switch. An item that
      // happens to stay visible across two different project types (e.g.
      // visible everywhere) shouldn't silently keep a quantity — or a
      // supply/install choice — left over from a completely different,
      // unrelated project.
      if (specQty[prefix]) {
        Object.keys(specQty[prefix]).forEach(i => {
          mqSpecQtyResetAll(prefix, i);
          const qtyInput = document.getElementById(`mq-qty-${prefix}-${i}`);
          if (qtyInput) qtyInput.value = 0;
          document.getElementById(`mq-sp-${prefix}-${i}`)?.classList.remove('on');
          mqUpdateSpecVariantBadge(prefix, i);
          const modeSel = document.getElementById(`mq-spec-mode-${prefix}-${i}`);
          if (modeSel) modeSel.selectedIndex = 0; // back to the "Choose one" placeholder
          if (installQty[prefix]) installQty[prefix][i] = 0;
          const installQtyInput = document.getElementById(`mq-installqty-${prefix}-${i}`);
          if (installQtyInput) installQtyInput.value = 0;
          const installQtyRow = document.getElementById(`mq-spec-installqty-${prefix}-${i}`);
          if (installQtyRow) installQtyRow.style.display = 'none';
          // A variant choice made under a completely different, unrelated
          // project type shouldn't silently carry over either — back to
          // the default (first) variant, same reasoning as qty/mode above.
          if (specVariant[prefix] && specVariant[prefix][i] !== 0 && specs[i] && specs[i].variants && specs[i].variants.length) {
            window.mqPickSpecVariant(prefix, i, 0);
          }
        });
      }
      mqRefreshSectionVisibility(prefix);
      // mqRefreshSectionVisibility is a no-op for 'ct' (it only handles 'c'/
      // 'b'), so it never reaches its own mqRenumberSteps/mqUpdateStepFocus
      // calls for the Countertops tab -- do that step here instead, so
      // changing project type actually reflects the step-1 reset above
      // (dimmed done/upcoming sections, current-step highlight, auto-open).
      if (prefix === 'ct') { mqRenumberSteps('ct'); window.mqUpdateStepFocus('ct'); }
      if (restoreSnapshot) mqRestoreFormState(prefix, restoreSnapshot);
      mqRefreshBallparkWording(prefix);
      if (window._mqStickyPrefix === prefix) mqUpdateLivePreview(prefix);
    };
    window.mqTogDwOption=(prefix)=>{
      const wrap = document.getElementById(`mq-${prefix}-cab-dw-wrap`);
      if (!wrap) return; // only exists on the Both tab
      const room = gv(`mq-${prefix}-room`);
      // Hidden whenever the island's own "Is there a dishwasher in the
      // island?" checkbox is active — that one already adds its 2ft to the
      // countertop span (see calcCountertop), so showing this wall-run
      // dishwasher checkbox too would let the same appliance get counted
      // twice if someone checked both.
      const islandDwWrap = document.getElementById(`mq-${prefix}-island-dw-wrap`);
      const islandDwActive = islandDwWrap && islandDwWrap.style.display !== 'none'
        && document.getElementById(`mq-${prefix}-island-dw`)?.checked === true;
      const showDw = (room==='kitchen' || room==='other') && !islandDwActive;
      wrap.style.display = showDw ? 'block' : 'none';
      if (!showDw) {
        const dwCheckbox = document.getElementById(`mq-${prefix}-cab-dw`);
        if (dwCheckbox && dwCheckbox.checked) {
          dwCheckbox.checked = false;
          mqRefreshBsFt(prefix);
        }
      }
    };

    window.mqTogTrimReturns=(prefix)=>{
      const crownKey=gv(`mq-${prefix}-trim-crown`);
      const valanceKey=gv(`mq-${prefix}-trim-valance`);
      const crownWrap=document.getElementById(`mq-${prefix}-trim-crown-returns-wrap`);
      const valanceWrap=document.getElementById(`mq-${prefix}-trim-valance-returns-wrap`);
      const showCrown=crownKey&&crownKey!=='none';
      const showValance=valanceKey&&valanceKey!=='none';
      if(crownWrap) crownWrap.style.display=showCrown?'block':'none';
      if(valanceWrap) valanceWrap.style.display=showValance?'block':'none';
      // No crown/valance picked = the "returns" count has nothing to attach to; clear it
      // so it doesn't reappear if a style is picked again later.
      if(!showCrown){ const cr=document.getElementById(`mq-${prefix}-trim-crown-returns`); if(cr && cr.value!=='0') cr.value=0; }
      if(!showValance){ const vr=document.getElementById(`mq-${prefix}-trim-valance-returns`); if(vr && vr.value!=='0') vr.value=0; }
    };
    window.mqTogTrimManualFt=(prefix)=>{
      const checked = document.getElementById(`mq-${prefix}-trim-manual-toggle`)?.checked;
      const wrap = document.getElementById(`mq-${prefix}-trim-manual-wrap`);
      if (wrap) wrap.style.display = checked ? 'flex' : 'none';
      // Back to automatic footage = as if the manual box was never used.
      if (!checked) { const mf = document.getElementById(`mq-${prefix}-trim-manual-ft`); if (mf) mf.value = 0; }
      // Keep the "Use my upper cabinet measurements" checkbox (shown before
      // the section unfolds) in sync — they're two views of the same choice.
      const useCabCb = document.getElementById(`mq-${prefix}-trim-use-cab`);
      if (useCabCb) useCabCb.checked = !checked;
    };

    // Checking "Use my upper cabinet measurements" (shown before the section
    // unfolds, same idea as the countertop's "Use my base cabinet
    // measurements") both switches to auto mode and unfolds the section —
    // unchecking it switches to manual mode without re-collapsing, since by
    // then the customer is likely mid-way through picking a style.
    window.mqTogTrimUseCab=(prefix)=>{
      const useCabCb = document.getElementById(`mq-${prefix}-trim-use-cab`);
      const manualCb = document.getElementById(`mq-${prefix}-trim-manual-toggle`);
      if (!useCabCb) return;
      if (manualCb) manualCb.checked = !useCabCb.checked;
      mqTogTrimManualFt(prefix);
      if (useCabCb.checked) {
        const body = document.getElementById(`mq-${prefix}-trim-body`);
        if (body && body.style.display === 'none') mqToggleCollapse(`${prefix}-trim`);
      }
    };

    // Highlights whichever crown/valance chip matches the current door
    // selection with the same green used in the suggestion note — a light
    // ring, not a hard border, so it layers cleanly whether or not that
    // chip also happens to be the one actually selected.
    function mqMarkSuggestedChip(selectId, matchKeys) {
      document.querySelectorAll(`[data-vpicker-for="${selectId}"]`).forEach(c => c.classList.remove('mq-suggested'));
      const keys = Array.isArray(matchKeys) ? matchKeys : (matchKeys ? [matchKeys] : []);
      keys.forEach(matchKey => {
        const chip = document.querySelector(`[data-vpicker-for="${selectId}"][data-value="${matchKey}"]`);
        if (chip) chip.classList.add('mq-suggested');
      });
    }

    window.mqApplyLinkedTrim=(prefix, doorKey)=>{
      const crownSelect=document.getElementById(`mq-${prefix}-trim-crown`);
      const valanceSelect=document.getElementById(`mq-${prefix}-trim-valance`);
      if(!crownSelect && !valanceSelect) return; // shop has no trim styles configured
      // Crown/valance visibility is now driven entirely by which doors
      // they're linked to (see mqRefreshAllPickerVisibility's door-linkage
      // check) — switching doors just needs to re-run that filter. If the
      // customer's current pick no longer applies to the new door, that
      // same function's existing auto-select-fallback picks a valid
      // replacement automatically, same as it already does for room changes.
      window.mqRefreshAllPickerVisibility(prefix);
      mqTogTrimReturns(prefix);

      // Small confirmation note above both fields — not a suggestion among
      // alternatives anymore (everything shown IS already matched to this
      // door), just a quick reassurance that what's showing was narrowed
      // down deliberately, not just however it happened to be listed.
      const note = document.getElementById(`mq-${prefix}-trim-auto-note`);
      if (note) {
        const doorItem = doorKey && doorKey !== 'none' ? (li.doorStyles||[])[parseInt(doorKey.replace('dyn_',''),10)] : null;
        const doorName = doorItem ? doorItem['Name'] : '';
        const crownWrap = document.getElementById(`mq-${prefix}-crown-field-wrap`);
        const valanceWrap = document.getElementById(`mq-${prefix}-valance-field-wrap`);
        const crownShowing = crownWrap && crownWrap.style.display !== 'none';
        const valanceShowing = valanceWrap && valanceWrap.style.display !== 'none';
        if (doorName && (crownShowing || valanceShowing)) {
          const parts = [];
          if (crownShowing) parts.push('crown');
          if (valanceShowing) parts.push('valance');
          const partsText = parts.join(' & ');
          note.textContent = `✅ ${partsText.charAt(0).toUpperCase()+partsText.slice(1)} options below are matched to your ${doorName} door style`;
          note.style.display = 'block';
        } else {
          note.style.display = 'none';
        }
      }
    };

// ===================== Drawer count estimate =====================
    // Jordan's idea (2026-10-10): the pricing wizard prices ONE reference job
    // — a 30" + an 18" base (4 lin ft, 2 cabinets):
    //   "some drawers"   quote = 1 drawer per cabinet  = 2 drawers / 4 ft
    //   full-bank quote        = 3 drawers per cabinet = 6 drawers / 4 ft
    //   "mostly drawers" rate  = average of the two    = 4 drawers / 4 ft
    // so each tier's PRICE implies a drawers-per-foot density (0.5 and 1.0) — the DISPLAYED estimate now uses lower, real-kitchen densities (see MQ_DRAWERS_PER_FT_*),
    // and the rates we already store imply a price per drawer:
    //   some:   rate*4 ft / 2 drawers = 2 x someRate  per drawer
    //   mostly: rate*4 ft / 4 drawers = mostlyRate    per drawer
    // The widget shows "about N drawers" (N = base ft [+ island front row] x
    // density) and lets the customer change it. UNTOUCHED = price exactly as
    // before. Once they change it, the difference from the estimate x the
    // per-drawer price is added/removed (calcCabinet, drawerAdjCost). No new
    // Airtable fields: everything comes from the existing Rate values.
    // A shop whose rates don't fit that pattern (hand-typed, mostly <= some)
    // simply doesn't get the count box — it prices as it always did.
    // Starting-estimate densities (Jordan 2026-10-10: the raw 0.5 / 1.0 ran
    // high). The wizard's reference job has drawers in EVERY cabinet, but a real
    // run also has sink + corner cabinets (and often a range/appliance cabinet)
    // with no drawers, so the displayed estimate uses 0.4 (some) and 0.75
    // (mostly) per lin ft. These ONLY set the starting number: the price per
    // drawer (below, in mqDrawerCountModel) still comes from the reference job
    // (2 / 4 drawers per 4 ft), and an untouched count never changes the price.
    const MQ_DRAWERS_PER_FT_SOME = 0.4;
    const MQ_DRAWERS_PER_FT_MOSTLY = 0.75;
    function mqDrawerFtNow(prefix) {
      const cabSecEl = document.getElementById(`mq-${prefix}-cabinet-measurements-sec`);
      const cabSectionActive = !cabSecEl || cabSecEl.style.display !== 'none';
      const bFt = cabSectionActive ? gn(`mq-${prefix}-bft`,0) : 0;
      const islandFieldsEl = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      const islandSectionActive = cabSectionActive && islandFieldsEl && islandFieldsEl.style.display !== 'none';
      const islandFt = islandSectionActive ? gn(`mq-${prefix}-islandft`,0) : 0;
      return { bFt, islandFt };
    }
    function mqDrawerCountModel(prefix, bFt, islandFt) {
      const tier = gv(`mq-${prefix}-drawer-tier`) || 'none';
      if (tier !== 'some' && tier !== 'mostly') return { valid:false };
      const cfgName = drawerConfigNames[parseInt(gv(`mq-${prefix}-drawer-config`) || '0')] || '';
      const rates = (P().drawer || {})[cfgName] || {};
      const some = rates.some || 0, mostly = rates.mostly || 0;
      const own = tier === 'some' ? some : mostly;
      if (!(own > 0)) return { valid:false };
      if (some > 0 && mostly > 0 && mostly <= some) return { valid:false };
      const ft = (bFt || 0) + (islandFt || 0);
      const est = ft > 0 ? Math.max(1, Math.round(ft * (tier === 'some' ? MQ_DRAWERS_PER_FT_SOME : MQ_DRAWERS_PER_FT_MOSTLY))) : 0;
      return { valid:true, tier, ft, est, per: tier === 'some' ? 2 * some : mostly };
    }
    window.mqRefreshDrawerCount = (prefix) => {
      const wrap = document.getElementById(`mq-${prefix}-drawer-count-wrap`);
      if (!wrap) return;
      const countEl = document.getElementById(`mq-${prefix}-drawer-count`);
      const manualEl = document.getElementById(`mq-${prefix}-drawer-manual`);
      const hintEl = document.getElementById(`mq-${prefix}-drawer-count-hint`);
      const resetEl = document.getElementById(`mq-${prefix}-drawer-count-reset`);
      const { bFt, islandFt } = mqDrawerFtNow(prefix);
      const m = mqDrawerCountModel(prefix, bFt, islandFt);
      if (!m.valid) {
        // No tier / no usable rates: nothing to adjust — forget any manual count.
        wrap.style.display = 'none';
        if (manualEl) manualEl.value = '0';
        return;
      }
      if (!(m.ft > 0)) { wrap.style.display = 'none'; return; } // no footage yet — keep any manual count
      wrap.style.display = 'block';
      const manual = manualEl && manualEl.value === '1';
      if (!manual && countEl) countEl.value = String(m.est);
      if (hintEl) hintEl.textContent = `Based on about ${Math.round(m.ft * 10) / 10} lin ft of base cabinets${islandFt > 0 ? ' (including your island)' : ''}, we estimate about ${m.est} drawers. If you know the exact number, change it here and the price will follow.`;
      if (resetEl) resetEl.style.display = (manual && parseInt(countEl && countEl.value, 10) !== m.est) ? 'inline' : 'none';
    };
    window.mqDrawerCountSyncAll = () => {
      document.querySelectorAll('[id$="-drawer-count-wrap"]').forEach(w => {
        const p = w.id.slice(3, -'-drawer-count-wrap'.length);
        if (p) window.mqRefreshDrawerCount(p);
      });
    };
    window.mqDrawerCountTyped = (prefix) => {
      const countEl = document.getElementById(`mq-${prefix}-drawer-count`);
      const manualEl = document.getElementById(`mq-${prefix}-drawer-manual`);
      if (countEl) { const clean = countEl.value.replace(/[^0-9]/g, '').slice(0, 3); if (clean !== countEl.value) countEl.value = clean; }
      if (manualEl) manualEl.value = '1';
      window.mqRefreshDrawerCount(prefix);
    };
    window.mqDrawerCountBlur = (prefix) => {
      const countEl = document.getElementById(`mq-${prefix}-drawer-count`);
      if (countEl && countEl.value.trim() === '') {
        const manualEl = document.getElementById(`mq-${prefix}-drawer-manual`);
        if (manualEl) manualEl.value = '0';
        window.mqRefreshDrawerCount(prefix);
        countEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };
    window.mqAdjDrawerCount = (prefix, delta) => {
      const countEl = document.getElementById(`mq-${prefix}-drawer-count`);
      if (!countEl) return;
      const cur = parseInt(countEl.value, 10);
      const next = Math.max(1, Math.min(200, (isNaN(cur) ? 1 : cur) + delta));
      countEl.value = String(next);
      countEl.dispatchEvent(new Event('input', { bubbles: true })); // -> mqDrawerCountTyped + live recalc
    };
    window.mqResetDrawerCount = (prefix) => {
      const manualEl = document.getElementById(`mq-${prefix}-drawer-manual`);
      if (manualEl) manualEl.value = '0';
      window.mqRefreshDrawerCount(prefix);
      if (manualEl) manualEl.dispatchEvent(new Event('change', { bubbles: true })); // -> live recalc
    };
    // =================== end drawer count estimate ===================

    window.mqTogDrawerConfig=(prefix)=>{
      const tier=gv(`mq-${prefix}-drawer-tier`);
      const wrap=document.getElementById(`mq-${prefix}-drawer-config-wrap`);
      const opening = tier!=='none';
      if(wrap) wrap.style.display=opening?'block':'none';
      // The "Drawer type" picker row was already built into the page (this
      // wrap just starts display:none until "Some"/"Mostly drawers" is
      // picked), so its scrollWidth/clientWidth both read as 0 while
      // hidden — same underlying issue mqToggleCollapse already works
      // around for whole sections. Without this, the row's left/right
      // scroll arrows never appear even when there's genuinely more than
      // one screen's worth of drawer types (Jordan: "I don't see them and
      // can't access the drawer to the far right"), since the one-time
      // overflow check at initial page load ran before this wrap was ever
      // visible.
      if (opening && window.mqUpdateAllPickerArrows) window.mqUpdateAllPickerArrows();
      // A different tier means a different starting estimate (and per-drawer
      // price), so any count the customer typed no longer applies.
      const drawerManualEl = document.getElementById(`mq-${prefix}-drawer-manual`);
      if (drawerManualEl) drawerManualEl.value = '0';
      window.mqRefreshDrawerCount(prefix);
    };

    window.mqToggleSpec=(prefix,i)=>{if(mqSpecQtyGet(prefix,i)===0){if(!mqSpecModeChosen(prefix,i))return;mqAdjQty(prefix,i,1);}else mqAdjQty(prefix,i,-mqSpecQtyGet(prefix,i));};
    window.mqAdjQty=(prefix,i,d)=>{
      if (d > 0 && !mqSpecModeChosen(prefix,i)) return;
      const allowDecimal = specs[i] && (specs[i].perFt || specs[i].perSqFt || specs[i].customUnit);
      const dp = specs[i] && specs[i].customUnit ? 100 : 10; // Per custom: 2 decimals (2.25 hours); lin/sq ft: 1
      let next = Math.max(0, mqSpecQtyGet(prefix,i) + d);
      if (allowDecimal) next = Math.round(next * dp) / dp;
      mqSpecQtySet(prefix,i,next);
      const el=document.getElementById(`mq-qty-${prefix}-${i}`);
      if(el) { el.value=next; el.dispatchEvent(new Event('input', { bubbles: true })); }
      document.getElementById(`mq-sp-${prefix}-${i}`)?.classList.toggle('on',mqSpecQtyTotal(prefix,i)>0);
      mqUpdateSpecVariantBadge(prefix,i);
    };
    window.mqSetQty=(prefix,i,val)=>{
      const allowDecimal = specs[i] && (specs[i].perFt || specs[i].perSqFt || specs[i].customUnit);
      const dp = specs[i] && specs[i].customUnit ? 100 : 10;
      const n = allowDecimal
        ? Math.max(0, Math.round((parseFloat(val)||0) * dp) / dp) // decimals — lin/sq ft (1 place) or Per custom (2 places)
        : Math.max(0, parseInt(val,10)||0); // whole numbers — plain quantity items
      if (n > 0 && !mqSpecModeChosen(prefix,i)) {
        const el=document.getElementById(`mq-qty-${prefix}-${i}`);
        if(el) el.value = 0;
        return;
      }
      mqSpecQtySet(prefix,i,n);
      document.getElementById(`mq-sp-${prefix}-${i}`)?.classList.toggle('on',mqSpecQtyTotal(prefix,i)>0);
      mqUpdateSpecVariantBadge(prefix,i);
    };

    // Handles a click on one variant chip (e.g. picking "Oak" under a
    // "Crown Molding" item). Mutates the same `s` object specs[i] already
    // points at — its price/photoUrl/badge/featured now reflect the chosen
    // variant — so calcCabinet's pricing loop and the quantity controls
    // below need no awareness that variants exist at all; they just keep
    // reading s.price like they always have. Only the visual thumb/badge
    // block and the picker's own selected-chip highlight need a DOM update.
    // Each variant now also remembers its own quantity (Jordan, 2026-09-12)
    // — switching chips swaps which variant's own number is shown/edited in
    // the one qty box below, instead of a single quantity shared by every
    // variant of this item.
    window.mqPickSpecVariant = function(prefix, i, vi) {
      const s = specs[i];
      const v = s && s.variants && s.variants[vi];
      if (!v) return;
      specVariant[prefix][i] = vi;
      s.price = v.price || 0;
      s.minPrice = v.min || 0;
      s.photoUrl = v.photoUrl || '';
      s.featured = !!v.featured;
      s.badge = v.badge || '';
      s.variantLabel = v.label || '';
      const visual = document.getElementById(`mq-spec-visual-${prefix}-${i}`);
      if (visual) visual.innerHTML = mqSpecVisualHTML(s, visual.dataset.groupKey || '', `mq-sp-${prefix}-${i}`);
      const row = document.getElementById(`mq-spec-variants-${prefix}-${i}`);
      if (row) {
        row.querySelectorAll('.mq-vpicker-variant-chip').forEach((chip, idx) => {
          chip.classList.toggle('selected', idx === vi);
        });
      }
      const qtyEl = document.getElementById(`mq-qty-${prefix}-${i}`);
      if (qtyEl) { qtyEl.value = mqSpecQtyGet(prefix, i); qtyEl.dispatchEvent(new Event('input', { bubbles: true })); }
    };

    // Shows/hides the extra install-quantity row (only rendered at all when
    // install's pricing method differs from supply's — see installDiffers
    // above) based on whether "Supplied & Installed" is the actual chosen
    // mode. Wired to the mode <select>'s onchange.
    window.mqSpecModeChanged = function(prefix, i) {
      const row = document.getElementById(`mq-spec-installqty-${prefix}-${i}`);
      if (!row) return; // this item's install method matches supply's — nothing extra to ask
      const sel = document.getElementById(`mq-spec-mode-${prefix}-${i}`);
      row.style.display = (sel && sel.value === 'install') ? 'block' : 'none';
    };
    window.mqAdjInstallQty=(prefix,i,d)=>{
      const allowDecimal = specs[i] && (specs[i].installPerFt || specs[i].installPerSqFt || specs[i].installCustomUnit);
      const dp = specs[i] && specs[i].installCustomUnit ? 100 : 10;
      let next = Math.max(0, (installQty[prefix][i]||0) + d);
      if (allowDecimal) next = Math.round(next * dp) / dp;
      installQty[prefix][i]=next;
      const el=document.getElementById(`mq-installqty-${prefix}-${i}`);
      if(el) { el.value=installQty[prefix][i]; el.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    window.mqSetInstallQty=(prefix,i,val)=>{
      const allowDecimal = specs[i] && (specs[i].installPerFt || specs[i].installPerSqFt || specs[i].installCustomUnit);
      const dp = specs[i] && specs[i].installCustomUnit ? 100 : 10;
      const n = allowDecimal
        ? Math.max(0, Math.round((parseFloat(val)||0) * dp) / dp)
        : Math.max(0, parseInt(val,10)||0);
      installQty[prefix][i]=n;
    };

    function renumberTallCabs(prefix){
      const container=document.getElementById(`mq-${prefix}-tallcabs`);
      if(!container) return;
      container.querySelectorAll('.mq-surface-num').forEach((el,i)=>{ el.textContent=i+1; });
    }
    // Dec 4 2026 (Jordan's video): tall cabinets used to be "cards" that each
    // held ONE type + ONE quantity — tapping a different type in the same card
    // just swapped it and carried the quantity over, so it felt like you could
    // only ever have one. Now every tall cabinet type is its own tile with its
    // own − / + quantity and width, so a customer can have Pantry ×1 AND Oven
    // tower ×2. Each tile keeps the old ids (mq-tc-card-/type-/width-/qty-<id>)
    // so pricing, saved quotes and Pro's reopen all work the same.
    const mqTcId = (prefix, key) => `tc${prefix}_${key}`;
    function renumberTallCabs(prefix){}
    function addTallCabInternal(prefix){
      const container=document.getElementById(`mq-${prefix}-tallcabs`);
      if(!container) return;
      if (container.querySelector('.mq-tct')) { mqTcTilesVis(prefix); return; }
      tallCabs[prefix] = tallCabs[prefix] || {};
      const items = tallCabItems().filter(it => it.value !== 'none');
      container.innerHTML = items.map(it => {
        const id = mqTcId(prefix, it.value);
        tallCabs[prefix][id] = 0;
        const roomsAttr = JSON.stringify(it.visibleRooms||[]).replace(/"/g,'&quot;');
        const safePhoto = (it.photoUrl||'').replace(/'/g,"\\'");
        const safeLabel = (it.label||'').replace(/'/g,"\\'");
        const thumb = it.photoUrl
          ? `<img class="mq-vpicker-thumb" src="${it.photoUrl}" alt="${it.label}" onclick="event.stopPropagation();mqPhotoLightbox('${safePhoto}','${safeLabel}')" onerror="this.outerHTML='<div class=\\'mq-vpicker-thumb-placeholder\\'>🏛️</div>'"/>`
          : `<div class="mq-vpicker-thumb-placeholder">🏛️</div>`;
        const badgeHtml = it.badge ? `<span class="mq-vpicker-badge mq-vpicker-badge-${it.badge.length}">${it.badge}</span>` : '';
        const featuredBadgeHtml = it.featured ? `<span class="mq-vpicker-featured-badge" style="background:${window._mqBadgeColor||'#f59e0b'}">🏆 ${(window._mqBadgeLabel||'Best seller').replace(/</g,'&lt;')}</span>` : '';
        return `<div class="mq-tct" id="mq-tc-card-${id}" data-rooms="${roomsAttr}" onclick="mqTcTileTap('${prefix}','${id}',event)">
          <select id="mq-tc-type-${id}" style="display:none"><option value="${it.value}" selected>${it.label}</option></select>
          <div style="position:relative">${thumb}${badgeHtml}${featuredBadgeHtml}</div>
          <span class="mq-vpicker-label">${it.label}</span>
          <div class="mq-qty-ctrl mq-tct-qty" onclick="event.stopPropagation()">
            <button class="mq-qty-btn" type="button" aria-label="Less" onclick="mqAdjTallCabQty('${prefix}','${id}',-1)">−</button>
            <span class="mq-qty-val" id="mq-tc-qty-${id}">0</span>
            <button class="mq-qty-btn" type="button" aria-label="More" onclick="mqAdjTallCabQty('${prefix}','${id}',1)">+</button>
          </div>
          <div class="mq-tct-w" id="mq-tc-wrow-${id}" onclick="event.stopPropagation()">
            <label>Width (inches)</label>
            <div style="display:flex;align-items:center;justify-content:center">
              <input type="number" id="mq-tc-width-${id}" value="24" min="12" max="48" onblur="mqValidateTallCabWidth('${id}')"/>
              ${calcBtn(`mq-tc-width-${id}`, 'inches', it.label + ' width')}
            </div>
            <div id="mq-tc-width-note-${id}" style="display:none;font-size:11px;font-weight:600;color:#dc2626;margin-top:3px">Must be 12" or wider.</div>
          </div>
        </div>`;
      }).join('');
      mqTcTilesVis(prefix);
      mqRefreshSectionVisibility(prefix);
    }
    // Only the tiles for the chosen project type show; a hidden one drops to 0.
    function mqTcTilesVis(prefix){
      const container=document.getElementById(`mq-${prefix}-tallcabs`);
      if(!container) return;
      const roomId = gv(`mq-${prefix}-room`);
      container.querySelectorAll('.mq-tct').forEach(t => {
        let rooms = []; try { rooms = JSON.parse(t.dataset.rooms || '[]'); } catch(e) {}
        const show = !rooms.length || !roomId || rooms.includes(roomId);
        t.style.display = show ? '' : 'none';
        if (!show) { const id = t.id.replace('mq-tc-card-',''); if (tallCabs[prefix] && tallCabs[prefix][id]) { tallCabs[prefix][id] = 0; mqTcPaint(prefix, id); } }
      });
    }
    window.mqTcTilesVis = mqTcTilesVis;
    function mqTcPaint(prefix,id){
      const q = (tallCabs[prefix]||{})[id] || 0;
      const el=document.getElementById(`mq-tc-qty-${id}`);
      if(el) el.textContent=q;
      const card=document.getElementById(`mq-tc-card-${id}`);
      if(card) card.classList.toggle('on', q > 0);
    }
    window.mqTcTileTap=(prefix,id,ev)=>{
      if (!(tallCabs[prefix]||{})[id]) window.mqAdjTallCabQty(prefix,id,1);
    };
    window.mqAddTallCab=(prefix)=>addTallCabInternal(prefix);
    // Reverts to 12" and shows a brief note if someone types anything
    // narrower — the min attribute alone doesn't stop manual typing.
    window.mqValidateTallCabWidth = function(id) {
      const input = document.getElementById(`mq-tc-width-${id}`);
      const note = document.getElementById(`mq-tc-width-note-${id}`);
      if (!input) return;
      const val = parseFloat(input.value);
      if (isNaN(val) || val < 12) {
        input.value = 12;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (note) {
          note.style.display = 'block';
          clearTimeout(note._mqHideTimer);
          note._mqHideTimer = setTimeout(() => { note.style.display = 'none'; }, 4000);
        }
      }
    };
    window.mqRemoveTallCab=(prefix,id)=>{
      if (tallCabs[prefix]) tallCabs[prefix][id]=0;
      mqTcPaint(prefix,id);
      mqScheduleLiveRecalc();
    };
    window.mqAdjTallCabQty=(prefix,id,d)=>{
      tallCabs[prefix] = tallCabs[prefix] || {};
      tallCabs[prefix][id]=Math.max(0,(tallCabs[prefix][id]||0)+d);
      mqTcPaint(prefix,id);
      mqScheduleLiveRecalc();
    };
    window.mqTogTallCabNone=()=>{};

    window.mqShowLead=cb=>{
      // Live-price quote: no contact form — they already watched the price;
      // the results screen offers to email the detailed quote instead.
      if (window.mqPriceLive && window.mqPriceLive(window._mqActiveTabPrefix)) { cb({ name: '', email: '', phone: '', _isSkip: true }); return; }
      // Adding another quote to an estimate they already gave their details
      // for: don't ask again — the updated lead goes out with the same details.
      if ((window._mqQuoteCart||[]).length && window._mqSessionLead) { cb(Object.assign({}, window._mqSessionLead)); return; }
      pendingCb=cb;
      // Prefill from previously saved info so repeat visitors don't re-type
      try{
        const saved=JSON.parse(localStorage.getItem('mq_lead_info')||'null');
        if(saved){
          const nameEl=document.getElementById('mq-lead-name');
          const emailEl=document.getElementById('mq-lead-email');
          const phoneEl=document.getElementById('mq-lead-phone');
          if(nameEl&&!nameEl.value) nameEl.value=saved.name||'';
          if(emailEl&&!emailEl.value) emailEl.value=saved.email||'';
          if(phoneEl&&!phoneEl.value) phoneEl.value=saved.phone||'';
        }
      }catch(e){}
      const overlay=document.getElementById('mq-lead-overlay');
      overlay.classList.add('show');
      // No scrolling needed — this is now a body-level position:fixed
      // overlay, so it already appears centered in whatever the current
      // viewport is, wherever the customer happens to be scrolled to.
    };
    window.mqSkipLead=()=>{
      document.getElementById('mq-lead-overlay').classList.remove('show');
      // Treat skip the same as submit — save whatever's in the fields (even if
      // blank) so the shop owner sees all quote attempts, not just the ones
      // where the customer filled in their info. Tagged so saveLead knows to
      // skip sending emails for this one.
      const lead={name:gv('mq-lead-name'),email:gv('mq-lead-email'),phone:gv('mq-lead-phone'),_isSkip:true};
      if(pendingCb){pendingCb(lead);pendingCb=null;}
    };
    window.mqSubmitLead=async()=>{
      const lead={name:gv('mq-lead-name'),email:gv('mq-lead-email'),phone:gv('mq-lead-phone')};
      // Remember for next time so they don't have to re-type
      try{localStorage.setItem('mq_lead_info',JSON.stringify(lead));}catch(e){}
      window._mqSessionLead=Object.assign({},lead);
      document.getElementById('mq-lead-overlay').classList.remove('show');
      if(pendingCb){pendingCb(lead);pendingCb=null;}
    };
    window.mqShowConsultModal=()=>{
      const shop=window._mqShopData||{};
      const consultUrl=(shop['Consultation link']||'').trim();
      const consultEmail=(shop['Consultation email']||'').trim();
      if(consultUrl){
        window.open(consultUrl,'_blank');
        return;
      }
      if(consultEmail){
        window._mqConsultEmail = consultEmail;
        const display = document.getElementById('mq-consult-email-display');
        if (display) display.textContent = consultEmail;
        const copyBtn = document.getElementById('mq-consult-email-copy-btn');
        if (copyBtn) copyBtn.textContent = 'Copy';
        document.getElementById('mq-consult-email-overlay')?.classList.add('show');
        return;
      }
      window.mqShowLead(()=>{});
    };

    // ── Book a time (Dec 18, Jordan) ──────────────────────────────────
    // When the shop turns on Online booking, "Book a consultation" opens
    // a picker of the shop's open times instead of their link/email.
    window.mqBookOn = () => !!(window._mqBookCfg && window._mqBookCfg.on);
    window.mqBookBtnLabel = () => !window.mqBookOn() ? 'Book a consultation' : (window._mqBookCfg.types || []).length > 1 ? 'Book a time' : 'Book a ' + String(((window._mqBookCfg.types || [])[0]) || window._mqBookCfg.type || 'consultation').toLowerCase();
    window.mqBookOrConsult = () => { if (window.mqBookOn()) window.mqBookOpen(); else window.mqShowConsultModal(); };
    // Dec 19 (Jordan): the shop's saved setting can lag behind (or be turned off
    // while the page is open). Ask the booking server once; if booking is off,
    // every Book button goes back to "Book a consultation" and 📅 Book now hides.
    window.mqBookVerify = async () => {
      if (!window.mqBookOn()) return;
      try {
        const r = await fetch(`${CONFIG.PROXY_WORKER}/book-slots?shop=${encodeURIComponent(shopToken)}`, { cache: 'no-store' });
        const j = await r.json();
        if (j && j.on === false) { window._mqBookCfg = null; window.mqBookUiOff(); return; }
        if (j && j.on) { window._mqBkPre = { at: Date.now(), j }; if (Array.isArray(j.types) && j.types.length) window._mqBookCfg.types = j.types; }
      } catch (e) {}
    };
    window.mqBookUiOff = () => {
      const pill = document.getElementById('mq-sticky-book-link'); if (pill) pill.remove();
      document.querySelectorAll('[onclick="mqBookOrConsult()"]').forEach(b => {
        if (b.id === 'mq-sticky-book-link') return;
        if (b.classList.contains('mq-fx-cta-btn')) { const arr = b.querySelector('.mq-fx-cta-arr'); b.textContent = '📅 Book a consultation '; if (arr) b.appendChild(arr); }
        else if (b.classList.contains('mq-pri')) b.textContent = 'Book a consultation ↗';
      });
    };
    const mqBkEsc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let _mqBk = null;
    function mqBkShell(inner) {
      let ov = document.getElementById('mq-book-ov');
      if (!ov) {
        ov = document.createElement('div'); ov.id = 'mq-book-ov';
        ov.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:rgba(17,24,39,.55);display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box;font-family:inherit';
        ov.addEventListener('click', e => { if (e.target === ov) window.mqBookClose(); });
        try { ov.style.fontFamily = getComputedStyle(document.getElementById('midasquote-widget') || document.body).fontFamily; } catch (e) {}
        document.body.appendChild(ov);
        document.addEventListener('keydown', mqBkKey, true);
      }
      ov.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Book a time" style="background:#fff;color:#111;border-radius:16px;width:min(460px,100%);max-height:calc(100vh - 28px);overflow:auto;box-sizing:border-box;padding:18px 18px 16px;box-shadow:0 24px 60px rgba(0,0,0,.3)">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px"><div style="font-size:18px;font-weight:800">📅 ${mqBkEsc(window.mqBookBtnLabel())}</div><button type="button" onclick="mqBookClose()" aria-label="Close" style="border:0;background:none;font-size:26px;line-height:1;color:#6b7280;cursor:pointer;padding:0 4px">×</button></div>
        ${inner}</div>`;
      return ov;
    }
    function mqBkKey(e) { if (e.key === 'Escape') window.mqBookClose(); }
    window.mqBookClose = () => { const ov = document.getElementById('mq-book-ov'); if (ov) ov.remove(); document.removeEventListener('keydown', mqBkKey, true); };
    const mqBkAccent = () => window._mqFocalColor || '#111';
    window.mqBookOpen = async () => {
      _mqBk = { day: 0, slot: null, days: [] };
      mqBkShell(`<div style="padding:30px 0;text-align:center;color:#6b7280;font-size:14px">Finding open times…</div>`);
      try {
        const pre = window._mqBkPre && Date.now() - window._mqBkPre.at < 60000 ? window._mqBkPre.j : null; window._mqBkPre = null;
        const j = pre || await (await fetch(`${CONFIG.PROXY_WORKER}/book-slots?shop=${encodeURIComponent(shopToken)}`, { cache: 'no-store' })).json();
        if (!j.on) { window._mqBookCfg = null; window.mqBookUiOff(); window.mqBookClose(); window.mqShowConsultModal(); return; }
        _mqBk.days = j.days || []; _mqBk.type = j.type; _mqBk.types = Array.isArray(j.types) && j.types.length ? j.types : [j.type]; if (!_mqBk.types.includes(_mqBk.pick)) _mqBk.pick = _mqBk.types[0];
        mqBkDays();
      } catch (e) {
        mqBkShell(`<div style="font-size:14px;color:#b91c1c;padding:12px 0">Couldn’t load open times. Check your connection and try again.</div><button type="button" onclick="mqBookOpen()" style="margin-top:6px;border:1px solid #d1d5db;background:#fff;border-radius:10px;padding:10px 14px;font-weight:700;cursor:pointer;font-family:inherit">Try again</button>`);
      }
    };
    function mqBkDays(msg) {
      const d = _mqBk.days, a = mqBkAccent();
      if (!d.length) {
        mqBkShell(`<div style="font-size:14px;color:#374151;line-height:1.55;padding:6px 0 14px">There are no open times right now. You can still reach us and we’ll find a time with you.</div>
          <button type="button" onclick="mqBookClose();mqShowConsultModal()" style="width:100%;border:0;background:${a};color:#fff;border-radius:10px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;font-family:inherit">Contact us instead</button>`);
        return;
      }
      const day = d[_mqBk.day] || d[0];
      mqBkShell(`${msg ? `<div style="background:#fef3c7;border:1px solid #fde68a;color:#92400e;border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:10px">${mqBkEsc(msg)}</div>` : ''}
        ${(_mqBk.types || []).length > 1 ? `<div style="font-size:13px;font-weight:700;color:#374151;margin-bottom:6px">What would you like to book?</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">${_mqBk.types.map((t, i) => { const on = t === _mqBk.pick; return `<button type="button" onclick="mqBookType(${i})" style="border:1.5px solid ${on ? a : '#d1d5db'};background:${on ? a : '#fff'};color:${on ? '#fff' : '#111'};border-radius:999px;padding:8px 14px;font-weight:700;font-size:14px;cursor:pointer;font-family:inherit">${mqBkEsc(t)}</button>`; }).join('')}</div>` : ''}
        <div style="font-size:13px;font-weight:700;color:#374151;margin-bottom:6px">1. Pick a day</div>
        <div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;-webkit-overflow-scrolling:touch">${d.map((x, i) => { const on = i === _mqBk.day; const [wd, md] = x.label.split(', '); return `<button type="button" onclick="mqBookDay(${i})" style="flex:0 0 auto;min-width:70px;border:2px solid ${on ? a : '#e5e7eb'};background:${on ? a : '#fff'};color:${on ? '#fff' : '#111'};border-radius:12px;padding:8px 10px;cursor:pointer;font-family:inherit;text-align:center"><div style="font-size:12px;font-weight:700;opacity:.85">${mqBkEsc(wd)}</div><div style="font-size:14px;font-weight:800">${mqBkEsc(md || '')}</div></button>`; }).join('')}</div>
        <div style="font-size:13px;font-weight:700;color:#374151;margin:12px 0 6px">2. Pick a time on ${mqBkEsc(day.long)}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px">${day.slots.map((s, i) => `<button type="button" onclick="mqBookSlot(${i})" style="border:1.5px solid #d1d5db;background:#fff;color:#111;border-radius:10px;padding:11px 6px;font-size:14.5px;font-weight:700;cursor:pointer;font-family:inherit">${mqBkEsc(s.label)}</button>`).join('')}</div>
        <div style="font-size:12px;color:#6b7280;margin-top:12px">Times are in the shop’s local time.</div>`);
    }
    window.mqBookDay = i => { _mqBk.day = i; mqBkDays(); };
    window.mqBookType = i => { _mqBk.pick = (_mqBk.types || [])[i] || _mqBk.pick; mqBkDays(); };
    window.mqBookSlot = i => {
      const day = _mqBk.days[_mqBk.day]; _mqBk.slot = day.slots[i];
      let saved = {}; try { saved = Object.assign({}, JSON.parse(localStorage.getItem('mq_lead_info') || '{}'), window._mqSessionLead || {}); } catch (e) { saved = window._mqSessionLead || {}; }
      if (_mqBk.form) saved = Object.assign({}, saved, _mqBk.form); // typed before "that time was just taken"
      const inp = (id, label, type, val, ph, req) => `<label style="display:block;font-size:13px;font-weight:700;color:#374151;margin:10px 0 4px">${label}${req ? '' : ' <span style="font-weight:400;color:#9ca3af">(optional)</span>'}</label><input id="${id}" type="${type}" value="${mqBkEsc(val || '')}" placeholder="${mqBkEsc(ph)}" autocomplete="${type === 'email' ? 'email' : type === 'tel' ? 'tel' : id === 'mq-bk-name' ? 'name' : id === 'mq-bk-addr' ? 'street-address' : 'off'}" style="width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;border:1.5px solid #d1d5db;border-radius:10px;font-family:inherit">`;
      mqBkShell(`<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:10px 12px"><div><div style="font-size:12px;color:#6b7280;font-weight:600">${mqBkEsc(_mqBk.pick || _mqBk.type || '')}</div><div style="font-size:15px;font-weight:800">${mqBkEsc(day.long)} at ${mqBkEsc(_mqBk.slot.label)}</div></div><button type="button" onclick="mqBookDay(${_mqBk.day})" style="border:0;background:none;color:#2563eb;font-weight:700;font-size:13px;cursor:pointer;font-family:inherit">Change</button></div>
        <div style="font-size:13px;font-weight:700;color:#374151;margin:14px 0 0">3. Your details</div>
        ${inp('mq-bk-name', 'Your name', 'text', saved.name, 'First and last name', true)}
        ${inp('mq-bk-email', 'Email', 'email', saved.email, 'you@example.com', true)}
        ${inp('mq-bk-phone', 'Phone', 'tel', saved.phone, 'Best number to reach you', false)}
        ${inp('mq-bk-addr', 'Address of the job', 'text', saved.address, 'Street, town', false)}
        <label style="display:block;font-size:13px;font-weight:700;color:#374151;margin:10px 0 4px">Anything we should know? <span style="font-weight:400;color:#9ca3af">(optional)</span></label>
        <textarea id="mq-bk-note" rows="2" style="width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;border:1.5px solid #d1d5db;border-radius:10px;font-family:inherit;resize:vertical">${mqBkEsc(saved.note || '')}</textarea>
        <div id="mq-bk-err" style="color:#b91c1c;font-size:13px;font-weight:600;margin-top:8px;min-height:18px"></div>
        <button type="button" id="mq-bk-go" onclick="mqBookSend()" style="width:100%;border:0;background:${mqBkAccent()};color:#fff;border-radius:12px;padding:13px;font-weight:800;font-size:16px;cursor:pointer;font-family:inherit;margin-top:4px">Book it</button>
        <div style="font-size:12px;color:#6b7280;margin-top:8px;text-align:center">We’ll email you a confirmation you can add to your calendar.</div>`);
      setTimeout(() => { const n = document.getElementById(saved.name ? (saved.email ? 'mq-bk-phone' : 'mq-bk-email') : 'mq-bk-name'); if (n) n.focus(); }, 50);
    };
    window.mqBookSend = async () => {
      const v = id => (document.getElementById(id) || {}).value || '';
      const err = t => { const e = document.getElementById('mq-bk-err'); if (e) e.textContent = t; };
      const cust = { name: v('mq-bk-name').trim(), email: v('mq-bk-email').trim(), phone: v('mq-bk-phone').trim(), address: v('mq-bk-addr').trim() };
      if (!cust.name) { err('Please add your name.'); document.getElementById('mq-bk-name').focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cust.email)) { err('Please add a real email so we can send your confirmation.'); document.getElementById('mq-bk-email').focus(); return; }
      err('');
      _mqBk.form = Object.assign({}, cust, { note: v('mq-bk-note') });
      const btn = document.getElementById('mq-bk-go'); if (btn) { btn.disabled = true; btn.textContent = 'Booking…'; btn.style.opacity = '.7'; }
      _mqBk.req = _mqBk.req || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
      try { localStorage.setItem('mq_lead_info', JSON.stringify({ name: cust.name, email: cust.email, phone: cust.phone })); } catch (e) {}
      let j = {};
      try {
        const r = await fetch(`${CONFIG.PROXY_WORKER}/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ shopToken, start: _mqBk.slot.start, type: _mqBk.pick || _mqBk.type, cust, note: v('mq-bk-note'), quote: window._mqLastQuote || {}, requestId: _mqBk.req, source: window._mqLeadSource || '' }) });
        j = await r.json().catch(() => ({}));
      } catch (e) { j = { error: 'network', message: 'No connection — check your internet and try again.' }; }
      if (j.ok) {
        const shopName = (window._mqShopData || {})['Shop name'] || 'us';
        mqBkShell(`<div style="text-align:center;padding:10px 0 4px"><div style="font-size:44px;line-height:1">✅</div>
          <div style="font-size:19px;font-weight:800;margin-top:8px">You’re booked!</div>
          <div style="font-size:15px;font-weight:700;margin-top:10px">${mqBkEsc(j.type || '')}</div>
          <div style="font-size:15px;margin-top:2px">${mqBkEsc(_mqBk.days[_mqBk.day].long)} at ${mqBkEsc(_mqBk.slot.label)}</div>
          <div style="font-size:13.5px;color:#4b5563;margin-top:12px;line-height:1.5">${j.mailed ? `We emailed a confirmation to <strong>${mqBkEsc(cust.email)}</strong>. Tap “Add to my calendar” in it so you don’t forget.` : `${mqBkEsc(shopName)} has your booking and will be in touch to confirm.`}</div>
          <button type="button" onclick="mqBookClose()" style="margin-top:16px;width:100%;border:0;background:${mqBkAccent()};color:#fff;border-radius:12px;padding:12px;font-weight:800;font-size:15px;cursor:pointer;font-family:inherit">Done</button></div>`);
        _mqBk.req = null;
        return;
      }
      if (j.error === 'taken') { _mqBk.days = j.days || []; _mqBk.day = 0; _mqBk.req = null; mqBkDays('Sorry — that time was just taken. Please pick another one.'); return; }
      if (j.error === 'off') { window.mqBookClose(); window.mqShowConsultModal(); return; }
      if (btn) { btn.disabled = false; btn.textContent = 'Book it'; btn.style.opacity = ''; }
      err(j.message || 'Couldn’t book — please try again.');
    };

    window.mqOpenConsultMailto=()=>{
      const email = window._mqConsultEmail||'';
      if (!email) return;
      const shop=window._mqShopData||{};
      window.location.href='mailto:'+email+'?subject='+encodeURIComponent('Consultation request — '+(shop['Shop name']||''));
    };

    window.mqCopyConsultEmail=()=>{
      const email = window._mqConsultEmail||'';
      if (!email) return;
      const btn = document.getElementById('mq-consult-email-copy-btn');
      const resetLabel = () => { if (btn) btn.textContent = 'Copy'; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(email).then(() => {
          if (btn) btn.textContent = 'Copied ✓';
          setTimeout(resetLabel, 2000);
        }).catch(() => { if (btn) btn.textContent = 'Copy failed'; setTimeout(resetLabel, 2000); });
      } else {
        // Fallback for older browsers without the Clipboard API
        const ta = document.createElement('textarea');
        ta.value = email;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); if (btn) btn.textContent = 'Copied ✓'; }
        catch(e) { if (btn) btn.textContent = 'Copy failed'; }
        document.body.removeChild(ta);
        setTimeout(resetLabel, 2000);
      }
    };

    function getMaterialRates(matKey, mat) {
      const m = mat[matKey];
      if (!m) return { rateU:0, rateB:0, label:'' };
      return { rateU:m.rateU??m.rate??0, rateB:m.rateB??m.rate??0, label:m.label||'' };
    }

    // Specialty items' price lines for one form (moved out of calcCabinet
    // unchanged, Oct 2026, so a shop's own quote types can use them too).
    function mqSpecCost(prefix, lines) {
      let specTotal=0;
      specs.forEach((s,i)=>{
        // An item with variants now charges for EVERY variant that has its
        // own quantity set (Jordan, 2026-09-12: "each variant to be
        // treated as their own items" — e.g. 2 recycling pullouts + 1
        // garbage pullout under one "Pullouts" item, each its own line at
        // its own price), not just whichever variant chip is currently
        // showing. A plain item with no variants prices exactly as before.
        const qtyArr = specQty[prefix][i];
        const supplyEntries = Array.isArray(qtyArr)
          ? s.variants.map((v,vi)=>({
              price: v.price || 0,
              minPrice: v.min || 0,
              label: v.label ? `${s.label} — ${v.label}` : s.label,
              qty: qtyArr[vi] || 0,
            })).filter(e => e.qty > 0)
          : (qtyArr > 0 ? [{ price: s.price, minPrice: s.minPrice, label: s.label, qty: qtyArr }] : []);
        if (!supplyEntries.length) return;

        const modeSel = s.offersInstallChoice ? document.getElementById(`mq-spec-mode-${prefix}-${i}`) : null;
        const mode = modeSel ? modeSel.value : 'supply';
        const doInstall = s.offersInstallChoice && mode === 'install';
        const supplySuffix = s.offersInstallChoice ? (doInstall ? ' — Supply' : ' — Supply only') : '';

        // Supply — one line per variant that has a quantity (or the one
        // line a non-variant item has always had).
        supplyEntries.forEach(entry => {
          // A tiny order can still cost the shop full price to make (a
          // small door takes a full sheet and the same labor as a bigger
          // one) — the minimum only applies to size-based items
          // (perFt/perSqFt), same as the dashboard only shows the field
          // then.
          let supplyCost = entry.price * entry.qty;
          if ((s.perFt || s.perSqFt || s.customUnit) && entry.minPrice > 0) supplyCost = Math.max(supplyCost, entry.minPrice);
          const supplyQtyLabel = s.perSqFt?`${entry.qty} sqft`:(s.perFt?`${entry.qty} ft`:(s.customUnit?`${entry.qty} ${s.customUnit}`:(entry.qty>1?`× ${entry.qty}`:'')));
          specTotal += supplyCost;
          lines.push({label:supplyQtyLabel?`${entry.label} (${supplyQtyLabel})${supplySuffix}`:`${entry.label}${supplySuffix}`,cost:Math.round(supplyCost)});
        });

        if (!doInstall) return;

        // Install price is its own rate, never a replacement for supply —
        // "6 sqft supply + 12 sqft install" means both get charged and
        // added together, not one overriding the other. Two separate line
        // items too, so the customer can actually see the math instead of
        // one merged, unexplained number. Install stays ONE shared
        // quantity/line for the whole item, even across multiple variants
        // (Jordan, 2026-09-12 — install price/min are item-level, not
        // per-variant, same as they always have been; see the Variants
        // parsing comment above where these get built) — when install's
        // pricing method matches supply's, its quantity is simply every
        // variant's supply quantity added together.
        const supplyKind = s.perFt ? 'linear' : (s.perSqFt ? 'sqft' : (s.customUnit ? 'custom:' + s.customUnit.toLowerCase() : 'item'));
        const installKind = s.installPerFt ? 'linear' : (s.installPerSqFt ? 'sqft' : (s.installCustomUnit ? 'custom:' + s.installCustomUnit.toLowerCase() : 'item'));
        const totalSupplyQty = supplyEntries.reduce((a,e)=>a+e.qty, 0);
        const installQtyVal = (installKind !== supplyKind) ? (installQty[prefix][i] || 0) : totalSupplyQty;
        let installCost = s.installPrice * installQtyVal;
        if ((s.installPerFt || s.installPerSqFt || s.installCustomUnit) && s.installMinPrice > 0 && installQtyVal > 0) installCost = Math.max(installCost, s.installMinPrice);
        const installQtyLabel = s.installPerSqFt?`${installQtyVal} sqft`:(s.installPerFt?`${installQtyVal} ft`:(s.installCustomUnit?`${installQtyVal} ${s.installCustomUnit}`:(installQtyVal>1?`× ${installQtyVal}`:'')));
        specTotal += installCost;
        lines.push({label:installQtyLabel?`${s.label} (${installQtyLabel}) — Install`:`${s.label} — Install`,cost:Math.round(installCost)});
      });
      return specTotal;
    }

    function calcCabinet(prefix) {
      const {mat,door,drawer,hinge,blMatKey,installUWithDoors,installUNoDoors,installBWithDoors,installBNoDoors,installBSome,installBMostly,removalRate}=P();
      // If the Cabinet measurements section is hidden (no real box material
      // for the current project type), treat linear footage as 0 regardless
      // of whatever's still sitting in those inputs — otherwise a hidden
      // section's leftover default values would still silently get charged.
      const cabSecEl = document.getElementById(`mq-${prefix}-cabinet-measurements-sec`);
      const cabSectionActive = !cabSecEl || cabSecEl.style.display !== 'none';
      const uFt = cabSectionActive ? gn(`mq-${prefix}-uft`,0) : 0;
      const bFt = cabSectionActive ? gn(`mq-${prefix}-bft`,0) : 0;
      const si=document.getElementById(`mq-${prefix}-si`)?gv(`mq-${prefix}-si`):'supply';
      const hMult={standard:1.0,tall:1.30}[gv(`mq-${prefix}-ht`)]||1.0;

      let uMatKey,uDoorKey,uHingeKey,bMatKey,bDoorKey,bHingeKey;
      if(diffOn[prefix]){
        uMatKey=gv(`mq-${prefix}-u-mat`);uDoorKey=gv(`mq-${prefix}-u-door`);uHingeKey=gv(`mq-${prefix}-u-hinge`)||'';
        bMatKey=gv(`mq-${prefix}-b-mat`);bDoorKey=gv(`mq-${prefix}-b-door`);bHingeKey=gv(`mq-${prefix}-b-hinge`)||'';
      } else {
        uMatKey=bMatKey=gv(`mq-${prefix}-mat`);
        uDoorKey=bDoorKey=gv(`mq-${prefix}-door`);
        uHingeKey=bHingeKey=gv(`mq-${prefix}-hinge`)||'';
      }
      // Doors switched off: never "No doors" (install stays the with-doors
      // rate and hinges still count), and no door price or name.
      if (MQ_BOFF.has('doors')) { uDoorKey = bDoorKey = '__off'; }
      // Measurements asked for (Project types → "Yes, always") but no box
      // material ticked for this project type, so no material / door step:
      // nothing from those is priced (only what the shop set up itself).
      let noSelections = false;
      {
        const rid = gv(`mq-${prefix}-room`);
        const rObj = (window._mqRoomTypes||[]).find(r=>r.id===rid);
        const row = document.getElementById(`mq-vprow-mq-${prefix}-mat`);
        if (false && cabSectionActive && rObj && row) { // (only reachable with the removed "Yes, always" setting)
          noSelections = ![...row.querySelectorAll('.mq-vpicker-chip')].some(ch => {
            if (ch.getAttribute('data-value') === 'none') return false;
            let rs = []; try { rs = JSON.parse(ch.getAttribute('data-rooms') || '[]'); } catch(e) { rs = []; }
            return !rs.length || rs.includes(rid);
          });
        }
      }

      const drawerTier       = gv(`mq-${prefix}-drawer-tier`) || 'none';
      const drawerConfigIdx  = parseInt(gv(`mq-${prefix}-drawer-config`) || '0');
      const drawerConfigName = drawerConfigNames[drawerConfigIdx] || '';
      const drawerRate       = drawerTier === 'none' ? 0 : (drawer[drawerConfigName]?.[drawerTier] || 0);

      const uMat      = noSelections ? { label: '', rateU: 0, rateB: 0 } : getMaterialRates(uMatKey,mat);
      const bMat      = noSelections ? { label: '', rateU: 0, rateB: 0 } : getMaterialRates(bMatKey,mat);
      const uDoorRate = (noSelections || uDoorKey==='none')?0:(door[uDoorKey]?.rate||0);
      const bDoorRate = (noSelections || bDoorKey==='none')?0:(door[bDoorKey]?.rate||0);
      const uHingeRate= (noSelections || uDoorKey==='none')?0:(hinge[uHingeKey]?.rate||0);
      const bHingeRate= (noSelections || bDoorKey==='none')?0:(hinge[bHingeKey]?.rate||0);

      // Cabinets in some rooms (like bathroom vanities) run smaller than
      // kitchen cabinets at the same linear footage — and now a project type
      // can carry up to three independent price adjustments: materials/box
      // cost, installation cost, and a final ballpark-wide adjustment. Lets a
      // shop do things like "Bathroom vanities run -5% on materials",
      // "Renovations run +10% on install since customers are living in the
      // house", or "Luxury package runs +15% on the whole ballpark" — any
      // combination, per project type. Falls back to the older single
      // "adjustment" field for any shop that hasn't touched this yet, so
      // nothing already saved silently stops working.
      const roomId = gv(`mq-${prefix}-room`);
      const roomObj = (window._mqRoomTypes||[]).find(r=>r.id===roomId);
      const materialAdjPct = roomObj ? (parseFloat(roomObj.materialAdjPct !== undefined ? roomObj.materialAdjPct : roomObj.adjustment) || 0) : 0;
      const upperMaterialAdjPct = roomObj ? (parseFloat(roomObj.upperMaterialAdjPct)||0) : 0;
      // Islands used to silently inherit the Base/Upper cabinet % above (via
      // bMatDoorHinge/uMat.rateU*upperVanityMult getting reused directly in
      // the island cost below) — Jordan 2026-10-03: "base cabinets if
      // inflated % wise, i think that would include island cabs...
      // probably shouldnt... should probably have a separate spot." This is
      // now its own independent knob, defaulting to 0 (no adjustment) for
      // every project type unless a shop explicitly sets it on the Project
      // Types screen's island settings — it no longer falls back to, or
      // combines with, materialAdjPct/upperMaterialAdjPct in any way.
      // BEHAVIOR CHANGE: any shop that already had a nonzero Base/Upper
      // cabinet % AND islands enabled for that same project type will see
      // island pricing for that project type change (drop the old bleed-
      // through) the next time this ships — flagged to Jordan.
      const islandMaterialAdjPct = roomObj ? (parseFloat(roomObj.islandMaterialAdjPct)||0) : 0;
      const installAdjPct  = roomObj ? (parseFloat(roomObj.installAdjPct)||0) : 0;
      const totalAdjPct    = roomObj ? (parseFloat(roomObj.totalAdjPct)||0) : 0;
      const hasRoomAdjustment = materialAdjPct !== 0;
      const roomAdjPct = materialAdjPct; // kept for anything still reading the old name
      const vanityMult = (100 + materialAdjPct) / 100;
      const upperVanityMult = (100 + upperMaterialAdjPct) / 100;
      const islandVanityMult = (100 + islandMaterialAdjPct) / 100;
      const installMult = (100 + installAdjPct) / 100;

      // No box material for this project type (measurements asked via
      // "Yes, always"): the built-in cabinet install and removal rates don't
      // apply either — same as before that setting, when no material meant
      // no cabinet measurements at all.
      const uInstall = (!noSelections && si==='install'?(uDoorKey==='none'?installUNoDoors:installUWithDoors):0) * installMult;
      const bInstall = (!noSelections && si==='install'?(
        drawerTier==='some'   ? installBSome   :
        drawerTier==='mostly' ? installBMostly :
        (bDoorKey==='none'?installBNoDoors:installBWithDoors)
      ):0) * installMult;

      // Material/door/hinge only — no install baked in, so it can show as its
      // own line item for the shop. Height multiplier still applies to the
      // whole upper-cabinet box (material + install together), same as before.
      const uMatDoorHinge = uMat.rateU * upperVanityMult + uDoorRate + uHingeRate;
      const bMatDoorHinge = bMat.rateB * vanityMult + bDoorRate + drawerRate + bHingeRate;
      // Dec 5 (Jordan): Extended (36–40") uppers get a mini door on top (or a
      // taller door), so ~3 hinges per foot instead of 1.5. Door rates
      // include 1.5 baseline hinges per foot, and hinge rates are the
      // upcharge for those 1.5 — so this hinge costs blPer + rate/1.5 each.
      // Only when the shop gave its hinge price each (Pricing page).
      let uHingeTallExtra = 0;
      if (hMult !== 1 && uFt > 0 && !noSelections && uDoorKey !== 'none' && uDoorKey !== '__off') {
        const blH = (li.hinges || []).find(h => h['Is baseline']) || (li.hinges || [])[0];
        let blPer = 0; try { blPer = parseFloat(JSON.parse((blH && blH['Custom pricing']) || '{}').perHinge) || 0; } catch(e) {}
        if (blPer > 0) { const per = blPer + (uHingeRate || 0) / 1.5; uHingeTallExtra = Math.max(0, per * (3 - 1.5 * hMult)); }
      }
      const uPft  = (uMatDoorHinge + uInstall) * hMult + uHingeTallExtra;
      const bPft  = bMatDoorHinge + bInstall;
      const uCost = uFt*uPft, bCost=bFt*bPft;
      const uMatCost = uFt * (uMatDoorHinge * hMult + uHingeTallExtra);
      const uInstallCost = uFt * uInstall * hMult;
      const bMatCost = bFt * bMatDoorHinge;
      const bInstallCost = bFt * bInstall;

      // Islands — opt-in per project type (the "Add island" button, set up
      // in Project Types). Nothing here fires unless the customer actually
      // opens that section (islandSectionActive), so a project type/shop
      // that never touches this feature prices exactly as before.
      //   - Box: single-row prices like an extra run of BASE cabinets
      //     (bMatDoorHinge). Double-row (back-to-back) is really TWO rows —
      //     a full base-depth row plus a shallower (~12–16") upper-depth
      //     row behind it — so as of Jordan's 2026-09-30 correction it's
      //     priced as both rows together, not upper alone like the original
      //     build. The back row uses the UPPER box's material rate (it's
      //     the shallow one) but — per Jordan's 2026-10-01 follow-up — the
      //     BASE cabinet's own door/hinge selection, not the upper's: an
      //     island's back side isn't really an "upper," it's just shallow,
      //     so its doors should match whatever door style/hardware the
      //     customer picked for their base cabinets, same as the front row.
      //     That's islandBackRowMatDoorHinge below. No height multiplier
      //     either way — an island is floor height regardless.
      //   - Install: always the normal BASE install rate, regardless of row
      //     count — installing a floor-standing island is a base-cabinet-
      //     style job either way (Jordan's call).
      //   - Panel cost (both "Regular" and "Decorative"): exposedPanelFt ×
      //     the customer's selected door's own rate (bDoorRate) × a % —
      //     but as of Jordan's 2026-10-03 rework, that % comes from
      //     whichever island panel STYLE the customer's selected door is
      //     tagged to (`Island panel style`, set on the Pricing tab's
      //     per-style door-tagging list — see mqphSaveIslandStyle /
      //     mqphToggleIslandStyleDoor in pricing-helper-v2.js), not one
      //     single shop-wide %. Reasoning: a panel's cost legitimately
      //     scales with the door's SPECIES (maple vs. rift oak vs. hickory
      //     really do cost proportionally different flat panels, and that
      //     should track whichever door the customer picks), but NOT with
      //     the door's STYLE/profile (shaker vs. raised panel) — a flat
      //     panel costs the same regardless of style. One shop-wide ratio
      //     conflated both, so a shop with both shaker and raised panel
      //     doors got wildly different (and wrong) panel prices depending
      //     on style alone. Grouping doors into shop-named styles, each
      //     calibrated against its own reference door, fixes that: species
      //     differences within one style still scale correctly against the
      //     chosen door's own rate (same mechanism as before), but a
      //     style's ratio never leaks onto a door from a different style.
      //     A door untagged to any style (or tagged to one that's since
      //     been removed) gets $0 panel upcharge — box and install still
      //     price normally — rather than guessing; the Pricing tab's
      //     Island panel pricing section surfaces untagged doors in its
      //     header so this doesn't go unnoticed.
      //   - exposedPanelFt is what actually needs a finished panel, not the
      //     whole island run: a single-row island exposes both ends (2ft
      //     each) AND its full back length (nothing behind it to hide it),
      //     so 4 + islandFt. A double-row (back-to-back) island has no
      //     exposed back — the second row covers it — just two deeper 3ft
      //     ends, so a flat 6 regardless of islandFt (Jordan 2026-09-30).
      //   - Decorative panels are optional per style — if the matched
      //     style never offers decorative (or no style matched at all),
      //     islandDecorativePct is null and the "Decorative panels"
      //     <option> isn't even rendered in cabinetForm (see
      //     mqRefreshIslandPanelOption), so islandPanel can't actually come
      //     back 'decorative' in that case — the null-guard below is just
      //     defensive.
      //   - Flat panels are now optional too (Jordan 2026-10-03: a shop can
      //     be decorative-only, "so fancy they dont offer flat") —
      //     panelPct is null on a style with offersFlat===false, which
      //     `|| 0` below turns into 0, and the "Standard finished ends"
      //     <option> is removed in that case too (same function), so
      //     islandPanel can't come back 'regular' for a style like that
      //     either. The 0 fallback is just as defensive as the decorative
      //     null-guard — a properly-saved style never actually needs it.
      let islandPanelStyles = [];
      try { islandPanelStyles = shop['Island panel styles'] ? JSON.parse(shop['Island panel styles']) : []; } catch(e) { islandPanelStyles = []; }
      const bDoorStyleMatch = /^dyn_(\d+)$/.exec(bDoorKey || '');
      const bDoorRec = bDoorStyleMatch ? (li.doorStyles||[])[parseInt(bDoorStyleMatch[1], 10)] : null;
      const matchedIslandStyle = (bDoorRec && bDoorRec['Island panel style']) ? islandPanelStyles.find(s => s.id === bDoorRec['Island panel style']) : null;
      const islandPanelPct = matchedIslandStyle ? (parseFloat(matchedIslandStyle.panelPct) || 0) : 0;
      const islandDecorativePct = (matchedIslandStyle && matchedIslandStyle.offersDecorative === true && matchedIslandStyle.decorativePct != null) ? parseFloat(matchedIslandStyle.decorativePct) : null;
      // Panel INSTALL prices (Jordan 2026-10-04): ONE shop-wide price to
      // install a 24" panel for flat and one for decorative (the decorative
      // one includes the furniture kick install) — install labour doesn't
      // change per door style, so these live on the Shop record, not on any
      // style. Optional: missing/blank/0 = no separate panel install charge.
      let islandInstallRates = { flat: 0, decorative: 0 };
      try { const o = shop['Island panel install rates'] ? JSON.parse(shop['Island panel install rates']) : {}; islandInstallRates = { flat: parseFloat(o.flat) || 0, decorative: parseFloat(o.decorative) || 0 }; } catch(e) {}
      const islandPanelInstallQuoteFlat = islandInstallRates.flat;
      const islandPanelInstallQuoteDec = islandInstallRates.decorative;

      const islandFieldsEl = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      const islandSectionActive = cabSectionActive && islandFieldsEl && islandFieldsEl.style.display !== 'none';
      const islandFt = islandSectionActive ? gn(`mq-${prefix}-islandft`, 0) : 0;
      const islandDouble = islandSectionActive && document.getElementById(`mq-${prefix}-island-double`)?.checked === true;
      const islandPanel = islandSectionActive ? (gv(`mq-${prefix}-island-panel`) || 'regular') : 'regular';
      // Dishwasher built into a double-row (back-to-back) island (Jordan
      // 2026-10-02): the customer enters the FRONT row's cabinet footage
      // (islandFt) same as always — the dishwasher itself isn't a cabinet,
      // so it's never part of that number. But the back row has no
      // dishwasher gap to match, so it still runs the full physical length
      // of the island, which is 2ft (24") longer than the front row's
      // cabinet footage whenever this is checked. islandBackFt captures
      // that: equal to islandFt when there's no island dishwasher (the
      // original single-length assumption for both rows, unchanged), and
      // islandFt+2 when there is one. Only meaningful for a double-row
      // island — a single-row island has no "back row" to extend.
      const islandDw = islandSectionActive && islandDouble && document.getElementById(`mq-${prefix}-island-dw`)?.checked === true;
      const islandBackFt = islandDw ? islandFt + 2 : islandFt;
      // Drawer count adjustment (see "Drawer count estimate" above): only
      // applies once the customer has changed the count themselves.
      if (window.mqRefreshDrawerCount) window.mqRefreshDrawerCount(prefix);
      const drawerModel = mqDrawerCountModel(prefix, bFt, islandFt);
      let drawerAdjCost = 0, drawerCountUsed = 0;
      if (drawerModel.valid && drawerModel.ft > 0 && document.getElementById(`mq-${prefix}-drawer-manual`)?.value === '1') {
        const rawCount = parseInt(document.getElementById(`mq-${prefix}-drawer-count`)?.value, 10);
        if (!isNaN(rawCount) && rawCount >= 0) { drawerCountUsed = rawCount; drawerAdjCost = (rawCount - drawerModel.est) * drawerModel.per; }
      }
      // Front row of the island: same formula as bMatDoorHinge (the wall-
      // run base cabinets), but with the island's own independent %
      // adjustment (islandVanityMult) instead of the general base-cabinet
      // one (vanityMult) — see the islandMaterialAdjPct comment above.
      // Deliberately its own variable now rather than reusing bMatDoorHinge
      // directly (which the wall-run base cabinets elsewhere in this same
      // calc still need priced with the general vanityMult).
      const islandFrontRowMatDoorHinge = bMat.rateB * islandVanityMult + bDoorRate + drawerRate + bHingeRate;
      // Back row of a double-row island: upper box's material rate (it's
      // the shallow ~12–16" row) but the BASE cabinet's own door/hinge
      // rate, not the upper's — Jordan 2026-10-01: an island's back side
      // should still match whatever door style the customer picked for
      // their base cabinets, same as the front row, since it isn't really
      // an "upper" cabinet at all, just a shallower one. Deliberately its
      // own variable rather than reusing uMatDoorHinge (which real upper
      // cabinets elsewhere in this same calc still need priced with the
      // upper's own door/hinge selection) — and, as of 2026-10-03, uses the
      // same islandVanityMult as the front row above, not upperVanityMult.
      const islandBackRowMatDoorHinge = uMat.rateU * islandVanityMult + bDoorRate + bHingeRate;
      let islandCost = 0, islandBoxCost = 0, islandInstallCost = 0, islandPanelCost = 0, islandPanelInstallCost = 0, islandExposedFt = 0;
      if (islandFt > 0) {
        islandBoxCost = (islandFt * islandFrontRowMatDoorHinge) + (islandDouble ? islandBackFt * islandBackRowMatDoorHinge : 0);
        // bInstall already resolves to 0 when si !== 'install', already
        // reflects the current drawer tier/door selection the same way the
        // rest of the kitchen's base cabinets do, and already has the
        // project type's own install % adjustment baked in — reusing it
        // directly keeps island install cost fully consistent with the
        // base cabinets it's modeled on, rather than recomputing a
        // slightly different rate here. Deliberately still keyed off the
        // front-row islandFt even when the dishwasher adds 2ft to the back
        // row — install here has always been a flat "island install job"
        // rate off the entered footage regardless of row count (Jordan's
        // original call), not per-row-foot, so the dishwasher's extra back-
        // row length doesn't change it either.
        islandInstallCost = islandFt * bInstall;
        // Exposed panel footage (both ends + any uncovered back) stays the
        // flat "6" a double-row island already uses regardless of length —
        // a dishwasher in the middle of the run doesn't change how much of
        // the two ends needs a finished panel.
        islandExposedFt = islandDouble ? 6 : (4 + islandFt);
        const effectivePanelPct = (islandPanel === 'decorative' && islandDecorativePct != null) ? islandDecorativePct : islandPanelPct;
        islandPanelCost = islandExposedFt * bDoorRate * (effectivePanelPct / 100);
        // Panel install: same exposed footage as the panel itself, priced per
        // 24" (2 lin ft) panel. Same decorative-vs-flat fallback condition as
        // effectivePanelPct above so the two can never disagree. Only charged
        // on a supply + install quote, and gets the project type's own install
        // % adjustment (installMult) just like every other install line here.
        if (si === 'install') {
          const panelInstallQuote = (islandPanel === 'decorative' && islandDecorativePct != null) ? islandPanelInstallQuoteDec : islandPanelInstallQuoteFlat;
          islandPanelInstallCost = islandExposedFt * (panelInstallQuote / 2) * installMult;
        }
        islandCost = islandBoxCost + islandInstallCost + islandPanelCost + islandPanelInstallCost;
      }

      const lines=[];
      const uDoorLabel=uDoorKey==='none'?'No doors':(door[uDoorKey]?.label||'');
      const bDoorLabel=bDoorKey==='none'?'No doors':(door[bDoorKey]?.label||'');
      const mqCabName = (m, d) => noSelections ? '' : [MQ_BOFF.has('materials') ? '' : m, MQ_BOFF.has('doors') ? '' : d].filter(Boolean).join(' / ');
      const mqCabSkip = c => ((MQ_BOFF.has('materials') && MQ_BOFF.has('doors')) || noSelections) && Math.round(c) === 0;
      if(uFt>0 && !mqCabSkip(uMatCost)) lines.push({label:`Upper cabinets${mqCabName(uMat.label, uDoorLabel) ? ' — ' + mqCabName(uMat.label, uDoorLabel) : ''} (${uFt} lin ft)`,cost:Math.round(uMatCost)});
      if(uFt>0&&uInstallCost>0) lines.push({label:`Upper cabinet install (${uFt} lin ft)`,cost:Math.round(uInstallCost)});
      if(bFt>0 && !mqCabSkip(bMatCost-(drawerRate*bFt))) lines.push({label:`Base cabinets${mqCabName(bMat.label, bDoorLabel) ? ' — ' + mqCabName(bMat.label, bDoorLabel) : ''} (${bFt} lin ft)`,cost:Math.round(bMatCost-(drawerRate*bFt))});
      if(bFt>0&&bInstallCost>0) lines.push({label:`Base cabinet install (${bFt} lin ft)`,cost:Math.round(bInstallCost)});
      if(islandFt>0) lines.push({label:`Island cabinets — ${islandDouble?'double-row':'single-row'}, ${islandPanel==='decorative'?'decorative':'regular'} panels (${islandFt} lin ft${islandDw?`, back row ${islandBackFt} lin ft w/ dishwasher`:''})`,cost:Math.round(islandCost)});
      if(drawerRate>0&&(bFt>0||drawerAdjCost!==0)) lines.push({label:`Drawers — ${drawerConfigName} / ${drawerTier} (${bFt>0?`${bFt} lin ft bases`:'island'}${drawerAdjCost!==0?`; ${drawerCountUsed} drawers, est. ${drawerModel.est}`:''})`,cost:Math.round(drawerRate*bFt+drawerAdjCost)});

      // Tall cabinets — loop over every card the customer added. Each one
      // contributes its own cost (base price + door/material/install/hinge
      // upcharges) and its own linear footage toward crown/valance trim.
      let tallCabTotal = 0;
      let ccTallCount = 0, ccCrownFt = 0, ccValanceFt = 0; // for custom pricing options
      let tcLinFtForTrim = 0;
      const tallCabLines = [];
      Object.keys(tallCabs[prefix] || {}).forEach(id => {
        if (!document.getElementById(`mq-tc-card-${id}`)) return; // card removed
        const tcQty = tallCabs[prefix][id] || 0;
        if (tcQty <= 0) return;
        const tcKey = gv(`mq-tc-type-${id}`);
        if (!tcKey || tcKey === 'none') return;
        const tcWidthIn = gn(`mq-tc-width-${id}`, 24);
        const tc = TALL_CAB[tcKey];
        if (!tc) return;
        const tcLinFt = tcWidthIn / 12;
        // Trim footage gets an extra 12" per cabinet for the return where crown/valance
        // transitions from this tall cabinet's depth back to the shallower upper cabinets —
        // kept separate from tcLinFt so it doesn't inflate the cabinet's own cost math.
        tcLinFtForTrim += ((tcWidthIn + 12) / 12) * tcQty;
        // Base unit price (from wizard — baseline mat, baseline door, supply only)
        let tcUnitPrice = tc.basePrice;
        // Door upcharge: (door rate per lin ft × tcLinFt) × 2.25 to account for full-height doors
        const doorKey = diffOn[prefix] ? gv(`mq-${prefix}-b-door`) : gv(`mq-${prefix}-door`);
        const doorUpchargePerFt = doorKey && doorKey !== 'none' ? (door[doorKey]?.rate || 0) : 0;
        tcUnitPrice += doorUpchargePerFt * tcLinFt * 2.25;
        // Material upcharge: difference above baseline material, per lin ft × tcLinFt × 2 (uppers + bases height equiv)
        const matKey = diffOn[prefix] ? gv(`mq-${prefix}-b-mat`) : gv(`mq-${prefix}-mat`);
        const tcMatRates = getMaterialRates(matKey, mat);
        // Fixed 2026-09-12: was `Object.keys(mat)[0]` (first material by
        // Sort order, ignoring the real 'Is baseline' pin) — see the
        // blMatKey comment in P() above for why that could silently use
        // the wrong reference material.
        const blMatRates = getMaterialRates(blMatKey, mat);
        const matUpcharge = Math.max(0, tcMatRates.rateB - blMatRates.rateB) * tcLinFt * 2;
        tcUnitPrice += matUpcharge;
        // Install: base install rate × tcLinFt × 2 if supply + install — door-aware, same as regular bases
        if (si === 'install') tcUnitPrice += (doorKey==='none'?installBNoDoors:installBWithDoors) * tcLinFt * 2 * installMult;
        // Hinge upcharge — only applies if doors are actually being added (no doors = no hinges needed)
        const hingeKey = diffOn[prefix] ? gv(`mq-${prefix}-b-hinge`) : gv(`mq-${prefix}-hinge`);
        const tcHingeRate = (hingeKey && doorKey && doorKey !== 'none') ? (hinge[hingeKey]?.rate || 0) : 0;
        tcUnitPrice += tcHingeRate * tcLinFt * 2.25;

        const tcCost = Math.round(tcUnitPrice * tcQty);
        ccTallCount += tcQty;
        tallCabTotal += tcCost;
        const tcDoorLabel = doorKey==='none'?'No doors':(door[doorKey]?.label||'');
        tallCabLines.push({label:`${tc.label} (${tcQty} × ${tcWidthIn}") · ${tcDoorLabel} · ${si==='install'?'Supply + install':'Supply only'}`, cost: tcCost});
      });

      let trimCost = 0;
      const useManualTrimFt = !cabSectionActive || document.getElementById(`mq-${prefix}-trim-manual-toggle`)?.checked;
      const manualTrimFt = useManualTrimFt ? gn(`mq-${prefix}-trim-manual-ft`, 0) : 0;
      const crownKey = gv(`mq-${prefix}-trim-crown`);
      if (crownKey && crownKey !== 'none' && TRIM[crownKey]) {
        const trim = TRIM[crownKey];
        const returns = gn(`mq-${prefix}-trim-crown-returns`, 0);
        const trimFt = useManualTrimFt ? (manualTrimFt + returns) : (uFt + returns + tcLinFtForTrim);
        ccCrownFt = trimFt;
        const cost = trimFt * (trim.ps + trim.pi);
        trimCost += cost;
        const tcNote = (!useManualTrimFt && tcLinFtForTrim > 0) ? ` + ${tcLinFtForTrim.toFixed(1)} ft tall cabs` : '';
        const baseFtLabel = useManualTrimFt ? manualTrimFt : uFt;
        if (trimFt > 0) lines.push({label:`${trim.label} (${(baseFtLabel+returns).toFixed(0)} lin ft${tcNote})`,cost:Math.round(cost)});
      }
      const valanceKey = gv(`mq-${prefix}-trim-valance`);
      if (valanceKey && valanceKey !== 'none' && TRIM[valanceKey]) {
        const trim = TRIM[valanceKey];
        const returns = gn(`mq-${prefix}-trim-valance-returns`, 0);
        const trimFt = useManualTrimFt ? (manualTrimFt + returns) : (uFt + returns + tcLinFtForTrim);
        ccValanceFt = trimFt;
        const cost = trimFt * (trim.ps + trim.pi);
        trimCost += cost;
        const tcNote = (!useManualTrimFt && tcLinFtForTrim > 0) ? ` + ${tcLinFtForTrim.toFixed(1)} ft tall cabs` : '';
        const baseFtLabel = useManualTrimFt ? manualTrimFt : uFt;
        if (trimFt > 0) lines.push({label:`${trim.label} (${(baseFtLabel+returns).toFixed(0)} lin ft${tcNote})`,cost:Math.round(cost)});
      }
      lines.push(...tallCabLines);

      const specTotal = mqSpecCost(prefix, lines);

      // Custom pricing categories (Pricing tab) — % options use the cabinet
      // estimate so far as their base.
      const ccRes = window.mqCcCost ? window.mqCcCost(prefix, { uFt, bFt, crownFt: ccCrownFt, valanceFt: ccValanceFt, tallCount: ccTallCount, matAdjPct: materialAdjPct, instAdjPct: installAdjPct, base: uCost+bCost+islandCost+drawerAdjCost+specTotal+tallCabTotal+trimCost }, 'cab') : { total: 0, lines: [] };
      lines.push(...ccRes.lines);

      const remEl=document.getElementById(`mq-${prefix}-removal`);
      const remCost=!noSelections&&remEl&&remEl.value==='yes'?(uFt+bFt)*removalRate:0;
      if(remCost>0) lines.push({label:'Cabinet removal',cost:Math.round(remCost)});

      const sub=uCost+bCost+islandCost+drawerAdjCost+specTotal+tallCabTotal+remCost+trimCost+ccRes.total;
      const totalMult = (100 + totalAdjPct) / 100;
      const total = sub * totalMult;
      lines.push({label:'Subtotal (before tax)',cost:Math.round(total),bold:true});

      const low=Math.round(total*(window._mqRangeLow||0.95)/10)*10, high=Math.round(total*(window._mqRangeHigh||1.20)/10)*10;
      const roomLabel = roomObj ? roomObj.name : 'Cabinet';
      return mqApplyDiscount({lines,sub:Math.round(total),total:Math.round(total),low,high,roomLabel,si,uFt,bFt,hasRoomAdjustment,roomAdjPct,roomName:roomLabel});
    }

    function calcCountertop(prefix) {
      // Same fix as cabinets — if the whole Countertop details section is
      // hidden (no real countertop material for this project type), don't
      // charge for anything left over in the inputs, including any
      // previously-added surfaces from before the project type was switched.
      if (prefix === 'b') {
        const ctSecEl = document.getElementById('mq-b-countertop-details-sec');
        if (ctSecEl && ctSecEl.style.display === 'none') {
          return {lines:[],sub:0,total:0,low:0,high:0};
        }
      }
      const {removalRate}=P();
      const ctSiId=prefix==='ct'?'mq-ct-si':(mqIsQt(prefix)?`mq-${prefix}-si`:'mq-b-ct-si'); // a quote type's surfaces follow its own Supply + install answer
      // Same 3-field price-adjustment concept calcCabinet already applies
      // for 'b'/'c' (a project type can carry its own install % and a final
      // ballpark-wide %) -- countertops only ever have a project type to read
      // one from on the standalone Countertops tab, so this only takes effect
      // for prefix==='ct'; 'b' keeps roomObj null and both multipliers at 1.
      const roomObj = prefix === 'ct' ? (window._mqRoomTypes||[]).find(r=>r.id===gv('mq-ct-room')) : null;
      const installAdjPct = roomObj ? (parseFloat(roomObj.installAdjPct)||0) : 0;
      const totalAdjPct   = roomObj ? (parseFloat(roomObj.totalAdjPct)||0) : 0;
      const installMult = (100 + installAdjPct) / 100;
      const lines=[]; let sub=0; let ctSqftSum=0, ctLfSum=0;

      // Minimum charges pool PER MATERIAL, across every counter/run using
      // that material in this one project type (the cabinet-run measure
      // block below and every surface in the loop after it) — not per
      // individual counter. e.g. three small counters in the same quote,
      // same material, $100/lin ft install and a $150 minimum: their real
      // install costs add up first, and the $150 floor is only applied
      // once to that combined total if it's still short — not three
      // separate $150 minimums. A different project type (a separate call
      // to calcCountertop) starts its own pool from zero, same as before.
      const minPools = {};
      function poolFor(matKey, m) {
        if (!minPools[matKey]) minPools[matKey] = { m, rawSupply:0, rawInstall:0, hasSupply:false, hasInstall:false };
        return minPools[matKey];
      }

      const useCabMeasure = document.getElementById(`mq-${prefix}-use-cab`)?.checked;
      if (useCabMeasure) {
        const bFt   = gn(`mq-${prefix}-bft`, 0);
        const matId = prefix==='ct' ? 'mq-ct-ct-mat-cab' : `mq-${prefix}-ct-mat-cab`;
        const bsId  = prefix==='ct' ? 'mq-ct-cab-bs'     : `mq-${prefix}-cab-bs`;
        const coId  = prefix==='ct' ? 'mq-ct-cab-co'     : `mq-${prefix}-cab-co`;
        const cutsId= prefix==='ct' ? 'mq-ct-cab-cuts'   : `mq-${prefix}-cab-cuts`;
        const removalId = `mq-${prefix}-ct-removal`;
        const bsSubtractId = `mq-${prefix}-cab-bs-subtract`;
        const bsSidesId = `mq-${prefix}-cab-bs-sides`;
        const dwChecked = document.getElementById(`mq-${prefix}-cab-dw`)?.checked;
        const extraChecked = document.getElementById(`mq-${prefix}-cab-extra-toggle`)?.checked;
        const extraFt = extraChecked ? gn(`mq-${prefix}-cab-extra-ft`, 0) : 0;
        const baseCtFt = bFt + (dwChecked?2:0) + extraFt;
        // Island countertop — merged into this same combined cabinet-run
        // line rather than its own separate line item (Jordan 2026-09-30).
        // Only counts here when the customer has actually opened the
        // island section for this prefix (same gating calcCabinet uses) —
        // a project type/shop that never touches islands sees no change.
        // Uses the island's OWN depth, not the standard countertop depth
        // (ctDepth, 25.5") a base-cabinet run assumes — a single-row island
        // happens to share that same 25.5", but a double-row (back-to-back)
        // island needs the wider 39" Jordan specified.
        const islandFieldsEl = document.getElementById(`mq-${prefix}-island-fields-wrap`);
        const islandOpenForCt = islandFieldsEl && islandFieldsEl.style.display !== 'none';
        const islandFtForCt = islandOpenForCt ? gn(`mq-${prefix}-islandft`, 0) : 0;
        const islandDoubleForCt = islandOpenForCt && document.getElementById(`mq-${prefix}-island-double`)?.checked === true;
        const islandDwForCt = islandOpenForCt && islandDoubleForCt && document.getElementById(`mq-${prefix}-island-dw`)?.checked === true;
        // The countertop sits on top of the WHOLE island, dishwasher gap
        // included — if the island dishwasher checkbox is on, the
        // countertop needs to span islandFtForCt+2, not just the entered
        // cabinet footage, same +2ft the back row gets in calcCabinet above
        // (Jordan 2026-10-02). Kept as its own variable (islandCtLenFt)
        // rather than overwriting islandFtForCt, since islandFtForCt alone
        // is still what the line-item label below shows as "the island's
        // cabinet footage."
        const islandCtLenFt = islandDwForCt ? islandFtForCt + 2 : islandFtForCt;
        const islandCtDepthIn = islandDoubleForCt ? 39 : 25.5;
        const totalCtFt = baseCtFt + islandCtLenFt;
        if (totalCtFt > 0) {
          // linFt stays the wall-run footage only (base cabinets + dishwasher
          // + extra) — used for the backsplash calc and the "lin ft" shown
          // in the label, since a freestanding island has no wall behind it
          // to backsplash against.
          const linFt = baseCtFt;
          const sqft  = (baseCtFt * (ctDepth/12)) + (islandCtLenFt * (islandCtDepthIn/12)); ctSqftSum += sqft; ctLfSum += baseCtFt + islandCtLenFt;
          // A lin-ft-priced material's rate assumes material runs at the
          // standard ctDepth per linear foot — an island at a different
          // depth needs its footage scaled to match (39"/25.5" ≈ 1.53× for
          // a double-row island) so lin-ft-priced materials aren't
          // undercharged for the extra width, same as sqft-priced materials
          // already are via the depth difference above. Used for lin-ft
          // pricing, edge/cutout addons, and linft-unit removal — NOT for
          // the backsplash calc, which stays on linFt (wall-run only).
          const pricingLinFt = baseCtFt + (islandCtLenFt * (islandCtDepthIn / ctDepth));
          const mat   = gv(matId);
          const si    = gv(ctSiId);
          const m     = mat === 'none' ? null : (CT_MAT[mat] || null);
          if (m) {
            // Real (unclamped) cost for this run — the minimum, if any, is
            // applied once at the end against this material's pooled total
            // across every counter/run in this project type, not here.
            const supplyCost = m.supplyUnit  === 'lin ft' ? pricingLinFt*m.ps : sqft*m.ps;
            const installCost = (si==='install' ? (m.installUnit==='lin ft' ? pricingLinFt*m.pi : sqft*m.pi) : 0) * installMult;
            const pool = poolFor(mat, m);
            pool.rawSupply += supplyCost; pool.hasSupply = true;
            if (si==='install') { pool.rawInstall += installCost; pool.hasInstall = true; }
            const bsVal = gv(bsId);
            const bsOpt = (bsVal && bsVal!=='none') ? bsOptionsFor(m)[parseInt(bsVal,10)] : null;
            // Backsplash only runs along walls — add 2 ft per side splash, then
            // net out any feet the customer flagged as islands or other runs
            // without backsplash. Mirrors the live readout in mqRefreshBsFt.
            const bsLinFt = Math.max(0, (linFt + gn(bsSidesId, 0)*2) - gn(bsSubtractId, 0));
            let bsCost = 0;
            if (bsOpt && bsLinFt > 0) {
              const heightIn = bsOpt.heightIn || 4;
              const bsSqft   = bsLinFt * (heightIn/12);
              const bsRate   = bsOpt.supplyRate!=null ? bsOpt.supplyRate : m.ps;
              const bsSupplyUnit  = bsOpt.supplyUnit  || m.supplyUnit  || 'sqft';
              const bsInstallUnit = bsOpt.installUnit || m.installUnit || 'lin ft';
              const bsSupply  = bsSupplyUnit  === 'lin ft' ? bsLinFt*bsRate : bsSqft*bsRate;
              const bsInstall = (si==='install' ? (bsInstallUnit === 'lin ft' ? bsLinFt*(bsOpt.installRate||0) : bsSqft*(bsOpt.installRate||0)) : 0) * installMult;
              bsCost = bsSupply + bsInstall;
            }
            const coChecked = document.getElementById(coId)?.checked;
            const cutoutCost = coChecked ? cutoutOptionsFor(m).reduce((sum,o,i)=>sum+gn(`${cutsId}-q-${i}`)*(o.rate||0),0) : 0;
            const removalChecked = gv(removalId) === 'yes';
            const removalCost = removalChecked ? (m.removalUnit==='linft' ? pricingLinFt : sqft) * (m.removalRate||0) : 0;
            const addonsRes = ctAddonsCost(m, `mq-${prefix}-cab-edge-sel`, `mq-${prefix}-cab-addons-a`, pricingLinFt, sqft, ctDepth);
            const cost = supplyCost + installCost + bsCost + cutoutCost + removalCost + addonsRes.cost;
            sub += cost;
            lines.push({label:`Cabinet run — ${m.label} (${linFt} lin ft${islandCtLenFt>0?` + ${islandCtLenFt} ft island${islandDwForCt?' w/ dishwasher':''}, ${islandDoubleForCt?'double-row':'single-row'}`:''}, ~${Math.round(sqft*10)/10} sqft) · ${si==='install'?'Supply + install':'Supply only'}${(bsOpt&&bsLinFt>0)?` + backsplash (${bsOpt.label}, ${bsLinFt} lin ft)`:''}${removalChecked?' + removal':''}${addonsRes.labelParts.length?` + ${addonsRes.labelParts.join(', ')}`:''}`, cost:Math.round(cost)});
          }
        }
      }

      Object.keys(surfs[prefix]).forEach(id=>{
        if(!document.getElementById('mqsc-'+id)) return;
        const mat=gv('mqsm-'+id);
        if (mat === 'none') return; // customer explicitly chose no countertop for this surface
        const siOv=gv('mqssi-'+id), si=siOv==='inherit'?gv(ctSiId):(siOv||'supply');
        const m=CT_MAT[mat]||null;
        if (!m) return;
        const legs=mqSurfGetLegs(id);
        const totalLen=legs.reduce((a,b)=>a+b,0);
        const d=gn('mqsd-'+id,ctDepth);
        // Same L/U/multi-section overlap correction as mqCalcSurfDims'
        // live preview — see that function's comment for the reasoning.
        const corners=Math.max(0,legs.length-1);
        const sqft=Math.max(0,(totalLen*(d||ctDepth))-(corners*(d||ctDepth)*(d||ctDepth)))/144; ctSqftSum += sqft; ctLfSum += totalLen/12;
        const linFt=totalLen/12;
        // Real (unclamped) cost for this surface — pooled into this
        // material's running total below, same as the cabinet-run block
        // above, so the minimum (if any) applies once across every counter
        // of this material rather than per surface. Only pooled once the
        // customer has actually entered a size (totalLen > 0) — a surface
        // card added but with every section still blank shouldn't nudge
        // the pool toward a minimum charge for a counter that isn't
        // really there yet.
        const supplyCost = m.supplyUnit  === 'lin ft' ? linFt*m.ps : sqft*m.ps;
        const installCost = (si==='install' ? (m.installUnit==='lin ft' ? linFt*m.pi : sqft*m.pi) : 0) * installMult;
        if (totalLen > 0) {
          const pool = poolFor(mat, m);
          pool.rawSupply += supplyCost; pool.hasSupply = true;
          if (si==='install') { pool.rawInstall += installCost; pool.hasInstall = true; }
        }
        const bsVal = gv('mqsbs-'+id);
        const bsOpt = (bsVal && bsVal!=='none') ? bsOptionsFor(m)[parseInt(bsVal,10)] : null;
        // Backsplash only runs along walls — add 2 ft per side splash, then net
        // out any feet flagged as no-backsplash. Mirrors mqRefreshSurfBsFt.
        const bsLinFt = Math.max(0, (linFt + gn(`mqs-bs-sides-${id}`, 0)*2) - gn(`mqs-bs-subtract-${id}`, 0));
        let bsCost = 0;
        if (bsOpt && bsLinFt > 0) {
          const heightIn = bsOpt.heightIn || 4;
          const bsSqft   = bsLinFt*(heightIn/12);
          const bsRate   = bsOpt.supplyRate!=null ? bsOpt.supplyRate : m.ps;
          const bsSupplyUnit  = bsOpt.supplyUnit  || m.supplyUnit  || 'sqft';
          const bsInstallUnit = bsOpt.installUnit || m.installUnit || 'lin ft';
          const bsSupply  = bsSupplyUnit  === 'lin ft' ? bsLinFt*bsRate : bsSqft*bsRate;
          const bsInstall = (si==='install' ? (bsInstallUnit === 'lin ft' ? bsLinFt*(bsOpt.installRate||0) : bsSqft*(bsOpt.installRate||0)) : 0) * installMult;
          bsCost = bsSupply + bsInstall;
        }
        const removalChecked = gv('mqsrm-'+id) === 'yes';
        const removalCost = removalChecked ? (m.removalUnit==='linft' ? linFt : sqft) * (m.removalRate||0) : 0;
        const cost = supplyCost+installCost+bsCost+removalCost
          +(document.getElementById('mqsco-'+id)?.checked?cutoutOptionsFor(m).reduce((sum,o,i)=>sum+gn(`mqscuts-${id}-q-${i}`)*(o.rate||0),0):0);
        const addonsRes = ctAddonsCost(m, `mqs-edge-${id}-sel`, `mqs-addons-${id}-a`, linFt, sqft, d||ctDepth);
        const totalCost = cost + addonsRes.cost;
        sub+=totalCost;
        lines.push({label:`${gv('mqsn-'+id)||'Surface'} — ${m.label} (${Math.round(sqft*10)/10} sqft, ${Math.round(linFt*10)/10} lin ft) · ${si==='install'?'Supply + install':'Supply only'}${(bsOpt&&bsLinFt>0)?` + backsplash (${bsOpt.label}, ${Math.round(bsLinFt*10)/10} lin ft)`:''}${removalChecked?' + removal':''}${addonsRes.labelParts.length?` + ${addonsRes.labelParts.join(', ')}`:''}`,cost:Math.round(totalCost)});
      });

      // Settle every material's minimum against its pooled total from
      // every counter/run above — every real counter's own line already
      // shows its true cost, so this only adds a line (and the difference
      // to sub) when the combined total across that material's counters
      // still falls short of the shop's minimum.
      Object.values(minPools).forEach(pool => {
        if (pool.hasSupply && pool.m.min > 0 && pool.rawSupply < pool.m.min) {
          const adj = pool.m.min - pool.rawSupply;
          sub += adj;
          lines.push({label:`${pool.m.label} — minimum charge (supply)`, cost:Math.round(adj)});
        }
        if (pool.hasInstall && pool.m.installMin > 0 && pool.rawInstall < pool.m.installMin) {
          const adj = pool.m.installMin - pool.rawInstall;
          sub += adj;
          lines.push({label:`${pool.m.label} — minimum charge (install)`, cost:Math.round(adj)});
        }
      });

      // Dec 5: the shop's own countertop steps (Countertops tab + the
      // countertop part of the Both tab).
      if (prefix === 'ct' || prefix === 'b') {
        const ccCt = window.mqCcCost ? window.mqCcCost(prefix, { ctSqft: ctSqftSum, ctLf: ctLfSum, instAdjPct: installAdjPct, base: sub }, 'ct') : { total: 0, lines: [] };
        if (ccCt.lines.length) { lines.push(...ccCt.lines); sub += ccCt.total; }
      }
      const totalMult = (100 + totalAdjPct) / 100;
      const total = sub * totalMult;
      lines.push({label:'Subtotal (before tax)',cost:Math.round(total),bold:true});
      return mqApplyDiscount({lines,sub:Math.round(total),total:Math.round(total),low:Math.round(total*(window._mqRangeLow||0.95)/10)*10,high:Math.round(total*(window._mqRangeHigh||1.20)/10)*10});
    }

    // One of the shop's own quote types: its steps' prices (the custom
    // pricing categories assigned to it), with the project type's %
    // adjustments — Items % / Installation % on options set to use them,
    // Total % on everything — then the same range, discount and rounding as
    // every other quote.
    function calcQt(prefix) {
      const q = mqQtOfPrefix(prefix);
      const roomId = gv(`mq-${prefix}-room`);
      const roomObj = (window._mqRoomTypes||[]).find(r => r.id === roomId && r.forQt);
      const matAdjPct = roomObj ? (parseFloat(roomObj.materialAdjPct) || 0) : 0;
      const instAdjPct = roomObj ? (parseFloat(roomObj.installAdjPct) || 0) : 0;
      const totalAdjPct = roomObj ? (parseFloat(roomObj.totalAdjPct) || 0) : 0;
      const lines = [];
      const specTotal = mqSpecCost(prefix, lines); // specialty items picked for this quote type's project types
      const ccRes = window.mqCcCost ? window.mqCcCost(prefix, { matAdjPct, instAdjPct, base: 0 }) : { total: 0, lines: [] };
      lines.push(...ccRes.lines);
      // Countertop step: the same countertop pricing as the Countertops tab
      // (before any discount — that comes off the whole quote below).
      let ctTotal = 0;
      const ctSecQ = document.getElementById(`mq-${prefix}-ct-surfaces-sec`);
      if (document.getElementById(`mq-${prefix}-ct-surfaces`) && !(ctSecQ && ctSecQ.style.display === 'none')) {
        const ctR = calcCountertop(prefix);
        ctTotal = ctR.discount ? ctR.discount.preTotal : (ctR.total || 0);
        lines.push(...(ctR.lines || []).filter(l => !l.bold));
      }
      const total = (specTotal + ccRes.total + ctTotal) * (100 + totalAdjPct) / 100;
      lines.push({label:'Subtotal (before tax)',cost:Math.round(total),bold:true});
      const low = Math.round(total*(window._mqRangeLow||0.95)/10)*10, high = Math.round(total*(window._mqRangeHigh||1.20)/10)*10;
      const qtName = q ? q.name : 'Quote';
      const roomName = roomObj ? roomObj.name : '';
      // Cart / lead label: "Refacing · Kitchen" (just the one name when the
      // project type already says it, or there's no project type).
      const cartLabel = !roomName ? qtName : (roomName.toLowerCase().includes(qtName.toLowerCase()) ? roomName : `${qtName} · ${roomName}`);
      const si = gv(`mq-${prefix}-si`) || 'supply';
      return mqApplyDiscount({ lines, sub: Math.round(total), total: Math.round(total), low, high, roomLabel: cartLabel, roomName, cartLabel, qtName, si, hasLines: lines.length > 0 });
    }
    window._mqCalcQt = calcQt;
    function mqQtResultSub(prefix, r) {
      const q = mqQtOfPrefix(prefix);
      const hasSi = !!document.getElementById(`mq-${prefix}-si`);
      // The title already names the project type, so this just adds the
      // Supply + install answer (or the quote type's own short line).
      if (hasSi) return r.si === 'install' ? 'Supply + install' : 'Supply only';
      return (q && q.sub) || '';
    }

    function renderResult(rangeEl,listEl,result,prefix){
      mqRefreshBallparkWording(prefix);
      document.getElementById(rangeEl).textContent=mqFmtPrice(prefix, result.low, result.high, result.total);
      const ul=document.getElementById(listEl);ul.innerHTML='';
      const priced = mqShouldShowLinePrices(prefix);
      const sorted = priced ? mqPricedLines(result.lines, result.total).sort((a, b) => (a.adj - b.adj) || (b.cost - a.cost)) : [...result.lines].filter(l=>!l.bold).sort((a,b)=>b.cost-a.cost);
      // Nov 19 (Jordan): photo thumbnails on each line — Focused first, Classic too since Nov 22.
      if (true) { mqFxThumbLines(ul, sorted, priced); mqRenderDiscountBox(prefix, result.discount, result.low, result.high, result.total); return; }
      sorted.forEach(l=>{
        const li=document.createElement('li');
        li.innerHTML = priced
          ? `<span class="mq-li-lbl" style="${l.adj ? 'color:#6b7280' : ''}">${l.adj ? '' : '✓ '}${l.label}</span><span class="mq-li-amt" style="float:right;font-weight:600;color:#111827;margin-left:12px">${l.included ? 'Included' : mqLineAmt(l.cost)}</span>`
          : `<span class="mq-li-lbl">✓ ${l.label}</span>`;
        ul.appendChild(li);
      });
      mqRenderDiscountBox(prefix, result.discount, result.low, result.high, result.total);
    }
    // Refreshes the full results breakdown for whichever tab is currently
    // showing one — reuses the exact same calc + render logic Calculate
    // itself uses, just skipping the lead popup/loading spinner/scroll.
    // Only touches a tab's results panel if it's actually visible (no point
    // silently rebuilding a hidden panel on every keystroke elsewhere), and
    // returns the new range so the sticky bar can stay in sync off the same
    // single calculation pass rather than computing everything twice.
    window._mqRefreshResultsPanel = function(prefix) {
      if (prefix === 'c') {
        const panel = document.getElementById('mq-c-result');
        if (!panel || !panel.classList.contains('show')) return null;
        const r = calcCabinet('c');
        const titleEl = document.getElementById('mq-c-res-title');
        if (titleEl) titleEl.textContent = r.roomLabel + ' cabinet estimate';
        const subEl = document.getElementById('mq-c-res-sub');
        if (subEl) subEl.textContent = `${r.uFt} ft uppers · ${r.bFt} ft bases · ${r.si==='install'?'Supply + install':'Supply only'}`;
        renderResult('mq-c-res-range','mq-c-line-items', r, 'c');
        mqUpdateFinancingBox('c', r.low, r.high, r.total);
        return { low: r.low, high: r.high, total: r.total, label: r.roomLabel };
      }
      if (prefix === 'ct') {
        const panel = document.getElementById('mq-ct-result');
        if (!panel || !panel.classList.contains('show')) return null;
        const r = calcCountertop('ct');
        const active = Object.keys(surfs['ct']).filter(id => document.getElementById('mqsc-'+id)).length;
        const subEl = document.getElementById('mq-ct-res-sub');
        if (subEl) subEl.textContent = `${active} surface(s)`;
        renderResult('mq-ct-res-range','mq-ct-line-items', r, 'ct');
        mqUpdateFinancingBox('ct', r.low, r.high, r.total);
        return { low: r.low, high: r.high, total: r.total, label: 'Countertops' };
      }
      if (mqIsQt(prefix)) {
        const panel = document.getElementById(`mq-${prefix}-result`);
        if (!panel || !panel.classList.contains('show')) return null;
        const r = calcQt(prefix);
        const subEl = document.getElementById(`mq-${prefix}-res-sub`);
        if (subEl) subEl.textContent = mqQtResultSub(prefix, r);
        renderResult(`mq-${prefix}-res-range`, `mq-${prefix}-line-items`, r, prefix);
        mqUpdateFinancingBox(prefix, r.low, r.high, r.total);
        return { low: r.low, high: r.high, total: r.total, label: r.cartLabel };
      }
      if (prefix === 'b') {
        const panel = document.getElementById('mq-b-result');
        if (!panel || !panel.classList.contains('show')) return null;
        const cab = calcCabinet('b'), ct = calcCountertop('b');
        const cabRows = document.getElementById('mq-b-cab-rows');
        if (cabRows) {
          cabRows.innerHTML = '';
          mqFillCombinedRows(cabRows, cab.lines, cab.total);
        }
        const ctRows = document.getElementById('mq-b-ct-rows');
        if (ctRows) {
          ctRows.innerHTML = '';
          mqFillCombinedRows(ctRows, ct.lines, ct.total);
          if (!ctRows.children.length) { const d=document.createElement('div'); d.className='mq-combined-row'; d.innerHTML=`<span class="mq-clbl">None selected</span>`; ctRows.appendChild(d); }
        }
        const tl = cab.low+ct.low, th = cab.high+ct.high, totalB = cab.total+ct.total;
        mqRenderDiscountBox('b', mqCombineDiscount(cab, ct), tl, th, totalB);
        const grandEl = document.getElementById('mq-b-grand');
        if (grandEl) { mqRefreshBallparkWording('b'); grandEl.textContent = mqFmtPrice('b', tl, th, totalB); }
        mqUpdateFinancingBox('b', tl, th, totalB);
        return { low: tl, high: th, total: totalB, label: cab.roomLabel || 'Cabinets + Countertops' };
      }
      return null;
    };

    window.mqCalcCabinets=()=>{
      if (window.mqRoomCheck && !window.mqRoomCheck('c')) return;
      if (window.mqCcCheckRequired && !window.mqCcCheckRequired('c')) return;
      if (!mqValidateInstallQty('c')) return;
      if (!mqValidateNotEmpty('c', calcCabinet('c'))) return;
      window.mqShowLead(async lead=>{
        window._mqLeadEmail = (lead && !lead._isSkip && lead.email) ? lead.email : (window._mqLeadEmail || '');
        document.getElementById('mq-c-calc-btn').disabled=true;
        document.getElementById('mq-c-loading').classList.add('show');
        document.getElementById('mq-c-result').classList.remove('show');
        const r=calcCabinet('c');
        document.getElementById('mq-c-res-title').textContent=r.roomLabel+' cabinet estimate';
        document.getElementById('mq-c-res-sub').textContent=`${r.uFt} ft uppers · ${r.bFt} ft bases · ${r.si==='install'?'Supply + install':'Supply only'}`;
        const vanityNoteC = document.getElementById('mq-c-vanity-note');
        // Intentionally hidden from customers — pricing still reflects the
        // room adjustment (r.hasRoomAdjustment/r.roomAdjPct), this just
        // stops announcing it in the results panel.
        if (vanityNoteC) vanityNoteC.style.display = 'none';
        renderResult('mq-c-res-range','mq-c-line-items',r,'c');
        mqUpdateFinancingBox('c', r.low, r.high, r.total);
        window.mqShowStickyBar('c', r.low, r.high, r.total);
        document.getElementById('mq-c-loading').classList.remove('show');
        document.getElementById('mq-c-result').classList.add('show');if(window.mqFxShowResults)mqFxShowResults('c');mqScrollResultsIntoView('c');
        document.getElementById('mq-c-calc-btn').disabled=false;
        if(lead) await mqSaveLeadWithCart(data,lead,'Cabinets',r.low,r.high,r.lines,r.roomLabel,r.total,'c');
      });
    };

    // Calculate on one of the shop's own quote types — same flow as Cabinets.
    window.mqCalcQt=(prefix)=>{
      if (window.mqRoomCheck && !window.mqRoomCheck(prefix)) return;
      if (window.mqCcCheckRequired && !window.mqCcCheckRequired(prefix)) return;
      if (!mqValidateInstallQty(prefix)) return;
      const dry = calcQt(prefix);
      if (!(dry.total > 0) && !dry.hasLines) {
        const btn = document.getElementById(`mq-${prefix}-calc-btn`);
        if (btn) { btn.classList.remove('mq-needs-choice'); void btn.offsetWidth; btn.classList.add('mq-needs-choice'); btn.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => btn.classList.remove('mq-needs-choice'), 700); }
        const msgEl = document.getElementById(`mq-${prefix}-empty-calc-msg`);
        if (msgEl) { msgEl.style.display = 'block'; clearTimeout(msgEl._mqHideTimer); msgEl._mqHideTimer = setTimeout(() => { msgEl.style.display = 'none'; }, 5000); }
        return;
      }
      window.mqShowLead(async lead=>{
        window._mqLeadEmail = (lead && !lead._isSkip && lead.email) ? lead.email : (window._mqLeadEmail || '');
        const btn = document.getElementById(`mq-${prefix}-calc-btn`);
        if (btn) btn.disabled = true;
        document.getElementById(`mq-${prefix}-loading`).classList.add('show');
        document.getElementById(`mq-${prefix}-result`).classList.remove('show');
        const r = calcQt(prefix);
        document.getElementById(`mq-${prefix}-res-title`).textContent = r.cartLabel + ' estimate';
        document.getElementById(`mq-${prefix}-res-sub`).textContent = mqQtResultSub(prefix, r);
        renderResult(`mq-${prefix}-res-range`, `mq-${prefix}-line-items`, r, prefix);
        mqUpdateFinancingBox(prefix, r.low, r.high, r.total);
        window.mqShowStickyBar(prefix, r.low, r.high, r.total);
        document.getElementById(`mq-${prefix}-loading`).classList.remove('show');
        document.getElementById(`mq-${prefix}-result`).classList.add('show');if(window.mqFxShowResults)mqFxShowResults(prefix);mqScrollResultsIntoView(prefix);
        if (btn) btn.disabled = false;
        if(lead) await mqSaveLeadWithCart(data,lead,r.qtName,r.low,r.high,r.lines,r.cartLabel,r.total,prefix);
      });
    };

    window.mqCalcCountertops=()=>{
      if (window.mqRoomCheck && !window.mqRoomCheck('ct')) return;
      if (window.mqCcCheckRequired && !window.mqCcCheckRequired('ct')) return;
      const hasSurfaces=Object.keys(surfs['ct']).filter(id=>document.getElementById('mqsc-'+id)).length>0;
      if(!hasSurfaces){alert('Please add at least one surface.');return;}
      if (!mqValidateNotEmpty('ct', calcCountertop('ct'))) return;
      window.mqShowLead(async lead=>{
        window._mqLeadEmail = (lead && !lead._isSkip && lead.email) ? lead.email : (window._mqLeadEmail || '');
        document.getElementById('mq-ct-calc-btn').disabled=true;
        document.getElementById('mq-ct-loading').classList.add('show');
        document.getElementById('mq-ct-result').classList.remove('show');
        setTimeout(async()=>{
          const r=calcCountertop('ct');
          const active=Object.keys(surfs['ct']).filter(id=>document.getElementById('mqsc-'+id)).length;
          document.getElementById('mq-ct-res-sub').textContent=`${active} surface(s)`;
          renderResult('mq-ct-res-range','mq-ct-line-items',r,'ct');
          mqUpdateFinancingBox('ct', r.low, r.high, r.total);
          window.mqShowStickyBar('ct', r.low, r.high, r.total);
          document.getElementById('mq-ct-loading').classList.remove('show');
          document.getElementById('mq-ct-result').classList.add('show');if(window.mqFxShowResults)mqFxShowResults('ct');mqScrollResultsIntoView('ct');
          document.getElementById('mq-ct-calc-btn').disabled=false;
          if(lead) await mqSaveLeadWithCart(data,lead,'Countertops',r.low,r.high,r.lines,'',r.total,'ct');
        },900);
      });
    };

    window.mqCalcBoth=()=>{
      if (window.mqRoomCheck && !window.mqRoomCheck('b')) return;
      if (window.mqCcCheckRequired && !window.mqCcCheckRequired('b')) return;
      if (!mqValidateInstallQty('b')) return;
      const dryCab=calcCabinet('b'), dryCt=calcCountertop('b');
      if (!mqValidateNotEmpty('b', { low: dryCab.low+dryCt.low, high: dryCab.high+dryCt.high })) return;
      window.mqShowLead(async lead=>{
        window._mqLeadEmail = (lead && !lead._isSkip && lead.email) ? lead.email : (window._mqLeadEmail || '');
        document.getElementById('mq-b-calc-btn').disabled=true;
        document.getElementById('mq-b-loading').classList.add('show');
        document.getElementById('mq-b-result').classList.remove('show');
        setTimeout(async()=>{
          const cab=calcCabinet('b'),ct=calcCountertop('b');
          const vanityNoteB = document.getElementById('mq-b-vanity-note');
          // Intentionally hidden from customers — pricing still reflects the
          // room adjustment (cab.hasRoomAdjustment/cab.roomAdjPct), this just
          // stops announcing it in the results panel.
          if (vanityNoteB) vanityNoteB.style.display = 'none';
          const cabRows=document.getElementById('mq-b-cab-rows');cabRows.innerHTML='';
          mqFillCombinedRows(cabRows, cab.lines, cab.total);
          const ctRows=document.getElementById('mq-b-ct-rows');ctRows.innerHTML='';
          mqFillCombinedRows(ctRows, ct.lines, ct.total);
          if(!ctRows.children.length){const d=document.createElement('div');d.className='mq-combined-row';d.innerHTML=`<span class="mq-clbl">None selected</span>`;ctRows.appendChild(d);}
          const tl=cab.low+ct.low,th=cab.high+ct.high,totalB=cab.total+ct.total;
          mqRenderDiscountBox('b', mqCombineDiscount(cab, ct), tl, th, totalB);
          mqRefreshBallparkWording('b');
          document.getElementById('mq-b-grand').textContent=mqFmtPrice('b', tl, th, totalB);
          mqUpdateFinancingBox('b', tl, th, totalB);
          window.mqShowStickyBar('b', tl, th, totalB);
          document.getElementById('mq-b-loading').classList.remove('show');
          document.getElementById('mq-b-result').classList.add('show');if(window.mqFxShowResults)mqFxShowResults('b');mqScrollResultsIntoView('b');
          document.getElementById('mq-b-calc-btn').disabled=false;
          if(lead) await mqSaveLeadWithCart(data,lead,'Cabinets + Countertops',tl,th,[{label:'Cabinets',header:true,priced:mqShouldShowLinePrices('b'),secTotal:cab.total},...cab.lines,{label:'Countertops',header:true,priced:mqShouldShowLinePrices('b'),secTotal:ct.total},...ct.lines],cab.roomLabel,totalB,'b');
        },1200);
      });
    };

    // Small inline line-diagrams for the 3 quick-pick countertop shapes —
    // plain SVG outlines, no image/library needed, `stroke="currentColor"`
    // so they pick up the button's own text color (gray normally, brand
    // blue once picked) — just enough for a customer to tell L from U from
    // Straight at a glance instead of only reading the label.
    // Sized up (36px, was 28px) and numbered per-leg to match the numbered
    // section inputs below them — a customer can now see at a glance which
    // typed length maps to which part of the shape, not just guess from
    // top-to-bottom order.
    const MQ_SHAPE_ICON_STRAIGHT = '<svg width="36" height="24" viewBox="0 0 36 24" fill="none"><rect x="3" y="8" width="30" height="8" rx="1" stroke="currentColor" stroke-width="2"/><text x="18" y="14.5" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">1</text></svg>';
    const MQ_SHAPE_ICON_L = '<svg width="36" height="36" viewBox="0 0 34 34" fill="none"><path d="M3 3 L12 3 L12 21 L31 21 L31 31 L3 31 Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><text x="7.5" y="14" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">1</text><text x="21" y="27.5" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">2</text></svg>';
    const MQ_SHAPE_ICON_U = '<svg width="36" height="36" viewBox="0 0 34 34" fill="none"><path d="M3 3 L12 3 L12 17 L22 17 L22 3 L31 3 L31 31 L3 31 Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><text x="7.5" y="25" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">1</text><text x="17" y="27.5" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">2</text><text x="26.5" y="25" font-size="8" fill="currentColor" text-anchor="middle" font-weight="700">3</text></svg>';
    function mqShapeBtnHtml(id, legs, label, icon) {
      return `<button type="button" class="mq-shape-btn" id="mqs-shapebtn-${id}-${legs}" onclick="mqSurfSetShape('${id}',${legs})">${icon}<span>${label}</span></button>`;
    }
    // Plain (no corner-number) versions of the same 3 shape outlines,
    // used for the small live "what does this surface look like" preview
    // shown on the open card's header and on its collapsed summary row —
    // Jordan asked for the Countertops section to feel as visual as the
    // Cabinets tab ("so much nice images"), plus a photo of the chosen
    // material once one's picked (reusing the same photoUrl already shown
    // on the Material picker's own chips, so no new image assets needed).
    const MQ_SHAPE_ICON_STRAIGHT_PLAIN = '<svg viewBox="0 0 36 24" fill="none"><rect x="3" y="8" width="30" height="8" rx="1" stroke="currentColor" stroke-width="2.4"/></svg>';
    const MQ_SHAPE_ICON_L_PLAIN = '<svg viewBox="0 0 34 34" fill="none"><path d="M3 3 L12 3 L12 21 L31 21 L31 31 L3 31 Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>';
    const MQ_SHAPE_ICON_U_PLAIN = '<svg viewBox="0 0 34 34" fill="none"><path d="M3 3 L12 3 L12 17 L22 17 L22 3 L31 3 L31 31 L3 31 Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>';
    function mqSurfShapeIcon(legCount) {
      return legCount===1 ? MQ_SHAPE_ICON_STRAIGHT_PLAIN : legCount===2 ? MQ_SHAPE_ICON_L_PLAIN : MQ_SHAPE_ICON_U_PLAIN;
    }
    // Builds the inner HTML for one of these preview boxes: the chosen
    // material's real photo filling the box with a small shape-outline
    // badge in the corner once a material's picked, or just the shape
    // outline centered on its own before that (a surface always has SOME
    // shape from the moment it's created, but no material until chosen).
    function mqSurfPreviewHtml(id) {
      const legCount = Math.max(1, mqSurfGetLegs(id).length);
      const shapeIcon = mqSurfShapeIcon(legCount);
      const matVal = gv(`mqsm-${id}`);
      const matEntry = (matVal && matVal !== 'none') ? (CT_MAT[matVal] || null) : null;
      const matPhoto = matEntry ? (matEntry.photoUrl || '') : '';
      return { shapeIcon, matPhoto };
    }
    // Refreshes the live preview on the OPEN card's header — called on
    // creation and again any time the shape, section lengths, or material
    // change, so it always reflects what's currently picked rather than
    // going stale the moment someone edits a field.
    window.mqSurfUpdatePreview = (id) => {
      const el = document.getElementById(`mqs-preview-${id}`);
      if (!el) return;
      const { shapeIcon, matPhoto } = mqSurfPreviewHtml(id);
      el.innerHTML = matPhoto
        ? `<img class="mq-surface-preview-photo" src="${matPhoto}" alt="" onerror="this.remove()"/><div class="mq-surface-preview-shape">${shapeIcon}</div>`
        : `<div class="mq-surface-preview-shape mq-surface-preview-shape-solo">${shapeIcon}</div>`;
    };
    // A countertop surface is 1, 2, or 3 straight "sections," each measured
    // to its own outside corner (standard countertop-trade convention) —
    // count is fixed by whichever shape a customer picks: Straight = 1,
    // L-Shape = 2, U-Shape = 3. This builds one section's input row.
    function mqSurfLegRowHtml(id, i, val) {
      return `<div class="mq-leg-row">
        <div style="display:flex;align-items:center"><input type="number" id="mqsw-${id}-${i}" placeholder="e.g. 120" value="${val||''}" oninput="mqCalcSurfDims('${id}')" style="width:150px;min-width:0"/>${calcBtn(`mqsw-${id}-${i}`, 'inches', 'Section length')}</div>
        <span style="font-size:13px;color:#6b7280;white-space:nowrap">Section ${i+1}</span>
      </div>`;
    }
    // Renders exactly `values.length` section rows (1-3) and syncs which
    // shape button shows as picked.
    function mqSurfRenderLegValues(id, values) {
      const wrap = document.getElementById(`mqs-legs-${id}`);
      if (!wrap) return;
      const n = Math.max(1, Math.min(3, values.length));
      const vals = values.slice(0, n);
      wrap.innerHTML = vals.map((v,i) => mqSurfLegRowHtml(id, i, v)).join('');
      [1,2,3].forEach(k => {
        const btn = document.getElementById(`mqs-shapebtn-${id}-${k}`);
        if (btn) btn.classList.toggle('active', k === n);
      });
      mqCalcSurfDims(id);
    }
    // Switches to `count` sections (1/2/3), preserving whatever a customer
    // already typed for sections that survive the switch — picking L then U
    // keeps section 1 & 2's numbers instead of clearing everything.
    function mqSurfRenderLegs(id, count) {
      const wrap = document.getElementById(`mqs-legs-${id}`);
      const existing = wrap ? Array.from(wrap.querySelectorAll('input')).map(inp => inp.value) : [];
      const n = Math.max(1, Math.min(3, count));
      mqSurfRenderLegValues(id, Array.from({length:n}, (_,i) => existing[i] || ''));
    }
    window.mqSurfSetShape = (id, legs) => mqSurfRenderLegs(id, legs);
    // Reads every section-length input for a surface, in DOM order, as
    // numbers (blank/invalid → 0). Shared by the live-preview calc
    // (mqCalcSurfDims), the real pricing pass (calcCountertop), and the
    // backsplash-footage readout (mqRefreshSurfBsFt) so all three always
    // agree on what's actually been typed in.
    function mqSurfGetLegs(id) {
      return Array.from(document.querySelectorAll(`#mqs-legs-${id} input`)).map(inp => parseFloat(inp.value) || 0);
    }
    // Re-derives every surface card's numbered circle badge from its
    // actual position in the list (1st, 2nd, 3rd...) — same pattern
    // already used for tall cabinets (renumberTallCabs). Needed because
    // the badge was previously just whatever surfCounts[prefix] happened
    // to be at creation time, and that counter never resets and keeps
    // climbing across tab switches (each restore recreates surfaces from
    // scratch through addSurfaceInternal, burning more counter values
    // every round trip) — so a customer's "Surface 2" could come back
    // showing "4" after leaving and returning to a tab, even though it's
    // still the 2nd surface in the list. Jordan: "it shows it as number
    // 2. but then if i skip over to both tab... and then come back to
    // countertops only it shows the 2 as 4 now."
    function mqRenumberSurfaces(prefix) {
      const containerId = prefix==='ct' ? 'mq-ct-surfaces' : 'mq-'+prefix+'-ct-surfaces';
      const container = document.getElementById(containerId);
      if (!container) return;
      container.querySelectorAll('.mq-surface-num').forEach((el,i) => { el.textContent = i+1; });
    }
    function addSurfaceInternal(prefix,name){
      surfCounts[prefix]++;
      const id=`s${prefix}${surfCounts[prefix]}`;
      surfs[prefix][id]=1;
      const hasCtInstall = hasCountertopInstall();
      const n=name||`Surface ${surfCounts[prefix]}`;
      const containerId=prefix==='ct'?'mq-ct-surfaces':'mq-'+prefix+'-ct-surfaces';
      // Jordan: "when a new surface i added i want it to carry over
      // whatever the install selections were and the removal selections,
      // because they will likely be the same.. so just by default when
      // they add another surface it will have that install and removal
      // selection the same as the first surface automatically." Later
      // extended to also carry the material and backsplash selections for
      // the same reason ("so they dint have to remember to reinput them").
      // Read straight off the DOM (not a stored JS value) so this always
      // reflects whatever the first surface is CURRENTLY set to, even if
      // it was changed after being added. A brand new project's very first
      // surface has no earlier surface to copy from, so all four stay null
      // and each field simply falls back to its normal default, exactly as
      // before.
      const firstSurfContainer = document.getElementById(containerId);
      const firstSiSelect = firstSurfContainer?.querySelector(`select[id^="mqssi-s${prefix}"]`);
      const firstRmSelect = firstSurfContainer?.querySelector(`select[id^="mqsrm-s${prefix}"]`);
      const firstMatSelect = firstSurfContainer?.querySelector(`select[id^="mqsm-s${prefix}"]`);
      const firstBsSelect = firstSurfContainer?.querySelector(`select[id^="mqsbs-s${prefix}"]`);
      const carrySi = firstSiSelect ? firstSiSelect.value : null;
      const carryRm = firstRmSelect ? firstRmSelect.value : null;
      const carryMat = firstMatSelect ? firstMatSelect.value : null;
      const carryBs = firstBsSelect ? firstBsSelect.value : null;
      const card=document.createElement('div');
      card.className='mq-surface-card';card.id='mqsc-'+id;card.dataset.prefix=prefix;
      card.innerHTML=`
        <div class="mq-surface-header">
          <div class="mq-surface-num">${surfCounts[prefix]}</div>
          <div class="mq-surface-preview" id="mqs-preview-${id}"></div>
          <input id="mqsn-${id}" value="${n}" style="font-size:16px;font-weight:500;color:#111;background:none;border:none;outline:none;flex:1;font-family:inherit"/>
          <button class="mq-remove-btn" onclick="mqRemoveSurf('${prefix}','${id}')">Remove</button>
        </div>
        <div class="mq-field" style="margin-bottom:1rem"><label class="mq-label">Material</label>
          ${pickerRow(`mqsm-${id}`, ctMatItems(), null, 'countertop')}
          <select id="mqsm-${id}" onchange="mqRefreshBsOpts('mqsm-${id}','mqsbs-${id}');mqRefreshCutoutOpts('mqsm-${id}','mqscuts-${id}');mqRefreshCtAddons('mqsm-${id}','mqs-edge-${id}','mqs-addons-${id}');mqRefreshSurfBsFt('${id}');mqSurfUpdatePreview('${id}')" style="display:none">${ctMatOpts()}</select></div>
        <div class="mq-field" style="margin-bottom:0.75rem">
          <label class="mq-label">Shape</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${mqShapeBtnHtml(id,1,'Straight',MQ_SHAPE_ICON_STRAIGHT)}
            ${mqShapeBtnHtml(id,2,'L-Shape',MQ_SHAPE_ICON_L)}
            ${mqShapeBtnHtml(id,3,'U-Shape',MQ_SHAPE_ICON_U)}
          </div>
        </div>
        <div class="mq-field" style="margin-bottom:0.75rem">
          <label class="mq-label">Section length(s) (inches) — measure each section to its outside corner</label>
          <div id="mqs-legs-${id}" style="display:flex;flex-wrap:wrap;gap:12px"></div>
        </div>
        <div class="mq-grid3" style="margin-bottom:1rem">
          <div class="mq-field"><label class="mq-label">Depth (inches)</label><div style="display:flex;align-items:center"><input type="number" id="mqsd-${id}" placeholder="${ctDepth}" value="${ctDepth}" oninput="mqCalcSurfDims('${id}')" style="flex:1;min-width:0"/>${calcBtn(`mqsd-${id}`, 'inches', 'Surface depth')}</div></div>
          <div class="mq-field" style="grid-column:span 2;min-width:0"><label class="mq-label" style="color:#16a34a">Auto-calculated</label>
            <div style="font-size:14px;color:#4b5563;padding:7px 0" id="mqsdims-${id}">Enter section length(s)</div></div>
        </div>
        <div class="mq-grid2" style="margin-bottom:1rem">
          <div class="mq-field"><label class="mq-label">${hasCtInstall ? 'Install' : 'Supply'}</label>
            <select id="mqssi-${id}" style="max-width:260px;min-width:140px;box-sizing:border-box">${hasCtInstall ? `${prefix==='ct'?'':`<option value="inherit"${carrySi==='inherit'?' selected':''}>Same as project</option>`}<option value="supply"${carrySi==='supply'?' selected':''}>Supply only</option><option value="install"${carrySi==='install'?' selected':''}>Supply + install</option>` : '<option value="supply">Supply only</option>'}</select></div>
          <div class="mq-field"><label class="mq-label">Backsplash</label>
            <select id="mqsbs-${id}" style="max-width:260px;min-width:140px" onchange="mqRefreshSurfBsFt('${id}')"><option value="none">None</option></select></div>
        </div>
        ${hasCtRemoval() ? `<div class="mq-field" style="margin-bottom:1rem"><label class="mq-label">Removal of existing countertop?</label>
          <select id="mqsrm-${id}" style="max-width:260px;min-width:140px" onchange="mqSurfUpdatePreview('${id}')"><option value="no"${carryRm==='yes'?'':' selected'}>No removal needed</option><option value="yes"${carryRm==='yes'?' selected':''}>Yes — remove &amp; dispose</option></select></div>` : ''}
        <div id="mqs-edge-${id}"></div>
        <div id="mqs-addons-${id}"></div>
        <div class="mq-divider"></div>
        <label class="mq-check-row"><input type="checkbox" id="mqsco-${id}" onchange="mqTogCuts('${id}')" style="width:16px;height:16px;flex-shrink:0;accent-color:#1a1a1a"/> Cutouts needed (sink, etc.)</label>
        <div id="mqscuts-${id}" style="display:none;margin-top:8px;margin-bottom:0.75rem;padding:10px 12px;background:#f9fafb;border-radius:6px"></div>
        <div id="mqs-bsft-block-${id}" style="display:none;margin-top:8px;padding:10px 12px;background:#f0fdf4;border:1px solid #86efac;border-radius:6px">
          <div style="font-size:14px;color:#166534;margin-bottom:8px">Backsplash linear footage (auto): <strong id="mqs-bsft-auto-${id}">0</strong> ft — based on the width above.</div>
          <div style="font-size:14px;color:#166534;margin-top:8px">Backsplash footage used: <strong id="mqs-bsft-net-${id}">0</strong> ft</div>
        </div>`;
      document.getElementById(containerId)?.appendChild(card);
      mqSurfRenderLegs(id, 1);
      window.mqRefreshBsOpts(`mqsm-${id}`, `mqsbs-${id}`);
      window.mqRefreshCutoutOpts(`mqsm-${id}`, `mqscuts-${id}`);
      window.mqRefreshCtAddons(`mqsm-${id}`, `mqs-edge-${id}`, `mqs-addons-${id}`);
      window.mqRefreshSurfBsFt(id);
      window.mqSurfUpdatePreview(id);
      // Carry the material and backsplash selections over too (see comment
      // above). Material has to go through mqRestoreFieldValue rather than
      // a plain el.value= — it's a visual chip picker with a hidden
      // <select> behind it, and mqRestoreFieldValue is the same helper
      // mqRestoreFormState already uses to reselect a saved surface's
      // material chip when restoring surfaces after a tab switch, so this
      // reuses an already-proven path instead of reimplementing chip
      // selection here. Restoring material
      // re-fires its onchange cascade (mqRefreshBsOpts included), which is
      // what actually rebuilds mqsbs-${id}'s backsplash option list for
      // that material — backsplash has to be restored AFTER material, or
      // its carried-over value would have nothing valid to select yet.
      if (carryMat && carryMat !== 'none' && document.getElementById(`mqsm-${id}`)?.value !== carryMat) {
        mqRestoreFieldValue(`mqsm-${id}`, carryMat);
      }
      if (carryBs) {
        mqRestoreFieldValue(`mqsbs-${id}`, carryBs);
      }
      mqRefreshAllPickerVisibility(prefix);
      mqRenumberSurfaces(prefix);
      return id;
    }

    // Builds the one-line "Surface 1 — L-Shape · 25.7 sqft · Granite — Mid
    // · Supply + install" summary text shown once a surface is collapsed,
    // reusing whatever's already on the card (name field, the live
    // Auto-calculated readout, the chosen material/install) instead of
    // recomputing any of it separately.
    function mqSurfSummaryText(id) {
      const name = gv(`mqsn-${id}`) || 'Surface';
      const legCount = mqSurfGetLegs(id).length;
      const shapeLabel = legCount===1?'Straight':legCount===2?'L-Shape':legCount===3?'U-Shape':`${legCount}-section`;
      const dims = (document.getElementById(`mqsdims-${id}`)?.textContent||'').trim();
      const matVal = gv(`mqsm-${id}`);
      const matLabel = (matVal && matVal!=='none') ? (CT_MAT[matVal]?.label||'') : '';
      const siVal = gv(`mqssi-${id}`);
      const siLabel = siVal==='install'?'Supply + install':siVal==='inherit'?'Same as project':'Supply only';
      const parts = [shapeLabel];
      if (dims && !/enter section/i.test(dims)) parts.push(dims);
      if (matLabel) parts.push(matLabel);
      parts.push(siLabel);
      if (gv(`mqsrm-${id}`) === 'yes') parts.push('Removal');
      // Same shape-icon/material-photo pair the open card's own live
      // preview uses, so a surface looks like "the same thing" whether
      // it's expanded or tucked into its one-line summary row.
      const { shapeIcon, matPhoto } = mqSurfPreviewHtml(id);
      return { name, line: parts.join(' · '), shapeIcon, matPhoto };
    }
    // Collapses a surface's full form into a compact one-line summary row
    // sitting right where the card was — the card itself is only hidden
    // (never removed), so every pricing function that reads its inputs by
    // id keeps working exactly as before, collapsed or not.
    window.mqCollapseSurf = (id) => {
      const card = document.getElementById('mqsc-'+id);
      if (!card || card.style.display === 'none') return;
      const prefix = card.dataset.prefix;
      const { name, line, shapeIcon, matPhoto } = mqSurfSummaryText(id);
      const media = matPhoto
        ? `<div class="mq-surface-summary-media" onclick="mqExpandSurf('${id}')"><img class="mq-surface-summary-photo" src="${matPhoto}" alt="" onerror="this.remove()"/><div class="mq-surface-summary-shape">${shapeIcon}</div></div>`
        : `<div class="mq-surface-summary-media" onclick="mqExpandSurf('${id}')"><div class="mq-surface-summary-shape mq-surface-summary-shape-solo">${shapeIcon}</div></div>`;
      let row = document.getElementById('mqsr-'+id);
      if (!row) {
        row = document.createElement('div');
        row.className = 'mq-surface-summary';
        row.id = 'mqsr-'+id;
        card.parentNode.insertBefore(row, card);
      }
      row.innerHTML = `
        ${media}
        <div class="mq-surface-summary-info" onclick="mqExpandSurf('${id}')"><strong>${name}</strong> — ${line}</div>
        <div class="mq-surface-summary-actions">
          <button type="button" class="mq-summary-btn" onclick="mqExpandSurf('${id}')">Edit</button>
          <button type="button" class="mq-summary-btn mq-summary-btn-danger" onclick="mqRemoveSurf('${prefix}','${id}')">Remove</button>
        </div>`;
      row.style.display = 'flex';
      card.style.display = 'none';
      // Stored surfaces stay highlighted permanently (not just a brief
      // flash) so they're easy to spot in the list at a glance — Jordan:
      // "i want it to stay highlighted so they see it." Applies every time
      // a surface is collapsed, restore included, since it's just marking
      // "this row holds saved data," not "you just did something."
      row.classList.add('mq-just-stored');
      if (!window._mqRestoringSurfaces) {
        mqShowSurfaceToast(prefix, `${name} stored`);
      }
    };
    // Opens a surface's full form back up, collapsing whichever other
    // surface in the same list is currently open first (only one open at
    // a time keeps the list short instead of every surface's full form
    // stacking up the page).
    window.mqExpandSurf = (id) => {
      const card = document.getElementById('mqsc-'+id);
      if (!card) return;
      const container = card.parentNode;
      if (container) {
        Array.from(container.querySelectorAll('.mq-surface-card')).forEach(c => {
          if (c.id !== card.id && c.style.display !== 'none') mqCollapseSurf(c.id.replace('mqsc-',''));
        });
      }
      const row = document.getElementById('mqsr-'+id);
      if (row) row.style.display = 'none';
      card.style.display = '';
      card.scrollIntoView({behavior:'smooth', block:'nearest'});
    };
    // Shakes/highlights whichever piece(s) of the currently-open surface
    // are still missing before another surface can be added — Jordan:
    // "block them from adding a surface when they havent filled out the
    // required dimensions and or havent picked the surface type... so
    // needs to give a shake and the appropriate message." A brand-new,
    // still-empty surface always has SOME material technically selected
    // (the picker auto-selects 'none', first in the list — see
    // ctMatItems/sortBadgeAndGroupItems), so "picked the surface type" is
    // checked as "picked something other than None," not just "a value
    // exists." Same shake/highlight pattern already used for specialty
    // items and quantity fields (mqSpecModeChosen/mqValidateInstallQty)
    // and the same message-box pattern Calculate uses
    // (mqValidateNotEmpty) — just pointed at this specific surface.
    // Brief "stored"/"removed" confirmation toast for the surfaces list —
    // Jordan: "can something clean flash for a second or 2 saying 'Surface
    // 1 stored' then next one 'Surface 2 stored' ... same if they remove
    // it... 'Surface 2 removed'." Reuses whichever surface's own name field
    // is current at the moment it fires, so a renamed surface (e.g.
    // "Kitchen island") shows its real name instead of always "Surface N".
    // Lazily creates one toast element per surfaces list (ct / b) the first
    // time it's needed, right under that list, so no extra markup has to be
    // pre-declared in every tab template.
    function mqShowSurfaceToast(prefix, text) {
      const containerId = prefix==='ct' ? 'mq-ct-surfaces' : 'mq-'+prefix+'-ct-surfaces';
      const container = document.getElementById(containerId);
      if (!container || !container.parentNode) return;
      let toast = document.getElementById(`mq-${prefix}-surface-toast`);
      if (!toast) {
        toast = document.createElement('div');
        toast.className = 'mq-surface-toast';
        toast.id = `mq-${prefix}-surface-toast`;
        container.parentNode.insertBefore(toast, container.nextSibling);
      }
      clearTimeout(toast._mqHideTimer);
      toast.textContent = `✓ ${text}`;
      toast.classList.add('mq-surface-toast-show');
      toast._mqHideTimer = setTimeout(() => { toast.classList.remove('mq-surface-toast-show'); }, 1800);
    }
    function mqSurfValidateBeforeAdd(id, prefix) {
      const shake = (el) => {
        if (!el) return;
        el.classList.remove('mq-needs-choice');
        void el.offsetWidth; // restart the animation if it's already mid-shake
        el.classList.add('mq-needs-choice');
        setTimeout(() => el.classList.remove('mq-needs-choice'), 700);
      };
      const legs = mqSurfGetLegs(id);
      const missingDims = legs.length === 0 || legs.some(v => !(v > 0));
      const matVal = gv(`mqsm-${id}`);
      const missingMaterial = !matVal || matVal === 'none';
      if (!missingDims && !missingMaterial) return true;
      let scrollTarget = null;
      if (missingDims) {
        const legInputs = document.querySelectorAll(`#mqs-legs-${id} input`);
        legInputs.forEach(inp => { if (!(parseFloat(inp.value) > 0)) shake(inp); });
        scrollTarget = scrollTarget || document.getElementById(`mqs-legs-${id}`);
      }
      if (missingMaterial) {
        const matRow = document.getElementById(`mq-vprow-mqsm-${id}`);
        shake(matRow);
        scrollTarget = scrollTarget || matRow;
      }
      if (scrollTarget) scrollTarget.scrollIntoView({behavior:'smooth', block:'center'});
      const msgEl = document.getElementById(`mq-${prefix}-surface-add-msg`);
      if (msgEl) {
        msgEl.textContent = (missingDims && missingMaterial)
          ? "Please finish this surface first — enter its section length(s) and choose a material — before adding another."
          : missingDims
            ? "Please enter this surface's section length(s) before adding another."
            : "Please choose a material for this surface before adding another.";
        msgEl.style.display = 'block';
        clearTimeout(msgEl._mqHideTimer);
        msgEl._mqHideTimer = setTimeout(() => { msgEl.style.display = 'none'; }, 5000);
      }
      return false;
    }
    window.mqAddSurface=(prefix, skipValidation, opts)=>{
      const containerId=prefix==='ct'?'mq-ct-surfaces':'mq-'+prefix+'-ct-surfaces';
      const container = document.getElementById(containerId);
      // Whichever surface is currently open (if any) has to actually be
      // filled in before another one can be added — otherwise it's too
      // easy to stack up several half-entered surfaces and end up with a
      // silently too-low total. skipValidation lets internal callers (the
      // snapshot-restore replay below) bypass this — a surface being
      // restored is replaying whatever was already committed to the cart,
      // valid or not, and blocking that replay would silently drop
      // surfaces again, the exact bug the restore-on-tab-switch fix above
      // exists to prevent.
      const openCard = container
        ? Array.from(container.querySelectorAll('.mq-surface-card')).find(c => c.style.display !== 'none')
        : null;
      if (!skipValidation && openCard && !mqSurfValidateBeforeAdd(openCard.id.replace('mqsc-',''), prefix)) return;
      const msgEl = document.getElementById(`mq-${prefix}-surface-add-msg`);
      if (msgEl) msgEl.style.display = 'none';
      // Collapse whatever's currently open first — this is the "save it"
      // step Jordan asked for, just automatic rather than a separate
      // button: adding another surface tucks the finished one into a
      // one-line row instead of leaving every surface's full form open
      // and stacking down the page.
      if (container) {
        Array.from(container.querySelectorAll('.mq-surface-card')).forEach(c => {
          if (c.style.display !== 'none') mqCollapseSurf(c.id.replace('mqsc-',''));
        });
      }
      const newId = addSurfaceInternal(prefix);
      // Bring the surfaces list to "eye level" so the customer can see
      // their new surface actually got added — scrolling to the SECTION
      // HEADING (not the new card itself) keeps it as a fixed anchor near
      // the top of the screen, so any earlier surfaces (now collapsed
      // just above the new one) stay visible too, instead of the new
      // card alone filling the screen with no context above it. Jordan:
      // "id like it to put the 'countertop surfaces' heading as the focal
      // point, so just a little higher, so the user sees that their first
      // item was added."
      // opts.scroll (default true) lets a programmatic caller opt out —
      // mqTogUseCab passes {scroll:false} through here when IT was told
      // not to scroll (see the comment there), so a project-type switch
      // that silently seeds a surface behind the scenes (e.g. switching to
      // Refacing/Restaining/Repainting, where cabinets aren't part of the
      // job) doesn't yank the page down to a section the customer never
      // asked to see. Every direct "+ Add another surface" click, and the
      // snapshot-restore replay above, omit opts and keep scrolling exactly
      // as before.
      if (!opts || opts.scroll !== false) {
        const titleEl = document.getElementById(prefix==='ct' ? 'mq-ct-surfaces-title' : (mqIsQt(prefix) ? `mq-${prefix}-ct-surfaces-title` : 'mq-b-ct-surfaces-title'));
        const newCard = document.getElementById('mqsc-'+newId);
        (titleEl || newCard)?.scrollIntoView({behavior:'smooth', block:'start'});
      }
    };
    window.mqRemoveSurf=(prefix,id)=>{
      const removedName = gv(`mqsn-${id}`) || 'Surface';
      const c=document.getElementById('mqsc-'+id);if(c)c.remove();
      const r=document.getElementById('mqsr-'+id);if(r)r.remove();
      delete surfs[prefix][id];
      mqRenumberSurfaces(prefix);
      mqShowSurfaceToast(prefix, `${removedName} removed`);
    };
    // opts.scroll (default true) controls the "bring existing surfaces into
    // view" jump below. That jump is meant as direct feedback for a customer
    // who just clicked the checkbox themselves (see the onchange="..." on
    // the checkbox's own markup) -- it should NOT fire just because this
    // function gets re-run to re-sync UI state on its own, e.g. every time
    // the Both tab is (re-)entered, or when a project type change forces the
    // box on/off programmatically. Every one of THOSE call sites passes
    // {scroll:false} explicitly; only the checkbox's own onchange omits it.
    function mqResetCabCountertopOptions(prefix) {
      if (!document.getElementById(`mq-${prefix}-cab-mat`)) return;
      // The countertop MATERIAL pick is deliberately kept (Jordan: people forget to
      // re-pick it) — only the options/quantities that hang off it are reset.
      const bsEl = document.getElementById(`mq-${prefix}-cab-bs`);
      if (bsEl) bsEl.selectedIndex = 0;
      const dwEl = document.getElementById(`mq-${prefix}-cab-dw`);
      if (dwEl) dwEl.checked = false;
      const exTog = document.getElementById(`mq-${prefix}-cab-extra-toggle`);
      if (exTog && exTog.checked) { exTog.checked = false; window.mqTogCabExtra(prefix); }
      const coEl = document.getElementById(`mq-${prefix}-cab-co`);
      if (coEl && coEl.checked) { coEl.checked = false; window.mqTogCabCuts(prefix); }
      // Rebuild the material's edge/addon/cutout/backsplash lists fresh (nothing selected).
      window.mqRefreshBsOpts(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-bs`);
      window.mqRefreshCutoutOpts(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-cuts`);
      window.mqRefreshCtAddons(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-edge`, `mq-${prefix}-cab-addons`);
      window.mqRefreshBsFt(prefix);
    }
    window.mqTogUseCab=(prefix, opts)=>{
      const scrollOnExisting = !opts || opts.scroll !== false;
      const checked = document.getElementById(`mq-${prefix}-use-cab`)?.checked;
      const matDiv  = document.getElementById(`mq-${prefix}-cab-mat`);
      if(matDiv) matDiv.style.display=checked?'block':'none';
      const surfTitleEl = prefix==='b' ? document.getElementById('mq-b-ct-surfaces-title') : null;
      if (surfTitleEl) surfTitleEl.textContent = checked ? 'Additional countertop surfaces' : 'Countertop surfaces';
      // Unchecking "Use my base cabinet measurements" hides this whole block, and the
      // calc ignores it — but its picks used to sit there and come back on re-check.
      // Put its options back to as-if-never-used (the material pick, surfaces and the
      // supply/install + removal choices are left alone).
      if(!checked) mqResetCabCountertopOptions(prefix);
      if(checked) {
        window.mqRefreshBsOpts(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-bs`);
        window.mqRefreshCutoutOpts(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-cuts`);
        window.mqRefreshCtAddons(`mq-${prefix}-ct-mat-cab`, `mq-${prefix}-cab-edge`, `mq-${prefix}-cab-addons`);
        window.mqRefreshBsFt(prefix);
        // Cabinet measurements are back in play — if a surface got
        // auto-added purely because this box was unchecked, clear it
        // back out so the section goes back to being genuinely
        // empty/optional, same cleanup the "no cabinets in this room at
        // all" case already does elsewhere.
        const surfContainer = document.getElementById(`mq-${prefix}-ct-surfaces`);
        if (surfContainer && surfContainer.dataset.autoAdded === 'true') {
          surfContainer.innerHTML = '';
          surfContainer.dataset.autoAdded = 'false';
        }
      } else if (prefix === 'b') {
        const surfContainer = document.getElementById('mq-b-ct-surfaces');
        if (surfContainer && !surfContainer.children.length) {
          // Forward the same scroll intent this function itself was given
          // — a direct checkbox click (scrollOnExisting true, the default)
          // still scrolls to show the freshly seeded first surface, same as
          // always, but a silent/programmatic call (scroll:false, e.g. from
          // a project-type switch) stays silent instead of jumping the page.
          window.mqAddSurface('b', false, {scroll: scrollOnExisting});
          surfContainer.dataset.autoAdded = 'true';
        } else if (surfContainer && scrollOnExisting) {
          // Surface(s) already exist from an earlier uncheck — bring the
          // section's heading into view (same focal point every other add
          // scrolls to, see mqAddSurface) instead of piling on a redundant
          // blank one. Only when the checkbox change was a real, direct
          // click though (see the opts.scroll note above) — otherwise a
          // shop's countertop-only project type (which already has this box
          // unchecked and a surface auto-added) would silently jump the
          // page down every single time someone just switches INTO the Both
          // tab, with nothing having actually changed.
          const titleEl = document.getElementById('mq-b-ct-surfaces-title');
          (titleEl || surfContainer).scrollIntoView({behavior:'smooth', block:'start'});
        }
      }
    };
    window.mqCalcSurfDims=(id)=>{
      const legs=mqSurfGetLegs(id);
      const totalLen=legs.reduce((a,b)=>a+b,0);
      const d=parseFloat(document.getElementById(`mqsd-${id}`)?.value||ctDepth);
      const el=document.getElementById(`mqsdims-${id}`);
      if(el&&totalLen>0){
        // L/U/multi-section math: every section is measured to its own
        // outside corner, so naively summing each section's (length ×
        // depth) rectangle double-counts one depth-by-depth square per
        // inside corner (a chain of N sections has N-1 corners) — subtract
        // that overlap to get the real total area. Perimeter (lin ft, used
        // for edge/backsplash pricing) has no such overlap — it's just the
        // sum of every section's own outer length.
        const corners=Math.max(0,legs.length-1);
        const sqft=Math.round(Math.max(0,(totalLen*d)-(corners*d*d))/144*10)/10;
        const linFt=Math.round(totalLen/12*10)/10;
        el.textContent=`${sqft} sqft · ${linFt} lin ft`;
        el.style.color='#16a34a';
      } else if(el){el.textContent='Enter section length(s)';el.style.color='#4b5563';}
      window.mqRefreshSurfBsFt(id);
      window.mqSurfUpdatePreview(id);
    };
    // Jordan: "if someone unchecks something those numbers should reset ...
    // anything that gets unchecked should go back to as if it was never
    // checked." Unchecking used to only HIDE a checkbox's follow-up fields —
    // the numbers inside (e.g. 2 sink cutouts) stayed put and came straight
    // back, still counted, the moment it was re-checked. Every checkbox that
    // reveals fields now also puts them back to their starting values when
    // it's unchecked (calc already ignored them while unchecked; this stops
    // them coming back). Programmatic value changes don't fire 'input', but
    // the change event from the checkbox itself still reaches the delegated
    // live-recalc listener AFTER these inline handlers, so the price updates.
    window.mqZeroQtyInputs=(container)=>{
      if(!container) return;
      container.querySelectorAll('input').forEach(i=>{ if(i.value!=='0') i.value='0'; });
    };
    window.mqTogCabCuts=(prefix)=>{
      const coId   = prefix==='ct'?'mq-ct-cab-co':`mq-${prefix}-cab-co`;
      const cutsId = prefix==='ct'?'mq-ct-cab-cuts':`mq-${prefix}-cab-cuts`;
      const el=document.getElementById(cutsId);
      const on=!!document.getElementById(coId)?.checked;
      if(el) el.style.display=on?'block':'none';
      if(!on) mqZeroQtyInputs(el);
    };
    window.mqTogCabExtra=(prefix)=>{
      const checked = document.getElementById(`mq-${prefix}-cab-extra-toggle`)?.checked;
      const wrap = document.getElementById(`mq-${prefix}-cab-extra-wrap`);
      if(wrap) wrap.style.display = checked ? 'flex' : 'none';
      if(!checked){ const ft=document.getElementById(`mq-${prefix}-cab-extra-ft`); if(ft) ft.value=0; }
      mqRefreshBsFt(prefix);
    };
    window.mqTogCuts=id=>{
      const box=document.getElementById('mqscuts-'+id), on=!!document.getElementById('mqsco-'+id)?.checked;
      if(box) box.style.display=on?'block':'none';
      if(!on) mqZeroQtyInputs(box);
    };
    window.mqRefreshBsOpts=(matSelectId, bsSelectId)=>{
      const matSel = document.getElementById(matSelectId);
      const bsSel  = document.getElementById(bsSelectId);
      if (!matSel || !bsSel) return;
      if (matSel.value === 'none') { bsSel.innerHTML = '<option value="none">None</option>'; return; }
      const m = CT_MAT[matSel.value] || Object.values(CT_MAT)[0];
      const prevVal = bsSel.value;
      bsSel.innerHTML = '<option value="none">None</option>' + bsOptsHtml(m);
      // Try to keep the same option index selected across material changes when possible
      if (prevVal !== 'none' && bsSel.querySelector(`option[value="${prevVal}"]`)) bsSel.value = prevVal;
    };
    window.mqRefreshCutoutOpts=(matSelectId, cutsContainerId)=>{
      const matSel = document.getElementById(matSelectId);
      const container = document.getElementById(cutsContainerId);
      if (!matSel || !container) return;
      if (matSel.value === 'none') { container.innerHTML = ''; return; }
      const m = CT_MAT[matSel.value] || Object.values(CT_MAT)[0];
      container.innerHTML = cutoutRowsHtml(m, `${cutsContainerId}-q`);
    };
    window.mqRefreshCtAddons=(matSelectId, edgeContainerId, addonContainerId)=>{
      const matSel = document.getElementById(matSelectId);
      const edgeEl = document.getElementById(edgeContainerId);
      const addonEl = document.getElementById(addonContainerId);
      if (!matSel) return;
      if (matSel.value === 'none') { if (edgeEl) edgeEl.innerHTML = ''; if (addonEl) addonEl.innerHTML = ''; return; }
      const m = CT_MAT[matSel.value] || Object.values(CT_MAT)[0];
      if (edgeEl) edgeEl.innerHTML = edgeSelectHtml(m, edgeContainerId);
      if (addonEl) addonEl.innerHTML = addonRowsHtml(m, `${addonContainerId}-a`);
      window.mqUpdateAllPickerArrows();
    };
    // Grows/shrinks the linear feet input to match its current value —
    // starts small for "0", widens as the number gets longer (two digits,
    // a decimal point, etc). Sets a CSS variable rather than the width
    // property directly — the base CSS rule (itself !important, needed to
    // beat the global qty-ctrl input rule) reads its width FROM this
    // variable, so there's no cascade/specificity battle to win at all;
    // the !important rule never changes, just what value it points to.
    // Exposed on window (not a plain local function) because it's called
    // from an inline oninput="" HTML attribute, which runs in the global
    // scope, not inside this closure — a local function here would never
    // actually be reachable.
    window.mqAutoSizeLinFtInput = function(input) {
      if (!input) return;
      const len = String(input.value ?? '0').length;
      const width = Math.min(96, Math.max(46, 34 + len * 12));
      input.style.setProperty('--mq-linft-w', width + 'px');
      // Some mobile browsers don't reliably re-layout a number input just
      // from a style/variable change — reading a layout property right
      // after forces a synchronous reflow instead of leaving it deferred.
      void input.offsetWidth;
    };
    window.mqAdjLinFt=(prefix, which, delta)=>{
      const input = document.getElementById(`mq-${prefix}-${which}ft`);
      if (!input) return;
      let next = Math.max(0, Math.min(60, (parseFloat(input.value)||0) + delta));
      next = Math.round(next * 10) / 10; // keep to one decimal — avoids floating-point drift
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      // Called directly here too, not just left to the dispatched event
      // reaching the inline oninput="" handler — one less thing that has
      // to work correctly on every mobile browser for the resize to happen.
      if (window.mqAutoSizeLinFtInput) window.mqAutoSizeLinFtInput(input);
    };
    // Holding a +/- button down repeats mqAdjLinFt automatically instead of
    // needing dozens of individual taps to reach a bigger number. A normal
    // quick tap still just fires once — the repeat only kicks in after a
    // short hold, and speeds up the longer it's held.
    let _mqLinFtHoldTimer = null, _mqLinFtHoldInterval = null, _mqLinFtHoldTicks = 0;
    window.mqLinFtHoldStart = function(prefix, which, delta, evt) {
      if (evt && evt.cancelable) evt.preventDefault(); // stop touch from also firing a synthetic click/mousedown
      window.mqLinFtHoldStop();
      mqAdjLinFt(prefix, which, delta); // fires once immediately, covers a normal tap
      _mqLinFtHoldTicks = 0;
      _mqLinFtHoldTimer = setTimeout(() => {
        _mqLinFtHoldInterval = setInterval(() => {
          mqAdjLinFt(prefix, which, delta);
          _mqLinFtHoldTicks++;
          // Speeds up the longer it's held — starts a bit deliberate, ramps
          // up for someone genuinely holding through a big number.
          if (_mqLinFtHoldTicks === 8 || _mqLinFtHoldTicks === 20) {
            clearInterval(_mqLinFtHoldInterval);
            _mqLinFtHoldInterval = setInterval(() => mqAdjLinFt(prefix, which, delta), _mqLinFtHoldTicks < 20 ? 60 : 30);
          }
        }, 110);
      }, 400);
    };
    window.mqLinFtHoldStop = function() {
      clearTimeout(_mqLinFtHoldTimer);
      clearInterval(_mqLinFtHoldInterval);
      _mqLinFtHoldTimer = null;
      _mqLinFtHoldInterval = null;
    };
    window.mqRefreshBsFt=(prefix)=>{
      if (window.mqRefreshDrawerCount) window.mqRefreshDrawerCount(prefix); // footage/island changed — keep the drawer estimate in step
      // The "Countertop area" readout under the Both tab's countertop options.
      // Jordan: it showed 0 lin ft / 0 sqft with an island in the quote, and
      // once "additional space" or the dishwasher was ticked it showed ONLY
      // those extras — "I'd like to see all the footage there." It now
      // mirrors calcCountertop's cabinet-run block exactly: base cabinets +
      // dishwasher gap + additional space (the wall run, all at the standard
      // ctDepth) PLUS the island's countertop when the island section is open
      // (island dishwasher adds 2 ft; a double-row island is 39" deep, a
      // single row ctDepth), with a one-line breakdown of where it all comes
      // from. The BACKSPLASH footage below still only uses the wall run
      // (wallRunFt) — a freestanding island has no wall behind it.
      const baseFt = gn(`mq-${prefix}-bft`, 0);
      const dwChecked = document.getElementById(`mq-${prefix}-cab-dw`)?.checked;
      const extraChecked = document.getElementById(`mq-${prefix}-cab-extra-toggle`)?.checked;
      const extraFt = extraChecked ? gn(`mq-${prefix}-cab-extra-ft`, 0) : 0;
      const dwFt = dwChecked ? 2 : 0;
      const wallRunFt = baseFt + dwFt + extraFt;

      const islandWrap = document.getElementById(`mq-${prefix}-island-fields-wrap`);
      const islandOpen = !!islandWrap && islandWrap.style.display !== 'none';
      const islandCabFt = islandOpen ? gn(`mq-${prefix}-islandft`, 0) : 0;
      const islandDouble = islandOpen && document.getElementById(`mq-${prefix}-island-double`)?.checked === true;
      const islandDw = islandOpen && islandDouble && document.getElementById(`mq-${prefix}-island-dw`)?.checked === true;
      const islandLenFt = islandDw ? islandCabFt + 2 : islandCabFt;
      const islandDepthIn = islandDouble ? 39 : ctDepth;
      const totalCtFt = wallRunFt + islandLenFt;
      const totalSqft = wallRunFt*(ctDepth/12) + islandLenFt*(islandDepthIn/12);
      const r1 = n => Math.round(n*10)/10;

      const ctftEl = document.getElementById(`mq-${prefix}-cab-ctft`);
      const ctsqftEl = document.getElementById(`mq-${prefix}-cab-ctsqft`);
      if (ctftEl) ctftEl.textContent = r1(totalCtFt);
      if (ctsqftEl) ctsqftEl.textContent = r1(totalSqft);
      const bdEl = document.getElementById(`mq-${prefix}-cab-ctbreakdown`);
      if (bdEl) {
        const parts = [];
        if (baseFt > 0) parts.push(`Base cabinets ${r1(baseFt)} ft`);
        if (dwFt > 0) parts.push(`Dishwasher space ${dwFt} ft`);
        if (extraFt > 0) parts.push(`Additional space ${r1(extraFt)} ft`);
        if (islandLenFt > 0) parts.push(`Island ${r1(islandLenFt)} ft (${islandDouble ? '39"' : '25.5"'} deep)`);
        bdEl.textContent = parts.join(' + ');
        bdEl.style.display = parts.length ? 'block' : 'none';
      }

      const block = document.getElementById(`mq-${prefix}-cab-bsft-block`);
      if (!block) return; // only exists on the "both" tab cabinet-attached block
      const bsSel = document.getElementById(`mq-${prefix}-cab-bs`);
      const hasBs = bsSel && bsSel.value !== 'none';
      block.style.display = hasBs ? 'block' : 'none';
      if (!hasBs) {
        // Backsplash set back to None — side splashes / no-backsplash feet go back to 0 too.
        ['bs-sides','bs-subtract'].forEach(k => { const e = document.getElementById(`mq-${prefix}-cab-${k}`); if (e && e.value !== '0') e.value = 0; });
        return;
      }
      const sides = gn(`mq-${prefix}-cab-bs-sides`, 0);
      const subtractFt = gn(`mq-${prefix}-cab-bs-subtract`, 0);
      const autoFt = wallRunFt + sides*2;
      const netFt = Math.max(0, autoFt - subtractFt);
      const autoEl = document.getElementById(`mq-${prefix}-cab-bsft-auto`);
      const netEl  = document.getElementById(`mq-${prefix}-cab-bsft-net`);
      if (autoEl) autoEl.textContent = autoFt;
      if (netEl)  netEl.textContent  = netFt;
    };
    window.mqRefreshSurfBsFt=(id)=>{
      const block = document.getElementById(`mqs-bsft-block-${id}`);
      if (!block) return;
      const bsSel = document.getElementById(`mqsbs-${id}`);
      const hasBs = bsSel && bsSel.value !== 'none';
      block.style.display = hasBs ? 'block' : 'none';
      if (!hasBs) {
        ['mqs-bs-sides-','mqs-bs-subtract-'].forEach(k => { const e = document.getElementById(k + id); if (e && e.value !== '0') e.value = 0; });
        return;
      }
      const totalLen = mqSurfGetLegs(id).reduce((a,b)=>a+b,0);
      const baseFt = Math.round((totalLen/12)*10)/10;
      const sides = gn(`mqs-bs-sides-${id}`, 0);
      const subtractFt = gn(`mqs-bs-subtract-${id}`, 0);
      const autoFt = Math.round((baseFt + sides*2)*10)/10;
      const netFt = Math.max(0, Math.round((autoFt - subtractFt)*10)/10);
      const autoEl = document.getElementById(`mqs-bsft-auto-${id}`);
      const netEl  = document.getElementById(`mqs-bsft-net-${id}`);
      if (autoEl) autoEl.textContent = autoFt;
      if (netEl)  netEl.textContent  = netFt;
    };
    window.mqSyncCtSi=(prefix)=>{
      // Only the "both" tab has a separate countertop supply/install field to
      // sync into — default it to match the cabinet choice so people don't
      // accidentally leave it mismatched. They can still change it after.
      if (prefix === 'b') {
        const cabSi = document.getElementById('mq-b-si');
        const ctSi  = document.getElementById('mq-b-ct-si');
        if (cabSi && ctSi) ctSi.value = cabSi.value;
      }
    };

    // Items offering a supply/install choice always start on the
    // unselectable "Choose one" placeholder — deliberately never
    // auto-defaulted to the project's overall setting, since the whole
    // point is making sure the choice actually gets made. Trying to add
    // quantity before choosing shakes and highlights the dropdown instead
    // of silently letting it through with an assumed answer.
    window.mqSpecModeChosen = function(prefix, i) {
      const s = specs[i];
      if (!s || !s.offersInstallChoice) return true; // nothing to choose for this item
      const sel = document.getElementById(`mq-spec-mode-${prefix}-${i}`);
      if (sel && sel.value) return true;
      if (sel) {
        sel.classList.remove('mq-needs-choice');
        void sel.offsetWidth; // restart the animation if it's already mid-shake
        sel.classList.add('mq-needs-choice');
        sel.focus();
        setTimeout(() => sel.classList.remove('mq-needs-choice'), 700);
      }
      return false;
    }

    // Blocks generating the estimate if a specialty item set to "Supplied &
    // Installed" is missing either quantity it needs — the main supply
    // quantity, or (when install's method differs from supply's) the
    // separate install quantity. Catches both directions: forgetting
    // install (price would silently be $0) and forgetting supply (the
    // whole item would silently drop out of the estimate entirely, since
    // that's the field that gates whether the item counts as selected at
    // all — easy to miss since the install field now sits right below it).
    // Shakes/focuses whichever field needs attention, same pattern as
    // mqSpecModeChosen.
    // Blocks Calculate if the resulting estimate would be $0 — nothing
    // meaningful was actually selected (every picker left on "None"/"No
    // doors", zero linear feet, etc). Shakes the Calculate button itself
    // rather than a specific field, since there's no single thing to point
    // to — the whole form is effectively empty.
    function mqValidateNotEmpty(prefix, result) {
      if ((result.low||0) > 0 || (result.high||0) > 0) return true;
      // Distinguish "truly nothing selected" from "picked doors/crown/etc
      // but never entered linear feet" — the second is a very easy mistake
      // (measurements are the very last step) and deserves a more specific
      // nudge than a blanket "nothing selected" message, which reads as
      // wrong when the person can see their own door/trim choices sitting
      // right there on screen.
      const cabSecEl = document.getElementById(`mq-${prefix}-cabinet-measurements-sec`);
      const cabSectionActive = !cabSecEl || cabSecEl.style.display !== 'none';
      const uFt = cabSectionActive ? gn(`mq-${prefix}-uft`,0) : 0;
      const bFt = cabSectionActive ? gn(`mq-${prefix}-bft`,0) : 0;
      const manualTrimFt = document.getElementById(`mq-${prefix}-trim-manual-toggle`)?.checked ? gn(`mq-${prefix}-trim-manual-ft`,0) : 0;
      const hasAnyLinearFeet = (uFt + bFt + manualTrimFt) > 0;
      const doorSel = diffOn[prefix]
        ? (gv(`mq-${prefix}-u-door`) || gv(`mq-${prefix}-b-door`))
        : gv(`mq-${prefix}-door`);
      const hasDoorSelection = doorSel && doorSel !== 'none';
      const crownSel = gv(`mq-${prefix}-trim-crown`);
      const valanceSel = gv(`mq-${prefix}-trim-valance`);
      const hasTrimSelection = (crownSel && crownSel !== 'none') || (valanceSel && valanceSel !== 'none');
      const hasCabinetSelectionButNoFeet = cabSectionActive && !hasAnyLinearFeet && (hasDoorSelection || hasTrimSelection);

      const btn = document.getElementById(`mq-${prefix}-calc-btn`);
      if (btn) {
        btn.classList.remove('mq-needs-choice');
        void btn.offsetWidth;
        btn.classList.add('mq-needs-choice');
        btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => btn.classList.remove('mq-needs-choice'), 700);
      }
      const msgEl = document.getElementById(`mq-${prefix}-empty-calc-msg`);
      if (msgEl) {
        msgEl.textContent = hasCabinetSelectionButNoFeet
          ? "Looks like you've made selections, but no linear feet was entered for cabinets — please add your measurements before calculating."
          : "No selections have been made, or no linear feet was entered — please double-check before calculating.";
        msgEl.style.display = 'block';
        clearTimeout(msgEl._mqHideTimer);
        msgEl._mqHideTimer = setTimeout(() => { msgEl.style.display = 'none'; }, 5000);
      }
      return false;
    }
    function mqValidateInstallQty(prefix) {
      const shake = (qtyInput) => {
        if (!qtyInput) return;
        qtyInput.classList.remove('mq-needs-choice');
        void qtyInput.offsetWidth;
        qtyInput.classList.add('mq-needs-choice');
        qtyInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        qtyInput.focus();
        setTimeout(() => qtyInput.classList.remove('mq-needs-choice'), 700);
      };
      for (let i = 0; i < specs.length; i++) {
        const modeSel = document.getElementById(`mq-spec-mode-${prefix}-${i}`);
        if (!modeSel || modeSel.value !== 'install') continue;
        const row = document.getElementById(`mq-spec-installqty-${prefix}-${i}`);
        if (!row) continue; // methods match — no separate field, nothing extra to check

        const supplyQty = mqSpecQtyTotal(prefix, i); // sum across every variant, not just the one showing
        const instQty = installQty[prefix][i] || 0;
        if (supplyQty === 0 && instQty === 0) continue; // genuinely not selected at all

        if (supplyQty === 0) { shake(document.getElementById(`mq-qty-${prefix}-${i}`)); return false; }
        if (instQty === 0) { shake(document.getElementById(`mq-installqty-${prefix}-${i}`)); return false; }
      }
      return true;
    }

    addSurfaceInternal('ct');
    // Auto-add one starting tall cabinet card per tab so the photo picker is
    // visible immediately on load — starts at qty 0 so it doesn't silently
    // count as "added" until the customer actually wants one.
    if (Object.keys(TALL_CAB).length > 0) {
      addTallCabInternal('c');
      addTallCabInternal('b');
    }
    // Apply room-visibility filtering right away for whatever room is
    // selected by default — specialty items render unfiltered in HTML first,
    // then get filtered here so we don't need to know the room at HTML-build time.
    mqRefreshRoomVisibility('c');
    mqRefreshRoomVisibility('b');
    mqShowRoomDescription('c');
    mqShowRoomDescription('b');
    mqRefreshMeasureGuide('c');
    mqRefreshMeasureGuide('b');
    mqRefreshAllPickerVisibility('c');
    mqRefreshAllPickerVisibility('b');
    mqRefreshSectionVisibility('c');
    mqRefreshSectionVisibility('b');
    // Decorative island panel option — same first-load treatment as the
    // room-visibility calls above: the base door <select>'s default
    // first-<option> is already "picked" on render but never fired a
    // 'change' event for it, so without this the "Decorative finished
    // ends" option would silently depend on the customer manually
    // reselecting a door once before it could ever show up.
    mqRefreshIslandPanelOption('c');
    mqRefreshIslandPanelOption('b');
    // The standalone Countertops tab's own project-type selector (added
    // alongside 'c'/'b' above) needs this same first-load treatment —
    // without it, a native <select> auto-selects its first <option> on
    // render but never fires a 'change' event for it, so the room
    // description (cover photo + text) and "How to measure" guide stayed
    // blank until a customer manually switched project types once (Jordan:
    // "the wiring for the images/video for how to measure and project
    // photo and how to measure description and project description are
    // not living"). mqRefreshRoomVisibility/mqRefreshAllPickerVisibility/
    // mqRefreshSectionVisibility all already no-op for 'ct' today (no
    // specialty items or cabinet-only sections exist on this tab yet) —
    // included anyway so this stays in sync if that ever changes.
    mqRefreshRoomVisibility('ct');
    mqShowRoomDescription('ct');
    mqRefreshMeasureGuide('ct');
    mqRefreshAllPickerVisibility('ct');
    mqRefreshSectionVisibility('ct');
    // The shop's own quote types: same first-load treatment.
    (window._mqQuoteTypes || []).forEach(q => {
      if (document.getElementById(`mq-${q.prefix}-ct-surfaces`)) addSurfaceInternal(q.prefix);
      mqRefreshRoomVisibility(q.prefix);
      mqShowRoomDescription(q.prefix);
      mqRefreshMeasureGuide(q.prefix);
      mqRefreshAllPickerVisibility(q.prefix);
      mqRefreshSectionVisibility(q.prefix);
    });
  }

  // ============================================================
  // INIT
  // ============================================================
  // Rebuilds the widget from scratch using the already-loaded shop data — no
  // network refetch needed. Reuses the exact same render sequence as the
  // initial page load, so it's guaranteed to reset everything (every input,
  // the guided step flow, results panels) rather than risk missing some
  // field if this tried to reset values one at a time by hand.
  // Standalone panel below the widget (not inside it, so it survives
  // mqStartNewEstimate's full rebuild) — deliberately much more visible than
  // Free-Demo-tier watermark — a faint repeating "DEMO" pattern stamped over
  // the whole widget, non-interactive (pointer-events:none, so it never
  // blocks clicks) and kept well below the lightbox/modal z-index range
  // (100000+) so it never bleeds into an enlarged photo. Re-injected after
  // every full container rebuild (initial load and mqStartNewEstimate both
  // wipe the container's innerHTML, which would otherwise remove it).
  function mqInjectDemoWatermark(container) {
    if (!container || container.querySelector('.mq-demo-watermark')) return;
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    const wm = document.createElement('div');
    wm.className = 'mq-demo-watermark';
    wm.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:9000;overflow:hidden;" +
      "background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='190' height='190'%3E%3Ctext x='0' y='110' font-family='Arial,sans-serif' font-size='32' font-weight='800' letter-spacing='2' fill='rgba(17,17,17,0.07)' transform='rotate(-28 95 95)'%3EDEMO%3C/text%3E%3C/svg%3E\");" +
      "background-repeat:repeat";
    container.appendChild(wm);
  }

  window.mqStartNewEstimate = function() {
    const data = window._mqFullData;
    const container = document.getElementById('midasquote-widget');
    if (!data || !container) return;
    const { shop, specs } = data;
    buildCTMAT(data);
    buildTRIM(data);
    buildTALLCAB(data);
    container.innerHTML = mqFxLazyImgs(buildWidgetHTML(shop, specs, data));
    wireWidget(data);
    if (mqNoQuotesYet(container, shop)) return;
    // Free plan (Oct 2026): no DEMO watermark — the widget is free to use on a shop's own site. Photos still show as placeholders (loadShopData).
    if (window.mqFxInit) window.mqFxInit();
    // Fresh estimate — nothing calculated yet, so hide any leftover sticky
    // bar from before and let it re-earn its spot once they Calculate again.
    window._mqStickyPrefix = null;
    window._mqStickyDismissed = false;
    window._mqStickyLast = null;
    const stickyBar = document.getElementById('mq-sticky-bar');
    if (stickyBar) stickyBar.classList.remove('show');
    mqAdjustWidgetBottomPadding();
    window.mqScrollWithOffset(container);
  };

  // Mobile-only minimum text size — a lot of hint/label text throughout
  // this file is set with inline styles (not shared CSS classes), which a
  // normal media query can never override no matter what it says, since
  // inline styles always win over stylesheet rules regardless of
  // specificity. This scans for inline font sizes smaller than the mobile
  // floor and bumps just those, only on narrow screens — desktop sizes stay
  // exactly as authored. Runs once at load, then keeps re-scanning
  // automatically as new content gets added (tall cabinet cards, added
  // surfaces, a full "Start new estimate" rebuild, popups, etc.) via a
  // MutationObserver, so nothing new slips through unbumped.
  const MQ_MOBILE_FONT_FLOOR = 15;
  function mqBumpMobileFontSizes(root) {
    if (!root || window.innerWidth > 600) return;
    const walk = (node) => {
      if (!node || node.nodeType !== 1) return;
      if (node.style && node.style.fontSize) {
        const px = parseFloat(node.style.fontSize);
        if (!isNaN(px) && px < MQ_MOBILE_FONT_FLOOR) node.style.fontSize = MQ_MOBILE_FONT_FLOOR + 'px';
      }
      for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
    };
    walk(root);
  }
  function mqInitMobileFontFix() {
    mqBumpMobileFontSizes(document.body);
    const observer = new MutationObserver((mutations) => {
      if (window.innerWidth > 600) return;
      mutations.forEach(m => m.addedNodes.forEach(node => mqBumpMobileFontSizes(node)));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => mqBumpMobileFontSizes(document.body), 200);
    });
  }

  // ── Auto-open sections that scrolling alone never reaches ──
  // The guided-flow scroll-spy (mqObserveSectionsForScrollSpy, inside
  // wireWidget) opens each section as it crosses the exact vertical center
  // of the screen while scrolling. That works for most sections, but one
  // sitting near the very bottom of the page can end up parked on screen
  // WITHOUT ever actually crossing that center line, if the page runs out
  // of room to scroll before it gets there — there's nothing further to
  // scroll to, so the trigger line never reaches it. Left alone, that
  // section just stays closed with no way for scrolling to open it.
  //
  // This catches that specific case: whenever the page hits the bottom of
  // its scrollable range, look for a section that's still collapsed and on
  // screen at all — no longer restricted to the bottom HALF of the
  // viewport specifically (Jordan: the last items, like the Countertops/
  // Additional countertops sections, "took a bit of trying" to pop open).
  // Once there's truly nowhere further to scroll, a still-closed section
  // ahead of the current step is stuck regardless of exactly where it
  // happens to sit on screen at that moment — how tall the sections before
  // it were determines that, not whether it still needs opening. The
  // "at the bottom" check itself is also a little more forgiving now
  // (24px of slack instead of 4) since mobile browsers can shift
  // `window.innerHeight` slightly as their address bar collapses/expands
  // during a scroll, which made the old tight threshold miss and need a
  // few tries before it happened to land exactly right.
  //
  // Rather than just flipping it open directly, it's routed through
  // mqJumpToSectionIfNeeded — the same "arriving at
  // a section" path a normal scroll or click already uses — so this stays
  // consistent with the rest of the step flow: it becomes the new current
  // step and its footer updates. After opening one, it re-checks itself
  // shortly after (once layout settles) rather than waiting for another
  // manual scroll nudge — if the page is still sitting at the bottom (the
  // section that just opened didn't add much height, or there's more than
  // one still stuck), the next one opens right away too, chaining through
  // however many are left instead of needing a separate scroll for each.
  //
  // Only ever considers a section AHEAD of the current step (never one
  // that's already done). Under the accordion rule every non-current
  // section sits closed, including ones already stepped past — on a short
  // page those can easily end up on screen too (there's just not much page
  // left), and without this check this would mistake "already visited, now
  // collapsed" for "never reached, stuck closed" and yank the step index
  // backward to whatever most recently collapsed, right as Continue was
  // trying to move it forward.
  function mqCheckBottomBounceAutoOpen() {
    if (window._mqFxOn) return; // Focused mode never needs the scroll-to-bottom auto-open
    const doc = document.documentElement;
    const atBottom = window.innerHeight + window.scrollY >= doc.scrollHeight - 24;
    if (!atBottom) return;
    const sections = document.querySelectorAll('#midasquote-widget .mq-sec');
    for (const sec of sections) {
      const body = sec.querySelector('[id$="-body"]');
      if (!body || body.style.display !== 'none') continue; // already open, nothing to do
      const rect = sec.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue; // not actually on screen
      const tab = sec.closest('.mq-tab-content');
      const prefix = mqPrefixOfTabEl(tab);
      if (prefix) {
        if (window.mqGetVisibleSections && window._mqStepIndex) {
          const visible = window.mqGetVisibleSections(prefix);
          const idx = visible.indexOf(sec);
          const current = window._mqStepIndex[prefix] || 0;
          if (idx !== -1 && idx <= current) continue; // already current or done — leave it collapsed
        }
      }
      window.mqJumpToSectionIfNeeded(sec);
      // Still at the bottom after this one opens? Check again shortly so
      // the next stuck section (if any) opens right away too, instead of
      // waiting on another manual scroll.
      setTimeout(mqCheckBottomBounceAutoOpen, 400);
      return; // one at a time — the chained re-check above picks up any further ones
    }
  }
  function mqInitBottomBounceAutoOpen() {
    let scrollTimer;
    window.addEventListener('scroll', () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(mqCheckBottomBounceAutoOpen, 150);
    }, { passive: true });
  }

  // ── Sticky estimate bar ──
  // Appears the first time a real Calculate completes (lead capture and
  // all — this never re-triggers that, it only reads the already-computed
  // numbers). From then on, tracks live as the customer tweaks anything,
  // by calling the same pure calcCabinet/calcCountertop functions Calculate
  // itself uses — no popups, no re-saving a lead, just silent re-math.
  window._mqStickyPrefix = null;
  window._mqStickyDismissed = false;
  window._mqStickyLast = null;
  // Moved out of the widget's own nested container and onto document.body
  // directly — same reasoning as the sticky bar. If anything on the host
  // page (a transform, filter, etc. on some ancestor) breaks position:fixed
  // for elements nested inside the widget, appending straight to body
  // sidesteps that entirely, so these reliably center in the current
  // viewport with zero scrolling ever needed to reach them.
  function mqSetupModalOverlays() {
    if (document.getElementById('mq-lead-overlay')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="mq-overlay" id="mq-lead-overlay">
        <div class="mq-modal">
          <p class="mq-modal-title">Almost there — one quick step</p>
          <p class="mq-modal-sub">Enter your details and we'll send you a copy of your estimate.</p>
          <div class="mq-modal-fields">
            <div class="mq-modal-field"><label>Your name</label><input type="text" id="mq-lead-name" placeholder="Jane Smith"/></div>
            <div class="mq-modal-field"><label>Email address</label><input type="email" id="mq-lead-email" placeholder="jane@email.com"/></div>
            <div class="mq-modal-field"><label>Phone number <span style="color:#6b7280;font-weight:400">(optional)</span></label><input type="tel" id="mq-lead-phone" placeholder="(555) 000-0000"/></div>
          </div>
          <button class="mq-modal-btn" onclick="mqSubmitLead()">Show my estimate →</button>
          <button class="mq-modal-skip" onclick="mqSkipLead()">Skip for now</button>
        </div>
      </div>
      <div class="mq-overlay" id="mq-consult-email-overlay">
        <div class="mq-modal">
          <p class="mq-modal-title">Get in touch</p>
          <p class="mq-modal-sub">Send your question or consultation request to:</p>
          <div style="background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px;margin-bottom:1.25rem;display:flex;align-items:center;justify-content:space-between;gap:10px">
            <span id="mq-consult-email-display" style="font-size:14px;font-weight:600;color:#111;word-break:break-all">—</span>
            <button class="mq-modal-copy-btn" id="mq-consult-email-copy-btn" onclick="mqCopyConsultEmail()">Copy</button>
          </div>
          <button class="mq-modal-btn" onclick="mqOpenConsultMailto()">Open in email app ↗</button>
          <button class="mq-modal-skip" onclick="document.getElementById('mq-consult-email-overlay').classList.remove('show')">Close</button>
        </div>
      </div>
      <div class="mq-overlay" id="mq-quick-email-overlay">
        <div class="mq-modal">
          <p class="mq-modal-title">Where should we send it?</p>
          <p class="mq-modal-sub">Enter your email and we'll send your current estimate.</p>
          <div class="mq-modal-fields">
            <div class="mq-modal-field"><label>Email address</label><input type="email" id="mq-quick-email-input" placeholder="jane@email.com" onkeydown="if(event.key==='Enter')mqSubmitQuickEmail()"/></div>
          </div>
          <button class="mq-modal-btn" onclick="mqSubmitQuickEmail()">Send it →</button>
          <button class="mq-modal-skip" onclick="document.getElementById('mq-quick-email-overlay').classList.remove('show')">Cancel</button>
        </div>
      </div>
      <div class="mq-overlay" id="mq-contact-request-overlay">
        <div class="mq-modal">
          <p class="mq-modal-title">Where should we reach you?</p>
          <p class="mq-modal-sub">Enter your email and we'll pass your quote and your request along to ${window._mqShopData ? window._mqShopData['Shop name'] : 'the shop'} right away.</p>
          <div class="mq-modal-fields">
            <div class="mq-modal-field"><label>Email address</label><input type="email" id="mq-contact-request-input" placeholder="jane@email.com" onkeydown="if(event.key==='Enter')mqSubmitContactRequest()"/></div>
          </div>
          <button class="mq-modal-btn" onclick="mqSubmitContactRequest()">Send request →</button>
          <button class="mq-modal-skip" onclick="document.getElementById('mq-contact-request-overlay').classList.remove('show')">Cancel</button>
        </div>
      </div>`;
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
  }
  function mqSetupStickyBar() {
    if (document.getElementById('mq-sticky-bar')) return;
    const accent = window._mqFocalColor || '#fbbf24';
    const bar = document.createElement('div');
    bar.id = 'mq-sticky-bar';
    bar.style.borderTop = `2px solid ${accent}`;
    bar.innerHTML = `
      <div id="mq-sticky-inner">
        <div id="mq-sticky-main">
          <div id="mq-sticky-content">
            <div id="mq-sticky-label-row">
              <div id="mq-sticky-label">Swap items to change your estimate in real time</div>
              <button id="mq-sticky-breakdown-toggle" onclick="mqToggleStickyBreakdown()" aria-label="Show price breakdown" style="display:none;align-items:center;justify-content:center;width:26px;height:26px;flex-shrink:0;background:rgba(255,255,255,0.08);border:1.5px solid rgba(255,255,255,0.5);border-radius:6px;color:#fff;font-size:16px;line-height:1;cursor:pointer;font-family:inherit;padding:0">▾</button>
            </div>
            <div id="mq-sticky-price-wrap"><span id="mq-sticky-price">—</span></div>
            <div id="mq-sticky-links-row"><button id="mq-sticky-email-link" class="mq-sl" onclick="mqEmailMyQuote()">📧 Email a copy</button><button id="mq-sticky-contact-link" class="mq-sl" onclick="mqRequestContact()">🙋 Contact me</button>${window.mqBookOn && window.mqBookOn() ? `<button id="mq-sticky-book-link" class="mq-sl mq-sl-book" style="--mq-sl-acc:${accent};color:${(() => { const m = /^#?([0-9a-f]{6})$/i.exec(String(accent).trim()); if (!m) return '#fff'; const n = parseInt(m[1], 16), L = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return L > 0.62 ? '#111' : '#fff'; })()}" onclick="mqBookOrConsult()">📅 Book now</button>` : ''}</div>
          </div>
          <div id="mq-sticky-ctas">
            ${window._mqAskQuestionBtn || `<button onclick="mqShowConsultModal()">Ask a question ↗</button>`}
            <button class="mq-pri" style="background:${accent};color:#fff" onclick="mqBookOrConsult()">${window.mqBookOn && window.mqBookOn() ? mqEsc(window.mqBookBtnLabel()) + ' 📅' : 'Book a consultation ↗'}</button>
          </div>
        </div>
        <div id="mq-sticky-breakdown" style="display:none;padding:0 16px 12px;font-size:12.5px;color:rgba(255,255,255,0.9)"></div>
        ${window._mqFinancingOn ? `<div id="mq-sticky-financing"><div id="mq-sticky-financing-main">💳 Financing available<span id="mq-sticky-financing-payment"></span></div><div id="mq-sticky-financing-disclaimer" style="display:none">*Estimated amount only</div></div>` : ''}
      </div>`;
    document.body.appendChild(bar);
    window.addEventListener('resize', mqAdjustWidgetBottomPadding);
  }
  window.mqToggleStickyBreakdown = function() {
    const panel = document.getElementById('mq-sticky-breakdown');
    const toggle = document.getElementById('mq-sticky-breakdown-toggle');
    const price = document.getElementById('mq-sticky-price');
    if (!panel) return;
    const opening = panel.style.display === 'none';
    panel.style.display = opening ? 'block' : 'none';
    // Keep the top-left price and the breakdown's own Total row mutually
    // exclusive — collapsing the breakdown by hand should bring the price
    // back, same as when there's nothing to show a breakdown for at all.
    if (price) price.style.display = opening ? 'none' : 'inline-block';
    if (toggle) toggle.textContent = opening ? '▴' : '▾';
    mqAdjustWidgetBottomPadding();
  };
  // The bar is position:fixed, so it never pushes page content out of the
  // way on its own — without this, it silently sits on top of whatever's
  // scrolled to the bottom (financing note, "Powered by" footer, etc.),
  // hiding it completely rather than just overlapping it. Pads the page's
  // own body rather than the widget's container — the widget lives inside
  // a host page (Shopify/Webflow/etc) whose own CSS can interfere with
  // padding on an inner element in ways that aren't predictable from here,
  // but body is reliably the actual scrollable area almost everywhere.
  let _mqOrigBodyPaddingBottom = null;
  function mqAdjustWidgetBottomPadding(afterApply) {
    requestAnimationFrame(() => {
      const bar = document.getElementById('mq-sticky-bar');
      if (_mqOrigBodyPaddingBottom === null) {
        _mqOrigBodyPaddingBottom = document.body.style.paddingBottom || '';
      }
      const inSide = !!(bar && bar.classList.contains('mq-fx-sbar-side'));
      document.documentElement.style.setProperty('--mq-sticky-h', (bar && !inSide && bar.classList.contains('show') ? bar.offsetHeight : 0) + 'px');
      if (bar && !inSide && bar.classList.contains('show')) {
        document.body.style.paddingBottom = (bar.offsetHeight + 24) + 'px';
      } else {
        document.body.style.paddingBottom = _mqOrigBodyPaddingBottom;
      }
      if (typeof afterApply === 'function') afterApply();
    });
  }
  // "Email me a copy" — lives next to the sticky bar's price. Reuses the
  // exact same live calc functions and email-sending pattern already used
  // for the automatic post-Calculate email, just triggered on demand with
  // whatever the customer's current numbers are right now. If they skipped
  // giving an email the first time, this asks just for an email (not the
  // full name/phone form again) before sending.
  function mqCurrentLiveResult() {
    const prefix = window._mqStickyPrefix;
    if (!prefix || !window._mqCalcCabinet || !window._mqCalcCountertop) return null;
    if (prefix === 'b') {
      const cab = window._mqCalcCabinet('b'), ct = window._mqCalcCountertop('b');
      return {
        prefix, low: cab.low + ct.low, high: cab.high + ct.high, total: cab.total + ct.total,
        lines: [{label:'Cabinets',header:true,priced:mqShouldShowLinePrices('b'),secTotal:cab.total}, ...cab.lines.filter(l=>!l.bold), {label:'Countertops',header:true,priced:mqShouldShowLinePrices('b'),secTotal:ct.total}, ...ct.lines.filter(l=>!l.bold)],
        quoteType: 'Cabinets + Countertops', roomLabel: cab.roomLabel,
      };
    }
    if (prefix === 'ct') {
      const r = window._mqCalcCountertop('ct');
      return { prefix, low: r.low, high: r.high, total: r.total, lines: r.lines, quoteType: 'Countertops', roomLabel: '' };
    }
    // Dec 7 (Jordan): your own quote types (glass, windows…) — this fell
    // through to Cabinets, so "Email me a copy" sent a $0 Cabinets quote.
    if (mqIsQt(prefix) && window._mqCalcQt) {
      const r = window._mqCalcQt(prefix);
      return { prefix, low: r.low, high: r.high, total: r.total, lines: r.lines, quoteType: r.qtName, roomLabel: r.cartLabel };
    }
    const r = window._mqCalcCabinet('c');
    return { prefix, low: r.low, high: r.high, total: r.total, lines: r.lines, quoteType: 'Cabinets', roomLabel: r.roomLabel };
  }
  // Goes through the exact same saveLead used for the automatic post-
  // Calculate email — creates/updates the Airtable lead record, notifies
  // the shop (subject to their "notify on every estimate" setting), and
  // emails the customer their current numbers, all in one call rather than
  // duplicating that logic separately here.
  async function mqSendQuoteCopy(email) {
    const linkEl = document.getElementById('mq-sticky-email-link');
    const result = mqCurrentLiveResult();
    const data = window._mqFullData;
    if (!result || !data) return;
    if (linkEl) linkEl.textContent = 'Sending...';
    try {
      await mqSaveLeadWithCart(data, { name:'', email, phone:'', _isSkip:false }, result.quoteType, result.low, result.high, result.lines, result.roomLabel, result.total, result.prefix);
    } catch(e) { console.error('Email me a copy failed', e); }
    if (linkEl) {
      linkEl.textContent = '✓ Sent!';
      setTimeout(() => { linkEl.textContent = '📧 Email a copy'; }, 2500);
    }
  }
  window.mqEmailMyQuote = async function() {
    if (window._mqLeadEmail) {
      await mqSendQuoteCopy(window._mqLeadEmail);
    } else {
      const overlay = document.getElementById('mq-quick-email-overlay');
      if (overlay) overlay.classList.add('show');
    }
  };
  window.mqSubmitQuickEmail = async function() {
    const input = document.getElementById('mq-quick-email-input');
    const email = (input && input.value || '').trim();
    if (!email || !email.includes('@')) { if (input) input.focus(); return; }
    window._mqLeadEmail = email;
    document.getElementById('mq-quick-email-overlay').classList.remove('show');
    await mqSendQuoteCopy(email);
  };
  // "🙋 I'd like to be contacted" — separate from "📧 Email me a copy" above
  // on purpose, even though they end up calling the same mqSaveLeadWithCart
  // plumbing: a customer clicking THIS button is explicitly raising their
  // hand for a callback, not just asking for their own receipt, so the shop
  // notification email gets a distinct subject/banner (see the
  // `contactRequested` flag threaded through saveLead) making it obvious at
  // a glance which kind of lead this was.
  async function mqSendContactRequest(email) {
    const linkEl = document.getElementById('mq-sticky-contact-link');
    const result = mqCurrentLiveResult();
    const data = window._mqFullData;
    if (!result || !data) return;
    if (linkEl) linkEl.textContent = 'Sending...';
    try {
      await mqSaveLeadWithCart(data, { name:'', email, phone:'', _isSkip:false }, result.quoteType, result.low, result.high, result.lines, result.roomLabel, result.total, result.prefix, true);
    } catch(e) { console.error('Contact request failed', e); }
    if (linkEl) {
      linkEl.textContent = '✓ Request sent!';
      setTimeout(() => { linkEl.textContent = '🙋 Contact me'; }, 2500);
    }
  }
  window.mqRequestContact = async function() {
    if (window._mqLeadEmail) {
      await mqSendContactRequest(window._mqLeadEmail);
    } else {
      const overlay = document.getElementById('mq-contact-request-overlay');
      if (overlay) overlay.classList.add('show');
    }
  };
  window.mqSubmitContactRequest = async function() {
    const input = document.getElementById('mq-contact-request-input');
    const email = (input && input.value || '').trim();
    if (!email || !email.includes('@')) { if (input) input.focus(); return; }
    window._mqLeadEmail = email;
    document.getElementById('mq-contact-request-overlay').classList.remove('show');
    await mqSendContactRequest(email);
  };
  window.mqCloseStickyBar = function() {
    window._mqStickyDismissed = true;
    const bar = document.getElementById('mq-sticky-bar');
    if (bar) bar.classList.remove('show');
    mqAdjustWidgetBottomPadding();
  };
  // Called right after a real Calculate finishes for any tab — reveals the
  // bar (unless the customer already dismissed it this session) and marks
  // that tab as the one live updates should keep tracking.
  window.mqShowStickyBar = function(prefix, low, high, total) {
    window._mqStickyPrefix = prefix;
    mqSetupStickyBar();
    if (window.mqFxPlaceBar) window.mqFxPlaceBar();
    mqUpdateLivePreview(prefix);
    mqSetStickyPrice(prefix, low, high, total, false);
    try { if (window.mqAddqAfterCalc) window.mqAddqAfterCalc(prefix, low, high, total); } catch (e) { console.error(e); }
    if (!window._mqStickyDismissed) {
      const bar = document.getElementById('mq-sticky-bar');
      if (bar) bar.classList.add('show');
    }
    mqAdjustWidgetBottomPadding();
  };
  // Cabinets, Both, and (now that it has its own project-type selector)
  // the standalone Countertops tab are all tied to a selected room, so they
  // all respect that room's own showRange setting (defaulting to true/range,
  // same as it's always behaved, for any room that's never touched this).
  // Project type setting (Project types → "Don't show item prices in the
  // breakdown", ticked by default): unticked = each line shows its price on
  // the results and in the customer's email (Jordan, Nov 2026).
  function mqShouldShowLinePrices(prefix) {
    const roomEl = document.getElementById(`mq-${prefix}-room`);
    const room = (window._mqRoomTypes || []).find(r => r.id === (roomEl ? roomEl.value : ''));
    return !!(room && room.showLinePrices === true);
  }
  window.mqShouldShowLinePrices = mqShouldShowLinePrices;
  // Priced breakdown rows: the lines, plus one "adjustments" row for whatever
  // the total adds or takes off beyond them (minimums, project-type %, etc.)
  // so the rows always add up to the estimate shown. Discounts have their
  // own box, so they're left out of that difference.
  function mqPricedLines(lines, total) {
    const ls = (lines || []).filter(l => l && l.label && !l.bold && !l.header);
    const sum = ls.reduce((a, l) => a + (Number(l.cost) || 0), 0);
    const dl = (lines || []).find(l => l && l.discount);
    const disc = dl && window._mqDiscount && window._mqDiscount.show ? -(Number(dl.cost) || 0) : 0;
    const diff = Math.round((Number(total) || 0) + disc - sum);
    const out = ls.map(l => ({ label: l.label, cost: Number(l.cost) || 0, included: !!l.included }));
    if (total && Math.abs(diff) >= 1) out.push({ label: 'Project adjustments', cost: diff, adj: true });
    return out;
  }
  // Cabinets + Countertops result: one section's rows (priced when the
  // project type shows item prices).
  function mqFillCombinedRows(rowsEl, lines, total) {
    const priced = mqShouldShowLinePrices('b');
    const list = priced ? (total ? mqPricedLines(lines, total).sort((a, b) => (a.adj - b.adj) || (b.cost - a.cost)) : []) : [...(lines || [])].filter(l => !l.bold).sort((a, b) => b.cost - a.cost);
    // Nov 19: Focused thumbnails on the Cabinets + Countertops estimate too.
    if (list.length) { const ul = document.createElement('ul'); mqFxThumbLines(ul, list, priced); rowsEl.appendChild(ul); return; }
    list.forEach(l => {
      const d = document.createElement('div'); d.className = 'mq-combined-row';
      d.innerHTML = priced
        ? `<span class="mq-clbl" style="${l.adj ? 'color:#6b7280' : ''}">${l.adj ? '' : '✓ '}${l.label}</span><span style="float:right;font-weight:600;color:#111827;margin-left:12px">${l.included ? 'Included' : mqLineAmt(l.cost)}</span>`
        : `<span class="mq-clbl">✓ ${l.label}</span>`;
      rowsEl.appendChild(d);
    });
  }
  window.mqFillCombinedRows = mqFillCombinedRows;
  const mqLineAmt = c => (c < 0 ? '−' : '') + CUR() + Math.round(Math.abs(c)).toLocaleString('en-US');
  function mqShouldShowRange(prefix) {
    // Inlined rather than calling gv() — gv is scoped inside a different,
    // inner function and isn't reachable from every place this needs to
    // run (this is exactly what threw "gv is not defined" from inside the
    // saveLead email-building code, which lives outside that scope).
    const roomEl = document.getElementById(`mq-${prefix}-room`);
    const roomId = roomEl ? roomEl.value : '';
    const room = (window._mqRoomTypes||[]).find(r => r.id === roomId);
    return !room || room.showRange !== false;
  }
  // Nov 2026: a brand-new shop starts with every quote switched off until
  // it picks what it does (dashboard welcome step), and any shop can end up
  // with nothing switched on. Instead of an empty, broken-looking form the
  // widget says online quotes are coming and how to reach the shop.
  function mqNoQuotesYet(container, shop) {
    const tabs = container.querySelectorAll('.mq-tab[onclick^="mqSwitchTab(\'"]').length;
    if (tabs || (window._mqQuoteTypes || []).length) return false;
    window._mqNoQuotes = true;
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const name = shop['Shop name'] || '', phone = shop['Phone'] || '', web = shop['Website'] || shop['Website URL'] || '';
    const bc = /^#[0-9a-f]{6}$/i.test(shop['Brand colour'] || '') ? shop['Brand colour'] : '#1a1a1a';
    container.innerHTML = `<div style="max-width:520px;margin:0 auto;padding:36px 24px;text-align:center;font-family:inherit">
      <div style="width:56px;height:56px;margin:0 auto 14px;border-radius:14px;background:${bc}1a;color:${bc};display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/></svg></div>
      <div style="font-size:20px;font-weight:800;color:#111;margin-bottom:8px">Online quotes coming soon</div>
      <div style="font-size:15px;color:#4b5563;line-height:1.6">${name ? esc(name) + ' is' : "We're"} getting instant estimates set up. In the meantime, we'd love to hear about your project.</div>
      ${phone ? `<a href="tel:${esc(String(phone).replace(/[^0-9+]/g, ''))}" style="display:inline-block;margin-top:18px;padding:12px 22px;border-radius:10px;background:${bc};color:#fff;font-weight:700;text-decoration:none">📞 ${esc(phone)}</a>` : ''}
    </div>`;
    return true;
  }
  function fmtRange(low, high) {
    const f = n => CUR() + Math.round(n).toLocaleString('en-US');
    return `${f(low)} – ${f(high)}`;
  }
  // ===================== Add another quote (Nov 2026) =====================
  // One running estimate across quote types AND project types. The cart
  // (window._mqQuoteCart) already carried every section into the totals,
  // the lead and the emails; this adds the visible way in: an "Add another
  // quote" picker on the results, a "Your whole estimate" box under each
  // result, and (Focused) a Back on step 1 that returns to the estimate
  // instead of wiping it. Classic + Focused, widget.js + widgetpro.js.
  const MQ_ADDQ_BUILTIN = {
    both:        { title: 'Cabinets + countertops', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>' },
    cabinets:    { title: 'Cabinets', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 3.5v17"/><path d="M9.6 11v2M14.4 11v2"/></svg>' },
    countertops: { title: 'Countertops', icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 9.5h19v4h-19z"/><path d="M5 13.5v6.5M19 13.5v6.5"/><path d="M6 6.5h4"/></svg>' },
  };
  function mqAddqTabIdOf(p) { return p === 'b' ? 'both' : (p === 'ct' ? 'countertops' : (p === 'c' ? 'cabinets' : p)); }
  function mqAddqTabBtn(tabId) { return document.querySelector(`#midasquote-widget .mq-tab[onclick^="mqSwitchTab('${tabId}'"]`); }
  function mqAddqPrice(e) { return e.showRange === false ? (CUR() + Math.round(e.total || 0).toLocaleString('en-US')) : fmtRange(e.low || 0, e.high || 0); }
  // Every quote type the customer can see (its tab button is on the page —
  // hidden / switched-off / trade-unticked ones never get one) with its
  // project types.
  function mqAddqGroups() {
    const qts = window._mqQuoteTypes || [];
    return [...document.querySelectorAll('#midasquote-widget .mq-tab[onclick^="mqSwitchTab(\'"]')].map(btn => {
      const m = (btn.getAttribute('onclick') || '').match(/mqSwitchTab\('([^']+)'/);
      if (!m) return null;
      const tabId = m[1], p = mqPrefixOfTabId(tabId);
      const q = qts.find(x => x.prefix === tabId);
      const bi = MQ_ADDQ_BUILTIN[tabId];
      const title = q ? q.name : (bi ? bi.title : ((btn.querySelector('.mq-tab-title') || btn).textContent.trim()));
      const icon = q ? mqQtIconSvg(q.icon, 22) : (bi ? bi.icon : '');
      const sel = document.getElementById(`mq-${p}-room`);
      const rooms = sel ? [...sel.options].map(o => ({ id: o.value, name: o.textContent.trim() })) : [{ id: '', name: title }];
      return { tabId, p, title, icon, rooms };
    }).filter(g => g && g.rooms.length);
  }
  function mqAddqOptionCount() { return mqAddqGroups().reduce((s, g) => s + g.rooms.length, 0); }

  function mqAddqCss() {
    if (document.getElementById('mq-addq-css')) return;
    const st = document.createElement('style');
    st.id = 'mq-addq-css';
    st.textContent = `
      #midasquote-widget .mq-addq-box{margin:16px 0 4px;border:1px solid var(--aq-line,#e5e7eb);border-radius:12px;background:var(--aq-tint,#f9fafb);padding:14px 16px}
      #midasquote-widget .mq-addq-h{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7280;margin:0 0 6px}
      #midasquote-widget .mq-addq-row{display:flex;justify-content:space-between;gap:10px;padding:6px 0;font-size:14px;color:#374151;border-bottom:1px dashed #e5e7eb}
      #midasquote-widget .mq-addq-row b{white-space:nowrap;color:#111827}
      #midasquote-widget .mq-addq-row.mq-addq-cur span:first-child::after{content:' · this one';color:#9ca3af;font-size:12px}
      #midasquote-widget .mq-addq-tot{display:flex;justify-content:space-between;gap:10px;padding:10px 0 2px;font-size:15px;font-weight:800;color:#111827}
      #midasquote-widget .mq-addq-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:12px;padding:12px 14px;border-radius:10px;border:1.5px dashed var(--aq-c,#1a1a1a);background:#fff;color:var(--aq-c,#1a1a1a);font:inherit;font-size:15px;font-weight:700;cursor:pointer;transition:background .15s,transform .15s}
      #midasquote-widget .mq-addq-btn:hover{background:var(--aq-tint,#f9fafb);transform:translateY(-1px)}
      #midasquote-widget .mq-addq-note{font-size:12.5px;color:#6b7280;text-align:center;margin-top:6px;line-height:1.4}
      #midasquote-widget .mq-addq-tabhint{font-size:12.5px;color:#6b7280;text-align:center;padding:6px 12px 0;line-height:1.4}
      #mq-addq-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(17,24,39,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit}
      #mq-addq-ov .mq-addq-m{background:#fff;border-radius:16px;max-width:520px;width:100%;max-height:min(86vh,720px);display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,.3);overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
      #mq-addq-ov .mq-addq-mh{padding:18px 20px 10px;display:flex;align-items:flex-start;gap:10px}
      #mq-addq-ov .mq-addq-mt{font-size:19px;font-weight:800;color:#111827;margin:0}
      #mq-addq-ov .mq-addq-ms{font-size:13.5px;color:#6b7280;margin:4px 0 0;line-height:1.45}
      #mq-addq-ov .mq-addq-x{margin-left:auto;background:none;border:none;font-size:22px;line-height:1;color:#6b7280;cursor:pointer;padding:2px 6px}
      #mq-addq-ov .mq-addq-list{overflow:auto;padding:4px 20px 20px}
      #mq-addq-ov .mq-addq-g{border:1px solid #e5e7eb;border-radius:12px;margin-top:10px;overflow:hidden}
      #mq-addq-ov .mq-addq-gh{display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--aq-tint,#f9fafb);font-weight:700;font-size:15px;color:#111827}
      #mq-addq-ov .mq-addq-gi{width:34px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center;background:#fff;color:var(--aq-c,#1a1a1a);border:1px solid var(--aq-line,#e5e7eb);flex-shrink:0}
      #mq-addq-ov .mq-addq-gi svg{width:20px;height:20px}
      #mq-addq-ov .mq-addq-opt{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:11px 14px;border:none;border-top:1px solid #f1f5f9;background:#fff;font:inherit;font-size:14.5px;color:#111827;cursor:pointer}
      #mq-addq-ov .mq-addq-opt:hover:not([disabled]){background:var(--aq-tint,#f9fafb)}
      #mq-addq-ov .mq-addq-opt[disabled]{cursor:default;color:#9ca3af}
      #mq-addq-ov .mq-addq-tag{margin-left:auto;font-size:12px;font-weight:600;white-space:nowrap;color:#6b7280}
      #mq-addq-ov .mq-addq-tag.on{color:#15803d}
      #mq-addq-ov .mq-addq-go{margin-left:auto;color:var(--aq-c,#1a1a1a);font-weight:800}
    `;
    document.head.appendChild(st);
  }
  function mqAddqVars() {
    const raw = String(((window._mqShopData || {})['Brand colour']) || '#1a1a1a').trim();
    const c = /^#[0-9a-f]{6}$/i.test(raw) ? raw : '#1a1a1a';
    const cl = mqBrandLine(c);
    return `--aq-c:${cl};--aq-tint:${c}0f;--aq-line:${c}33`;
  }

  // Under every result: the whole estimate so far (once there is more than
  // one section) + the "Add another quote" button. Runs after each
  // Calculate (mqShowStickyBar). Financing on that panel follows the whole
  // estimate once there's more than one section.
  window.mqAddqAfterCalc = function(prefix, low, high, total) {
    const res = document.getElementById(`mq-${prefix}-result`);
    if (!res) return;
    mqAddqCss();
    const cart = window._mqQuoteCart || [];
    const canAdd = mqAddqOptionCount() > 1;
    const rb = res.closest('.mq-tab-content') && res.closest('.mq-tab-content').querySelector('.mq-fx-resbtn-addq');
    if (rb) rb.style.display = canAdd ? '' : 'none';
    let box = res.querySelector(':scope > .mq-addq-box');
    if (!cart.length && !canAdd) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('div');
      box.className = 'mq-addq-box';
      const fin = res.querySelector(':scope > .mq-financing-box');
      if (fin) fin.before(box); else res.appendChild(box);
    }
    box.style.cssText = mqAddqVars();
    let html = '';
    if (cart.length) {
      const pv = window._mqLivePreview;
      const curLabel = (pv && pv.label) || ((document.getElementById(`mq-${prefix}-res-title`) || {}).textContent || '').replace(/ estimate$/, '') || 'This quote';
      const cur = { label: curLabel, low, high, total, showRange: mqShouldShowRange(prefix) };
      const all = [...cart, cur];
      const allNoRange = all.every(e => e.showRange === false);
      const tl = all.reduce((s, e) => s + (e.low || 0), 0), th = all.reduce((s, e) => s + (e.high || 0), 0), tt = all.reduce((s, e) => s + (e.total || 0), 0);
      html += `<div class="mq-addq-h">Your whole estimate</div>`
        + cart.map(e => `<div class="mq-addq-row"><span>${mqCcEsc(e.label)}</span><b>${mqAddqPrice(e)}</b></div>`).join('')
        + `<div class="mq-addq-row mq-addq-cur"><span>${mqCcEsc(cur.label)}</span><b>${mqAddqPrice(cur)}</b></div>`
        + `<div class="mq-addq-tot"><span>Total</span><span>${allNoRange ? CUR() + Math.round(tt).toLocaleString('en-US') : fmtRange(tl, th)}</span></div>`;
      mqUpdateFinancingBox(prefix, allNoRange ? tt : tl, allNoRange ? tt : th, tt);
    }
    if (canAdd) {
      html += `<button type="button" class="mq-addq-btn" onclick="mqAddqOpen()">➕ Add another quote</button>`
        + `<div class="mq-addq-note">${cart.length ? 'Keep adding — everything stays on this one estimate.' : 'Need more done? Add it here and get one combined estimate.'}</div>`;
    }
    if (box._mqHtml !== html) { box.innerHTML = html; box._mqHtml = html; }
  };

  window.mqAddqClose = function() { const ov = document.getElementById('mq-addq-ov'); if (ov) ov.remove(); };
  window.mqAddqOpen = function() {
    mqAddqCss();
    window.mqAddqClose();
    const cart = window._mqQuoteCart || [];
    const cur = window._mqActiveTabPrefix;
    const curRoom = ((document.getElementById(`mq-${cur}-room`) || {}).value) || '';
    const groups = mqAddqGroups();
    const body = groups.map(g => {
      const opts = g.rooms.map(r => {
        const isCur = g.p === cur && (r.id || '') === curRoom;
        const inCart = cart.some(e => e.prefix === g.p && (e.roomId || '') === (r.id || ''));
        const tag = isCur ? `<span class="mq-addq-tag">Viewing now</span>` : (inCart ? `<span class="mq-addq-tag on">✓ Added · tap to edit</span>` : `<span class="mq-addq-go">＋</span>`);
        return `<button type="button" class="mq-addq-opt"${isCur ? ' disabled' : ''} onclick="mqAddqPick('${mqCcAttr(g.tabId)}','${mqCcAttr(r.id)}')"><span>${mqCcEsc(r.name)}</span>${tag}</button>`;
      }).join('');
      return `<div class="mq-addq-g"><div class="mq-addq-gh"><span class="mq-addq-gi">${g.icon}</span>${mqCcEsc(g.title)}</div>${opts}</div>`;
    }).join('');
    const ov = document.createElement('div');
    ov.id = 'mq-addq-ov';
    ov.style.cssText = mqAddqVars();
    ov.innerHTML = `<div class="mq-addq-m" role="dialog" aria-modal="true" aria-label="Add another quote"><div class="mq-addq-mh"><div><p class="mq-addq-mt">Add another quote</p><p class="mq-addq-ms">Pick what else you need. It's added to this same estimate — nothing you've done so far is lost.</p></div><button type="button" class="mq-addq-x" onclick="mqAddqClose()" aria-label="Close">×</button></div><div class="mq-addq-list">${body}</div></div>`;
    ov.addEventListener('click', e => { if (e.target === ov) window.mqAddqClose(); });
    document.body.appendChild(ov);
  };

  window.mqAddqPick = function(tabId, roomId) {
    window.mqAddqClose();
    const p = mqPrefixOfTabId(tabId);
    const cur = window._mqActiveTabPrefix;
    const curSel = document.getElementById(`mq-${cur}-room`);
    const curRoom = curSel ? curSel.value : '';
    const fx = !!window._mqFxOn;
    const sel = document.getElementById(`mq-${p}-room`);
    window._mqPrevRoomId = window._mqPrevRoomId || {};
    if (p === cur) {
      if (sel && sel.value !== roomId) {
        window._mqPrevRoomId[p] = sel.value;
        sel.value = roomId;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.getElementById(`mq-${p}-result`)?.classList.remove('show');
      if (fx && window.mqFxEditAnswers) window.mqFxEditAnswers(p, true);
    } else if (fx && window.mqFxStartType) {
      window.mqFxStartType(tabId, roomId);
    } else {
      if (sel && sel.value !== roomId) {
        window._mqPrevRoomId[p] = sel.value;
        sel.value = roomId;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const btn = mqAddqTabBtn(tabId);
      if (btn) window.mqSwitchTab(tabId, btn);
      document.getElementById(`mq-${p}-result`)?.classList.remove('show');
    }
    // Where "← Back to my estimate" (Focused step 1) returns to.
    const left = (window._mqQuoteCart || []).find(e => e.prefix === cur && (e.roomId || '') === (curRoom || ''));
    window._mqAddqReturn = left ? { cartId: left.id } : null;
    if (!fx) {
      const target = (sel && sel.offsetParent ? sel : null) || document.getElementById(`mq-tab-${tabId}`);
      if (target && window.mqScrollWithOffset) window.mqScrollWithOffset(target, 90);
    }
  };

  // Re-shows a saved section's results without asking for contact details
  // again or saving another lead (lead === null skips both).
  function mqAddqRecalcQuiet(p) {
    const fn = p === 'b' ? window.mqCalcBoth : p === 'ct' ? window.mqCalcCountertops : p === 'c' ? window.mqCalcCabinets : () => window.mqCalcQt(p);
    if (typeof fn !== 'function') return;
    const orig = window.mqShowLead;
    window.mqShowLead = cb => cb(null);
    try { fn(); } finally { window.mqShowLead = orig; }
  }
  // Brings a saved section back onto its form and shows its results.
  function mqAddqOpenEntry(entry) {
    const p = entry.prefix, tabId = mqAddqTabIdOf(p);
    const sel = document.getElementById(`mq-${p}-room`);
    window._mqPrevRoomId = window._mqPrevRoomId || {};
    if (p === window._mqActiveTabPrefix) {
      if (sel) { window._mqPrevRoomId[p] = sel.value; sel.value = entry.roomId || ''; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    } else {
      if (sel && entry.roomId != null) { sel.value = entry.roomId; window._mqPrevRoomId[p] = entry.roomId; }
      if (window._mqFxOn && window.mqFxStart) window.mqFxStart(tabId);
      else { const btn = mqAddqTabBtn(tabId); if (btn) window.mqSwitchTab(tabId, btn); }
      // Cabinets / Cabinets + countertops only bring a saved section back
      // through their project-type dropdown (quote types and Countertops
      // already did it on the tab switch above).
      if (sel && (window._mqQuoteCart || []).some(e => e.id === entry.id)) {
        window._mqPrevRoomId[p] = sel.value;
        sel.value = entry.roomId || sel.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    setTimeout(() => mqAddqRecalcQuiet(p), 30);
  }
  // Focused: "← Back" on step 1. With nothing else on the estimate it's the
  // old behaviour (back to the chooser, quote cleared). Otherwise it goes
  // back to the estimate — anything already started here is kept on it.
  window.mqFxBackFromStart = function() {
    const cart = window._mqQuoteCart || [];
    if (!cart.length) return window.mqFxToChooser();
    const cur = window._mqActiveTabPrefix;
    const sel = document.getElementById(`mq-${cur}-room`);
    window._mqPrevRoomId = window._mqPrevRoomId || {};
    if (sel) window._mqPrevRoomId[cur] = sel.value;
    const committed = window.mqCommitCurrentConfig ? window.mqCommitCurrentConfig(cur) : false;
    if (window.mqResetCurrentProject) window.mqResetCurrentProject(cur);
    const ret = window._mqAddqReturn;
    window._mqAddqReturn = null;
    const list = window._mqQuoteCart || [];
    const entry = (!committed && ret && list.find(e => e.id === ret.cartId)) || list[list.length - 1];
    if (!entry) return window.mqFxToChooser();
    mqAddqOpenEntry(entry);
  };
  window.mqFxBackLabel = function() { return (window._mqQuoteCart || []).length ? '← Back to my estimate' : '← Back'; };

  // Classic: a quiet line under the tab bar when there's more than one
  // quote type to pick from.
  window.mqAddqTabHint = function() {
    const bar = document.querySelector('#midasquote-widget .mq-tab-bar');
    if (!bar) return;
    mqAddqCss();
    let hint = bar.parentNode.querySelector(':scope > .mq-addq-tabhint');
    const many = document.querySelectorAll('#midasquote-widget .mq-tab-bar .mq-tab').length > 1;
    if (!many) { if (hint) hint.remove(); return; }
    if (!hint) { hint = document.createElement('div'); hint.className = 'mq-addq-tabhint'; bar.after(hint); }
    hint.textContent = 'Pick one to get started — you can add more after your first estimate.';
  };
  // ===================== end add another quote =====================
  // Single entry point for every place a price gets shown to a customer —
  // shows the usual ballpark range, or the exact clean total with no spread
  // at all, depending on the selected project type's own preference.

  // ── Focused estimate thumbnails (Nov 19) ──────────────────────────────
  // Each line gets the photo the customer saw on its option card (matched by
  // name across the whole widget: options, door styles, materials, specialty
  // items…); no photo → a small icon tile. An option's "— Install" line sits
  // under its supply line instead of repeating the picture.
  function mqFxPhotoIndex() {
    const root = document.getElementById('midasquote-widget') || document;
    const map = [];
    const add = (name, src) => { name = String(name || '').replace(/\s+/g, ' ').trim(); if (!name || !src || /^data:image\/svg/.test(src)) return; if (!map.some(m => m.k === name.toLowerCase())) map.push({ k: name.toLowerCase(), src }); };
    root.querySelectorAll('.mq-vpicker-chip').forEach(ch => { const l = ch.querySelector('.mq-vpicker-label'); const im = ch.querySelector('img'); if (l && im) add(l.textContent, im.getAttribute('src')); });
    root.querySelectorAll('.mq-spec-item').forEach(card => { const l = card.querySelector('.mq-spec-name'); const im = card.querySelector('.mq-spec-top img'); if (l && im) add(l.textContent, im.getAttribute('src')); });
    (window._mqCustomCats || []).forEach(c => (c.items || []).forEach(it => { if (it.photoUrl) add(it.name, it.photoUrl); }));
    // Every picker/spec card the widget has built so far (countertop
    // materials, door styles, trims…), even ones not on screen right now.
    Object.entries(window._mqFxPhotos || {}).forEach(([k, src]) => add(k, src));
    map.sort((a, b) => b.k.length - a.k.length);
    return map;
  }
  function mqFxLineBase(label) { return String(label || '').replace(/^✓\s*/, '').replace(/\s*—\s*(Supply|Install|included)\s*$/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim(); }
  function mqFxThumbLines(ul, lines, priced) {
    const idx = mqFxPhotoIndex();
    const photoFor = label => { const t = String(label || '').toLowerCase(); const hit = idx.find(m => t === m.k || t.startsWith(m.k + ' ') || t.startsWith(m.k + ' (') || t.startsWith(m.k + ' —') || t.startsWith(m.k + ':') || t.startsWith(m.k + ',')); if (hit) return hit.src;
      // Cabinet lines ("Base cabinets — White TFL / Shaker"): a door style or
      // material named inside the line.
      const esc = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const inner = idx.find(m => m.k.length >= 4 && new RegExp('(^|[^a-z0-9])' + esc(m.k) + '($|[^a-z0-9])').test(t));
      return inner ? inner.src : ''; };
    // Group each install line under its supply line.
    const rows = [];
    lines.forEach(l => {
      const isInst = /—\s*Install\s*$/i.test(l.label || '');
      if (isInst) { const base = mqFxLineBase(l.label); const host = rows.find(r => !r.sub && mqFxLineBase(r.l.label) === base); if (host) { host.subs.push(l); return; } }
      rows.push({ l, subs: [] });
    });
    const amt = l => priced ? `<span class="mq-fxl-amt">${l.included ? 'Included' : mqLineAmt(l.cost)}</span>` : '';
    const icon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7l-8-4-8 4 8 4 8-4z"/><path d="M4 7v10l8 4 8-4V7"/><path d="M12 11v10"/></svg>`;
    ul.classList.add('mq-fxl');
    ul.innerHTML = rows.map(({ l, subs }) => {
      const src = l.adj ? '' : photoFor(mqFxLineBase(l.label)) || photoFor(l.label);
      const isMeas = !src && (window._mqCustomCats || []).some(c => c.kind === 'meas' && mqFxLineBase(l.label).toLowerCase() === String(c.priceName || c.name || '').trim().toLowerCase());
      const thumb = l.adj ? `<span class="mq-fxl-th mq-fxl-th-adj">%</span>` : isMeas ? `<span class="mq-fxl-th mq-fxl-th-ic"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l14-14 4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg></span>` : src ? `<span class="mq-fxl-th"><img src="${mqEsc(src)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('mq-fxl-th-ic');this.replaceWith(document.createRange().createContextualFragment(this.dataset.ic||''))" data-ic='${icon}'/></span>` : `<span class="mq-fxl-th mq-fxl-th-ic">${icon}</span>`;
      const subHtml = subs.map(s2 => `<div class="mq-fxl-sub"><span>↳ Install${(String(s2.label).match(/\(([^)]*)\)\s*—\s*Install\s*$/) || [])[1] ? ' (' + String(s2.label).match(/\(([^)]*)\)\s*—\s*Install\s*$/)[1] + ')' : ''}</span>${amt(s2)}</div>`).join('');
      return `<li class="mq-fxl-row${l.adj ? ' mq-fxl-adj' : ''}">${thumb}<div class="mq-fxl-body"><div class="mq-fxl-main"><span class="mq-fxl-lbl">${l.label}</span>${amt(l)}</div>${subHtml}</div></li>`;
    }).join('');
  }
  function mqFmtPrice(prefix, low, high, total) {
    return mqShouldShowRange(prefix) ? fmtRange(low, high) : (CUR() + Math.round(total).toLocaleString('en-US'));
  }
  // Formats the financing monthly-payment text for a results panel, mirroring
  // mqFmtPrice's own range-vs-single-number logic so the payment box always
  // matches whatever basis (range or one clean total) the price above it is
  // using. Returns null when financing has no rate/term set, or the basis is
  // $0 (nothing calculated yet).
  // Monthly payment text for a low/high basis, after the shop's min and max:
  // below the min → null (plain badge); above the max → the payment is for
  // the max. Returns { text, capped } or null.
  function mqFinPay(basisLow, basisHigh) {
    if (window._mqFinancingAPR == null || window._mqFinancingTermMonths == null) return null;
    if (!(basisLow > 0) && !(basisHigh > 0)) return null;
    if (basisLow < (window._mqFinancingMinAmount || 0)) return null;
    const max = window._mqFinancingMaxAmount || 0;
    const capped = max > 0 && basisHigh > max;
    const lo = max > 0 ? Math.min(basisLow, max) : basisLow, hi = max > 0 ? Math.min(basisHigh, max) : basisHigh;
    const payLow = Math.round(mqCalcMonthlyPayment(lo, window._mqFinancingAPR, window._mqFinancingTermMonths));
    const payHigh = Math.round(mqCalcMonthlyPayment(hi, window._mqFinancingAPR, window._mqFinancingTermMonths));
    const text = payLow === payHigh ? `${CUR()}${payHigh.toLocaleString('en-US')}/mo` : `${CUR()}${payLow.toLocaleString('en-US')}/mo – ${CUR()}${payHigh.toLocaleString('en-US')}/mo`;
    return { text, capped, max };
  }
  function mqFinMaxNote(max) { return `Financing is available up to ${CUR()}${Math.round(max).toLocaleString('en-US')} — this payment is for that amount.`; }
  function mqFinancingPaymentText(prefix, low, high, total) {
    if (window._mqFinancingAPR == null || window._mqFinancingTermMonths == null) return null;
    const showRange = mqShouldShowRange(prefix);
    const basisLow = showRange ? low : total;
    const basisHigh = showRange ? high : total;
    if (!(basisLow > 0) && !(basisHigh > 0)) return null;
    // Shop-set floor: below it, the plain "Financing available" badge shows
    // with no number attached (same as if rate/term weren't set at all) —
    // judged off the LOW end, so a range never shows a low-end number
    // that's below the shop's own floor (checking the high end alone let a
    // small low-end figure sneak through inside an otherwise-qualifying
    // range, which defeated the point of having a floor at all).
    const r = mqFinPay(basisLow, basisHigh);
    window._mqFinCapped = window._mqFinCapped || {};
    window._mqFinCapped[prefix] = r && r.capped ? r.max : 0;
    return r ? r.text : null;
  }
  // Shows/hides and fills in the big financing box under a results panel's
  // total (mq-${prefix}-financing-box) — used by both the "Calculate" flows
  // and the silent live-refresh path, so it always tracks whatever's
  // currently displayed as that panel's total.
  // Nov 19 (Jordan): Focused shows "Financing available" right under the
  // price at the top of the estimate, too — not only in the left panel.
  function mqFxFinPill(prefix, total) {
    const rng = document.getElementById(`mq-${prefix}-res-range`); if (!rng) return;
    let pill = document.getElementById(`mq-${prefix}-fx-fin`);
    const want = !!(window._mqFxOn && window._mqFinancingOn && total > 0);
    if (!want) { if (pill) pill.style.display = 'none'; return; }
    if (!pill) { pill = document.createElement('div'); pill.id = `mq-${prefix}-fx-fin`; pill.className = 'mq-fx-fin'; pill.textContent = '💳 Financing available'; rng.insertAdjacentElement('afterend', pill); }
    pill.style.display = '';
  }
  function mqUpdateFinancingBox(prefix, low, high, total) {
    try { mqFxFinPill(prefix, total || high || low || 0); } catch (e) {}
    const box = document.getElementById(`mq-${prefix}-financing-box`);
    if (!box) return;
    if (!window._mqFinancingOn) { box.style.display = 'none'; return; }
    const payText = mqFinancingPaymentText(prefix, low, high, total);
    if (!payText) { box.style.display = 'none'; return; }
    const valEl = document.getElementById(`mq-${prefix}-financing-val`);
    if (valEl) valEl.textContent = `as low as ${payText}*`;
    // Over the shop's max → say so, right under the payment.
    let capEl = document.getElementById(`mq-${prefix}-financing-cap`);
    const capMax = (window._mqFinCapped || {})[prefix] || 0;
    if (capMax && !capEl && valEl) { capEl = document.createElement('div'); capEl.id = `mq-${prefix}-financing-cap`; capEl.className = 'mq-financing-box-cap'; valEl.insertAdjacentElement('afterend', capEl); }
    if (capEl) { capEl.textContent = capMax ? mqFinMaxNote(capMax) : ''; capEl.style.display = capMax ? '' : 'none'; }
    // Block, not flex — the box is a simple top-strip + body stack (a
    // little "card" look: the label sits in its own colored strip up top,
    // the price + fine print sit in the body below it).
    box.style.display = 'block';
  }
  // Swaps out every "ballpark"/"estimated range" phrase for wording that's
  // actually true once a project type has the range toggled off — saying
  // "estimated range" or "ballpark estimate only" next to a single clean
  // number would be misleading, since there's no range being shown at all.
  // Only ever touches the DEFAULT disclaimer text — a shop's own custom
  // disclaimer is left exactly as they wrote it either way.
  window.mqRefreshBallparkWording = function(prefix) {
    const showRange = mqShouldShowRange(prefix);
    const rangeLbl = document.getElementById(`mq-${prefix}-res-range-lbl`);
    if (rangeLbl) rangeLbl.textContent = showRange ? 'Estimated range' : 'Your quote';
    const grandSub = document.getElementById(`mq-${prefix}-grand-sub`);
    if (grandSub) grandSub.textContent = showRange ? 'Before tax · Ballpark estimate only' : 'Before tax · This quote is not final';
    if (window._mqUsingDefaultDisclaimer) {
      const discEl = document.getElementById(`mq-${prefix}-disclaimer`);
      if (discEl) discEl.textContent = '⚠ ' + (showRange
        ? 'Ballpark estimate only. Contact us for a full quote.'
        : 'This quote is not final — please contact us for final numbers.');
    }
  };
  // animate=true is the "something fun happens" part — a quick pulse on the
  // number plus a floating +/-$ delta, so a customer actually notices their
  // tweak moved the price instead of the number just silently changing.
  function mqSetStickyPrice(prefix, low, high, total, animate) {
    const el = document.getElementById('mq-sticky-price');
    if (!el) return;
    // The sticky bar should reflect the customer's WHOLE quote, not just
    // whatever's live on the currently active tab — otherwise switching
    // project types (which commits the old config to the cart, then resets
    // the form to blank) makes the price look like it dropped to zero,
    // even though nothing was actually lost. Combine the cart's running
    // total with whatever's live right now before ever displaying it.
    const cart = window._mqQuoteCart || [];
    const cartLow = cart.reduce((s,e) => s + (e.low||0), 0);
    const cartHigh = cart.reduce((s,e) => s + (e.high||0), 0);
    const cartTotal = cart.reduce((s,e) => s + (e.total||0), 0);
    const combinedLow = cartLow + low, combinedHigh = cartHigh + high, combinedTotal = cartTotal + total;
    // Range display follows the same rule the cart panel itself uses: only
    // collapse to one clean number if EVERY contributor — every committed
    // cart entry plus whatever's live now — is actually set to no-range.
    const allNoRange = cart.every(e => !e.showRange) && !mqShouldShowRange(prefix);
    const prev = window._mqStickyLast;
    el.textContent = allNoRange ? (CUR() + Math.round(combinedTotal).toLocaleString('en-US')) : fmtRange(combinedLow, combinedHigh);
    // Financing monthly-payment estimate, recomputed off the same combined
    // low/high/total used for the price above — stays in sync with it as
    // the customer edits their quote.
    const financingPayEl = document.getElementById('mq-sticky-financing-payment');
    const financingDisclaimerEl = document.getElementById('mq-sticky-financing-disclaimer');
    if (financingPayEl) {
      if (window._mqFinancingAPR != null && window._mqFinancingTermMonths != null) {
        const payBasisLow = allNoRange ? combinedTotal : combinedLow;
        const payBasisHigh = allNoRange ? combinedTotal : combinedHigh;
        // Same shop-set floor as the results-panel financing box, judged
        // off the low end — below it, falls through to the plain badge
        // with no number (the same branch as rate/term being unset).
        const fp = mqFinPay(payBasisLow, payBasisHigh);
        if (fp) {
          const payText = fp.text + '*' + (fp.capped ? ` (max ${CUR()}${Math.round(fp.max).toLocaleString('en-US')} financed)` : '');
          financingPayEl.textContent = ` · as low as ${payText}`;
          financingPayEl.setAttribute('data-mq-amt', `as low as ${payText}`);
          financingPayEl.title = (fp.capped ? mqFinMaxNote(fp.max) + ' ' : '') + 'Estimated payment only — subject to approval and final terms.';
          if (financingDisclaimerEl) financingDisclaimerEl.style.display = 'block';
        } else {
          financingPayEl.textContent = '';
          financingPayEl.removeAttribute('data-mq-amt');
          if (financingDisclaimerEl) financingDisclaimerEl.style.display = 'none';
        }
      } else {
        financingPayEl.textContent = '';
        financingPayEl.removeAttribute('data-mq-amt');
        if (financingDisclaimerEl) financingDisclaimerEl.style.display = 'none';
      }
    }
    if (animate && prev) {
      const prevMid = (prev.low + prev.high) / 2;
      const newMid = (combinedLow + combinedHigh) / 2;
      const delta = Math.round(newMid - prevMid);
      if (Math.abs(delta) >= 1) {
        el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
        const wrap = document.getElementById('mq-sticky-price-wrap');
        if (wrap) {
          const badge = document.createElement('span');
          badge.className = 'mq-sticky-delta show';
          badge.style.color = delta > 0 ? '#16a34a' : '#dc2626';
          badge.textContent = (delta > 0 ? '+' : '−') + CUR() + Math.abs(delta).toLocaleString('en-US');
          wrap.appendChild(badge);
          setTimeout(() => badge.remove(), 1300);
        }
      }
    }
    window._mqStickyLast = { low: combinedLow, high: combinedHigh };
  }
  // Silently re-runs the same math Calculate uses, for whichever tab is
  // currently being tracked — no lead popup, no scrolling, no saving
  // anything, just fresh numbers.
  // Shows whichever project type is CURRENTLY active as its own live line
  // in the breakdown — even at $0 right after switching to it — updating
  // as the customer types. Never added to the real cart array itself; this
  // is purely a display-layer preview of what WOULD get committed if they
  // switched away right now. Accepts an already-computed range to avoid a
  // redundant recalculation when the caller already has one on hand.
  function mqUpdateLivePreview(prefix, precomputedRange) {
    let range = precomputedRange;
    if (!range) {
      if (!window._mqCalcCabinet || !window._mqCalcCountertop) return;
      if (prefix === 'b') {
        const cab = window._mqCalcCabinet('b'), ct = window._mqCalcCountertop('b');
        range = { low: cab.low + ct.low, high: cab.high + ct.high, total: cab.total + ct.total, label: cab.roomLabel || 'Cabinets + Countertops' };
      } else if (prefix === 'ct') {
        const r = window._mqCalcCountertop('ct');
        range = { low: r.low, high: r.high, total: r.total, label: 'Countertops' };
      } else if (mqIsQt(prefix)) {
        const r = window._mqCalcQt(prefix);
        range = { low: r.low, high: r.high, total: r.total, label: r.cartLabel };
      } else {
        const r = window._mqCalcCabinet('c');
        range = { low: r.low, high: r.high, total: r.total, label: r.roomLabel };
      }
    }
    window._mqLivePreview = { label: range.label, prefix, low: range.low, high: range.high, total: range.total, showRange: mqShouldShowRange(prefix) };
    mqRenderQuoteCart();
  }

  function mqLiveRecalcSticky() {
    const prefix = window._mqStickyPrefix;
    if (!prefix || window._mqStickyDismissed) return;
    try {
      // Refreshes the full breakdown (line items, totals, everything) if
      // that tab's results panel is on screen, and hands back the new
      // range so the sticky bar updates off the exact same calculation —
      // no separate/duplicate math, both pieces always agree.
      let range = window._mqRefreshResultsPanel ? window._mqRefreshResultsPanel(prefix) : null;
      const panelShown = !!range;
      if (!range && window._mqCalcCabinet && window._mqCalcCountertop) {
        if (prefix === 'b') {
          const cab = window._mqCalcCabinet('b'), ct = window._mqCalcCountertop('b');
          range = { low: cab.low + ct.low, high: cab.high + ct.high, total: cab.total + ct.total, label: cab.roomLabel || 'Cabinets + Countertops' };
        } else if (prefix === 'ct') {
          const r = window._mqCalcCountertop('ct');
          range = { low: r.low, high: r.high, total: r.total, label: 'Countertops' };
        } else if (mqIsQt(prefix) && window._mqCalcQt) {
          const r = window._mqCalcQt(prefix);
          range = { low: r.low, high: r.high, total: r.total, label: r.cartLabel };
        } else {
          const r = window._mqCalcCabinet('c');
          range = { low: r.low, high: r.high, total: r.total, label: r.roomLabel };
        }
      }
      if (range) {
        mqSetStickyPrice(prefix, range.low, range.high, range.total, true);
        mqUpdateLivePreview(prefix, range);
        if (panelShown && window.mqAddqAfterCalc) window.mqAddqAfterCalc(prefix, range.low, range.high, range.total);
      }
    } catch (e) { /* mid-edit DOM state can briefly be inconsistent — just skip this tick */ }
  }
  let _mqStickyDebounce = null;
  // ── Live price (Dec 6, Jordan) ──────────────────────────────────────────
  // A quote set to "show price live" starts the running price as soon as a
  // project type is picked (same live card / bar a normal quote gets after
  // its first Calculate), and its final step skips the contact form — the
  // results screen offers "Email me my detailed quote" instead.
  function mqPriceLive(p) {
    if (!p) return false;
    const L = window._mqLiveCfg || {};
    if (p === 'c' || p === 'b') return !!L.cab;
    if (p === 'ct') return !!L.ct;
    const q = (window._mqQuoteTypes || []).find(x => x.prefix === p);
    return !!(q && (L.qt || []).includes(q.id));
  }
  window.mqPriceLive = mqPriceLive;
  function mqLiveMaybeStart() {
    const p = window._mqActiveTabPrefix;
    if (!p || window._mqStickyPrefix === p || !mqPriceLive(p)) return;
    if (window.mqRoomCheck && !window.mqRoomCheck(p, false)) return; // pick a project type first
    window._mqStickyPrefix = p; window._mqStickyDismissed = false;
    try { mqSetupStickyBar(); if (window.mqFxPlaceBar) window.mqFxPlaceBar(); } catch (e) {}
    mqLiveRecalcSticky();
    const bar = document.getElementById('mq-sticky-bar'); if (bar) bar.classList.add('show');
    try { mqAdjustWidgetBottomPadding(); } catch (e) {}
    try { if (typeof mqFxSyncSticky === 'function') mqFxSyncSticky(); } catch (e) {}
  }
  window.mqLiveMaybeStart = mqLiveMaybeStart;
  function mqScheduleLiveRecalc() {
    try { mqLiveMaybeStart(); } catch (e) {}
    if (!window._mqStickyPrefix || window._mqStickyDismissed) return;
    clearTimeout(_mqStickyDebounce);
    _mqStickyDebounce = setTimeout(mqLiveRecalcSticky, 250);
  }

  // Cycled through instead of a single static "Loading estimator…" while
  // the widget's initial shop-data fetch is in flight (Jordan: "can we make
  // the estimator say something cool when its loading instead of just
  // loading?"). Kept deliberately TRADE-NEUTRAL -- no cabinet-only wording
  // ("table saw", "doors", "drawers") and no countertop-only wording
  // ("slab", "polishing granite") -- since this shows before the widget
  // even knows whether this particular shop sells cabinets, countertops, or
  // both (Jordan's own follow-up: "just make sure it works for countertop
  // stores and cabinet shops"). Every phrase below reads naturally for
  // either trade.
  const MQ_LOADING_PHRASES = ['Sharpening the pencils…','Measuring twice…','Squaring up the corners…','Warming up the workshop…','Dusting off the blueprints…','Double-checking the numbers…','Leveling things out…','Fine-tuning your estimate…'];

  // ── Widget password protection ──
  // Client-side by design (Jordan's call) — meant to keep an unlisted or
  // trade-only widget away from casual visitors, not to protect anything
  // sensitive, since the password list arrives in the same shop-data
  // payload the widget already fetches either way. A shop with protection
  // on but zero passwords saved fails CLOSED (no one gets in) rather than
  // open, matching the dashboard's own "no one can get in until you add
  // one" warning — this is not a special case in the check below, it falls
  // out naturally since pwds.includes(stored) is false against an empty list.
  function mqWidgetPwStorageKey() { return `mq_widget_pw_${shopToken}`; }
  // Each saved password is either a plain string (older entries) or
  // {p: "the password", t: <time it was added>}. The time is what makes
  // "delete it, then add the same password again" work like a brand-new
  // password: a browser that unlocked on the OLD entry remembers {p,t} and
  // the new entry has a different t, so that browser is asked again. (Before
  // this, re-adding the same text matched what the browser remembered, so the
  // owner's own browser walked straight in with no password box at all.)
  function mqWidgetPwEntries(shop) {
    let raw = [];
    try { raw = shop['Widget passwords'] ? JSON.parse(shop['Widget passwords']) : []; } catch(e) { raw = []; }
    if (!Array.isArray(raw)) raw = [];
    return raw.map(x => (x && typeof x === 'object')
      ? { p: String(x.p == null ? '' : x.p), t: Number(x.t) || 0, d: Math.min(100, Math.max(0, parseFloat(x.d) || 0)), s: x.s !== false, l: String(x.l == null ? '' : x.l).trim() }
      : { p: String(x), t: 0, d: 0, s: true, l: '' });
  }

  // ── Password discounts ──
  // A password can carry a discount (d = percent off, s = show the discount
  // to the customer, l = label such as "Contractor discount"). Whichever
  // password this browser unlocked with decides the discount. It comes off
  // the FINAL quote — after the project type's own % adjustments — so
  // calcCabinet/calcCountertop apply it as their very last step and every
  // screen, the live price bar, financing and both emails then agree.
  function mqResolveDiscount(shop) {
    if (!shop || shop['Widget password protected'] !== 'Yes') return null;
    let stored = null;
    try { stored = localStorage.getItem(mqWidgetPwStorageKey()); } catch(e) { stored = null; }
    if (!stored) return null;
    let rec = null;
    try { rec = JSON.parse(stored); } catch(e) { rec = null; }
    const entries = mqWidgetPwEntries(shop);
    let en = null;
    if (rec && typeof rec === 'object' && 'p' in rec) en = entries.find(x => x.p === String(rec.p) && x.t === (Number(rec.t) || 0));
    else en = entries.find(x => x.t === 0 && x.p === stored);
    if (!en || !(en.d > 0)) return null;
    return { pct: en.d, show: en.s, label: en.l, pw: en.p };
  }
  function mqDiscountPctText(d) { return String(Math.round(d.pct * 100) / 100); }
  function mqEsc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
  function mqDiscountName(d) { return (d && d.label) ? d.label : 'Discount'; }
  // Mutates and returns a calc result. low/high/total become the discounted
  // figures; the originals are kept on result.discount for the "regular
  // price / you save" box. Two bold lines (never shown to customers; they
  // appear in the shop's notification email) record the math.
  function mqApplyDiscount(r) {
    const d = window._mqDiscount;
    if (!d || !(d.pct > 0) || !r || !((r.total || 0) > 0 || (r.high || 0) > 0)) return r;
    const k = 1 - d.pct / 100;
    const preLow = r.low, preHigh = r.high, preTotal = r.total;
    r.low = Math.round(preLow * k / 10) * 10;
    r.high = Math.round(preHigh * k / 10) * 10;
    r.total = Math.round(preTotal * k);
    r.sub = r.total;
    r.discount = { pct: d.pct, label: d.label, show: d.show, preLow, preHigh, preTotal };
    r.lines = [...(r.lines || []),
      { label: `${mqDiscountName(d)} (${mqDiscountPctText(d)}% off)`, cost: -(preTotal - r.total), bold: true, discount: true },
      { label: 'Subtotal after discount (before tax)', cost: r.total, bold: true }];
    return r;
  }
  function mqCombineDiscount(a, b) {
    const x = a && a.discount, y = b && b.discount;
    if (!x && !y) return null;
    const base = x || y;
    const pre = (r, k, fb) => (r && r.discount) ? r.discount[k] : (r ? r[fb] : 0) || 0;
    return { pct: base.pct, label: base.label, show: base.show,
      preLow: pre(a, 'preLow', 'low') + pre(b, 'preLow', 'low'),
      preHigh: pre(a, 'preHigh', 'high') + pre(b, 'preHigh', 'high'),
      preTotal: pre(a, 'preTotal', 'total') + pre(b, 'preTotal', 'total') };
  }
  // "Regular price / discount / you save" box, only when the password's
  // "show discount" switch is on. Created on demand so a widget with no
  // discounts has exactly the same markup as before.
  function mqRenderDiscountBox(prefix, disc, low, high, total) {
    const panel = document.getElementById(`mq-${prefix}-result`);
    if (!panel) return;
    let box = document.getElementById(`mq-${prefix}-discount`);
    if (!disc || !disc.show) { if (box) { box.style.display = 'none'; box.innerHTML = ''; } return; }
    if (!box) {
      box = document.createElement('div');
      box.id = `mq-${prefix}-discount`;
      box.className = 'mq-discount-box';
      const anchor = prefix === 'b' ? panel.querySelector('.mq-grand-total') : panel.querySelector('.mq-res-hdr');
      if (!anchor) return;
      if (prefix === 'b') anchor.parentNode.insertBefore(box, anchor);
      else anchor.after(box);
    }
    const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    const regular = mqFmtPrice(prefix, disc.preLow, disc.preHigh, disc.preTotal);
    const saves = mqFmtPrice(prefix, disc.preLow - low, disc.preHigh - high, disc.preTotal - total);
    box.innerHTML = `<div class="mq-disc-row"><span>Regular price</span><span class="mq-disc-was">${regular}</span></div>
      <div class="mq-disc-row mq-disc-sav"><span>🏷️ ${esc(mqDiscountName(disc))} · ${mqDiscountPctText(disc)}% off</span><span>You save ${saves}</span></div>`;
    box.style.display = 'block';
  }
  function mqCheckWidgetPassword(shop) {
    const entries = mqWidgetPwEntries(shop);
    let stored = null;
    try { stored = localStorage.getItem(mqWidgetPwStorageKey()); } catch(e) { stored = null; }
    if (!stored) return false;
    let rec = null;
    try { rec = JSON.parse(stored); } catch(e) { rec = null; }
    if (rec && typeof rec === 'object' && 'p' in rec) {
      return entries.some(en => en.p === String(rec.p) && en.t === (Number(rec.t) || 0));
    }
    // Older browsers saved just the bare password text — still honored for
    // older (string) entries.
    return entries.some(en => en.t === 0 && en.p === stored);
  }
  function mqRenderPasswordGate(container, shop) {
    const shopName = (shop['Shop name'] || 'This shop').replace(/</g,'&lt;');
    container.innerHTML = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:2.5rem 1.5rem;max-width:360px;margin:0 auto;text-align:center;box-sizing:border-box">
      <div style="font-size:2rem;margin-bottom:0.75rem">🔒</div>
      <div style="font-weight:600;color:#111;font-size:15px;margin-bottom:6px">This estimator is password protected</div>
      <div style="color:#4b5563;font-size:13px;margin-bottom:16px">Enter the password ${shopName} gave you to continue.</div>
      <input type="password" id="mq-widget-pw-input" placeholder="Password" autocomplete="off" style="width:100%;font-size:14px;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;text-align:center;margin-bottom:10px;font-family:inherit;box-sizing:border-box"/>
      <div id="mq-widget-pw-error" style="display:none;color:#dc2626;font-size:12px;margin-bottom:10px">That password is not correct — please try again.</div>
      <button id="mq-widget-pw-submit" style="width:100%;background:#1a1a1a;color:#fff;border:none;border-radius:8px;padding:11px 20px;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Continue</button>
    </div>`;
    const input = container.querySelector('#mq-widget-pw-input');
    const errorEl = container.querySelector('#mq-widget-pw-error');
    const submitBtn = container.querySelector('#mq-widget-pw-submit');
    const submit = () => {
      const val = (input.value || '').trim();
      const match = val ? mqWidgetPwEntries(shop).find(en => en.p === val) : null;
      if (match) {
        try { localStorage.setItem(mqWidgetPwStorageKey(), JSON.stringify({ p: match.p, t: match.t })); } catch(e) {}
        init(); // re-run init(): mqCheckWidgetPassword now passes, so this renders the real widget
      } else {
        errorEl.style.display = 'block';
        input.focus();
        input.select();
      }
    };
    if (submitBtn) submitBtn.addEventListener('click', submit);
    if (input) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      input.focus();
    }
  }

  // The "Having trouble loading" card with a Try again button (used when the shop data
  // can't be fetched AND when something goes wrong while building the widget itself,
  // so a visitor is never left looking at a spinner that will never finish).
  function mqRenderLoadError(container) {
    container.innerHTML=`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:2.5rem 1.5rem;text-align:center;color:#4b5563;font-size:14px;line-height:1.6">
        <div style="font-size:2rem;margin-bottom:0.75rem">⚠️</div>
        <div style="font-weight:600;color:#111;font-size:15px;margin-bottom:6px">Having trouble loading your estimate</div>
        <div style="margin-bottom:1rem">This is usually just a slow or dropped connection. Please try again.</div>
        <button onclick="this.closest('#midasquote-widget').dispatchEvent(new Event('mq-retry'))" style="background:#1a1a1a;color:#fff;border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer;font-family:inherit">Try again</button>
      </div>`;
    container.addEventListener('mq-retry', () => init(), { once: true });
  }

  async function init() {
    const container=document.getElementById('midasquote-widget');
    if(!container){console.error('MidasQuote: Add <div id="midasquote-widget"></div> to your page.');return;}
    container.innerHTML=`<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:3rem 1rem;gap:14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
      <div style="width:36px;height:36px;border:3px solid #e5e7eb;border-top-color:#1a1a1a;border-radius:50%;animation:mqSpin 0.7s linear infinite;"></div>
      <div id="mq-loading-phrase" style="font-size:14px;color:#4b5563;letter-spacing:0.01em;">${MQ_LOADING_PHRASES[0]}</div>
      <style>@keyframes mqSpin{to{transform:rotate(360deg)}}</style>
    </div>`;
    // Self-clearing: once container.innerHTML gets replaced by any of
    // init()'s several exit paths (error, subscription-gate lock, or the
    // real widget rendering), #mq-loading-phrase no longer exists, so the
    // very next tick clears this on its own instead of needing a matching
    // clearInterval() threaded into every one of those branches.
    let mqLoadingPhraseIdx = 0;
    const mqLoadingStart = Date.now();
    const mqLoadingInterval = setInterval(() => {
      const el = document.getElementById('mq-loading-phrase');
      if (!el) { clearInterval(mqLoadingInterval); return; }
      // After a few seconds stop the playful phrases and say what's going on, so a slow
      // connection never just looks like a frozen page.
      // Nov 29 (Jordan): never hint it's the customer's connection — after a
      // few seconds switch to "almost done" phrases in the same playful style,
      // changing a bit more slowly so it still clearly isn't frozen.
      if (Date.now() - mqLoadingStart > 6000) {
        const late = ['Almost there — polishing the final details…', 'Tightening the last few screws…', 'Putting the finishing touches on…'];
        window._mqLoadLateTick = (window._mqLoadLateTick || 0) + 1;
        if (window._mqLoadLateTick % 3 === 1) el.textContent = late[Math.floor(window._mqLoadLateTick / 3) % late.length];
        return;
      }
      mqLoadingPhraseIdx = (mqLoadingPhraseIdx + 1) % MQ_LOADING_PHRASES.length;
      el.textContent = MQ_LOADING_PHRASES[mqLoadingPhraseIdx];
    }, 900);
    let data;
    try {
      data = await loadShopData(shopToken);
    } catch (err) {
      console.error('MidasQuote: failed to load shop data', err);
      mqRenderLoadError(container);
      return;
    }
    if(!data) {
      container.innerHTML=`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:2.5rem 1.5rem;text-align:center;color:#4b5563;font-size:14px;line-height:1.6">
        <div style="font-size:2rem;margin-bottom:0.75rem">⚠️</div>
        <div style="font-weight:600;color:#111;font-size:15px;margin-bottom:6px">Estimator unavailable</div>
        <div>This quote tool isn't configured correctly. Please contact the site owner.</div>
      </div>`;
      return;
    }
    const {shop,specs}=data;

    // ── Subscription gate ──
    const activeStatuses = ['Active', 'Trial'];
    if (shop['Status'] && !activeStatuses.includes(shop['Status'])) {
      container.innerHTML=`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:2.5rem 1.5rem;text-align:center;color:#4b5563;font-size:14px;line-height:1.6">
        <div style="font-size:2rem;margin-bottom:0.75rem">🔒</div>
        <div style="font-weight:600;color:#111;font-size:15px;margin-bottom:6px">Estimator unavailable</div>
        <div>This quoting tool is temporarily offline. Please contact the shop directly for a quote.</div>
      </div>`;
      return;
    }

    // ── Password gate ──
    if (shop['Widget password protected'] === 'Yes' && !mqCheckWidgetPassword(shop)) {
      mqRenderPasswordGate(container, shop);
      return;
    }

    window._mqShopData=shop;
    window._mqDiscount = mqResolveDiscount(shop);
    window._mqFullData=data; // cached so mqStartNewEstimate can rebuild without refetching
    // window._mqIsDemoPlan was already set in loadShopData (needed earlier
    // there, before shopPhotos got parsed) — not re-set here since `shop` is
    // that same object either way. Free Demo tier: quoting itself still
    // works fully (no lock on Calculate), the widget just carries a visible
    // watermark and shows every item's plain placeholder icon instead of any
    // photo — see mqInjectDemoWatermark, mqShowRoomDescription, and
    // mqRefreshMeasureGuide for the rest of what Demo affects.
    try {
      injectStyles(
        shop['Brand colour']||'#1a1a1a',
        shop['Focal colour'],
        shop['Box border colour'],
        shop['Box background colour'],
        shop['Box text colour']
      );
      buildCTMAT(data);
      buildTRIM(data);
      buildTALLCAB(data);
      container.innerHTML=mqFxLazyImgs(buildWidgetHTML(shop,specs,data));
      wireWidget(data);
      if (mqNoQuotesYet(container, shop)) return;
      // Free plan (Oct 2026): no DEMO watermark — the widget is free to use on a shop's own site. Photos still show as placeholders (loadShopData).
      if (window.mqFxInit) window.mqFxInit();
      mqSetupModalOverlays();
      mqSetupStickyBar();
    } catch (err) {
      // Building the widget threw (very old browser, or odd data). Show the retry card
      // rather than leaving the spinner up forever.
      console.error('MidasQuote: failed to build the estimator', err);
      mqRenderLoadError(container);
      return;
    }
    // Delegated so it automatically covers every input/select/checkbox in
    // the widget, including ones added later (surface cards, tall cabinet
    // rows, etc.) — no need to individually wire each one.
    container.addEventListener('input', mqScheduleLiveRecalc);
    container.addEventListener('change', mqScheduleLiveRecalc);
    // Keep each "About how many drawers?" box's estimate in step with the
    // footage/tier the customer has entered.
    container.addEventListener('input', () => { if (window.mqDrawerCountSyncAll) window.mqDrawerCountSyncAll(); });
    container.addEventListener('change', () => { if (window.mqDrawerCountSyncAll) window.mqDrawerCountSyncAll(); });

    // ── First-visit tips popup ──
    // Replaces the old showroom nudge — this widget now has photos, per-project
    // measuring guides, etc. built right in, so the popup points people at
    // those instead of sending them off to a separate page. Shows once per
    // browser per shop, same as before. No longer tied to the "Show showroom"
    // setting since it's not about the showroom anymore — it's general
    // orientation for using the widget itself.
    // Dashboard "👁 Preview on my widget" links: ?mqtab=<cabinets|both|
    // countertops|qt_…>&mqroom=<project type id> opens that quote with that
    // project type already picked (no tips popup). Ignored without them.
    let mqDeep = null;
    try { const sp = new URLSearchParams(window.location.search); if (sp.get('mqtab') || sp.get('mqroom')) mqDeep = { tab: sp.get('mqtab') || '', room: sp.get('mqroom') || '' }; } catch(e) {}
    // Applied, then re-checked a few times: on a slow page the Focused
    // layout can finish setting itself up (back on its start screen) after
    // the first try.
    const mqDeepApply = () => {
      try {
        const hidden = window._mqHiddenTabs || [];
        let p = null;
        if (/^qt_/.test(mqDeep.tab)) { const q = (window._mqQuoteTypes || []).find(x => x.id === mqDeep.tab); p = q ? q.prefix : null; }
        else if (mqDeep.tab === 'countertops') p = hidden.includes('countertops') ? 'b' : 'ct';
        else if (mqDeep.tab === 'both') p = 'b';
        else if (mqDeep.tab === 'cabinets') p = hidden.includes('cabinets') ? 'b' : 'c';
        if (!p) return;
        const tabId = p === 'c' ? 'cabinets' : (p === 'b' ? 'both' : (p === 'ct' ? 'countertops' : p));
        if (window._mqFxOn && typeof window.mqFxStart === 'function') window.mqFxStart(tabId);
        else { const btn = document.querySelector(`.mq-tab[onclick^="mqSwitchTab('${tabId}'"]`); if (btn) btn.click(); }
        const sel = document.getElementById(`mq-${p}-room`);
        if (sel && mqDeep.room && [...sel.options].some(o => o.value === mqDeep.room)) {
          window._mqPrevRoomId = Object.assign(window._mqPrevRoomId || {}, { [p]: sel.value });
          sel.value = mqDeep.room;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (!window._mqFxOn) { const t = document.getElementById(`mq-tab-${tabId}`) || document.getElementById('midasquote-widget'); if (t) t.scrollIntoView({ block: 'start' }); }
        window._mqDeepDone = { p, room: mqDeep.room };
      } catch(e) { /* preview link only */ }
    };
    const mqDeepOk = () => {
      const d = window._mqDeepDone; if (!d) return false;
      if (window._mqActiveTabPrefix !== d.p) return false;
      if (window._mqFxOn && !window._mqFxFull) return false;
      const sel = document.getElementById(`mq-${d.p}-room`);
      return !d.room || !sel || ![...sel.options].some(o => o.value === d.room) || sel.value === d.room;
    };
    if (mqDeep) [400, 1200, 2500, 4500].forEach(ms => setTimeout(() => { if (ms === 400 || !mqDeepOk()) mqDeepApply(); }, ms));
    if (shop['Shop token'] && !mqDeep) {
      try {
        const storageKey = `mq_tips_seen_${shop['Shop token']}`;
        if (!localStorage.getItem(storageKey)) {
          const bc = shop['Brand colour'] || '#1a1a1a';
          const popup = document.createElement('div');
          popup.id = 'mq-tips-popup';
          popup.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:99999;display:flex;align-items:center;justify-content:center;padding:1rem;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;animation:mqFadeIn 0.25s ease`;
          popup.innerHTML = `
            <div style="background:#fff;border-radius:16px;max-width:400px;width:100%;padding:2rem;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.25);animation:mqSlideUp 0.3s ease">
              <div style="font-size:36px;margin-bottom:12px">👋</div>
              <div style="font-size:18px;font-weight:700;color:#111;margin-bottom:8px">First time here?</div>
              <div style="font-size:14px;color:#4b5563;line-height:1.7;margin-bottom:1.5rem;text-align:left">
                <div style="margin-bottom:8px">✅ <strong>Choose your project type first</strong> — everything below adjusts to match it.</div>
                <div style="margin-bottom:8px">🔍 <strong>Tap or hover any photo</strong> to see it up close.</div>
                <div style="margin-bottom:8px">📏 <strong>Check the measuring guide</strong> for help getting accurate numbers.</div>
                <div><span style="display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;vertical-align:-6px;margin-right:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="2" width="16" height="20" rx="2" stroke="#1d4ed8" stroke-width="1.8"/><rect x="6.5" y="4.5" width="11" height="4" rx="0.5" fill="#1d4ed8"/><rect x="6.5" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="10.7" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="14.9" y="11" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="6.5" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="10.7" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="14.9" y="15" width="2.6" height="2.4" rx="0.4" fill="#1d4ed8"/><rect x="6.5" y="19" width="11" height="2" rx="0.4" fill="#1d4ed8"/></svg></span> <strong>Measured in inches or mm?</strong> Tap the calculator icon next to any field and it'll convert it for you.</div>
              </div>
              <button onclick="mqDismissTipsPopup()" style="display:block;width:100%;background:${bc};color:${mqBrandInk(bc)};border:none;text-decoration:none;font-size:14px;font-weight:600;padding:12px 20px;border-radius:10px;cursor:pointer;font-family:inherit;transition:opacity 0.15s" onmouseover="this.style.opacity='0.88'" onmouseout="this.style.opacity='1'">Got it — let's start!</button>
            </div>
            <style>
              @keyframes mqFadeIn{from{opacity:0}to{opacity:1}}
              @keyframes mqSlideUp{from{transform:translateY(20px);opacity:0}to{transform:translateY(0);opacity:1}}
            </style>`;
          window.mqDismissTipsPopup = function() {
            try { localStorage.setItem(storageKey, '1'); } catch(e) {}
            const p = document.getElementById('mq-tips-popup');
            if (p) { p.style.opacity='0'; p.style.transition='opacity 0.2s'; setTimeout(()=>p.remove(), 200); }
          };
          setTimeout(() => document.body.appendChild(popup), 1000);
        }
      } catch(e) { /* localStorage unavailable — skip popup */ }
    }
  }

  // ════════════════════════════════════════════════════════════════════
  // FOCUSED MODE ("one step at a time") — TEST BUILD
  // ════════════════════════════════════════════════════════════════════
  // A layer on top of the normal guided-step system: instead of one long
  // scrolling page where every section is stacked, the customer first picks
  // what they want a quote for (cards), then sees ONE section at a time with
  // a progress bar, a friendly prompt, and Back/Continue (or a swipe on
  // touch screens). When the last step is finished it calculates and shows a
  // results screen with a way back to edit answers.
  //
  // Nothing here changes any pricing/maths — it only decides which existing
  // section is on screen. Off-screen sections are kept in the DOM (just
  // visually hidden) so every existing function that reads them, including
  // the offsetParent-based mqGetVisibleSections, keeps working unchanged.
  // window._mqFxOn is decided per shop in loadShopData (Shop Info → Widget
  // layout, or a ?layout= override on the page URL). Every hook above checks
  // it, so Classic shops run exactly the original code paths.
  window._mqFxOn = false;
  window._mqFxDir = null;
  const _mqFxLastPct = {};

  // Inline SVG icons — the 🪵/🪨 emoji don't exist on a lot of Windows machines
  // (they show as empty boxes), so nothing here depends on emoji fonts.
  const MQ_FX_SVG = (inner) => `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const MQ_FX_TABS = [
    { id:'both',        icon: MQ_FX_SVG('<path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'), title:'Cabinets + countertops', startTitle:'Start your full project quote', sub:'A full project quote' },
    { id:'cabinets',    icon: MQ_FX_SVG('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 3.5v17"/><path d="M9.6 11v2M14.4 11v2"/>'), title:'Cabinets only',          startTitle:'Start your cabinet quote', sub:'Just the cabinets' },
    { id:'countertops', icon: MQ_FX_SVG('<path d="M2.5 9.5h19v4h-19z"/><path d="M5 13.5v6.5M19 13.5v6.5"/><path d="M6 6.5h4"/>'), title:'Countertops only',       startTitle:'Start your countertop quote', sub:'Just the countertops' },
  ];
  function mqFxPrefixOfTabId(id) { return mqPrefixOfTabId(id); }
  function mqFxTabEl(prefix) { return document.getElementById(mqTabIdOfPrefix(prefix) || 'mq-tab-cabinets'); }
  // The built-in cards plus the shop's own quote types (their id is their
  // form prefix, e.g. 'q0').
  function mqFxAllTabs() {
    return mqSortByTabOrder(MQ_FX_TABS.concat((window._mqQuoteTypes || []).map(q => ({
      id: q.prefix, qt: q, icon: mqQtIconSvg(q.icon), title: q.name,
      startTitle: `Start your ${q.name.toLowerCase()} quote`, sub: q.sub || `A ${q.name.toLowerCase()} quote`,
    }))), t => t.id);
  }
  function mqFxVisibleTabIds() {
    const hidden = window._mqHiddenTabs || [];
    return mqFxAllTabs().map(t => t.id).filter(id => !hidden.includes(id));
  }

  // Friendly per-step prompt. Keyed by the section's id suffix; falls back to
  // the section's own title so a section added in future still gets a screen.
  // ctx.priced = a cabinet-pricing step (selections / measurements / drawers /
  // tall cabinets) already came earlier in this flow. When it didn't — e.g.
  // Refacing, Repainting, Odd jobs, where the shop's specialty items ARE the
  // quote — "Any extras?" would read as optional fluff, so those steps are
  // worded as the main event instead.
  function mqFxPromptFor(sec, index, ctx) {
    ctx = ctx || { priced: true, room: '' };
    const id = sec.id || '';
    const ends = s => id.endsWith(s);
    if (!id) return { t: "Let's start with your project", l: 'Project', s: "Tell us what you're planning — everything that follows adjusts to match." };
    if (ends('-measuring-sec')) return { t: 'Quick tip: measuring', l: 'Measuring', s: "A minute here makes your estimate much more accurate. Have a look, then continue." };
    if (ends('-si-field') && /^mq-q\d+-si-field$/.test(id)) return { t: 'Do you need installation?', l: 'Installation', s: 'Just the products, or supplied and installed? You can still change this for each item.' };
    if (ends('-si-field')) {
      const sel = sec.querySelector('select[id$="-si"]');
      const canInstall = sel && sel.options.length > 1;
      return canInstall
        ? { t: 'Do you need installation?', l: 'Installation', s: "Just the cabinets, or installed too? You can also let us know if the old ones need to come out." }
        : { t: 'Anything to remove first?', l: 'Removal', s: 'Let us know if your existing cabinets need to come out.' };
    }
    if (ends('-cabinet-selections-sec')) {
      // Focused splits doors/hinges off into their own step (mqFxSplitDoors); only when that happened is this step material-only.
      const split = !!document.getElementById(id.replace('-cabinet-selections-sec', '-cabinet-doors-sec'));
      return split
        ? { t: 'Pick your cabinet material', l: 'Material', s: 'Choose the material for your cabinet boxes. Doors and hinges come next.' }
        : { t: 'Pick your cabinet style', l: 'Cabinet style', s: 'Choose a material and a door style.' };
    }
    if (ends('-cabinet-doors-sec')) {
      const hing = !!document.getElementById(id.replace('-cabinet-doors-sec', '-hinge'));
      return hing
        ? { t: 'Pick your doors & hinges', l: 'Doors', s: 'Choose a door style and the hinges you want. This is what your cabinets will look like.' }
        : { t: 'Pick your doors', l: 'Doors', s: 'Choose a door style. This is what your cabinets will look like.' };
    }
    if (/^mq-q\d+-meas(at-[A-Za-z0-9_]+)?-sec$/.test(id)) return { t: 'Let’s get your measurements', l: 'Measurements', s: 'Enter your numbers below — a rough measurement is fine for a ballpark.' };
    if (ends('-cabinet-measurements-sec')) return { t: 'How much cabinetry do you need?', l: 'Size', s: 'Enter your linear feet. A rough measurement is fine for a ballpark.' };
    if (ends('-drawers-sec')) return { t: 'How about drawers?', l: 'Drawers', s: 'Tell us roughly how drawer-heavy you want your cabinets to be.' };
    if (ends('-tallcabs-sec')) return { t: 'Need any tall cabinets?', l: 'Tall cabinets', s: 'Pantries, linen towers, oven cabinets — add as many as you need, or just continue.' };
    if (ends('-trim-sec') && !ctx.priced) return { t: 'Choose your trim', l: 'Trim', s: 'Pick the crown moulding and valance you’d like — or skip any you don’t need.' };
    if (ends('-trim-sec')) return { t: 'Finishing touches', l: 'Finishing touches', s: 'Crown moulding and valance add the final polish. Skip ahead if you don’t need them.' };
    if (ends('-specialty-sec') && !ctx.priced) return { t: 'What would you like done?', l: 'Your items', s: ctx.room ? `Choose what you need for your ${ctx.room.toLowerCase()} project — add quantities or sizes where asked.` : 'Choose what you need — add quantities or sizes where asked.', main: true };
    if (ends('-specialty-sec')) return { t: 'Any extras?', l: 'Extras', s: 'Pull-outs, special features and more — add what you like, or just continue.' };
    if (ends('b-ct-options-sec')) return { t: 'Now, your countertops', l: 'Countertops', s: 'Choose your material and how you’d like it supplied.' };
    if (ends('b-ct-surfaces-sec')) return { t: 'Any other countertop areas?', l: 'More surfaces', s: 'Bar tops, a separate vanity, an island — add them here, or just continue.' };
    if (/^mq-q\d+-ct-surfaces-sec$/.test(id)) return { t: 'Need countertops too?', l: 'Countertops', s: 'Add each counter you’d like priced — or just continue if you don’t need any.' };
    if (ends('ct-surfaces-sec')) return { t: 'Tell us about your countertops', l: 'Countertops', s: 'Add each surface you need. You can add more than one.' };
    if (sec.classList.contains('mq-cc-sec')) {
      // Custom pricing category: the shop's own name and description.
      const cat = (window._mqCustomCats || []).find(c => c.id === sec.getAttribute('data-mq-cc'));
      if (cat) return { t: cat.name, l: cat.name, s: cat.description || (cat.answer === 'one' ? 'Pick the option that fits your project.' : 'Add anything you’d like, or just continue.') };
    }
    const titleEl = sec.querySelector('.mq-sec-title');
    const fallbackT = (titleEl ? titleEl.textContent.replace(/^\s*\d+\s*/, '').trim() : '') || 'Next';
    return { t: fallbackT, l: fallbackT, s: '' };
  }

  // Rebuilds which section is on screen for this tab, plus the progress head.
  // The sticky estimate bar is tall (especially on phones). While the customer
  // is stepping through questions in full-screen mode it would pin the
  // Back/Continue footer far above the bottom of the screen, so it's hidden
  // then and only shown on the results screen.
  // Focused layout: the "sticky bar" (financing badge, Book / Ask buttons,
  // Email me a copy, I'd like to be contacted) is the SAME element Classic
  // uses, so every id and handler keeps working. It is only moved and
  // restyled: on desktop it is re-parented into the side panel (so it no
  // longer eats a strip along the bottom of the screen); on phones it stays
  // at the bottom but takes the shop's box colours instead of dark grey.
  const MQ_FX_VARS = ['--fxs-bg', '--fxs-ink', '--fxs-soft', '--fxs-mute', '--fxs-line', '--fxs-line2', '--fxs-card', '--fxs-green', '--fxs-focal', '--fxs-focal-ink'];
  function mqFxPlaceBar() {
    if (!window._mqFxOn) return;
    const bar = document.getElementById('mq-sticky-bar');
    const side = document.getElementById('mq-fx-side');
    if (!bar || !side) { window._mqFxBarSide = false; return; }
    MQ_FX_VARS.forEach(v => bar.style.setProperty(v, side.style.getPropertyValue(v)));
    bar.classList.add('mq-fx-sbar');
    const wantSide = !!(window._mqFxFull && window.matchMedia && window.matchMedia('(min-width:900px)').matches);
    let slot = document.getElementById('mq-fx-side-act');
    if (!slot) {
      slot = document.createElement('div');
      slot.id = 'mq-fx-side-act';
      const live = side.querySelector('.mq-fx-live');
      if (live) live.after(slot); else side.appendChild(slot);
    }
    if (wantSide) { if (bar.parentNode !== slot) slot.appendChild(bar); }
    else if (bar.parentNode !== document.body) document.body.appendChild(bar);
    bar.classList.toggle('mq-fx-sbar-side', wantSide);
    window._mqFxBarSide = wantSide;
  }
  window.mqFxPlaceBar = mqFxPlaceBar;
  function mqFxSyncSticky() {
    const tab = mqFxTabEl(window._mqActiveTabPrefix || 'b');
    const hide = !!(window._mqFxFull && tab && !tab.classList.contains('mq-fx-results'));
    document.documentElement.classList.toggle('mq-fx-nosticky', hide);
    // On desktop the bottom bar moves into the side panel (see mqFxPlaceBar).
    mqFxPlaceBar();
    mqAdjustWidgetBottomPadding();
    // Live price while editing: the tall sticky bar is hidden, so a compact
    // chip (phone: strip under the top bar; desktop: card in the side panel)
    // mirrors its number. Only after a first Calculate — before that the
    // lead form still gates the price, so nothing is shown early. On desktop
    // the side card also stays on the results screen, because the bar that
    // used to carry the price there now lives in the side panel.
    const c = document.getElementById('midasquote-widget');
    if (c) {
      c.classList.toggle('mq-fx-live-on', !!window._mqStickyPrefix && (hide || !!window._mqFxBarSide));
      c.classList.toggle('mq-fx-onres', !!(window._mqFxFull && tab && tab.classList.contains('mq-fx-results')));
    }
    const onRes = !!(window._mqFxOn && tab && tab.classList.contains('mq-fx-results'));
    document.documentElement.classList.toggle('mq-fx-res-cta', onRes);
    if (onRes) mqFxResultCta(window._mqActiveTabPrefix || 'b');
    const priceEl = document.getElementById('mq-sticky-price');
    if (priceEl && !priceEl._mqFxObs) {
      priceEl._mqFxObs = true;
      new MutationObserver(mqFxCopyPrice).observe(priceEl, { childList: true, characterData: true, subtree: true });
    }
    mqFxCopyPrice();
  }
  function mqFxCopyPrice() {
    const priceEl = document.getElementById('mq-sticky-price');
    // The combined total from the quote cart (kept in step with removing a
    // project) wins over the sticky bar's number, which only refreshes on a
    // recalculation.
    const txt = window._mqFxTotalText || (priceEl ? priceEl.textContent.trim() : '');
    if (!txt) return;
    document.querySelectorAll('.mq-fx-live-val').forEach(el => {
      if (el.textContent === txt) return;
      el.textContent = txt;
      el.classList.remove('mq-fx-pulse'); void el.offsetWidth; el.classList.add('mq-fx-pulse');
    });
  }
  // Per-project totals for the side panel (desktop, always shown) and the
  // phone price strip (tap ▾ to open) — the same project-by-project list the
  // Classic sticky bar's breakdown shows. Called by mqRenderQuoteCart.
  const mqFxEsc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.mqFxRenderBreakdown = function(rows, totalText) {
    if (!window._mqFxOn) return;
    // A project with nothing entered yet (just switched to, or just cleared)
    // would only show as "$0" — leave it out until it has a price. If that
    // leaves nothing at all, the card shows a dash instead of a $0 total.
    rows = (rows || []).filter(r => r.id || !r.empty);
    window._mqFxRows = rows;
    window._mqFxTotalText = rows.length ? totalText : '—';
    // A list only helps once there's more than one project, or a project
    // already added that could be removed.
    const multi = !!rows && (rows.some(r => r.id) || rows.length > 1);
    const c = document.getElementById('midasquote-widget');
    if (c) c.classList.toggle('mq-fx-live-multi', multi);
    // Phone strip: the list opens by itself when a second project is added,
    // so the separate totals are visible right away; the customer can still
    // collapse it (their choice sticks until the list goes away again).
    if (multi && !window._mqFxWasMulti) {
      document.querySelectorAll('.mq-fx-live').forEach(el => {
        el.classList.add('mq-fx-live-open');
        const t = el.querySelector('.mq-fx-live-tog'); if (t) t.textContent = '▴';
      });
    }
    window._mqFxWasMulti = multi;
    const html = multi ? rows.map(r =>
      `<div class="mq-fx-live-row${r.id ? '' : ' mq-fx-live-curr'}"><span class="mq-fx-live-name">${mqFxEsc(r.label)}${r.id ? '' : ' <em>(current)</em>'}</span><strong>${mqFxEsc(r.price)}</strong><button type="button" class="mq-fx-live-x" title="${r.id ? 'Remove this project' : 'Clear this project and start it over'}" aria-label="${r.id ? 'Remove this project' : 'Clear this project'}" onclick="${r.id ? `mqRemoveFromQuoteCart('${mqFxEsc(r.id)}')` : 'mqFxClearCurrent()'}">✕</button></div>`).join('') : '';
    document.querySelectorAll('.mq-fx-live-list').forEach(el => { el.innerHTML = html; });
    document.querySelectorAll('.mq-fx-live-lbl').forEach(el => { el.textContent = multi ? 'Total estimate' : 'Your estimate'; });
    if (!multi) document.querySelectorAll('.mq-fx-live').forEach(el => {
      el.classList.remove('mq-fx-live-open');
      const t = el.querySelector('.mq-fx-live-tog'); if (t) t.textContent = '▾';
    });
    mqFxCopyPrice();
  };
  window.mqFxToggleLive = function(btn) {
    const box = btn && btn.closest('.mq-fx-live');
    if (!box) return;
    const open = box.classList.toggle('mq-fx-live-open');
    btn.textContent = open ? '▴' : '▾';
  };
  // ✕ on the project being worked on right now: wipe just that project and
  // go back to its step 1 (other projects already added stay).
  window.mqFxClearCurrent = function() {
    const prefix = window._mqActiveTabPrefix || 'b';
    if (!confirm('Clear this project and start it over?')) return;
    const tab = mqFxTabEl(prefix);
    if (tab) tab.classList.remove('mq-fx-results');
    if (window.mqResetCurrentProject) window.mqResetCurrentProject(prefix);
    if (!(window._mqQuoteCart || []).length) {
      // Nothing left to total — drop the price so a stale number isn't shown.
      window._mqStickyPrefix = null;
      window._mqStickyLast = null;
      window._mqFxTotalText = null;
      const sb = document.getElementById('mq-sticky-bar');
      if (sb) sb.classList.remove('show');
    }
    window._mqFxDir = 'back';
    window.mqUpdateStepFocus(prefix);
    window.mqFxScrollToStep();
    mqFxSyncSticky();
  };

  window.mqFxApply = function(prefix) {
    if (!window._mqFxOn) return;
    const tab = mqFxTabEl(prefix);
    if (!tab) return;
    const secs = window.mqGetVisibleSections(prefix);
    const inResults = tab.classList.contains('mq-fx-results');
    const idx = Math.max(0, Math.min((window._mqStepIndex[prefix] || 0), secs.length - 1));
    const dir = window._mqFxDir;
    window._mqFxDir = null;
    const roomSelEl = document.getElementById(`mq-${prefix}-room`);
    const roomName = roomSelEl && roomSelEl.selectedOptions[0] ? roomSelEl.selectedOptions[0].textContent.trim() : '';
    const PRICED_RE = /(cabinet-selections|cabinet-doors|cabinet-measurements|drawers|tallcabs)-sec$/;
    const prompts = secs.map((sec, i) => mqFxPromptFor(sec, i, { priced: secs.slice(0, i).some(x => PRICED_RE.test(x.id || '')), room: roomName }));
    const labels = prompts.map(pr => pr.l || pr.t);
    secs.forEach((sec, i) => {
      const isCur = !inResults && i === idx;
      sec.classList.toggle('mq-fx-off', !isCur);
      sec.classList.toggle('mq-fx-cur', isCur);
      if (!isCur) sec.classList.remove('mq-fx-main');
      const old = sec.querySelector(':scope > .mq-fx-head');
      if (old) old.remove();
      sec.classList.remove('mq-fx-in-next', 'mq-fx-in-back');
      if (!isCur) return;
      const p = prompts[i];
      sec.classList.toggle('mq-fx-main', !!p.main);
      const pct = Math.round(((i + 1) / secs.length) * 100);
      const head = document.createElement('div');
      head.className = 'mq-fx-head';
      head.innerHTML = `
        <div class="mq-fx-progress-row"><span class="mq-fx-stepcount">${(window.mqRoomCheck && !window.mqRoomCheck(prefix, false)) ? `Step ${i + 1}` : `Step ${i + 1} of ${secs.length}`}</span>${i < secs.length - 1 ? '<span class="mq-fx-swipehint">Swipe ← to continue</span>' : ''}</div>
        <div class="mq-fx-bar"><div class="mq-fx-bar-fill" style="width:${_mqFxLastPct[prefix] != null ? _mqFxLastPct[prefix] : pct}%"></div></div>
        <h2 class="mq-fx-title">${p.t}</h2>
        ${p.s ? `<p class="mq-fx-sub">${p.s}</p>` : ''}`;
      sec.insertBefore(head, sec.firstChild);
      const legend = tab.querySelector(':scope > .mq-fx-legend');
      if (legend && /(cabinet-selections-sec|cabinet-doors-sec|ct-options-sec|ct-surfaces-sec)$/.test(sec.id || '')) {
        const lc = legend.cloneNode(true);
        lc.classList.remove('mq-fx-legend');
        lc.classList.add('mq-fx-legend-clone');
        head.appendChild(lc);
      }
      const fill = head.querySelector('.mq-fx-bar-fill');
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = pct + '%'; }));
      _mqFxLastPct[prefix] = pct;
      if (dir) {
        void sec.offsetWidth;
        sec.classList.add(dir === 'back' ? 'mq-fx-in-back' : 'mq-fx-in-next');
        setTimeout(() => sec.classList.remove('mq-fx-in-next', 'mq-fx-in-back'), 450);
      }
    });
    if (window._mqFxFull && prefix === window._mqActiveTabPrefix) mqFxRenderSide(prefix, labels, idx, inResults);
    mqFxSyncSticky();
    // Picker arrows measure scrollWidth, which reads 0 while hidden.
    if (window.mqUpdateAllPickerArrows) requestAnimationFrame(() => window.mqUpdateAllPickerArrows());
  };

  window.mqFxFooterHTML = function(prefix, index, total) {
    // Dec 6 (Jordan): before a project type is picked the rest of the steps
    // aren't known yet — never offer "See my estimate" on that first screen.
    const needRoom = window.mqRoomCheck && !window.mqRoomCheck(prefix, false);
    const isLast = !needRoom && index >= total - 1;
    const back = index > 0
      ? `<button type="button" class="mq-step-back-btn" onclick="event.stopPropagation();mqStepBack('${prefix}')">← Back</button>`
      : `<button type="button" class="mq-step-back-btn" onclick="event.stopPropagation();mqFxBackFromStart()">${window.mqFxBackLabel ? window.mqFxBackLabel() : '← Back'}</button>`;
    return `${back}<button type="button" class="mq-step-continue-btn" onclick="event.stopPropagation();mqStepContinue('${prefix}')">${isLast ? 'See my estimate ✨' : 'Continue →'}</button>`;
  };

  window.mqFxScrollToStep = function() {
    if (window._mqFxFull) { const c = document.getElementById('midasquote-widget'); if (c) c.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const sec = document.querySelector('#midasquote-widget .mq-tab-content.active .mq-sec.mq-fx-cur');
    if (!sec || !window.mqScrollWithOffset) return;
    const top = sec.getBoundingClientRect().top;
    if (top < 40 || top > window.innerHeight * 0.45) window.mqScrollWithOffset(sec, 70);
  };

  // ── Full-screen focus mode ──
  // Starting a quote lifts the widget out of the page into a fixed full-screen
  // layer (a placeholder holds its spot so the page doesn't jump), freezes
  // the page behind it, and gives the customer an Exit button / Esc key to
  // come back. Moving the node (rather than just styling it fixed in place)
  // keeps it immune to host-page ancestors with transforms/filters, which
  // would otherwise break position:fixed.
  window._mqFxFull = false;
  window.mqFxEnterFull = function() {
    const c = document.getElementById('midasquote-widget');
    if (!c || window._mqFxFull) return;
    const ph = document.createElement('div');
    ph.id = 'mq-fx-placeholder';
    ph.style.height = c.offsetHeight + 'px';
    window._mqFxScrollY = window.pageYOffset;
    c.parentNode.insertBefore(ph, c);
    document.body.appendChild(c);
    c.classList.add('mq-fx-full');
    c.classList.remove('mq-fx-chooser-on');
    c.setAttribute('role', 'dialog');
    c.setAttribute('aria-modal', 'true');
    c.setAttribute('aria-label', 'Get an estimate');
    window._mqFxPrevOverflow = [document.documentElement.style.overflow, document.body.style.overflow];
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window._mqFxFull = true;
    mqFxSyncSticky();
    c.scrollTop = 0;
    // The Demo watermark is absolutely positioned inside the widget, which
    // would only cover the first screenful of a scrolling full-screen layer.
    const wm = [...c.children].find(el => /DEMO/.test(el.style.backgroundImage || ''));
    if (wm) { wm.dataset.mqFxPos = wm.style.position; wm.style.position = 'fixed'; }
  };
  window.mqFxExitFull = function() {
    const c = document.getElementById('midasquote-widget');
    const ph = document.getElementById('mq-fx-placeholder');
    if (!c || !window._mqFxFull) return;
    c.classList.remove('mq-fx-full');
    c.removeAttribute('role'); c.removeAttribute('aria-modal'); c.removeAttribute('aria-label');
    const wm = [...c.children].find(el => el.dataset && el.dataset.mqFxPos !== undefined);
    if (wm) { wm.style.position = wm.dataset.mqFxPos || 'absolute'; delete wm.dataset.mqFxPos; }
    if (ph) ph.replaceWith(c);
    const prev = window._mqFxPrevOverflow || ['', ''];
    document.documentElement.style.overflow = prev[0];
    document.body.style.overflow = prev[1];
    window._mqFxFull = false;
    mqFxSyncSticky();
    window.scrollTo(0, window._mqFxScrollY || 0);
  };

  // Leaving the full-screen view (✕ Exit, Esc, the side panel's "Exit quote",
  // or "← Back" on step 1, which is labelled Back so people reach for it instead of the browser's Back button) ends the quote: everything is wiped and the
  // customer lands back on the chooser, so coming back never drops them in
  // the middle of an old quote at, say, step 9. It's the same full rebuild
  // as "Start new estimate" (mqStartNewEstimate), so every answer, result
  // panel and step position is reset together. "Edit my answers" and
  // "Quote another project type" on the results screen do NOT come through
  // here — they keep the quote.
  window.mqFxToChooser = function() {
    const container = document.getElementById('midasquote-widget');
    if (!container) return;
    window.mqFxExitFull();
    // The rebuild below only recreates the widget's own DOM. The running
    // multi-project quote (cart + live preview), the remembered previous
    // project type, the typed-in email used for "email me a copy" and the
    // side panel's totals all live outside it, so they are cleared here too.
    window._mqQuoteCart = [];
    window._mqAddqReturn = null;
    window._mqLivePreview = null;
    window._mqPrevRoomId = {};
    window._mqLeadEmail = '';
    window._mqFxRows = [];
    window._mqFxWasMulti = false;
    window._mqFxTotalText = null;
    window._mqStickyPrefix = null;
    window._mqStickyLast = null;
    const stickyPr = document.getElementById('mq-sticky-price');
    if (stickyPr) stickyPr.textContent = '';
    container.classList.remove('mq-fx-live-multi', 'mq-fx-live-on');
    if (window.mqStartNewEstimate) window.mqStartNewEstimate();
    else container.classList.add('mq-fx-chooser-on');
    if (window.mqRenderQuoteCart) window.mqRenderQuoteCart();
  };

  window.mqFxStart = function(id) {
    const container = document.getElementById('midasquote-widget');
    if (!container) return;
    const prev = window._mqActiveTabPrefix;
    const next = mqFxPrefixOfTabId(id);
    const btn = document.querySelector(`.mq-tab[onclick^="mqSwitchTab('${id}'"]`);
    if (btn) window.mqSwitchTab(id, btn);
    if (prev !== next) {
      [prev, next].forEach(p => { const t = mqFxTabEl(p); if (t) t.classList.remove('mq-fx-results'); });
      window._mqStepIndex[next] = 0;
      _mqFxLastPct[next] = null;
    }
    window.mqFxEnterFull();
    container.classList.remove('mq-fx-chooser-on');
    window._mqFxDir = 'next';
    window.mqUpdateStepFocus(next);
    window.mqFxScrollToStep();
  };

  // The slow "project types" ticker on each chooser card: one type name at a time
  // drifts in from the right edge toward the left and fades out (via the box's CSS
  // mask) well before it reaches the arrow; the next name follows right behind it.
  // Pure requestAnimationFrame + transform; paused while off-screen, while the
  // card's list is open, or while the chooser is hidden; people who ask their device
  // for reduced motion get a gentle fade-free swap every few seconds instead.
  window.mqFxStartTickers = function(root) {
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const SPEED = 36, GAP = 34; // px per second, px between names
    root.querySelectorAll('.mq-fx-ptick').forEach(box => {
      let names = [];
      try { names = JSON.parse(box.getAttribute('data-names') || '[]').filter(n => typeof n === 'string' && n); } catch (e) {}
      if (!names.length) return;
      const mk = txt => { const el = document.createElement('span'); el.className = 'mq-fx-ptick-i'; el.textContent = txt; box.appendChild(el); return el; };
      if (reduce) {
        const el = mk(names[0]); let i = 0;
        const iv = setInterval(() => { if (!box.isConnected) { clearInterval(iv); return; } if (!box.clientWidth) return; i = (i + 1) % names.length; el.textContent = names[i]; }, 2600);
        return;
      }
      let next = Math.floor(Math.random() * names.length), items = [], last = 0, onScreen = true;
      if (window.IntersectionObserver) new IntersectionObserver(es => { onScreen = es[es.length - 1].isIntersecting; }).observe(box);
      const spawn = x => { const el = mk(names[next]); next = (next + 1) % names.length; const it = { el, x, w: el.offsetWidth }; el.style.transform = 'translateX(' + x + 'px)'; items.push(it); };
      const frame = ts => {
        if (!box.isConnected) return; // chooser was rebuilt: this loop ends
        const cw = box.clientWidth, dt = Math.min(0.05, Math.max(0, (ts - last) / 1000));
        last = ts;
        if (cw && onScreen && !box.closest('.mq-fx-ptog-open')) {
          items.forEach(it => { it.x -= SPEED * dt; it.el.style.transform = 'translateX(' + it.x + 'px)'; });
          items = items.filter(it => { if (it.x + it.w < -6) { it.el.remove(); return false; } return true; });
          const tail = items[items.length - 1];
          if (!tail) spawn(cw * (0.3 + Math.random() * 0.45));
          else if (tail.x + tail.w + GAP <= cw) spawn(cw);
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  };

  // Collapsible "project types" list under a chooser card. Opening one closes
  // the others so the first screen never grows much.
  window.mqFxToggleTypes = function(tabId, btn) {
    const wrap = btn && btn.closest('.mq-fx-cardwrap');
    if (!wrap) return;
    const panel = wrap.querySelector('.mq-fx-ptypes');
    if (!panel) return;
    const open = panel.hasAttribute('hidden');
    document.querySelectorAll('#mq-fx-chooser .mq-fx-cardwrap').forEach(w => {
      const p = w.querySelector('.mq-fx-ptypes'), b = w.querySelector('.mq-fx-ptog');
      if (!p || !b) return;
      const mine = w === wrap;
      if (mine && open) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
      b.setAttribute('aria-expanded', mine && open ? 'true' : 'false');
      b.classList.toggle('mq-fx-ptog-open', mine && open);
      // (the label stays "Project types"; aria-expanded + the turning arrow show the state)
    });
  };
  // A project type picked from that list: start the same flow the card
  // starts (cabinets only / cabinets + countertops / countertops only), with
  // the type already chosen — the same change the dropdown makes — and land
  // on step 1 (Project basics) with it preselected, so they can confirm or change it.
  window.mqFxStartType = function(tabId, roomId) {
    const prefix = mqFxPrefixOfTabId(tabId);
    const sel = document.getElementById(`mq-${prefix}-room`);
    if (sel && [...sel.options].some(o => o.value === roomId)) {
      window._mqPrevRoomId = window._mqPrevRoomId || {};
      window._mqPrevRoomId[prefix] = sel.value;
      sel.value = roomId;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    window.mqFxStart(tabId);
  };

  // Desktop side stepper — rebuilt on every step change.
  function mqFxRenderSide(prefix, labels, idx, inResults) {
    const ol = document.getElementById('mq-fx-steps');
    if (!ol) return;
    const tabDef = mqFxAllTabs().find(t => mqFxPrefixOfTabId(t.id) === prefix);
    const typeEl = document.getElementById('mq-fx-side-type');
    if (typeEl) {
      const roomSel = document.getElementById(`mq-${prefix}-room`);
      const roomName = roomSel && roomSel.selectedOptions[0] ? roomSel.selectedOptions[0].textContent : '';
      typeEl.innerHTML = `<span class="mq-fx-side-type-kicker">Your quote</span><span class="mq-fx-side-type-name">${tabDef ? tabDef.title : ''}</span>${roomName ? `<span class="mq-fx-side-type-room">${roomName}</span>` : ''}`;
    }
    const items = labels.map((l, i) => {
      const state = inResults || i < idx ? 'done' : (i === idx ? 'cur' : 'todo');
      const click = state === 'done' ? ` onclick="mqFxGoTo('${prefix}',${i})" role="button" tabindex="0"` : '';
      return `<li class="mq-fx-stp mq-fx-stp-${state}"${click}><span class="mq-fx-stp-dot">${state === 'done' ? '✓' : i + 1}</span><span class="mq-fx-stp-label">${l}</span></li>`;
    });
    items.push(`<li class="mq-fx-stp ${inResults ? 'mq-fx-stp-cur' : 'mq-fx-stp-todo'}"><span class="mq-fx-stp-dot">★</span><span class="mq-fx-stp-label">Your estimate</span></li>`);
    ol.innerHTML = items.join('');
  }

  window.mqFxGoTo = function(prefix, i) {
    const tab = mqFxTabEl(prefix);
    if (!tab) return;
    const cur = window._mqStepIndex[prefix] || 0;
    const wasResults = tab.classList.contains('mq-fx-results');
    tab.classList.remove('mq-fx-results');
    window._mqStepIndex[prefix] = i;
    _mqFxLastPct[prefix] = null;
    window._mqFxDir = (wasResults || i < cur) ? 'back' : 'next';
    window.mqUpdateStepFocus(prefix);
    window.mqFxScrollToStep();
  };

  window.mqFxShowResults = function(prefix) {
    if (!window._mqFxOn) return;
    const tab = mqFxTabEl(prefix);
    if (!tab) return;
    tab.classList.add('mq-fx-results');
    window.mqFxApply(prefix);
    [0, 120, 600, 1500].forEach(ms => setTimeout(() => mqFxResultCta(prefix), ms));
  };
  // Focused results: a "next step" card right under Financing (or under the
  // line items when there's no financing) with Book a consultation + Get
  // pre-approved / Ask a question. These replace the same buttons in the side
  // panel / bottom bar on the results screen (Jordan, Nov 2026).
  function mqFxResultCta(prefix) {
    const tab = mqFxTabEl(prefix);
    if (!tab || !tab.classList.contains('mq-fx-results')) return;
    const sd = window._mqShopData || {};
    const raw = String(sd['Brand colour'] || window._mqFocalColor || '#1a1a1a').trim();
    const bc = /^#[0-9a-f]{6}$/i.test(raw) ? raw : '#1a1a1a';
    const mix = (t) => '#' + [1, 3, 5].map(i => { const v = parseInt(bc.slice(i, i + 2), 16); return Math.round(v + (255 - v) * t).toString(16).padStart(2, '0'); }).join('');
    const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const lum = 0.2126 * lin(parseInt(bc.slice(1, 3), 16)) + 0.7152 * lin(parseInt(bc.slice(3, 5), 16)) + 0.0722 * lin(parseInt(bc.slice(5, 7), 16));
    const fg = lum > 0.5 ? '#111827' : '#ffffff';
    const finLink = (window._mqFinancingOn && String(sd['Financing link'] || '').trim()) || '';
    const shopName = mqCcEsc(sd['Shop name'] || 'us');
    const second = finLink
      ? `<button type="button" class="mq-fx-cta-btn mq-fx-cta-fin" onclick="window.open(${JSON.stringify(finLink).replace(/"/g, '&quot;')},'_blank')"><span>💳</span> Get pre-approved <span class="mq-fx-cta-arr">↗</span></button>`
      : `<button type="button" class="mq-fx-cta-btn mq-fx-cta-sec" onclick="mqShowConsultModal()"><span>💬</span> Ask a question</button>`;
    tab.querySelectorAll('.mq-result, .mq-combined-result').forEach(res => {
      if (res.offsetParent === null && getComputedStyle(res).display === 'none') return;
      let cta = res.querySelector(':scope > .mq-fx-cta');
      if (!cta) { cta = document.createElement('div'); cta.className = 'mq-fx-cta'; }
      cta.style.cssText = `--cta-a:${bc};--cta-b:${mix(0.35)};--cta-fg:${fg};--cta-sh:${bc}66;--cta-tint:${bc}12;--cta-line:${bc}33`;
      const live = window.mqPriceLive && window.mqPriceLive(prefix);
      const html = `<div class="mq-fx-cta-txt"><div class="mq-fx-cta-h">${live ? 'Want this in writing?' : 'Ready for the next step?'}</div><div class="mq-fx-cta-sub">${live ? `Get your detailed quote by email, or talk it through with ${shopName} — free, no obligation.` : `Talk it through with ${shopName} — free, no obligation.`}</div></div>
        ${live ? `<div class="mq-fx-cta-row" style="margin-bottom:10px"><button type="button" class="mq-fx-cta-btn mq-fx-cta-pri" style="flex:1 1 100%" onclick="mqEmailMyQuote()">📧 Email me my detailed quote <span class="mq-fx-cta-arr">→</span></button></div>` : ''}
        <div class="mq-fx-cta-row"><button type="button" class="mq-fx-cta-btn ${finLink ? 'mq-fx-cta-sec' : 'mq-fx-cta-pri'}" onclick="mqBookOrConsult()">📅 ${window.mqBookOn && window.mqBookOn() ? mqEsc(window.mqBookBtnLabel()) : 'Book a consultation'} <span class="mq-fx-cta-arr">→</span></button>${second}</div>`;
      if (cta._mqHtml !== html) { cta.innerHTML = html; cta._mqHtml = html; }
      const fin = res.querySelector(':scope > .mq-financing-box');
      const anchor = (fin && fin.style.display !== 'none') ? fin : (res.querySelector(':scope > .mq-addq-box') || res.querySelector(':scope > .mq-line-items'));
      if (anchor && anchor.nextElementSibling !== cta) anchor.after(cta);
      else if (!anchor && !cta.parentNode) res.appendChild(cta);
      // Dec 7 (Jordan): the "Ballpark estimate only…" note sits right above
      // the buttons, so nobody reads the price as final before asking for it.
      const disc = res.querySelector('.mq-disclaimer[id$="-disclaimer"]');
      if (live && disc && cta.parentNode && cta.previousElementSibling !== disc) { cta.before(disc); disc.style.margin = '1rem 0 10px'; } // live-price quotes only
    });
  }
  window.mqFxResultCta = mqFxResultCta;

  window.mqFxEditAnswers = function(prefix, toStart) {
    const tab = mqFxTabEl(prefix);
    if (!tab) return;
    tab.classList.remove('mq-fx-results');
    const secs = window.mqGetVisibleSections(prefix);
    window._mqStepIndex[prefix] = toStart ? 0 : Math.max(0, secs.length - 1);
    _mqFxLastPct[prefix] = null;
    window._mqFxDir = 'back';
    window.mqUpdateStepFocus(prefix);
    window.mqFxScrollToStep();
  };

  function mqFxSwipeBlocked(t, container) {
    if (!(t instanceof Element)) return true;
    if (t.closest('input,select,textarea,button,a,label,summary,[contenteditable="true"],.mq-vpicker-row,.mq-measure-carousel-track,.mq-step-footer')) return true;
    for (let n = t; n && n !== container; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 1) return true;
    }
    return false;
  }

  function mqFxInstallSwipe(container) {
    if (container._mqFxSwipe) return;
    container._mqFxSwipe = true;
    let sx = 0, sy = 0, st = 0, ok = false;
    container.addEventListener('touchstart', e => {
      ok = false;
      if (!window._mqFxOn || e.touches.length !== 1) return;
      if (container.classList.contains('mq-fx-chooser-on')) return;
      const tab = container.querySelector('.mq-tab-content.active');
      if (!tab || tab.classList.contains('mq-fx-results')) return;
      if (mqFxSwipeBlocked(e.target, container)) return;
      ok = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now();
    }, { passive: true });
    container.addEventListener('touchend', e => {
      if (!ok) return;
      ok = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Date.now() - st > 900 || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      const prefix = window._mqActiveTabPrefix;
      const total = window.mqGetVisibleSections(prefix).length;
      const idx = window._mqStepIndex[prefix] || 0;
      // Swiping forward never triggers the final "calculate" — that stays a
      // deliberate button tap so a stray swipe can't pop the lead form.
      if (dx < 0) { if (idx < total - 1) window.mqStepContinue(prefix); }
      else if (idx > 0) window.mqStepBack(prefix);
    }, { passive: true });
  }

  function mqFxInjectStyles() {
    if (document.getElementById('mq-fx-styles')) return;
    const fc = window._mqFocalColor || '#2563eb';
    const s = document.createElement('style');
    s.id = 'mq-fx-styles';
    s.textContent = `
      #midasquote-widget.mq-fx{overflow:clip}
      @supports not (overflow:clip){#midasquote-widget.mq-fx:not(.mq-fx-full){overflow-x:hidden}}
      #midasquote-widget.mq-fx .mq-tab-bar,
      #midasquote-widget.mq-fx .mq-fx-legend,
      #midasquote-widget.mq-fx .mq-both-divider,
      #midasquote-widget.mq-fx .mq-sec-header-row,
      #midasquote-widget.mq-fx .mq-sec > .mq-sec-title,
      #midasquote-widget.mq-fx .mq-calc-btn,
      #midasquote-widget.mq-fx .mq-step-badge{display:none!important}
      #midasquote-widget.mq-fx .mq-tab-content{position:relative}
      #midasquote-widget.mq-fx.mq-fx-chooser-on .mq-tab-content{display:none!important}
      #midasquote-widget.mq-fx:not(.mq-fx-chooser-on) #mq-fx-chooser{display:none}
      #midasquote-widget.mq-fx .mq-sec.mq-fx-off{position:absolute;left:0;top:0;width:100%;height:0;margin:0;padding:0;border:0;overflow:hidden;visibility:hidden;pointer-events:none;box-shadow:none}
      #midasquote-widget.mq-fx .mq-sec.mq-step-current,
      #midasquote-widget.mq-fx .mq-sec.mq-step-done,
      #midasquote-widget.mq-fx .mq-sec.mq-step-upcoming{filter:none;opacity:1;box-shadow:0 4px 14px rgba(0,0,0,0.10)}
      #midasquote-widget.mq-fx .mq-sec{padding:16px;margin-bottom:0}
      #midasquote-widget.mq-fx .mq-tab-content{padding:12px}
      #midasquote-widget.mq-fx .mq-tab-content:not(.mq-fx-results) .mq-result,
      #midasquote-widget.mq-fx .mq-tab-content:not(.mq-fx-results) .mq-combined-result{display:none!important}
      #midasquote-widget.mq-fx .mq-fx-resbar{display:none}
      #midasquote-widget.mq-fx .mq-tab-content.mq-fx-results .mq-fx-resbar{display:flex}
      #midasquote-widget.mq-fx .mq-sec.mq-fx-main > div[style*="font-size:13px"]:not([id]){display:none}
      html.mq-fx-nosticky #mq-sticky-bar{display:none!important}
      #midasquote-widget.mq-fx .mq-fx-head{margin-bottom:18px}
      #midasquote-widget.mq-fx .mq-fx-progress-row{display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:700;color:#6b7280;letter-spacing:.04em;text-transform:uppercase;margin-bottom:8px}
      #midasquote-widget.mq-fx .mq-fx-swipehint{display:none;font-weight:600;text-transform:none;letter-spacing:0;color:#9ca3af}
      @media (pointer:coarse){#midasquote-widget.mq-fx .mq-fx-swipehint{display:inline}}
      #midasquote-widget.mq-fx .mq-fx-bar{height:6px;border-radius:99px;background:#e5e7eb;overflow:hidden;margin-bottom:18px}
      #midasquote-widget.mq-fx .mq-fx-bar-fill{height:100%;border-radius:99px;background:${fc};transition:width .45s cubic-bezier(.4,0,.2,1)}
      #midasquote-widget.mq-fx .mq-fx-title{font-size:23px;line-height:1.2;font-weight:800;color:#111827;margin:0 0 6px;letter-spacing:-.01em}
      #midasquote-widget.mq-fx .mq-fx-sub{font-size:15px;line-height:1.5;color:#4b5563;margin:0}
      #midasquote-widget.mq-fx .mq-fx-legend-clone{margin:14px 0 0!important}
      #midasquote-widget.mq-fx .mq-sec.mq-fx-in-next{animation:mqFxInNext .38s cubic-bezier(.2,.7,.2,1) backwards}
      #midasquote-widget.mq-fx .mq-sec.mq-fx-in-back{animation:mqFxInBack .38s cubic-bezier(.2,.7,.2,1) backwards}
      @keyframes mqFxInNext{from{opacity:0;transform:translateX(42px)}to{opacity:1;transform:none}}
      @keyframes mqFxInBack{from{opacity:0;transform:translateX(-42px)}to{opacity:1;transform:none}}
      @media (prefers-reduced-motion:reduce){#midasquote-widget.mq-fx .mq-sec.mq-fx-in-next,#midasquote-widget.mq-fx .mq-sec.mq-fx-in-back{animation:none}}
      #midasquote-widget.mq-fx .mq-step-footer{position:sticky;bottom:var(--mq-sticky-h,0px);z-index:6;background:#fff;margin:18px -16px -16px;padding:12px 16px;border-top:1px solid #e5e7eb;border-radius:0 0 10px 10px;box-shadow:0 -6px 14px rgba(0,0,0,.05)}
      #midasquote-widget.mq-fx .mq-step-continue-btn{background:${fc};color:#fff;font-size:15px;font-weight:700;padding:11px 20px;border-radius:10px;flex:0 1 208px;margin-left:auto;box-shadow:0 4px 12px rgba(0,0,0,.18)}
      #midasquote-widget.mq-fx .mq-step-back-btn{font-size:15px;padding:12px 8px}
      @media (max-width:600px){#midasquote-widget.mq-fx .mq-step-continue-btn{flex:0 1 190px}}
      #mq-fx-chooser{padding:26px 16px 22px;text-align:center;animation:mqFxInNext .4s ease backwards}
      #mq-fx-chooser .mq-fx-ch-title{font-size:25px;line-height:1.2;font-weight:800;color:#111827;margin-bottom:6px;letter-spacing:-.01em}
      #mq-fx-chooser .mq-fx-ch-sub{font-size:15px;color:#4b5563;margin-bottom:20px}
      #mq-fx-chooser .mq-fx-cards{display:grid;gap:12px;max-width:520px;margin:0 auto;grid-template-columns:minmax(0,1fr)}
      #mq-fx-chooser .mq-fx-card{display:flex;flex-direction:column;align-items:stretch;gap:0;text-align:left;width:100%;padding:0;overflow:hidden;background:#fff;border:2px solid #e5e7eb;border-radius:16px;cursor:pointer;font-family:inherit;transition:transform .18s,box-shadow .18s;box-shadow:0 3px 10px rgba(0,0,0,.06)}
      #mq-fx-chooser .mq-fx-card-photo{order:2;margin-top:auto;position:relative;display:flex;gap:2px;width:100%;height:118px;background:#fff;overflow:hidden;flex-shrink:0}
      #mq-fx-chooser .mq-fx-card-photo img{position:relative;z-index:1;flex:1 1 0;min-width:0;height:100%;object-fit:cover;display:block;transition:transform .45s ease;box-shadow:inset 0 -56px 44px -34px rgba(0,0,0,.3)}
      #mq-fx-chooser .mq-fx-card:hover .mq-fx-card-photo img,#mq-fx-chooser .mq-fx-card:focus-visible .mq-fx-card-photo img{transform:scale(1.06)}
      /* Nov 29 (Jordan): bigger, "3D" app-style icon badge. --mq-ic = the
         icon colour (brand colour unless the shop picked one), --mq-ic-ink =
         the symbol colour on it. Older browsers without color-mix() just get
         a flat badge. */
      #mq-fx-chooser .mq-fx-card-photo{--mq-ic:var(--mq-card-a,#1a1a1a);--mq-ic-ink:var(--mq-card-fg,#fff)}
      #mq-fx-chooser .mq-fx-card-icon{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:var(--mq-card-tint,#f3f4f6);background:radial-gradient(120% 90% at 50% 0%,#fff 0%,color-mix(in srgb,var(--mq-ic) 10%,#fff) 55%,color-mix(in srgb,var(--mq-ic) 18%,#fff) 100%);color:var(--mq-ic-ink)}
      #mq-fx-chooser .mq-fx-card-icon svg{box-sizing:border-box;flex:0 0 auto;width:96px;height:96px;padding:22px;border-radius:28px;stroke-width:1.9;background:var(--mq-ic);background:linear-gradient(150deg,color-mix(in srgb,var(--mq-ic) 62%,#fff) 0%,var(--mq-ic) 52%,color-mix(in srgb,var(--mq-ic) 74%,#000) 100%);box-shadow:0 14px 26px -8px color-mix(in srgb,var(--mq-ic) 55%,transparent),0 3px 6px rgba(0,0,0,.12),inset 0 2px 0 rgba(255,255,255,.45),inset 0 -6px 12px rgba(0,0,0,.18);transition:transform .25s ease}
      #mq-fx-chooser .mq-fx-card:hover .mq-fx-card-icon svg,#mq-fx-chooser .mq-fx-card:focus-visible .mq-fx-card-icon svg{transform:translateY(-3px) scale(1.04)}
      #mq-fx-chooser .mq-fx-card-photo-brand .mq-fx-card-icon{background:var(--mq-ic);background:radial-gradient(120% 90% at 50% 0%,color-mix(in srgb,var(--mq-ic) 78%,#fff) 0%,var(--mq-ic) 60%,color-mix(in srgb,var(--mq-ic) 82%,#000) 100%)}
      #mq-fx-chooser .mq-fx-card-photo-brand .mq-fx-card-icon svg{background:rgba(255,255,255,.16);border:1.5px solid rgba(255,255,255,.38);box-shadow:0 14px 28px -10px rgba(0,0,0,.45),inset 0 2px 0 rgba(255,255,255,.35);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px)}
      #mq-fx-chooser .mq-fx-card-body{order:1;display:flex;align-items:center;gap:12px;padding:13px 16px 15px}
      #mq-fx-chooser .mq-fx-card-text{flex:1;min-width:0}
      #mq-fx-chooser .mq-fx-card-title{font-size:17px;font-weight:800;color:#111827;display:block}
      #mq-fx-chooser .mq-fx-card-sub{font-size:13.5px;color:#6b7280;display:block;margin-top:2px}
      #mq-fx-chooser .mq-fx-card-arrow{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;background:var(--mq-card-tint,#f3f4f6);color:var(--mq-card-ink,#1a1a1a);font-size:22px;line-height:1;padding-bottom:3px;flex-shrink:0;transition:transform .18s,background .18s,color .18s}
      #mq-fx-chooser .mq-fx-card:hover .mq-fx-card-arrow,#mq-fx-chooser .mq-fx-card:focus-visible .mq-fx-card-arrow{transform:translateX(3px)}
      #mq-fx-chooser .mq-fx-cards{align-items:stretch}
      #mq-fx-chooser .mq-fx-cards:has(.mq-fx-ptog-open){align-items:start}
      #mq-fx-chooser .mq-fx-cardwrap{display:flex;flex-direction:column;gap:0;min-width:0;background:#fff;border:2px solid #e5e7eb;border-radius:16px;overflow:hidden;transition:transform .18s,box-shadow .18s}
      #mq-fx-chooser .mq-fx-cardwrap .mq-fx-card{flex:1 1 auto;border:0;border-radius:0;box-shadow:none;background:transparent}
      #mq-fx-chooser .mq-fx-ptog{display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;background:none;border:0;border-top:1px solid #e5e7eb;padding:12px 16px;font-family:inherit;font-size:13.5px;font-weight:700;color:var(--mq-card-ink,#1a1a1a);cursor:pointer;text-align:left;transition:background .15s}
      #mq-fx-chooser .mq-fx-ptog:focus-visible{background:var(--mq-card-tint,#f3f4f6);outline:none}
      @media (hover:hover){#mq-fx-chooser .mq-fx-ptog:hover{background:var(--mq-card-tint,#f3f4f6)}}
      #mq-fx-chooser .mq-fx-ptick{position:relative;flex:1 1 0;min-width:0;height:22px;margin-left:12px;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 34px,#000 calc(100% - 18px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0,#000 34px,#000 calc(100% - 18px),transparent 100%)}
      #mq-fx-chooser .mq-fx-ptick-i{position:absolute;left:0;top:0;line-height:22px;white-space:nowrap;font-size:13.5px;font-weight:400;color:var(--mq-card-fg,#fff);will-change:transform}
      #mq-fx-chooser .mq-fx-ptog-open .mq-fx-ptick{visibility:hidden}
      #mq-fx-chooser .mq-fx-ptog-c{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;transition:transform .2s}
      #mq-fx-chooser .mq-fx-ptog-open .mq-fx-ptog-c{transform:rotate(90deg)}
      #mq-fx-chooser .mq-fx-ptypes{background:#f9fafb;border-top:1px solid #e5e7eb;padding:12px 12px 14px;animation:mqFxInNext .25s ease backwards}
      #mq-fx-chooser .mq-fx-ptypes[hidden]{display:none}
      #mq-fx-chooser .mq-fx-pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px}
      #mq-fx-chooser .mq-fx-pt{display:flex;flex-direction:column;align-items:stretch;gap:5px;padding:0;background:none;border:0;cursor:pointer;font-family:inherit;text-align:center;border-radius:10px}
      #mq-fx-chooser .mq-fx-pt-img{position:relative;display:block;height:62px;border-radius:10px;overflow:hidden;background:var(--mq-card-tint,#f3f4f6);border:2px solid transparent;transition:border-color .15s,transform .15s}
      #mq-fx-chooser .mq-fx-pt-ico{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--mq-card-ink,#1a1a1a);opacity:.8}
      #mq-fx-chooser .mq-fx-pt-ico svg{width:26px;height:26px}
      #mq-fx-chooser .mq-fx-pt-img img{position:relative;z-index:1;display:block;width:100%;height:100%;object-fit:cover}
      #mq-fx-chooser .mq-fx-pt:hover .mq-fx-pt-img,#mq-fx-chooser .mq-fx-pt:focus-visible .mq-fx-pt-img{border-color:var(--mq-card-a,#1a1a1a);transform:translateY(-2px)}
      #mq-fx-chooser .mq-fx-pt:focus-visible{outline:none}
      #mq-fx-chooser .mq-fx-pt-name{font-size:12.5px;font-weight:700;color:#111827;line-height:1.25;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      #mq-fx-chooser .mq-fx-pills{max-width:820px;margin:22px auto 0;padding-top:18px;border-top:1px solid #eceef1}
      #mq-fx-chooser .mq-fx-pills-lbl{font-size:13px;font-weight:600;color:#6b7280;letter-spacing:.01em;margin-bottom:12px}
      #mq-fx-chooser .mq-fx-pills-row{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
      #mq-fx-chooser .mq-fx-pill{display:inline-flex;align-items:center;max-width:100%;padding:8px 15px;border-radius:999px;border:1.5px solid var(--mq-card-a,#1a1a1a);background:#fff;color:var(--mq-card-ink,#1a1a1a);font-family:inherit;font-size:13.5px;font-weight:600;line-height:1.2;cursor:pointer;transition:background .15s,color .15s,transform .15s,box-shadow .15s;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #mq-fx-chooser .mq-fx-pill:focus-visible{outline:none;box-shadow:0 0 0 3px var(--mq-card-tint,#e5e7eb)}
      #mq-fx-chooser .mq-fx-pill:active{background:var(--mq-card-a,#1a1a1a);color:var(--mq-card-fg,#fff)}
      @media (hover:hover){#mq-fx-chooser .mq-fx-pill:hover{background:var(--mq-card-a,#1a1a1a);color:var(--mq-card-fg,#fff);transform:translateY(-1px)}}
      #mq-fx-chooser .mq-fx-card-count{display:none}
      #mq-fx-chooser .mq-fx-slide-arrow{display:none;flex:0 0 44px;width:44px;height:44px;border-radius:50%;align-items:center;justify-content:center;border:none;background:linear-gradient(135deg,var(--mq-card-a,#1a1a1a) 0%,var(--mq-card-b,#6b7280) 100%);color:var(--mq-card-fg,#fff);cursor:pointer;font-size:26px;line-height:1;padding:0 0 3px;font-family:inherit;box-shadow:0 8px 18px -6px var(--mq-card-sh,rgba(0,0,0,.45)),0 2px 5px var(--mq-card-sh2,rgba(0,0,0,.15)),inset 0 1px 0 rgba(255,255,255,.35);transition:transform .15s,box-shadow .15s,opacity .2s}
      @media (hover:hover){#mq-fx-chooser .mq-fx-slide-arrow:not(:disabled):hover{transform:translateY(-2px) scale(1.06);box-shadow:0 12px 24px -8px var(--mq-card-sh,rgba(0,0,0,.5)),0 3px 7px var(--mq-card-sh2,rgba(0,0,0,.18)),inset 0 1px 0 rgba(255,255,255,.4)}}
      #mq-fx-chooser .mq-fx-slide-arrow:not(:disabled):active{transform:scale(.94)}
      #mq-fx-chooser .mq-fx-slide-arrow:disabled{opacity:.28;cursor:default;box-shadow:none;filter:saturate(.4)}
      @media (max-width:699px){
        /* 4+ quote types on a phone (Jordan, Nov 2026: the page could be
           dragged sideways). The list's one column is pinned to the screen
           width -- without it Safari sized the column to the single-line
           (nowrap) subtitles below, making the list wider than the phone. */
        #mq-fx-chooser{max-width:100%;overflow-x:hidden;touch-action:pan-y pinch-zoom}
        #mq-fx-chooser .mq-fx-slider{display:block;max-width:100%;min-width:0}
        #mq-fx-chooser .mq-fx-cards-many{gap:10px;grid-template-columns:minmax(0,1fr);width:100%;max-width:100%;overflow:visible}
        #mq-fx-chooser .mq-fx-cards-many > .mq-fx-cardwrap{min-width:0;max-width:100%}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card{min-width:0;max-width:100%}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card{flex-direction:row;align-items:center}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-photo{order:0;margin:9px 0 9px 9px;width:74px;height:74px;flex:0 0 74px;border-radius:11px}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-photo img:not(:nth-of-type(1)){display:none}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-icon svg{width:58px;height:58px;padding:13px;border-radius:16px}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-body{flex:1;min-width:0;padding:12px 12px 12px 13px}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-title{font-size:15.5px}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-sub{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-count{display:block;font-size:12px;margin-top:2px;color:var(--mq-card-fg-soft,rgba(255,255,255,.78))}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-ptog,#mq-fx-chooser .mq-fx-cards-many .mq-fx-ptypes{display:none!important}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-arrow{width:28px;height:28px;font-size:19px}
        #mq-fx-chooser .mq-fx-cards-many .mq-fx-card-body{min-height:0!important}
      }
      #mq-fx-chooser .mq-fx-trust{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 16px;margin:-6px auto 20px;font-size:13px;font-weight:600;color:#4b5563}
      #mq-fx-chooser .mq-fx-trust span{display:inline-flex;align-items:center;gap:6px}
      #mq-fx-chooser .mq-fx-trust svg{width:15px;height:15px;color:var(--mq-card-ink,#1a1a1a);flex-shrink:0}
      #midasquote-widget.mq-fx .mq-fx-resbar{gap:10px;flex-wrap:wrap;margin-bottom:12px}
      #midasquote-widget.mq-fx .mq-fx-resbtn{background:#fff;border:1.5px solid #d1d5db;border-radius:9px;padding:9px 14px;font-size:14px;font-weight:700;color:#374151;cursor:pointer;font-family:inherit}
      #midasquote-widget.mq-fx .mq-fx-resbtn:hover{border-color:${fc};color:${fc}}
      #midasquote-widget.mq-fx .mq-fx-resbtn-pri{background:${fc};border-color:${fc};color:#fff}
      #midasquote-widget.mq-fx .mq-fx-resbtn-pri:hover{color:#fff;opacity:.9}

      @media (min-width:700px){
        #mq-fx-chooser{padding:44px 28px 40px}
        #mq-fx-chooser .mq-fx-ch-title{font-size:32px}
        #mq-fx-chooser .mq-fx-ch-sub{font-size:16px;margin-bottom:30px}
        #mq-fx-chooser .mq-fx-cards{grid-template-columns:repeat(3,1fr);max-width:820px;gap:18px}
        #mq-fx-chooser .mq-fx-cards-2{grid-template-columns:repeat(2,1fr);max-width:560px}
        #mq-fx-chooser .mq-fx-cards-1{grid-template-columns:1fr;max-width:380px}
        #mq-fx-chooser .mq-fx-slider{display:flex;align-items:center;gap:12px;max-width:1080px;margin:0 auto}
        #mq-fx-chooser .mq-fx-slide-arrow{display:inline-flex}
        #mq-fx-chooser .mq-fx-cards.mq-fx-cards-many{display:flex;flex:1;min-width:0;max-width:none;margin:0;gap:18px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding:0 4px;scroll-behavior:smooth;scrollbar-width:none;padding:6px 4px 12px;align-items:stretch}
        #mq-fx-chooser .mq-fx-cards-many::-webkit-scrollbar{display:none}
        /* 4+ cards: wider, with the 3rd card cut off at the edge so
           customers can see there's more (Jordan, Oct 2026). */
        #mq-fx-chooser .mq-fx-cards-many > .mq-fx-cardwrap{flex:0 0 calc((100% - 36px) / 2.7);min-width:0;scroll-snap-align:start}
        #mq-fx-chooser .mq-fx-card-photo{height:168px}
        #mq-fx-chooser .mq-fx-card-icon svg{width:116px;height:116px;padding:27px;border-radius:32px}
        #mq-fx-chooser .mq-fx-card-body{padding:16px 18px 18px}
        #mq-fx-chooser .mq-fx-card-title{font-size:18px}
        #mq-fx-chooser .mq-fx-trust{margin:-14px auto 30px;font-size:14px;gap:6px 22px}
      }


      /* Live price chip (full-screen, while editing after a first estimate) */
      .mq-fx-live{display:none;flex-direction:column;align-items:stretch;gap:0}
      .mq-fx-live-main{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}
      .mq-fx-live-tog{display:none;margin-left:auto;background:none;border:0;color:#166534;font-size:15px;line-height:1;padding:4px 6px;cursor:pointer;font-family:inherit}
      .mq-fx-live-list{display:none}
      .mq-fx-live-row{display:flex;align-items:center;gap:8px;padding:5px 0;font-size:13px;color:#14532d}
      .mq-fx-live-name{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.25}
      .mq-fx-live-name em{font-style:italic;font-weight:500;opacity:.75}
      .mq-fx-live-row strong{font-weight:800;flex-shrink:0}
      .mq-fx-live-x{background:none;border:0;color:inherit;opacity:.6;cursor:pointer;font-size:12px;line-height:1;padding:4px 5px;font-family:inherit;flex-shrink:0}
      .mq-fx-live-x:hover{opacity:1}
      #midasquote-widget.mq-fx-live-multi #mq-fx-top .mq-fx-live-tog{display:inline-flex}
      #midasquote-widget.mq-fx-live-multi #mq-fx-top .mq-fx-live.mq-fx-live-open .mq-fx-live-list{display:block;max-height:38vh;overflow-y:auto;margin-top:4px;padding-top:4px;border-top:1px solid #bbf7d0}
      .mq-fx-live-lbl{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7280}
      .mq-fx-live-val{font-size:17px;font-weight:800;color:#111827}
      .mq-fx-live-val.mq-fx-pulse{animation:mqFxPulse .6s ease}
      @keyframes mqFxPulse{0%{transform:scale(1)}40%{transform:scale(1.07);color:#16a34a}100%{transform:scale(1)}}
      #midasquote-widget.mq-fx-full.mq-fx-live-on #mq-fx-top{flex-wrap:wrap}
      #midasquote-widget.mq-fx-full.mq-fx-live-on #mq-fx-top .mq-fx-live{display:flex;flex-basis:calc(100% + 28px);order:3;margin:2px -14px -10px;padding:7px 14px;background:#f0fdf4;border-top:1px solid #bbf7d0}
      #mq-fx-side .mq-fx-live{display:none}
      @media (min-width:900px){
        #midasquote-widget.mq-fx-full.mq-fx-live-on #mq-fx-top .mq-fx-live{display:none}
        #midasquote-widget.mq-fx-full.mq-fx-live-on #mq-fx-side .mq-fx-live{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:12px 16px;border-radius:12px;background:rgba(34,197,94,.14);border:1px solid rgba(34,197,94,.35);margin-bottom:20px}
        #mq-fx-side .mq-fx-live-lbl{color:var(--fxs-green,#86efac)}
        #mq-fx-side .mq-fx-live-val{color:var(--fxs-ink,#fff);font-size:20px}
        #mq-fx-side .mq-fx-live-main{flex-direction:column;align-items:flex-start;gap:2px}
        #midasquote-widget.mq-fx-live-multi #mq-fx-side .mq-fx-live-list{display:block;width:100%;margin-top:8px;padding-top:6px;border-top:1px solid var(--fxs-line,rgba(255,255,255,.2))}
        #mq-fx-side .mq-fx-live-row{color:var(--fxs-soft,#e5e7eb)}
        #mq-fx-side .mq-fx-live-curr .mq-fx-live-name{color:var(--fxs-ink,#fff)}
      }


      /* Bottom bar, Focused layout only (.mq-fx-sbar is set from JS, so Classic
         keeps its dark bar exactly as it was). Phone: shop's box colours.
         Desktop: lives in the side panel (.mq-fx-sbar-side). */
      #mq-sticky-bar.mq-fx-sbar{background:var(--fxs-bg,#1d2027);box-shadow:0 -8px 24px rgba(0,0,0,.14)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-label{color:var(--fxs-soft)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-price{color:var(--fxs-ink);text-shadow:none}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown,
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown span,
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown strong,
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown button,
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown div{color:var(--fxs-ink)!important;border-color:var(--fxs-line2)!important}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-breakdown-toggle{background:var(--fxs-card)!important;border-color:var(--fxs-line2)!important;color:var(--fxs-ink)!important}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-links-row .mq-sl{color:var(--fxs-ink)!important;background:var(--fxs-card);border-color:var(--fxs-line2)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-links-row .mq-sl-book{background:var(--fxs-focal)!important;color:var(--fxs-focal-ink)!important;border-color:transparent;--mq-sl-acc:var(--fxs-focal)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-ctas button{background:var(--fxs-card);border-color:var(--fxs-line2);color:var(--fxs-ink);box-shadow:none}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-ctas button.mq-pri{border-color:transparent;background:var(--fxs-focal)!important;color:var(--fxs-focal-ink)!important}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-financing{border-top-color:var(--fxs-line)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-financing-main{color:var(--fxs-green)}
      #mq-sticky-bar.mq-fx-sbar #mq-sticky-financing-disclaimer{color:var(--fxs-mute)}
      #mq-fx-side-act{display:none}
      @media (min-width:900px){
        #midasquote-widget.mq-fx-full #mq-fx-side-act{display:block}
        #mq-sticky-bar.mq-fx-sbar-side{position:static;z-index:auto;background:none;border:0!important;box-shadow:none;padding:0;margin:0 0 18px;animation:none}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-label-row,
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-price-wrap,
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-breakdown,
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-close{display:none!important}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-inner{display:flex;flex-direction:column;max-width:none;gap:10px}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-main{display:contents}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-financing{order:1;margin:0;padding:10px 12px;border:1px solid var(--fxs-line);border-radius:12px;background:var(--fxs-card);text-align:left}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-financing-main{justify-content:flex-start;flex-wrap:wrap;font-size:13px;line-height:1.35}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-financing-payment{display:block;width:100%;font-size:0;line-height:0}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-financing-payment::after{content:attr(data-mq-amt);font-size:15px;line-height:1.3;font-weight:800}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-ctas{order:2;flex-direction:column-reverse;gap:8px}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-ctas button{width:100%;padding:12px 10px;font-size:13.5px;white-space:normal;border-radius:10px}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-content{order:3;flex:none}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-links-row{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin-top:0!important}
        #mq-sticky-bar.mq-fx-sbar-side #mq-sticky-links-row button{margin:0!important;font-size:12.5px!important}
        /* On the results screen every step is done, so the step list gives its
           room to the quote actions. */
        #midasquote-widget.mq-fx-onres #mq-fx-steps{display:none}
        #midasquote-widget.mq-fx-onres #mq-fx-side .mq-fx-side-foot{margin-top:auto}
      }

      /* Results "next step" card (mqFxResultCta) */
      #midasquote-widget .mq-fx-cta{display:none}
      #midasquote-widget.mq-fx .mq-fx-results .mq-fx-cta{display:block;margin:18px 0 6px;padding:20px 20px 18px;border-radius:16px;background:linear-gradient(135deg,var(--cta-tint),#fff 70%);border:1px solid var(--cta-line);box-shadow:0 10px 30px -18px var(--cta-sh)}
      #midasquote-widget .mq-fx-cta-h{font-size:18px;font-weight:800;color:#111827;letter-spacing:-.01em}
      #midasquote-widget .mq-fx-cta-sub{font-size:13.5px;color:#4b5563;margin-top:3px}
      #midasquote-widget .mq-fx-cta-row{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap}
      #midasquote-widget .mq-fx-cta-btn{flex:1 1 200px;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:12px 18px;border-radius:12px;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;transition:transform .15s,box-shadow .15s}
      #midasquote-widget .mq-fx-cta-pri{border:none;color:var(--cta-fg);background:linear-gradient(135deg,var(--cta-a) 0%,var(--cta-b) 100%);box-shadow:0 10px 22px -8px var(--cta-sh),inset 0 1px 0 rgba(255,255,255,.3)}
      #midasquote-widget .mq-fx-cta-sec{background:#fff;color:#111827;border:1.5px solid var(--cta-line);box-shadow:0 4px 12px -8px rgba(0,0,0,.25)}
      /* With a financing link, Get pre-approved is the filled one -- in the
         Financing card's light green -- and Book a consultation goes white. */
      #midasquote-widget .mq-fx-cta-fin{border:1.5px solid #86efac;color:#14532d;background:linear-gradient(135deg,#bbf7d0 0%,#ecfdf5 100%);box-shadow:0 10px 22px -10px rgba(22,163,74,.55),inset 0 1px 0 rgba(255,255,255,.6)}
      @media (hover:hover){#midasquote-widget .mq-fx-cta-fin:hover{box-shadow:0 14px 28px -12px rgba(22,163,74,.6),inset 0 1px 0 rgba(255,255,255,.7)}}
      #midasquote-widget .mq-fx-cta-arr{transition:transform .15s}
      @media (hover:hover){#midasquote-widget .mq-fx-cta-btn:hover{transform:translateY(-2px)}#midasquote-widget .mq-fx-cta-pri:hover{box-shadow:0 14px 28px -10px var(--cta-sh),inset 0 1px 0 rgba(255,255,255,.35)}#midasquote-widget .mq-fx-cta-btn:hover .mq-fx-cta-arr{transform:translateX(3px)}}
      #midasquote-widget .mq-fx-cta-btn:active{transform:scale(.97)}
      /* ...and they leave the side panel / bottom bar on the results screen */
      html.mq-fx-res-cta #mq-sticky-ctas{display:none!important}

      /* Chooser cards: filled with the shop's brand colour. Text, arrow chip and dividers
         switch light/dark by the colour's lightness (set in JS as --mq-card-fg etc.). */
      #mq-fx-chooser .mq-fx-cardwrap{background:linear-gradient(160deg,var(--mq-card-a,#1a1a1a),var(--mq-card-deep,#111));border:2px solid var(--mq-card-a,#1a1a1a);box-shadow:0 4px 14px rgba(0,0,0,.10)}
      #mq-fx-chooser .mq-fx-card-title{color:var(--mq-card-fg,#fff)}
      #mq-fx-chooser .mq-fx-card-sub{color:var(--mq-card-fg-soft,rgba(255,255,255,.78))}
      #mq-fx-chooser .mq-fx-card-arrow{background:var(--mq-card-chip,rgba(255,255,255,.18));color:var(--mq-card-fg,#fff)}
      #mq-fx-chooser .mq-fx-ptog{color:var(--mq-card-fg,#fff);border-top-color:var(--mq-card-line,rgba(255,255,255,.22))}
      #mq-fx-chooser .mq-fx-ptog:focus-visible{background:var(--mq-card-chip,rgba(255,255,255,.18))}
      @media (hover:hover){#mq-fx-chooser .mq-fx-ptog:hover{background:var(--mq-card-chip,rgba(255,255,255,.18))}}
      #mq-fx-chooser .mq-fx-card:hover,#mq-fx-chooser .mq-fx-card:focus-visible{transform:none;box-shadow:none;outline:none}
      #mq-fx-chooser .mq-fx-cardwrap:has(.mq-fx-card:hover),#mq-fx-chooser .mq-fx-cardwrap:has(.mq-fx-card:focus-visible){transform:translateY(-3px);box-shadow:0 14px 30px rgba(0,0,0,.16),0 0 0 4px var(--mq-card-tint,#e5e7eb)}
      /* Dec 6 (Jordan): a more 3D feel — lit from the top (soft sheen + light
         top edge), darker toward the bottom, and layered shadows so the card
         sits up off the page; it lifts a little more on hover. */
      #mq-fx-chooser .mq-fx-cardwrap{position:relative;border-color:color-mix(in srgb,var(--mq-card-a,#1a1a1a) 82%,#000);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),inset 0 -3px 0 rgba(0,0,0,.18),0 1px 2px rgba(15,23,42,.10),0 8px 16px -6px rgba(15,23,42,.22),0 24px 40px -18px rgba(15,23,42,.38)}
      #mq-fx-chooser .mq-fx-cardwrap::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:2;background:linear-gradient(180deg,rgba(255,255,255,.16) 0%,rgba(255,255,255,.04) 26%,rgba(255,255,255,0) 46%,rgba(0,0,0,.10) 100%)}
      #mq-fx-chooser .mq-fx-card-arrow{box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 3px 8px -2px rgba(0,0,0,.3)}
      #mq-fx-chooser .mq-fx-cardwrap:has(.mq-fx-card:hover),#mq-fx-chooser .mq-fx-cardwrap:has(.mq-fx-card:focus-visible){transform:translateY(-5px);box-shadow:inset 0 1px 0 rgba(255,255,255,.3),inset 0 -3px 0 rgba(0,0,0,.18),0 2px 4px rgba(15,23,42,.10),0 14px 24px -8px rgba(15,23,42,.28),0 34px 54px -22px rgba(15,23,42,.45),0 0 0 4px var(--mq-card-tint,#e5e7eb)}
      #mq-fx-chooser .mq-fx-cardwrap:active{transform:translateY(-1px)}
      /* Rounded glass over the front: a curved highlight arcing across the top
         (like light on a domed lens), a thin bright rim, and the sides falling
         away into shade so the face reads as gently convex. */
      #mq-fx-chooser .mq-fx-cardwrap::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:3;
        background:radial-gradient(140% 70% at 50% -18%,rgba(255,255,255,.34) 0%,rgba(255,255,255,.12) 38%,rgba(255,255,255,0) 62%),
          linear-gradient(90deg,rgba(0,0,0,.14) 0%,rgba(0,0,0,0) 9%,rgba(0,0,0,0) 91%,rgba(0,0,0,.14) 100%);
        box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),inset 0 2px 1px rgba(255,255,255,.35),inset 0 -10px 18px -12px rgba(0,0,0,.35)}
      #mq-fx-chooser .mq-fx-cardwrap::before{background:linear-gradient(180deg,rgba(255,255,255,.06) 0%,rgba(255,255,255,0) 40%,rgba(0,0,0,.10) 100%)}
      #mq-fx-chooser .mq-fx-cardwrap:has(.mq-fx-card:hover)::after{background:radial-gradient(140% 70% at 50% -18%,rgba(255,255,255,.42) 0%,rgba(255,255,255,.15) 38%,rgba(255,255,255,0) 62%),linear-gradient(90deg,rgba(0,0,0,.14) 0%,rgba(0,0,0,0) 9%,rgba(0,0,0,0) 91%,rgba(0,0,0,.14) 100%)}
      /* A card with no "N project types" bar (one project type): its photo fills
         that space, so every card's header stays the same height (Jordan, Nov 2026). */
      @media (min-width:700px){#mq-fx-chooser .mq-fx-cardwrap.mq-fx-solo .mq-fx-card-photo{flex:1 0 auto;margin-top:0}}
      #mq-fx-chooser .mq-fx-card-current{box-shadow:0 0 0 4px var(--mq-card-tint,#e5e7eb),0 4px 14px rgba(0,0,0,.07)}

      /* ── Full-screen focus mode ── */
      #mq-fx-top,#mq-fx-side{display:none}
      #midasquote-widget.mq-fx.mq-fx-full{box-sizing:border-box;position:fixed;inset:0;height:100vh;height:100dvh;width:100%;max-width:none;margin:0;border:0;border-radius:0;box-shadow:none;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;z-index:99990;background:#f3f4f6;padding-bottom:var(--mq-sticky-h,0px);display:block}
      #midasquote-widget.mq-fx-full .mq-header,
      #midasquote-widget.mq-fx-full .mq-powered-by,
      #midasquote-widget.mq-fx-full #mq-fx-chooser{display:none!important}
      #midasquote-widget.mq-fx-full #mq-fx-top{display:flex;position:sticky;top:0;z-index:20;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#fff;border-bottom:1px solid #e5e7eb}
      #mq-fx-top .mq-fx-top-brand{display:flex;flex-direction:column;min-width:0}
      #mq-fx-top .mq-fx-top-name{font-size:15px;font-weight:800;color:#111827;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #mq-fx-top .mq-fx-top-pw{font-size:11px;color:#9ca3af;font-weight:600}
      #mq-fx-top .mq-fx-top-pw a{color:#6b7280;text-decoration:none}
      #mq-fx-top .mq-fx-exit{background:#f3f4f6;border:1px solid #e5e7eb;color:#374151;border-radius:99px;padding:8px 14px;font-size:13.5px;font-weight:700;cursor:pointer;font-family:inherit;flex-shrink:0;white-space:nowrap}
      #mq-fx-top .mq-fx-exit:hover{background:#e5e7eb}
      #midasquote-widget.mq-fx-full .mq-tab-content{padding:12px 10px 60px;max-width:860px;margin:0 auto}
      #midasquote-widget.mq-fx-full .mq-sec{--mq-fx-pad:16px;border:1px solid #e5e7eb;border-left:1px solid #e5e7eb;border-radius:16px;padding:var(--mq-fx-pad);box-shadow:0 6px 24px rgba(0,0,0,.07)}
      #midasquote-widget.mq-fx-full .mq-sec.mq-step-current,#midasquote-widget.mq-fx-full .mq-sec.mq-step-done,#midasquote-widget.mq-fx-full .mq-sec.mq-step-upcoming{box-shadow:0 6px 24px rgba(0,0,0,.07)}
      #midasquote-widget.mq-fx-full .mq-step-footer{margin:18px calc(var(--mq-fx-pad,16px) * -1) calc(var(--mq-fx-pad,16px) * -1);padding:12px var(--mq-fx-pad,16px);border-radius:0 0 16px 16px}
      @media (min-width:900px){
        #midasquote-widget.mq-fx.mq-fx-full{padding-left:300px;background:#f1f3f6}
        #midasquote-widget.mq-fx-full #mq-fx-side{display:flex;flex-direction:column;position:fixed;left:0;top:0;bottom:var(--mq-sticky-h,0px);width:300px;padding:30px 24px 22px;background:var(--fxs-bg,#1d2027);color:var(--fxs-ink,#fff);border-right:1px solid var(--fxs-line,transparent);z-index:30;overflow-y:auto}
        #midasquote-widget.mq-fx-full #mq-fx-top{background:transparent;border-bottom:0;justify-content:flex-end;padding:18px 28px 0;pointer-events:none}
        #midasquote-widget.mq-fx-full #mq-fx-top .mq-fx-top-brand{display:none}
        #midasquote-widget.mq-fx-full #mq-fx-top .mq-fx-exit{pointer-events:auto;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.08)}
        #midasquote-widget.mq-fx-full .mq-tab-content{padding:4px 40px 90px;max-width:900px}
        #midasquote-widget.mq-fx-full .mq-sec{--mq-fx-pad:36px;border-radius:20px;box-shadow:0 14px 44px rgba(17,24,39,.10)}
        #midasquote-widget.mq-fx-full .mq-step-footer{border-radius:0 0 20px 20px}
        #midasquote-widget.mq-fx-full .mq-fx-title{font-size:32px}
        #midasquote-widget.mq-fx-full .mq-fx-sub{font-size:16.5px}
        #midasquote-widget.mq-fx-full .mq-fx-bar{display:none}
        #midasquote-widget.mq-fx-full .mq-fx-head{margin-bottom:24px}
      }
      #mq-fx-side{scrollbar-width:thin;scrollbar-color:var(--fxs-line,#3a3f4b) transparent;overflow-x:hidden}
      #mq-fx-side::-webkit-scrollbar{width:6px}
      #mq-fx-side::-webkit-scrollbar-thumb{background:var(--fxs-line,#3a3f4b);border-radius:99px}
      @media (min-width:900px) and (max-height:800px){
        #midasquote-widget.mq-fx-full #mq-fx-side{padding:20px 20px 16px}
        #mq-fx-side .mq-fx-side-brand{margin-bottom:14px}
        #mq-fx-side-type{padding:10px 14px;margin-bottom:12px}
        .mq-fx-stp{padding:4px 0;font-size:14px}
        .mq-fx-stp:not(:last-child)::after{top:30px;bottom:-4px}
        .mq-fx-stp-dot{width:26px;height:26px}
        .mq-fx-stp:not(:last-child)::after{left:12px}
        .mq-fx-side-foot{margin-top:10px;padding-top:12px;gap:8px}
      }
      #mq-fx-side .mq-fx-side-brand{display:flex;align-items:center;gap:12px;padding:0;border:0;margin-bottom:26px}
      #mq-fx-side .mq-fx-side-brand .mq-shop-name{color:var(--fxs-ink,#fff);font-size:16px;font-weight:800}
      #mq-fx-side .mq-fx-side-brand .mq-shop-sub{color:var(--fxs-mute,#9ca3af);font-size:12.5px}
      #mq-fx-side .mq-fx-side-brand>*{flex-shrink:0}
      #mq-fx-side .mq-fx-side-brand>div[style*="flex:1"]{flex:1;min-width:0}
      #mq-fx-side-type{display:flex;flex-direction:column;gap:2px;padding:14px 16px;border-radius:12px;background:var(--fxs-card,rgba(255,255,255,.07));margin-bottom:22px}
      .mq-fx-side-type-kicker{font-size:11px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--fxs-mute,#9ca3af)}
      .mq-fx-side-type-name{font-size:16px;font-weight:800;color:var(--fxs-ink,#fff)}
      .mq-fx-side-type-room{font-size:13px;color:var(--fxs-soft,#cbd5e1)}
      #mq-fx-steps{list-style:none;margin:0;padding:0;flex:1}
      .mq-fx-stp{display:flex;align-items:center;gap:12px;padding:8px 0;position:relative;color:var(--fxs-mute,#8b93a1);font-size:14.5px;font-weight:600}
      .mq-fx-stp:not(:last-child)::after{content:'';position:absolute;left:13px;top:36px;bottom:-8px;width:2px;background:var(--fxs-line,rgba(255,255,255,.12))}
      .mq-fx-stp-dot{width:28px;height:28px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12.5px;font-weight:800;border:2px solid var(--fxs-dot,rgba(255,255,255,.18));flex-shrink:0;background:var(--fxs-bg,#1d2027);position:relative;z-index:1}
      .mq-fx-stp-cur{color:var(--fxs-ink,#fff)}
      .mq-fx-stp-cur .mq-fx-stp-dot{background:${fc};border-color:${fc};color:var(--fxs-focal-ink,#fff);box-shadow:0 0 0 4px ${fc}40}
      .mq-fx-stp-done{color:var(--fxs-soft,#d1d5db);cursor:pointer}
      .mq-fx-stp-done:hover{color:var(--fxs-ink,#fff)}
      .mq-fx-stp-done .mq-fx-stp-dot{background:#16a34a;border-color:#16a34a;color:#fff}
      .mq-fx-side-foot{display:flex;flex-direction:column;gap:10px;margin-top:18px;padding-top:16px;border-top:1px solid var(--fxs-line,rgba(255,255,255,.12))}
      .mq-fx-side-link{color:var(--fxs-soft,#cbd5e1);font-size:13px;font-weight:600;text-decoration:none}
      .mq-fx-side-link:hover{color:var(--fxs-ink,#fff)}
      .mq-fx-side-pw{font-size:11.5px;color:var(--fxs-mute,#7b8494);font-weight:600}
      .mq-fx-side-pw a{color:var(--fxs-soft,#aab2c0);text-decoration:none}
      .mq-fx-side-exit{background:transparent;border:1px solid var(--fxs-line2,rgba(255,255,255,.22));color:var(--fxs-ink,#e5e7eb);border-radius:10px;padding:9px 12px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;text-align:center}
      .mq-fx-side-exit:hover{background:var(--fxs-card,rgba(255,255,255,.08))}
      /* The logo always sits on its own clean white tile: a logo with a solid white
         background looks intentional instead of like a white box, and a dark
         transparent logo stays readable whatever colours the shop picked. */
      #mq-fx-side .mq-logo-real{height:auto;width:auto;max-width:112px;padding:7px 9px;background:#fff;border-radius:12px;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 2px 6px rgba(0,0,0,.1);display:flex;align-items:center;justify-content:center}
      #mq-fx-side .mq-logo-real img{display:block;max-width:92px;max-height:56px;width:auto;height:auto;object-fit:contain}
    `;
    document.head.appendChild(s);
  }

  // Runs after every full render of the widget (initial load and "start a new
  // estimate", which both replace the container's innerHTML).
  // Focused layout only: "Cabinet selections" holds box material AND door
  // style AND hinges in one step, and customers could scroll right past the
  // doors. This moves the door-style + hinge fields (same elements, so every
  // id, picker and handler keeps working) into their own step directly after
  // it. In "different styles for uppers and lowers" mode the door step shows
  // the same upper / base split. Classic never calls this.
  function mqFxSplitDoors() {
    ['c', 'b'].forEach(p => {
      const selSec = document.getElementById(`mq-${p}-cabinet-selections-sec`);
      if (!selSec || document.getElementById(`mq-${p}-cabinet-doors-sec`)) return;
      const sharedEl = document.getElementById(`mq-${p}-shared`);
      const diffEl = document.getElementById(`mq-${p}-diff`);
      const fieldOf = id => { const e = document.getElementById(id); return e ? e.closest('.mq-field') : null; };
      const door = fieldOf(`mq-${p}-door`);
      if (!sharedEl || !diffEl || !door) return;
      const hdr = selSec.querySelector('.mq-sec-header-row');
      if (!hdr) return;
      const sec = document.createElement('div');
      sec.className = 'mq-sec';
      sec.id = `mq-${p}-cabinet-doors-sec`;
      sec.setAttribute('onclick', `mqOpenIfClosed('${p}-cabinet-doors')`);
      sec.style.display = selSec.style.display;
      const hdrHtml = hdr.outerHTML.split(`${p}-cabinet-selections`).join(`${p}-cabinet-doors`).replace('Cabinet selections', 'Doors &amp; hinges');
      sec.innerHTML = `${hdrHtml}<div id="mq-${p}-cabinet-doors-body" style="display:none"><div id="mq-${p}-shared-d"></div><div id="mq-${p}-diff-d" style="display:none"></div></div>`;
      selSec.parentNode.insertBefore(sec, selSec.nextSibling);
      const sharedD = sec.querySelector(`#mq-${p}-shared-d`);
      const diffD = sec.querySelector(`#mq-${p}-diff-d`);
      sharedD.appendChild(door);
      const hinge = fieldOf(`mq-${p}-hinge`);
      if (hinge) sharedD.appendChild(hinge);
      [['u', 'upper', '🔼 Upper cabinets', ''], ['b', 'base', '🔽 Base cabinets', 'margin-top:8px']].forEach(([k, cls, title, st]) => {
        const sub = document.createElement('div');
        sub.className = `mq-sub-sec mq-sub-${cls}`;
        if (st) sub.style.cssText = st;
        sub.innerHTML = `<p class="mq-sub-title">${title}</p>`;
        const d = fieldOf(`mq-${p}-${k}-door`), h = fieldOf(`mq-${p}-${k}-hinge`);
        if (d) sub.appendChild(d);
        if (h) sub.appendChild(h);
        diffD.appendChild(sub);
      });
      // The toggle lives on the material step; keep the door step's view in sync.
      const orig = window.mqTogDiff;
      if (typeof orig === 'function' && !orig._mqFxDoors) {
        const wrapped = function(prefix) {
          orig(prefix);
          const sh = document.getElementById(`mq-${prefix}-shared`), sd = document.getElementById(`mq-${prefix}-shared-d`), dd = document.getElementById(`mq-${prefix}-diff-d`);
          const on = sh && sh.style.display === 'none';
          if (sd) sd.style.display = on ? 'none' : 'block';
          if (dd) dd.style.display = on ? 'block' : 'none';
        };
        wrapped._mqFxDoors = true;
        window.mqTogDiff = wrapped;
      }
      // Built-in steps switched off (Pricing tab): re-check now the door step exists.
      mqApplyBuiltinOffUI(p);
    });
  }

  // Focused layout, page speed: the first screen is just the chooser, but the
  // widget HTML also contains every hidden step's photos (cover images,
  // measuring-guide pictures, material/door thumbnails, three times over for
  // the three tabs). Browsers fetch those immediately, so the handful of
  // photos the visitor can actually SEE queue behind megabytes they can't.
  // In Focused every <img> in the page markup (the header logo excepted) is
  // marked lazy; mqFxWarmImages() brings them in once the first screen is
  // done. Classic is untouched.
  function mqFxLazyImgs(html) {
    if (!window._mqFxOn) return html;
    // (A regex look-behind used to do the "skip the logo" part here, but older iPhones
    // (iOS 16.3 and earlier) can't even parse a look-behind, which killed the WHOLE
    // widget script before it ran. So the check is done by hand instead.)
    const LOGO = 'class="mq-logo-real">';
    return String(html).replace(/<img (?![^>]*\bloading=)/g, (m, off, str) => str.slice(Math.max(0, off - LOGO.length), off) === LOGO ? m : '<img loading="lazy" ');
  }

  // After the chooser's own photos have arrived (or a few seconds, whichever
  // is first), let the browser fetch the hidden steps' images in the background
  // so steps still open with their pictures ready.
  function mqFxWarmImages() {
    if (window._mqFxWarmTimer) return;
    const warm = () => {
      window._mqFxWarmTimer = null;
      document.querySelectorAll('#midasquote-widget .mq-tab-content img[loading="lazy"]').forEach(i => { i.loading = 'eager'; });
    };
    const started = Date.now();
    const tick = () => {
      const vis = [...document.querySelectorAll('#mq-fx-chooser .mq-fx-card-photo img')];
      const done = vis.every(i => i.complete) || Date.now() - started > 5000;
      if (done) { window._mqFxWarmTimer = setTimeout(warm, 400); return; }
      window._mqFxWarmTimer = setTimeout(tick, 150);
    };
    window._mqFxWarmTimer = setTimeout(tick, 150);
  }

  window.mqFxInit = function() {
    const container = document.getElementById('midasquote-widget');
    if (!container || !window._mqFxOn) return;
    if (window._mqFxFull) window.mqFxExitFull(); // a rebuild (start new estimate) always lands back inline
    container.classList.add('mq-fx');
    mqFxInjectStyles();
    mqFxSplitDoors();
    container.querySelectorAll('.mq-tab-content').forEach(tab => {
      const prefix = mqFxPrefixOfTabId(tab.id.replace('mq-tab-', ''));
      const legend = tab.firstElementChild;
      if (legend && !legend.classList.contains('mq-fx-legend') && legend.tagName === 'DIV' && !legend.className) legend.classList.add('mq-fx-legend');
      if (!tab.querySelector(':scope > .mq-fx-resbar')) {
        const bar = document.createElement('div');
        bar.className = 'mq-fx-resbar';
        bar.innerHTML = `<button type="button" class="mq-fx-resbtn" onclick="mqFxEditAnswers('${prefix}')">← Edit my answers</button>`
          + `<button type="button" class="mq-fx-resbtn mq-fx-resbtn-addq" onclick="mqAddqOpen()">➕ Add another quote</button>`;
        tab.insertBefore(bar, tab.firstChild);
      }
    });
    if (!document.getElementById('mq-fx-chooser')) {
      const ch = document.createElement('div');
      ch.id = 'mq-fx-chooser';
      // Shops can hide quote types, so this may be 3, 2 or just 1 card. With
      // one, there's nothing to "pick" — it becomes a single start card.
      const shown = mqFxAllTabs().filter(t => mqFxVisibleTabIds().includes(t.id));
      const one = shown.length === 1;
      // 4 or more cards (the shop's own quote types): a sliding row with
      // arrows on wider screens, a compact list on phones.
      const many = shown.length >= 4;
      // Photos: reuse the project-type cover images the shop already has.
      // Cabinets -> their Kitchen cover; Countertops -> their kitchen-counters
      // cover; Both -> the two side by side. A Demo shop gets the standard
      // library photos (same rule as the cover image inside the quote). If a
      // photo is missing/fails to load, the brand-tint icon underneath shows.
      const rooms = (window._mqRoomTypes || []).filter(r => r && r.active !== false);
      const CT_BASE = 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/countertop-';
      const cleanUrl = u => String(u || '').trim().replace(/["'<>\s]/g, c => encodeURIComponent(c));
      const cabRoom = rooms.find(r => !r.forCountertops && !r.forQt && r.id === 'kitchen') || rooms.find(r => !r.forCountertops && !r.forQt && /kitchen/i.test(r.name || '')) || rooms.find(r => !r.forCountertops && !r.forQt);
      const ctRoom = rooms.find(r => r.forCountertops && r.id === 'ct_kitchen') || rooms.find(r => r.forCountertops);
      const cabPhoto = cleanUrl((cabRoom && !window._mqIsDemoPlan && (cabRoom.coverImage || '').trim()) || 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/kitchen.jpg');
      const ctDefaultKey = ctRoom ? String(ctRoom.id || '').replace(/^ct_/, '') : 'kitchen';
      const ctPhoto = cleanUrl((ctRoom && !window._mqIsDemoPlan && (ctRoom.coverImage || '').trim()) || CT_BASE + (['kitchen', 'bathroom', 'laundry', 'garage', 'commercial', 'other'].includes(ctDefaultKey) ? ctDefaultKey : 'kitchen') + '.jpg');
      const photosFor = id => {
        if (mqIsQt(id)) {
          // Nov 29: the shop can pick the card picture (Project types → ① Card & icon):
          // their own picture, just the icon, or (default) the first project type's photo.
          const cd = ((mqQtOfPrefix(id) || {}).card) || {};
          if (cd.mode === 'icon') return [];
          if (cd.mode === 'image') return cd.url && !window._mqIsDemoPlan ? [cleanUrl(cd.url)] : [];
          const first = typesFor(id)[0]; const u = first ? ptPhoto(first) : ''; return u ? [u] : [];
        }
        // Built-in cards follow Project types → 🖼️ Card picture too.
        const bcd = mqFxBuiltinCard(id);
        if (bcd.mode === 'icon') return [];
        if (bcd.mode === 'image') return bcd.url && !window._mqIsDemoPlan ? [cleanUrl(bcd.url)] : [];
        return id === 'cabinets' ? [cabPhoto] : id === 'countertops' ? [ctPhoto] : [cabPhoto, ctPhoto];
      };
      // Project-type thumbnails (collapsible list under each card). The same
      // cover photos the quote itself shows on its first step; a Demo shop
      // gets the standard library photos. Cabinets and Cabinets + countertops
      // list the cabinet project types; Countertops lists the counter ones.
      const PT_BASE = 'https://raw.githubusercontent.com/aceswin/midasquote-widget/main/cover-images/';
      const PT_ALT = 'https://aceswin.github.io/midasquote-widget/cover-images/';
      const PT_KEYS = ['kitchen', 'bathroom', 'laundry', 'garage', 'commercial', 'other', 'refacing', 'repainting', 'restaining'];
      const ptKey = r => {
        const id = String(r.id || '').toLowerCase().replace(/^ct_/, '');
        if (PT_KEYS.includes(id)) return id;
        const nm = String(r.name || '').toLowerCase();
        return PT_KEYS.find(k => nm.includes(k)) || null;
      };
      const ptPhoto = r => {
        const own = (window._mqIsDemoPlan ? String(r.packCover || '') : (String(r.coverImage || '').trim() || String(r.packCover || ''))).trim();
        if (own) return cleanUrl(own);
        const k = ptKey(r);
        if (!k) return '';
        if (r.forCountertops) return ['kitchen', 'bathroom', 'laundry', 'garage', 'commercial', 'other'].includes(k) ? CT_BASE + k + '.jpg' : '';
        return (['refacing', 'repainting', 'restaining'].includes(k) ? PT_ALT : PT_BASE) + k + '.jpg';
      };
      // The chooser lists exactly what that tab's own Project type dropdown
      // lists (the dropdown leaves out Pro-only types, for instance), so the
      // two can never disagree. Falls back to the same rule if the dropdown
      // isn't there.
      const typesFor = id => {
        const sel = document.getElementById('mq-' + mqFxPrefixOfTabId(id) + '-room');
        const have = sel ? new Set([...sel.options].map(o => o.value)) : null;
        if (mqIsQt(id)) { const q = mqQtOfPrefix(id); return rooms.filter(r => q && r.forQt === q.id && (have ? have.has(r.id) : !r.proOnly)); }
        return rooms.filter(r => !r.forQt && (id === 'countertops') === (r.forCountertops === true) && (have ? have.has(r.id) : !r.proOnly));
      };
      const escH = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const ptHTML = t => {
        const list = typesFor(t.id);
        if (list.length < 2) return '';
        return `<button type="button" class="mq-fx-ptog" aria-expanded="false" onclick="mqFxToggleTypes('${t.id}',this)"><span class="mq-fx-ptog-t">${list.length} project types</span><span class="mq-fx-ptog-c" aria-hidden="true"><svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8h11M9.5 4l4 4-4 4"/></svg></span><span class="mq-fx-ptick" aria-hidden="true" data-names="${escH(JSON.stringify(list.map(r => r.name)))}"></span></button>`
          + `<div class="mq-fx-ptypes" hidden><div class="mq-fx-pgrid">${list.map(r => { const u = ptPhoto(r); return `<button type="button" class="mq-fx-pt" onclick="mqFxStartType('${t.id}','${escH(r.id)}')"><span class="mq-fx-pt-img"><span class="mq-fx-pt-ico">${t.icon}</span>${u ? `<img src="${u}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</span><span class="mq-fx-pt-name">${escH(r.name)}</span></button>`; }).join('')}</div></div>`;
      };
      const imgs = id => photosFor(id).map(u => `<img src="${u}" alt="" fetchpriority="high" decoding="async" onerror="this.remove()">`).join('');
      const TR = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
      const trust = `<div class="mq-fx-trust"><span>${TR('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')}About 5 minutes</span><span>${TR('<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>')}No obligation</span><span>${TR('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>')}Instant estimate</span></div>`;
      // "Or jump straight to a project": every project type as a tappable pill, shown
      // right under the cards, so people can see at a glance that the three cards are
      // only starting points (e.g. a doors-only job lives under a project type, not a
      // card). A cabinet-side project type starts the full "Cabinets + countertops" quote
      // when the shop offers it (a lot of refacing/restaining/etc. customers want new
      // counters too), and falls back to Cabinets only when it doesn't; a countertop
      // project type starts the Countertops-only quote. (Reaching a project type by way of
      // the three cards or their "project types" lists is unchanged: that card's own flow.)
      const cabTab = shown.find(t => t.id === 'both') || shown.find(t => t.id === 'cabinets');
      const ctTab = shown.find(t => t.id === 'countertops');
      const pillItems = [].concat(
        cabTab ? typesFor(cabTab.id).map(r => ({ tab: cabTab.id, r })) : [],
        ctTab ? typesFor(ctTab.id).map(r => ({ tab: ctTab.id, r })) : [],
        ...shown.filter(t => t.qt).map(t => typesFor(t.id).map(r => ({ tab: t.id, r })))
      );
      const pillsHTML = pillItems.length >= 2
        ? `<div class="mq-fx-pills"><div class="mq-fx-pills-lbl">Or jump straight to a project</div><div class="mq-fx-pills-row">${pillItems.map(p => `<button type="button" class="mq-fx-pill" onclick="mqFxStartType('${p.tab}','${escH(p.r.id)}')">${escH(p.r.name)}</button>`).join('')}</div></div>`
        : '';
      ch.innerHTML = `<div class="mq-fx-ch-title">${one ? 'Ready for your estimate?' : 'What would you like a quote for?'}</div>
        <div class="mq-fx-ch-sub">${one ? 'Answer a few quick questions to get your estimate.' : 'Pick one to get started — you can add more after your first estimate.'}</div>
        ${trust}
        ${many ? '<div class="mq-fx-slider"><button type="button" class="mq-fx-slide-arrow" data-dir="-1" aria-label="Previous">‹</button>' : ''}<div class="mq-fx-cards mq-fx-cards-${shown.length}${many ? ' mq-fx-cards-many' : ''}">${shown.map(t => {
          const n = typesFor(t.id).length;
          const ptBar = ptHTML(t);
          return `<div class="mq-fx-cardwrap${ptBar ? '' : ' mq-fx-solo'}"><button type="button" class="mq-fx-card" data-tab="${t.id}" onclick="mqFxStart('${t.id}')">${(() => { const cd = t.qt ? ((mqQtOfPrefix(t.id) || {}).card || {}) : mqFxBuiltinCard(t.id); const col = /^#[0-9a-f]{6}$/i.test(cd.color || '') ? cd.color : ''; return `<span class="mq-fx-card-photo${cd.brand ? ' mq-fx-card-photo-brand' : ''}"${col ? ` style="--mq-ic:${col};--mq-ic-ink:${(1.05 / (mqBrandLum(col) + 0.05)) >= 3 ? '#ffffff' : '#111827'}"` : ''}>`; })()}<span class="mq-fx-card-icon">${t.icon}</span>${imgs(t.id)}</span><span class="mq-fx-card-body"><span class="mq-fx-card-text"><span class="mq-fx-card-title">${one ? t.startTitle : escH(t.title)}</span><span class="mq-fx-card-sub">${one ? 'Takes about 5 minutes' : escH(t.sub)}</span>${many && n > 1 ? `<span class="mq-fx-card-count">${n} project types</span>` : ''}</span><span class="mq-fx-card-arrow">›</span></span></button>${ptBar}</div>`;
        }).join('')}
        </div>${many ? '<button type="button" class="mq-fx-slide-arrow" data-dir="1" aria-label="Next">›</button></div>' : ''}${pillsHTML}`;
      if (many) {
        const track = ch.querySelector('.mq-fx-cards-many');
        const arrows = [...ch.querySelectorAll('.mq-fx-slide-arrow')];
        const upd = () => {
          const max = track.scrollWidth - track.clientWidth - 2;
          arrows.forEach(a => { a.disabled = a.dataset.dir === '-1' ? track.scrollLeft <= 2 : track.scrollLeft >= max; });
        };
        // Arrows move a whole "page": the card cut off at the edge comes all
        // the way into view (Jordan, Nov 2026 -- it used to stop half way).
        arrows.forEach(a => a.addEventListener('click', () => {
          const dir = Number(a.dataset.dir);
          const tr = track.getBoundingClientRect(), sl = track.scrollLeft, vw = track.clientWidth;
          const cards = [...track.querySelectorAll('.mq-fx-cardwrap')].map(c => { const r = c.getBoundingClientRect(); const st = r.left - tr.left + sl; return { st, en: st + r.width }; });
          if (!cards.length) return;
          const pad = 4;
          let target;
          if (dir > 0) {
            const cut = cards.find(c => c.en > sl + vw - pad + 1);
            target = cut ? cut.st - pad : sl + vw;
          } else {
            const firstFull = cards.findIndex(c => c.st >= sl + pad - 1);
            const prev = cards[(firstFull > 0 ? firstFull : cards.length) - 1];
            if (!prev || firstFull <= 0) target = 0;
            else { const need = prev.en + pad - vw; const st = cards.find(c => c.st - pad >= need); target = st ? Math.min(st.st - pad, prev.st - pad) : prev.st - pad; }
          }
          track.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
        }));
        track.addEventListener('scroll', upd, { passive: true });
        window.addEventListener('resize', upd);
        if (window.ResizeObserver) new ResizeObserver(upd).observe(track);
        setTimeout(upd, 80);
        // Same one-time "there's more" nudge as the How to measure pictures
        // (desktop slider only -- on phones the cards are a list, no overflow).
        // Waits for the first-visit tips popup to be closed, so it's seen.
        const waitTips = () => { if (document.getElementById('mq-tips-popup')) return setTimeout(waitTips, 400); mqBindCarouselNudge(track); };
        setTimeout(waitTips, 600);
      }
      // Cards are white with a gradient BORDER of the shop's own Brand colour
      // (brand -> a lighter shade of it); the icon tile is a soft tint of the
      // brand colour. A light brand (e.g. yellow) gets a darker icon so it
      // still reads on the tint.
      const shopRec = window._mqShopData || {};
      const bcRaw = /^#[0-9a-fA-F]{6}$/.test(shopRec['Brand colour'] || '') ? shopRec['Brand colour'] : '#1a1a1a';
      const mix = (hex, t, to) => '#' + [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16); return Math.round(c + (to - c) * t).toString(16).padStart(2, '0'); }).join('');
      const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const lum = 0.2126 * lin(parseInt(bcRaw.slice(1, 3), 16)) + 0.7152 * lin(parseInt(bcRaw.slice(3, 5), 16)) + 0.0722 * lin(parseInt(bcRaw.slice(5, 7), 16));
      ch.style.setProperty('--mq-card-a', bcRaw);
      ch.style.setProperty('--mq-card-b', mix(bcRaw, 0.45, 255));
      ch.style.setProperty('--mq-card-tint', bcRaw + '1a');
      ch.style.setProperty('--mq-card-sh', bcRaw + '99');
      ch.style.setProperty('--mq-card-sh2', bcRaw + '33');
      ch.style.setProperty('--mq-card-ink', lum > 0.42 ? mix(bcRaw, 0.5, 0) : bcRaw);
      // Cards are filled with the brand colour, so their text follows its lightness:
      // white on dark/medium colours, near-black on light ones (the switch point,
      // lum ~0.2, is where black and white give equal contrast).
      const darkText = lum > 0.2;
      ch.style.setProperty('--mq-card-deep', mix(bcRaw, 0.22, 0));
      ch.style.setProperty('--mq-card-fg', darkText ? '#111827' : '#ffffff');
      ch.style.setProperty('--mq-card-fg-soft', darkText ? 'rgba(17,24,39,.72)' : 'rgba(255,255,255,.80)');
      ch.style.setProperty('--mq-card-chip', darkText ? 'rgba(17,24,39,.12)' : 'rgba(255,255,255,.18)');
      ch.style.setProperty('--mq-card-line', darkText ? 'rgba(17,24,39,.18)' : 'rgba(255,255,255,.22)');
      // Give every card's coloured header the same height as the tallest one in its
      // row (a long title like "Cabinets + countertops" wraps to two lines and would
      // otherwise make its header taller than its neighbours').
      const eqHeads = () => {
        const bodies = [...ch.querySelectorAll('.mq-fx-card-body')];
        bodies.forEach(b => { b.style.minHeight = ''; });
        if (!ch.clientWidth) return; // hidden: measure when it's shown
        const rows = new Map();
        bodies.forEach(b => { const w = b.closest('.mq-fx-cardwrap'); const k = w ? Math.round(w.offsetTop) : 0; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(b); });
        rows.forEach(list => {
          if (list.length < 2) return;
          const h = Math.max(...list.map(b => b.getBoundingClientRect().height));
          list.forEach(b => { b.style.minHeight = h + 'px'; });
        });
      };
      let eqW = -1;
      if (window.ResizeObserver) new ResizeObserver(() => { const w = ch.clientWidth; if (w === eqW) return; eqW = w; eqHeads(); }).observe(ch);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { eqW = -1; eqHeads(); });
      setTimeout(eqHeads, 400);
      const tabBar = container.querySelector('.mq-tab-bar');
      if (tabBar) tabBar.insertAdjacentElement('afterend', ch); else container.appendChild(ch);
      if (window.mqFxStartTickers) window.mqFxStartTickers(ch);
    }
    mqFxWarmImages();
    // Top bar (Exit button; shop name on phones) and desktop side stepper —
    // only visible in full-screen mode (CSS).
    if (!document.getElementById('mq-fx-top')) {
      const hdr = container.querySelector('.mq-header');
      const nameEl = hdr && hdr.querySelector('.mq-shop-name');
      const top = document.createElement('div');
      top.id = 'mq-fx-top';
      top.innerHTML = `<div class="mq-fx-top-brand"><span class="mq-fx-top-name">${nameEl ? nameEl.textContent : ''}</span><span class="mq-fx-top-pw">⚡ Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></span></div><button type="button" class="mq-fx-exit" onclick="mqFxToChooser()" aria-label="Exit">✕ <span>Exit</span></button><div class="mq-fx-live"><div class="mq-fx-live-main"><span class="mq-fx-live-lbl">Your estimate</span><span class="mq-fx-live-val">—</span><button type="button" class="mq-fx-live-tog" onclick="mqFxToggleLive(this)" aria-label="Show each project total">▾</button></div><div class="mq-fx-live-list"></div></div>`;
      container.insertBefore(top, container.firstChild);
    }
    if (!document.getElementById('mq-fx-side')) {
      const hdr = container.querySelector('.mq-header');
      const brand = hdr ? hdr.cloneNode(true) : document.createElement('div');
      brand.querySelectorAll('a').forEach(a => a.remove());
      brand.className = 'mq-fx-side-brand';
      brand.removeAttribute('style');
      const showroom = hdr && hdr.querySelector('a[href]');
      const side = document.createElement('aside');
      side.id = 'mq-fx-side';
      // Sidebar colours come from the shop's own "box" colours (Shop Info →
      // box background + box text), the same pair the quote boxes use, so it
      // always matches. If that pair is too low-contrast to read, fall back to
      // a safe light/dark text colour chosen from the background. The active
      // step uses the shop's focal colour.
      (function() {
        const norm = h => { h = String(h || '').trim(); if (/^#[0-9a-f]{3}$/i.test(h)) h = '#' + h.slice(1).split('').map(c => c + c).join(''); return /^#[0-9a-f]{6}$/i.test(h) ? h.toLowerCase() : null; };
        const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
        const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
        const lum = h => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
        const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
        const bg = norm(window._mqBoxBg) || '#d6e7fb';
        let ink = norm(window._mqBoxText) || '#1e40af';
        if (ratio(bg, ink) < 4.5) ink = lum(bg) > 0.4 ? '#111827' : '#ffffff';
        const focal = norm(window._mqFocalColor) || '#2563eb';
        const light = lum(bg) > 0.4;
        const st = side.style;
        st.setProperty('--fxs-bg', bg);
        st.setProperty('--fxs-ink', ink);
        st.setProperty('--fxs-soft', rgba(ink, 0.85));
        st.setProperty('--fxs-mute', rgba(ink, 0.68));
        st.setProperty('--fxs-line', rgba(ink, 0.16));
        st.setProperty('--fxs-line2', rgba(ink, 0.32));
        st.setProperty('--fxs-dot', rgba(ink, 0.3));
        st.setProperty('--fxs-card', rgba(ink, 0.07));
        st.setProperty('--fxs-green', light ? '#166534' : '#86efac');
        st.setProperty('--fxs-focal', focal);
        st.setProperty('--fxs-focal-ink', ratio(focal, '#ffffff') >= 3 ? '#ffffff' : '#111827');
      })();
      side.appendChild(brand);
      side.insertAdjacentHTML('beforeend', `<div id="mq-fx-side-type"></div><div class="mq-fx-live"><div class="mq-fx-live-main"><span class="mq-fx-live-lbl">Your estimate</span><span class="mq-fx-live-val">—</span><button type="button" class="mq-fx-live-tog" onclick="mqFxToggleLive(this)" aria-label="Show each project total">▾</button></div><div class="mq-fx-live-list"></div></div><ol id="mq-fx-steps"></ol><div class="mq-fx-side-foot">${showroom ? `<a class="mq-fx-side-link" href="${showroom.getAttribute('href')}" target="_blank" rel="noopener">🖼️ See our showroom</a>` : ''}<div class="mq-fx-side-pw">⚡ Powered by <a href="https://www.midasquote.com" target="_blank" rel="noopener">MidasQuote</a></div><button type="button" class="mq-fx-side-exit" onclick="mqFxToChooser()">✕ Exit quote</button></div>`);
      container.insertBefore(side, container.firstChild);
    }
    mqFxInstallSwipe(container);
    if (!window._mqFxResizeBound) {
      window._mqFxResizeBound = true;
      let rt;
      window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (window._mqFxOn) mqFxSyncSticky(); }, 120); });
    }
    if (!window._mqFxEscBound) {
      window._mqFxEscBound = true;
      document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !window._mqFxFull) return;
        if (document.querySelector('.mq-lightbox.show, .mq-overlay.show')) return; // let those close first
        window.mqFxToChooser();
      });
    }
    container.classList.add('mq-fx-chooser-on');
    // Re-run for whatever tab is active so the head/off-classes exist on the
    // very first paint (wireWidget's own step setup ran before this).
    window.mqFxApply(window._mqActiveTabPrefix || 'b');
  };

  // Start as soon as the page has the <div id="midasquote-widget"> to fill. If this script
  // happens to run before that div exists (script placed in the page <head>, or loaded
  // early by a site builder), wait for the page to finish parsing instead of giving up.
  const mqStart = () => { init(); mqInitMobileFontFix(); mqInitBottomBounceAutoOpen(); };
  if (document.getElementById('midasquote-widget') || document.readyState !== 'loading') mqStart();
  else document.addEventListener('DOMContentLoaded', mqStart, { once: true });


})();