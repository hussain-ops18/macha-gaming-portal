# Technical Requirements Document

> **Status:** Current-state technical snapshot plus owner-approved target direction (2026-12-04). Planned requirements are not implemented unless explicitly stated.

## 1. Current technology

| Layer | Current implementation |
|---|---|
| Runtime | Node.js, CommonJS |
| HTTP/application server | Express 5 |
| Static client | HTML, CSS, and browser JavaScript served from `public/` |
| Realtime transport | Socket.IO 4 |
| Account password hashing | bcryptjs |
| AI word validation | Groq SDK, Llama 3.1 8B Instant model |
| Account storage | `user-profiles-persistent-db.json` |
| Game room storage | In-memory JavaScript objects in `server.js` |
| Data assets | `words.json` and `public/games/takkunu-paaru/words-db.json` |

`mongoose` and `models/User.js` are present, but the current server's account flow reads and writes the JSON file; no MongoDB connection is configured in the inspected server code.

## 2. Runtime and entry points

- Start the current server directly with `node server.js`.
- The server listens on port `3000`.
- Express serves static files from `public/`.
- The Socket.IO client library is served by the Socket.IO server at `/socket.io/socket.io.js`.
- `package.json` has no start/build script and its `test` script is a placeholder that exits with an error.

## 3. HTTP interfaces

| Method and path | Purpose |
|---|---|
| `POST /api/signup` | Hash a password, create a profile in the JSON-backed account store, and return the username, UID, and starting wins. |
| `POST /api/login` | Look up the normalized username, compare the submitted password with its bcrypt hash, and return profile values on success. |
| Static paths under `/` | Serve portal, hub, and game HTML/assets from `public/`. |

The current browser flow stores username, UID, and win count in `localStorage`; authenticated HTTP sessions/cookies are not used in the inspected login flow.

## 4. Realtime interfaces

Socket.IO connection and game handlers are defined in `server.js`. Event groups are:

- Game 1: general room, drawing, role assignment, voting, and result events.
- Game 2: `tp_`-prefixed room, buzzer, answer, round, and leaderboard events.
- Game 3: `ny_`-prefixed room, turn, question, target-decision, and result events.
- Game 4: `chain_`-prefixed room, turn, word submission, elimination, and result events.

Clients generally send the room code and action payload; the server keeps active room/player state and broadcasts updates to the Socket.IO room.

## 5. Data and persistence

- Account records, bcrypt password hashes, UIDs, and win totals are loaded from and synchronously saved to `user-profiles-persistent-db.json`.
- Active rooms, player socket IDs, round state, timers, scores, and game-specific state are in process memory.
- Disconnect handling removes players or marks them inactive; it does not persist room state.
- `User.js` defines a Mongoose model, but it is not connected to the active server flow.

Implications: server restart loses active matches; the JSON file is a single-instance storage mechanism and is not a substitute for a production database.

## 6. External service

Game 4 sends word/category checks to Groq with a JSON-only response expectation. The current implementation treats a failed AI call or a negative validation result as an invalid word, which eliminates the player.

**Credential requirement resolved for source:** the hard-coded Groq credential was removed. Supply a replacement through `GROQ_API_KEY`; rotate/revoke the previously exposed credential externally.

## 7. Technical requirements for a reliable release

These are gaps to resolve, not claims about existing behavior:

- Store secrets outside source control and validate required environment configuration at startup.
- Select and implement one authoritative persistent account store; migrate away from file-backed JSON if multi-instance or production operation is required.
- Define server-side authentication/identity and authorization for room actions; browser-provided usernames and UI-only host controls are not a security boundary.
- Validate and limit socket payload sizes, room codes, player counts, and user-provided strings.
- Decide what happens when the AI provider is unavailable without silently turning infrastructure failure into a gameplay penalty.
- Add focused tests for account flows, room lifecycle, game rules, timers, and disconnect/rematch behavior.
- Document deployment, supported Node.js version, environment variables, backups, and operational logging.

## 8. Validation status

No build, automated test, or live multi-client playtest was run while producing this source-based document. The configured test script is a placeholder.

## 9. Approved target technical requirements

### Identity and accounts

- Support verified email/password registration, login, logout, and account recovery.
- Store passwords only as a modern one-way password hash; never return password hashes or authentication secrets to clients.
- Use server-managed sessions in secure, HTTP-only cookies, with appropriate same-site settings, session expiry/revocation, CSRF protections for state-changing HTTP requests, and login/recovery rate limits.
- Require the authenticated account identity on socket actions; do not treat a username or UID supplied by a browser as proof of identity.

The exact hashing parameters, email provider, verification expiry, recovery policy, and privacy/retention terms remain to be selected during implementation design.

### PostgreSQL persistence

PostgreSQL is the selected target for durable application data. A migration tool and managed service are still to be selected. The planned logical records include:

- User account and profile, including email verification state and optional private postal PIN.
- Friend relationships and invitations, if the social experience is retained.
- Matches, participants, results, game-specific statistics, and timestamps.
- Coin ledger transactions and a derived/current balance protected by database transactions.
- Per-game rating history, win totals, and streak state.

Room codes, membership, matchmaking queue entries, and active timer state may remain ephemeral initially, but must have defined expiry, disconnect, and recovery behavior. Product decisions are needed before finalizing tables or migrations. The current JSON account file must not be used as the production source of truth after migration.

### Public and private multiplayer modes

- Private rooms continue to use separate room/invite codes.
- Public matchmaking is a separate queue and has server-validated game, region, and eligibility rules.
- Local matching uses the same postal PIN only for opted-in users. The exact PIN is private and must not be sent to other players or shown on public profiles.
- Coin entry fees and fixed rewards must be applied atomically and idempotently; the ledger must prevent duplicate charges/rewards and support audit/reconciliation.
- Coins are virtual and non-transferable, with no purchase or cash-out. Starting balance and earning/spending values remain undecided.

### Live-service and reliability requirements

- Enforce membership, host actions, active turn, timer expiry, score, outcome, and coin rewards on the server.
- Define reconnect tokens/session behavior, duplicate event handling, host departure, room expiry, and queue cancellation.
- Keep all game-specific Socket.IO event groups distinct and version or validate payloads consistently.
- Treat AI-provider unavailability as an infrastructure condition, not automatically as a player fault; define a retry/grace/fallback policy before launch.
- Add health checks, structured operational logs, database backups and restore drills, and deployment secrets/configuration.
- Start with a single application instance unless capacity tests justify multi-instance operation; if scaling Socket.IO horizontally, introduce shared room/adapter coordination and verify sticky-session requirements for the chosen deployment.

## 10. Technical acceptance gates

- Account/profile data survives server restart and is isolated to the correct authenticated user.
- Email verification and recovery flows are tested, including expired and replayed links.
- Room/game authorization rejects non-members, stale turns, unauthorized host actions, and duplicate submissions.
- Reconnect and disconnect behavior is verified for each game and both play modes.
- Concurrent coin transactions cannot create negative balances, duplicate awards, or lost ledger entries.
- PIN is optional, consented, editable/removable, and not exposed to other clients.
- Deployment passes backup/restore, health-check, secret-configuration, and agreed load/latency checks.
