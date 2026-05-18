# Journal

Append-only log. Newest entries on top. Cap ~80 entries; archive older ones to `docs/journal-archive/YYYY-QN.md`.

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
