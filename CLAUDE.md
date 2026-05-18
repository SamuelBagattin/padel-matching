# padel-matching

Lightweight web app for a small friend group to declare availability against candidate padel slots and see when enough people are free to book.

## Memory — read at session start in this order
- @docs/PROJECT.md — what this project is, current scope
- @docs/ARCHITECTURE.md — stack, structure, dated decisions
- @docs/JOURNAL.md — recent history (read at least the last 5 entries)
- @README.md — public-facing description (reference, do not duplicate into PROJECT.md)

## Hard rules
- TypeScript strict; no loosening of `tsconfig.json`.
- Stack stays Cloudflare Worker + a single Durable Object (SQLite + WebSocket hibernation). Do not introduce D1, KV, or a separate realtime service.
- Samuel is the only developer. No onboarding docs, no obvious-code comments, no abstractions "for the next person."
- UI strings are in French.
- When converting slot times to unix ms, use Europe/Paris (`+02:00` in summer, `+01:00` in winter). Never trust browser local time.

## Workflow
- At the end of any non-trivial work unit, invoke the `project-memory` skill to update docs.
- When making an architectural decision, update `docs/ARCHITECTURE.md` inline before continuing — do not defer.
- Never edit `docs/JOURNAL.md` retroactively. Only append.
- Before `/clear` or `/compact`, run the `project-memory` skill first.

## Out of scope (non-goals)
- Authentication beyond a first-name stored in `localStorage`.
- Notifications, reminders, email, push, or any backend job logic.
- Actually booking the court — the app stops at "we know when to book."
