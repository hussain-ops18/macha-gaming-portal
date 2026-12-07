# Product Requirements Document

> **Status:** Current-state observations plus product direction confirmed by the owner on 2026-12-04. Target features below are approved for planning, not yet implemented. Open choices remain explicitly marked.

## 1. Product summary

Macha Gaming Portal is a browser-based, real-time multiplayer party-game portal with Tamil and regional-culture themes. Players sign in, choose a game, create or join a room using a code, and play with friends.

## 2. Product intent

- Make it easy for a group of friends to start a shared game with a room code.
- Offer several different social game formats in one portal.
- Use familiar Tamil-language, cinema, food, and pop-culture content.
- Support live turns, timers, scores, round results, and rematches.

These are inferred from the implemented pages and game flows; the owner should confirm the intended audience, positioning, and priorities.

## 3. Users and primary journey

### User types

- **Player:** creates or joins a room and participates in a game.
- **Room host:** creates a room and is presented with start/rematch controls.
- **Hidden-role player:** receives a private target or role in deduction games.

### Main journey

1. A player signs up or logs in.
2. The player reaches the portal hub and selects one of four games.
3. The player enters a room code to create a room or join a friend's room.
4. The host starts the match; players interact through the game's live interface.
5. The game announces its outcome and, where implemented, allows the host to start again.

## 4. Current product scope

| Area | Present in the repository |
|---|---|
| Entry | Login and signup forms; passwords are hashed with bcrypt on the server. |
| Hub | Four game launch paths, profile/win display, room-code create/join controls, UID lookup, settings, and logout. |
| Social/profile | Profile data and wins are displayed; friend/recent-player presentation includes locally simulated data. |
| Multiplayer | Express serves the site and Socket.IO carries room and game events. |
| Games | Drawing-based spy deduction, clue buzzer, hidden-target investigation, and AI-validated word chain. |
| Persistence | Accounts/win totals are written to a local JSON file. Game rooms are held in server memory. |

This table describes code presence, not successful deployment or end-to-end testing.

## 5. Game concepts

1. **Vaanga Kandu Pidikkalaam:** players draw a shared target or a decoy; detectives see submitted drawings during voting and try to identify the spy.
2. **Takkunu Paaru Ushara Iru:** players use clues to identify an answer; the first buzzer winner submits an answer and the room tracks points across rounds.
3. **Naan Yaarunu Kandu Pudi:** investigators ask questions and submit guesses to discover a secret target; the target can mark questions as matched or rejected.
4. **Antakshari Word Chain:** players take turns submitting words in a randomly selected category, linking each word to the next by its final letter. The server calls Groq to validate category membership.

See [games-logics.md](./games-logics.md) and [games-rules-baseline.md](./games-rules-baseline.md) for implementation-derived details.

## 6. Requirements visible in the implementation

- A player can register and log in using a username and password.
- A player can choose a game and create or join a room using a room code.
- Room/game updates are delivered live to connected players.
- Game interfaces expose host controls and show gameplay status appropriate to each game.
- Game outcomes and win totals are shown in the UI for the implemented flows.
- The UI uses responsive viewport layouts and includes touch input in the drawing game.

## 7. Not established / open product questions

- Intended minimum and maximum player counts for each game.
- Whether accounts should be portable across devices or remain local to one server instance.
- Whether mock friend/recent-player entries should become real social features.
- Whether each game should support Tamil script, English, and Thanglish equally, and how answers should be normalized.
- Whether hosts should be able to configure categories, round counts, timers, or game options.
- Which games are MVP priorities and what completion criteria define release readiness.
- Accessibility, moderation, privacy, and retention expectations.
- Intended hosting, availability, and supported browsers/devices.

## 8. Current stage

The repository contains a substantial prototype: an entry flow, a game hub, and four implemented multiplayer game pages with server-side event logic. The repository does not yet include automated product-level tests or a non-placeholder test command. No deployment or live-play verification was performed for this document.

## 9. Approved target direction

The owner has confirmed the following product direction:

- Build a dependable multiplayer product from the current four-game prototype.
- Provide two distinct experiences: private play with friends using room/invite codes, and public pool matchmaking.
- Use PostgreSQL as the planned persistent database.
- Use verified email/password accounts with an account recovery flow.
- Support an optional Indian postal PIN for local matching and area leaderboards. Keep the PIN private, use it only with opt-in, and keep it separate from room codes. The selected initial matching scope is players with the same PIN.
- Use a virtual, non-transferable coin economy for public-pool entry fees and fixed match rewards. No real-money purchases, transfers, or cash-out. Cosmetics may be considered later.
- Track both consecutive-win streaks per game and consecutive-day play streaks.
- Show both skill rating and wins on leaderboards.
- Redesign the user experience with a mobile-first premium light theme, an optional persistent dark theme, and distinct game-specific presentation.
- Recommend a managed hosting setup and region after latency, budget, and service requirements are known.

These are approved product decisions, not descriptions of the current application.

## 10. Product completion approach

1. Secure exposed credentials and agree on unresolved economy, ranking, privacy, and matchmaking details.
2. Implement the PostgreSQL-backed account, profile, and session foundation.
3. Make room and game transitions server-authoritative and test the four existing games.
4. Add private friend rooms and public queues as separate modes.
5. Add the ledger-based coin economy, streaks, and both rating and win leaderboards.
6. Apply a consistent responsive UI redesign.
7. Validate with automated tests, multiple clients, recovery/disconnect scenarios, and a staged deployment.

The detailed phase plan and completion gates are in [roadmap.md](./roadmap.md).

## 11. Remaining product decisions

- Coin earning amounts, entry costs, reward amounts, free starting balance, and whether a disconnected player forfeits an entry.
- Skill-rating algorithm, rating resets, seasons, tie handling, and whether rating is per game or shared.
- Daily streak definition, timezone, grace/reset policy, and whether a completed match or any play counts.
- Whether area leaderboards show a coarse locality label, an anonymized PIN cohort, or another label; never expose a player's exact PIN.
- Public queue size, wait timeout, game eligibility, and what happens when the same-PIN pool is too small.
- Exact player limits and supported minimum group size per game.
- Email delivery provider, hosting vendor/region, budget, and launch capacity.
- The order in which the four games and public-pool mode are released.

## 12. Quality expectations

“Bug-free” cannot be guaranteed. Release readiness should instead be measured with agreed automated test coverage, successful multi-client scenarios, no lost/duplicated coin ledger entries, recoverable account flows, responsive/accessibility checks, observed latency under a stated load, operational monitoring, backup restoration, and rollback capability.
