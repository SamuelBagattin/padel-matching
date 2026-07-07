# Project: padel-matching

## Purpose
Lightweight web app for a small friend group to declare availability against candidate padel slots and see when enough people are free to book. Opens, recognizes the user by name, lets them mark each slot yes / maybe / no, and highlights slots that hit the player threshold.

## Users
Samuel + 3 padel-playing friends (group of 4). Casual, mobile-first; opening the app and marking availability should take under 15 seconds.

## Scope — in
- Single shared "room" — one slot grid, everyone sees everything in real time.
- Per-device identity = first name in `localStorage`; no signup, no email, no password.
- Add / edit / remove candidate slots from inside the app (any user).
- Slots seeded from the booking app (thepadel.mymobileapp.fr) via Playwright scrape + API POSTs.
- Threshold setting (default 4) — slots reaching it visually highlighted as "À RÉSERVER".
- Stateless share links — share a single slot to WhatsApp; recipient sees a card preview rendered server-side from URL params alone (no DB lookup).

## Scope — out (non-goals)
- Authentication beyond a first-name stored in `localStorage`.
- Notifications, reminders, email, push, or any backend job logic.
- Actually booking the court — the app stops at "we know when to book."

## Status
- **Phase:** Live — migrated to project-memory on 2026-05-18.
- **Project started:** 2026-05-18 (single-session greenfield build).
- **Last significant activity:** 2026-07-07 — reseeded the live poll with 70 slots (Fri 17 → Mon 20 Jul 2026, every available slot) from booking-app screenshots.
- **Next milestone:** _TODO_

## References
- README.md — public-facing description
- docs/ARCHITECTURE.md — technical details
- docs/JOURNAL.md — history
