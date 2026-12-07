# Project Roadmap

> **Status:** Planning baseline approved by the product owner on 2026-12-04. No roadmap phase is implemented merely because it appears here. This plan distinguishes the current prototype from the target product.

## Implementation status (2026-12-05)

- **Phase 0:** Source credential exposure removed, environment configuration added, and unsafe Groq fallback changed to a retry-unavailable policy.
- **Phase 1 foundation:** PostgreSQL schema, migrations, secure session middleware, verification/recovery endpoints, and private PIN storage endpoints were added. Live Neon migration and provider delivery still require deployment credentials.
- **Phase 2 foundation:** Socket session identity, room-code limits, agreed game player limits, host checks for start actions, and payload limits were added. Full reconnect, duplicate-event, and multi-client test coverage remains.
- **Phase 3 foundation:** Public queue endpoints, same-PIN opt-in cohorts, public match formation, queue cancellation, timeout, and match assignment were added. Full queue load/integration testing remains.
- **Phase 4 foundation:** Starting 100 coins, 10 public entry, 20 winner reward, Elo K=32, per-game rating history, and daily streak tables/functions were added. Concurrent live ledger verification remains.
- **Phase 5 foundation:** Public queue, opt-in private PIN controls, and email signup fields are integrated with the existing account and matchmaking foundations. Live provider-backed behavior still depends on deployment configuration.
- **Phase 5 visual implementation (2026-12-05):** Applied the approved palette with light as the default and a persistent dark-theme toggle; expanded the game heroes and added distinct, standalone tutorials for each game, alongside the branded auth, hub, and recovery pages. No unimplemented progression stats are presented as live.
- **Phase 6:** Unit tests and live health/server verification exist; automated multi-client, load, backup, and deployment gates remain.

## Product destination

Turn the current four-game Macha Gaming Portal prototype into a reliable, account-based, real-time multiplayer product with:

- Verified email/password accounts and maintained profiles.
- PostgreSQL persistence.
- Private friend rooms and a separate public matchmaking pool.
- Optional, private postal-PIN-based local matching and area boards, initially matching the same PIN area.
- A non-cash, non-transferable virtual coin economy for public-pool entry fees and fixed rewards.
- Per-game consecutive-win streaks, consecutive-day play streaks, skill ratings, and win leaderboards.
- A responsive premium light-first UI with a user-controlled dark theme.
- Managed hosting recommended after player-region, latency, email, and budget needs are known.

## Current starting point

The repository currently has an Express/Socket.IO server, browser login/signup, a hub, four game pages, bcrypt password hashing, a JSON-backed profile store, in-memory game rooms, and Groq-assisted validation in the word-chain game.

The current source is not equivalent to the target: email verification/recovery, PostgreSQL, secure account sessions, public matchmaking, coins, ratings, streaks, and area leaderboards still need deployment and integration verification. No production deployment has been verified.

## Confirmed product decisions

| Topic | Decision |
|---|---|
| Database | PostgreSQL |
| Login | Verified email/password with account recovery |
| Private play | Keep friend rooms using room/invite codes |
| Public play | Separate matchmaking pool |
| Coins | Virtual only; no purchase, transfer, or cash-out |
| Coin use | Public-pool entry fees and fixed match rewards; cosmetics may come later |
| Streaks | Track per-game consecutive wins and consecutive-day play |
| Leaderboards | Show both skill rating and wins |
| Postal PIN | Optional, opt-in; same-PIN local matchmaking; exact PIN private and separate from room codes |
| Hosting | Recommend a managed provider/region after requirements and budget are clear |
| UI | Mobile-first premium light theme with optional persistent dark toggle |

## Phases

### Phase 0 — Secure and lock product rules

**Work**
- Revoke/rotate the apparent hard-coded Groq credential if it is real; replace it with deployment environment configuration.
- Inspect and preserve existing uncommitted changes before any code work.
- Define coin issuance/entry/reward rules, rating formula, streak reset/timezone rules, local leaderboard display, minimum pool size, game player limits, and AI failure behavior.
- Select hosting, email provider, migration tooling, and expected launch scale after cost/region requirements are known.

**Exit gate**
- No active secret remains hard-coded in tracked source.
- Product rules that affect balances, rankings, or location privacy are written down and approved.
- Hosting and service costs are understood before paid infrastructure is selected.

### Phase 1 — Persistent platform foundation

**Work**
- Establish PostgreSQL schema and migrations for accounts, profiles, match history, stats, and future coin/rating records.
- Implement verified email/password registration, secure sessions, logout, and account recovery.
- Move identity and profile reads/writes off the local JSON file; define a safe migration/back-up plan for existing accounts.
- Add optional PIN consent, edit/remove controls, and private storage/access rules.
- Add health checks, deployment configuration, database backups, and structured server logging.

**Exit gate**
- User/profile data survives application restarts and is protected by account-level access checks.
- Verification, recovery, logout, session expiry, and invalid/expired links are tested.
- The old JSON file is not the production source of truth, and migration/rollback is documented.

### Phase 2 — Reliable realtime and existing games

**Work**
- Establish authenticated socket identity and server-side authorization for membership, host actions, turns, scores, and results.
- Define room lifecycle, expiry, reconnect grace, duplicate event handling, host departure, and server restart behavior.
- Harden each existing game and align client countdowns with server-authoritative deadlines.
- Define a fair failure policy for Groq outages and validate input/payload limits.
- Add unit/integration coverage for game rules and room state transitions.

**Exit gate**
- For every game, verified scenarios cover create/join, host action, completed round/match, timeout, disconnect/reconnect, and rematch.
- A client cannot impersonate another account or independently award an outcome.
- Invalid, late, duplicate, or unauthorized actions leave the room in a valid state.

### Phase 3 — Friend rooms and public matchmaking

**Work**
- Preserve and polish private room-code play.
- Build public queues that are distinct from private rooms and filter by game and agreed eligibility/region.
- Implement join/cancel/leave, queue expiry, match formation, disconnect handling, and post-match return/rematch.
- Add optional same-PIN matching only for opted-in users; never broadcast the exact PIN.
- Start with one realtime application instance; introduce shared Socket.IO coordination only if load/availability requirements require multiple instances.

**Exit gate**
- Multiple simultaneous groups can match without being placed in one another's rooms.
- Queue cancellation, underfilled queues, timeout, reconnect, and match exit are covered by integration scenarios.
- Same-PIN matching works only for opted-in users and does not expose PINs in client payloads or logs.

### Phase 4 — Coins, ratings, streaks, and area boards

**Work**
- Implement an auditable, server-side coin ledger and transactional balance updates.
- Apply approved public-pool entry fees and fixed match rewards exactly once.
- Implement the approved coin earning sources and starting balance.
- Record per-game results and maintain both skill-rating and win leaderboards.
- Track consecutive wins per game and consecutive-day play streaks using an approved timezone/reset policy.
- Add area boards based on opt-in PIN cohorts with privacy protections and abuse controls.

**Exit gate**
- Concurrent actions cannot double-charge, double-award, or produce invalid balances.
- Disconnect, cancellation, and match-abort paths follow explicit refund/reward rules.
- Rating, win, and streak changes are reproducible from stored match outcomes.
- No purchase, transfer, or cash-out feature exists.

### Phase 5 — UI redesign

**Work**
- Create shared design tokens and components for typography, glass surfaces, controls, navigation, status, loading, errors, and empty states.
- Redesign entry/auth, hub, profiles, friends, private lobbies, public queue, in-game screens, and results.
- Apply mobile-first layouts, keyboard and touch support, readable contrast, and reduced-motion behavior.
- Keep gameplay state and error messaging synchronized with the realtime server.

**Exit gate**
- Core flows complete on supported mobile and desktop browsers without dead ends.
- Accessibility and responsive checks pass; offline, loading, and reconnect states are designed rather than blank.

### Phase 6 — Beta and launch readiness

**Work**
- Add production CI checks and automated unit, API, socket integration, and multi-client tests.
- Simulate concurrent matches and test database contention, timer races, reconnects, AI-provider failures, and server restarts.
- Set measurable latency, capacity, and availability targets based on the selected hosting region.
- Verify database backup restoration, monitoring/alerts, secret rotation, rollback, and incident response.
- Run a limited beta, prioritize observed issues, then expand access.

**Exit gate**
- Required automated scenarios pass; no unresolved critical data-loss, account-access, or economy-integrity defects.
- Agreed load/latency targets pass in the selected region.
- Restore and rollback procedures are exercised, not just documented.

## Cross-phase quality principles

- Keep live game state and outcomes authoritative on the server.
- Treat virtual coin updates as financial-style ledger operations, despite having no real-money feature.
- Minimize personal data; make postal PIN optional and private.
- Keep provider credentials out of source control and logs.
- Use measurable release criteria rather than promising a completely bug-free system.
- Preserve existing user changes and make focused, reviewable implementation steps.

## Decisions to settle before the affected phase

| Decision | Needed by |
|---|---|
| Coin starting balance, earning sources, entry costs, rewards, cancellations, and forfeits | Phase 0 / Phase 4 |
| Rating formula, whether ratings are per-game, season length, and tie-breakers | Phase 0 / Phase 4 |
| Daily streak timezone, eligible activity, and reset/grace behavior | Phase 0 / Phase 4 |
| Whether area boards display a coarse locality label and minimum cohort/anonymity threshold | Phase 0 / Phase 4 |
| Minimum players and limits per game; same-PIN queue fallback when too few players are online | Phase 0 / Phase 3 |
| Hosting provider/region, email delivery provider, budget, and initial load target | Phase 0 / Phase 1 |
| Groq outage/ambiguous validation behavior and whether AI remains required at launch | Phase 0 / Phase 2 |

## Suggested implementation order

Work in dependency order: secure/configure services → persistent identity → authenticated realtime → reliable existing games → public queues → economy/progression → complete UI migration → beta gates. Start design-system work in parallel with the platform foundation, but do not migrate every screen before the shared flows and components are agreed.
