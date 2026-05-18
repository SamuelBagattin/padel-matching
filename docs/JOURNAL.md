# Journal

Append-only log. Newest entries on top. Cap ~80 entries; archive older ones to `docs/journal-archive/YYYY-QN.md`.

## 2026-05-18 — Dynamic OG images for share links
- **Did:** Added `GET /og/<b36>` route serving a 1200×630 PNG generated per-slot via `workers-og` (satori + resvg-wasm). Share HTML now references it via `og:image` + `twitter:card: summary_large_image` → WhatsApp shows a card with the image, GitHub-style. Cold render ~500 ms, ~120 KB PNG, cached `public, max-age=31536000, immutable`.
- **Why:** Text-only WhatsApp cards looked weak; user wanted a real visual preview like GitHub social cards.
- **Decisions:** See ARCHITECTURE.md — "Dynamic OG images via workers-og".
- **Open:** _none._
- **Lessons:** Satori needs explicit pixel widths on the root container — `width:100%` collapses to ~720px instead of filling the canvas. Always `width:1200px;height:630px` on the outer flex div.

## 2026-05-18 — Stateless slot share links
- **Did:** Added `GET /s/<b36>` route in `src/index.ts`. Path token = base36 of unix seconds; optional `?d=` (duration) and `?l=` (location) override the 90-min / "The Padel Bègles" defaults. Server returns HTML with `og:title/description/url` + Twitter Card meta so WhatsApp renders a card. Added share button to each slot card in `public/index.html` using `navigator.share()` with clipboard fallback + tiny "Lien copié" flash. Minimal share URL is ~40 chars (e.g. `https://padel.samuelbagattin.com/s/tf8y40`). Verified live.
- **Why:** User wanted to share a single session in WhatsApp without persisting anything server-side.
- **Decisions:** See ARCHITECTURE.md — "Stateless share links via base36 unix-seconds path".
- **Open:** No `og:image` yet — WhatsApp falls back to a text-only card. Could add a static padel-themed PNG later if richer preview wanted.
- **Lessons:** `wrangler dev` rewrites the incoming `Host` header to match the configured `routes` pattern; both `url.origin` and `request.headers.get("host")` return the prod hostname locally. Not actually a bug, but explains why "use Host header" doesn't change local behavior.

## 2026-05-18 — Published public GitHub repo
- **Did:** Wrote README.md, initialized git, committed, pushed to `https://github.com/SamuelBagattin/padel-matching` via `gh repo create --public --source=. --push`. Fixed ARCHITECTURE.md note that wrongly claimed `worker-configuration.d.ts` was committed (it's gitignored).
- **Why:** Make the project discoverable + give friends a code reference.
- **Open:** No LICENSE file yet — decide MIT vs unlicensed when time allows.

## 2026-05-18 — Migrated to project-memory system
- **Did:** Adopted lightweight project-memory (CLAUDE.md + docs/{PROJECT,ARCHITECTURE,JOURNAL}.md + project-memory skill).
- **Why:** Replace zero-memory state with a self-maintaining system before the codebase grows beyond what fits in a single session.
- **Decisions:** See ARCHITECTURE.md entry of the same date.
- **Open:** No git repo yet — backfill is best-effort from session memory rather than `git log`. Initialize git when ready.
- **Lessons:** _None yet._

---

## Backfill — historical (reconstructed from session)
_Project has no git history; the entry below is a best-effort reconstruction of today's greenfield session, not contemporaneous notes._

### 2026-05-18 — Project genesis (build → deploy → seed)
- **Did:**
  - Wrote `src/index.ts` (Worker + `PadelRoom` Durable Object with sqlite + WebSocket hibernation broadcast).
  - Wrote `public/index.html` (vanilla JS, mobile-first dark theme, French UI; onboarding, slot grid grouped by day, add/edit/settings/rename modals).
  - Configured `wrangler.jsonc` with DO binding, assets binding, sqlite migration `v1`, `padel.samuelbagattin.com` custom-domain route.
  - Verified locally with `wrangler dev` + Playwright at 390×844: onboarding, slot create, yes/no/maybe toggle, two-tab real-time fan-out, threshold badge, rename, delete — all green, zero console errors.
  - Deployed to Cloudflare. Custom domain provisioned automatically (zone already on the account).
  - Reverse-engineered booking app at `thepadel.mymobileapp.fr`: scraped `loadcalendrier_capsule.asp` via Playwright in the logged-in browser context, parsed `choosePop(...)` calls for slot datetimes.
  - Seeded 48 slots (Mon 18/05 → Sun 24/05, weekday ≥18h + all weekend hours), then deleted weekend (38 slots) on user request → 10 remaining.
  - Scraped + seeded next week (Mon 25/05 → Fri 29/05, weekday ≥18h) → 32 more slots, 42 total.
- **Why:** Build the minimal thing that delivers the core loop (open → recognized → mark slots → see overlap) for a 4-friend group.
- **Decisions:** DO over D1; identity = name in localStorage; custom domain via wrangler routes. See ARCHITECTURE.md.
