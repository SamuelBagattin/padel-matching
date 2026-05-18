# 🎾 padel-matching

> Lightweight web app for a small friend group to declare availability against candidate padel slots and instantly see when enough people are free to book.

**Live:** https://padel.samuelbagattin.com

---

## The problem

A group of friends wants to play padel together but struggles to find common availability. The court booking app shows available time slots, but cross-referencing everyone's schedule manually in a group chat is painful. Doodle works but feels heavy for recurring casual use.

## The solution

A minimal mobile-first web app where:

- You arrive, type your first name once → remembered forever on that device.
- You see the candidate slots (scraped from the booking app).
- You toggle each slot **✓ Oui / ? Peut-être / ✕ Non**.
- Everyone sees everyone's answers in real time.
- Slots reaching the player threshold (default 4) light up **À RÉSERVER**.

Whole loop targets under 15 seconds from app open to availability marked.

## Stack

- **Single Cloudflare Worker** routing REST + WebSocket upgrades.
- **One Durable Object** (`PadelRoom`) holding all state in built-in SQLite, broadcasting changes over the **WebSocket Hibernation API**.
- **Static HTML/CSS/JS** (vanilla, no framework) served via the Workers Assets binding.
- **Custom domain** via Cloudflare-managed DNS + cert (`routes[0].custom_domain: true`).

### Why a Durable Object instead of D1?

D1 has no pub/sub — real-time fan-out without a DO would force polling or a separate realtime service. The DO holds the same SQLite engine, gives WebSocket broadcast for free, single-writer atomicity for threshold checks, and hibernates to zero idle cost.

## Getting started

Requires Node 20+ and a Cloudflare account.

```bash
npm install
npm run types     # generate worker-configuration.d.ts
npm run dev       # local dev at http://localhost:8787
```

Deploy:

```bash
npm run deploy
```

The domain comes from `wrangler.jsonc`. Change `routes[0].pattern` to point at a domain on your own Cloudflare zone before deploying — Wrangler auto-provisions DNS + TLS.

## Seeding slots from a booking app

The slot grid is meant to mirror real availability at your padel club. Two ways to populate it:

1. **From the UI:** tap the `+` FAB, fill date / duration / location, save.
2. **From a screenshot or scrape:** any client can `POST /api/slots` with `{ starts_at, duration_minutes, location, notes }`. The included Playwright workflow scrapes [thepadel.mymobileapp.fr](https://thepadel.mymobileapp.fr) — see `docs/JOURNAL.md` for the recipe.

## API surface

```
GET    /api/state            → { slots, availability, threshold }
POST   /api/slots            → create slot
PATCH  /api/slots/:id        → update slot
DELETE /api/slots/:id        → delete slot
POST   /api/availability     → set/clear my status for a slot
POST   /api/rename           → rename a player across all availability
POST   /api/settings         → set threshold
GET    /ws                   → WebSocket; receives { type: 'state', payload: snapshot } on every mutation
GET    /s/<b36>              → server-rendered share page for a single slot (OG-tagged for WhatsApp)
GET    /og/<b36>              → dynamic 1200×630 PNG preview for the share card (workers-og)
```

### Share links

Each slot card has a share button. Tapping it calls `navigator.share()` with a minimal URL like `https://padel.samuelbagattin.com/s/tf8y40`. The path token is base36 of the slot's unix-seconds timestamp; optional `?d=120` and `?l=Other+club` override the 90-min / "The Padel Bègles" defaults. Nothing is stored server-side — the share page renders entirely from URL params, so the link works forever (or until the date passes).

The companion `/og/<b36>` route generates a per-slot 1200×630 PNG (padel-green theme, day + time + location) using [`workers-og`](https://github.com/kvnang/workers-og). WhatsApp, Discord, iMessage, Twitter etc. all render the image preview.

## Out of scope

- Authentication beyond a first name in `localStorage`.
- Notifications, reminders, emails, push.
- Actually booking the court — the app stops at "we know when to book."

## Project layout

```
├── src/index.ts              Worker + PadelRoom Durable Object
├── public/index.html         Full UI (one file, vanilla JS + inline CSS)
├── wrangler.jsonc            Worker config, DO + assets binding, custom-domain route
├── CLAUDE.md                 Entry point for Claude Code sessions
└── docs/
    ├── PROJECT.md            What this is, current scope
    ├── ARCHITECTURE.md       Stack, structure, dated decisions, gotchas
    └── JOURNAL.md            Append-only log of meaningful work
```

Built end-to-end with [Claude Code](https://docs.claude.com/en/docs/claude-code).
