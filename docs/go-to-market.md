# Hygiene Checker — Go-To-Market

Owner: Head of Marketing (works with growth-seo). Status: **planning only — product is not live.**
Source of truth: `README.md` + the Director's non-negotiables. This doc proposes; it commits nothing outward.

Honesty note: nothing here invents traction, users, reviews, or partnerships. The only data the product shows — and the only data we market on — is the **real, official Food Standards Agency (FSA) Ratings API**, attributed, with postcodes.io for geocoding.

---

## 1. Positioning

**One-liner:** The fast, friendly way to check official UK food-hygiene ratings near you — by postcode.

**What it is:** Enter a UK postcode, see nearby establishments and their official FSA hygiene ratings, sorted by distance, with a link to each official FSA record.

**Why it's different from the FSA's own site:** The FSA holds the authoritative data, but its experience is name/area search aimed at lookups you already know. Hygiene Checker serves the *in-the-moment, location-first* question — "what's around me / near this postcode, and is it clean?" — in a fast, mobile-first, scannable view.

**What we will NOT claim:** that we are the FSA, that we are endorsed/"verified by" the FSA, that a rating is a live guarantee of current conditions (it is the FSA's snapshot at the last inspection), or any usage/popularity number we cannot honestly evidence.

---

## 2. ICP (who it's for)

Two consumer moments, one product:

1. **"Where should I eat / order from?"** — someone choosing between nearby takeaways or restaurants and wanting to avoid low-rated ones. High-intent, mobile, often pre-order.
2. **"What's *this* venue's rating?"** — someone with a specific restaurant/takeaway in mind who wants to check it before deciding.

Shared traits: UK-based, on a phone, deciding *now*, wants a trustworthy answer in seconds, not a research project. Not B2B, not food-business owners (they go to the FSA directly to manage their own listing).

The intents these moments produce: *"food hygiene ratings near me / in [area/postcode]"*, *"[takeaway/chain] hygiene rating [town]"*, *"is [restaurant] clean / safe to eat"*.

---

## 3. Why this is a local-SEO play — and the blocker

The ICP expresses itself almost entirely as **named, high-intent local search**. People type a place or an area into a search engine. So the natural growth engine is **programmatic local landing pages** (pSEO): one indexable page per area/postcode-district (and ideally per high-traffic venue) that renders the real FSA results for that location, with a unique, accurate title/meta and structured data. That is growth-seo's lever.

### ⚠️ BLOCKER — pSEO cannot work as the product is built today

**Hygiene Checker is a client-rendered Vite/React SPA.** `index.html` ships a single empty `<div id="root">` and the content is rendered in the browser by JavaScript. `vite.config.ts` has no SSG/pre-render/SSR plugin. There are no per-area HTML routes for a crawler to fetch.

**Consequence:** area/postcode/venue landing pages are **not reliably crawlable or indexable**. The entire pSEO strategy — the main organic growth engine for this ICP — is **blocked until a rendering decision is made**. Marketing must NOT promise organic-search traction that depends on these pages until then.

**This is an owner/engineering decision (Director → Mike, with engineer), and it is a prerequisite, not a nice-to-have.** Options to evaluate (engineer to scope; not decided here):
- **Static Site Generation (SSG) / pre-render** of a fixed set of area/postcode pages at build time (e.g. a Vite-compatible pre-render/SSG approach), or
- **SSR / a meta-framework migration** (heavier; larger change), or
- **A pre-render/static-snapshot service** for crawlers.

Each has cost, complexity, and FSA-API-volume implications (don't generate thousands of pages that hammer the API, and only build a page where there is real data and a real query — no thin doorways). **No spend, no migration, and no page-grid build should start before Mike picks a direction.** Decision needed: *which rendering approach, and what initial set of pages?*

Until then, the GTM that does NOT depend on crawlable pages (below) can be planned, and the single-page app itself can still be shared directly.

---

## 4. Channels (2–3 organic / owned, ≤£50/mo)

All low/zero cost, all honest. Propose-only; any account creation or public posting is owner-gated.

1. **Organic local search via pSEO landing pages — PRIMARY, but BLOCKED on the SSG decision (§3).** This is the highest-leverage channel for the ICP and the reason the SSG decision is urgent. growth-seo owns execution once unblocked; until then it is queued, not active.

2. **Community / word-of-mouth seeding (no spend).** Honest, non-spammy sharing where "is this place clean?" already comes up — local community forums/subreddits, "what's good to eat near here" threads, and direct shares of a useful postcode result. Value-first (answer the question, link the tool), never astroturfed, never fake accounts. Works even while pSEO is blocked because it shares the live app directly. *(Public posting is owner-gated.)*

3. **Answer-engine / structured-data visibility (GEO).** Accurate `FoodEstablishment` / `LocalBusiness` + `FAQPage` + `BreadcrumbList` JSON-LD that restates only the real on-page FSA facts, so answer engines can cite us correctly. **Note: this also depends on pages being crawlable, so it is gated behind the same SSG decision.** growth-seo owns the markup.

> Honest channel reality: with the SPA as-is, channels (1) and (3) are largely blocked and (2) is the one that works today. That's why the SSG decision is the unlock for the whole plan.

---

## 5. Launch checklist

### A. No-gate (can be planned/prepared now, no owner sign-off, no spend)
- [ ] Finalise positioning + one-liner + headline/value-prop copy (honest, no overclaim).
- [ ] Confirm on-page trust signals are present and legible: FSA + postcodes.io attribution, FSA `extractDate` (freshness), official-record links, "snapshot not a live guarantee" caveat. *(with designer/data-qa)*
- [ ] Confirm honest empty/awaiting/exempt states render correctly (no fabricated fallback). *(with data-qa)*
- [ ] Draft the area/postcode page template + target-intent list, ready to build *if* SSG is approved. *(with growth-seo)*
- [ ] Write the SSG/pre-render decision brief for Mike (options, cost, page count, API-volume impact). *(with engineer)*
- [ ] Draft (do not send/post) community-seeding messages and the "share a result" copy.
- [ ] Define the success metric + how we'll measure it honestly (§7).

### B. Owner-gated (Director → Mike — do NOT do alone)
- [ ] **The SSG/pre-render decision itself** — prerequisite for the pSEO engine.
- [ ] Buy/point the domain.
- [ ] Go live / publish the site.
- [ ] Any paid plan, ads, affiliate, or paid tooling (even ≤£50/mo spend).
- [ ] Register elevated FSA API access or agree to new FSA API terms (if higher volume needs it).
- [ ] Create any social/listing/community accounts and make any public post or outreach send.
- [ ] Set up analytics that sets cookies / processes personal data (privacy/consent implications).

---

## 6. First 30 days (assuming launch is approved)

- **Days 1–7 — Foundation.** Lock positioning/copy; verify trust signals + honest states; stand up privacy-respecting, honest measurement; finalise the SSG decision brief for Mike. *No outward action yet.*
- **Days 8–15 — Unblock or route around.** If Mike approves SSG: growth-seo builds the first small, real, high-intent set of area pages (only where real FSA data + real query exist). If not yet: focus on direct-share/community seeding of the live app and revisit the decision.
- **Days 16–30 — Seed & learn.** Honest community seeding (gated approval) in a handful of relevant places; measure which intents/areas convert to a completed lookup; tighten copy and the page set based on real behaviour. No fabricated traction, no growth hacks.

---

## 7. Key metric

**Completed, useful lookups** — a search that returns real FSA results the user actually engages with (the moment the product delivers its promise). It's honest, it's tied to value (not vanity reach), and it's the cleanest read on whether the positioning + channel + page actually serve the ICP's moment. Secondary: indexed area pages and their impressions/clicks *(only meaningful once the SSG blocker is cleared)*.

---

## 8. What needs Mike (summary)
1. **The SSG / pre-render decision** — unblocks the entire organic-search engine. Highest priority.
2. Domain purchase + go-live/publish.
3. Any spend (ads/tooling/affiliate) and any elevated FSA API access / new terms.
4. Account creation + the first public posts / outreach.
