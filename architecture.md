# Architecture

> **Status:** Current architecture and the owner-approved target direction (2026-12-04). The target components below are planning decisions, not present-day implementation.

## 1. System overview

```text
Browser
  ├─ public/index.html                Login/signup UI
  ├─ public/hub.html + hub.js         Profile, game selection, room-code routing
  └─ public/games/*                   Game UIs and client-side interaction
              │ HTTP / Socket.IO
              ▼
Node.js process
  ├─ server.js                        Express routes, static hosting, game engines
  ├─ in-memory room maps              Live match state and timers
  ├─ user-profiles-persistent-db.json Account profiles and win totals
  └─ Groq API                         Game 4 word/category validation
```

## 2. Repository map

- `server.js` — Express/HTTP setup, login/signup endpoints, account-file access, and all four Socket.IO game implementations.
- `public/index.html` — login and signup UI.
- `public/hub.html` and `public/hub.js` — game hub, profile display, social/network UI, and routes.
- `public/games/vaanga-kandu-pidikkalaam/` — Game 1 client.
- `public/games/takkunu-paaru/` — Game 2 client and clue/answer data.
- `public/games/naan-yaarunu-kandu-pudi/` — Game 3 client.
- `public/games/word-chain/` — Game 4 client.
- `words.json` — Game 1 word pool.
- `models/User.js` — Mongoose model definition; not connected to the server's current JSON-backed account flow.

## 3. Client-server responsibilities

### Browser

- Renders the entry, hub, lobby, and game interfaces.
- Uses URL query parameters to pass the selected username, room code, and create/join intent to game pages.
- Uses `localStorage` for the displayed username, UID, and wins.
- Emits Socket.IO events for room and gameplay actions and updates the UI from server events.
- Provides client-side timers and visual state, while the server also manages gameplay timers.

### Server

- Hosts static client assets and handles signup/login HTTP requests.
- Hashes passwords with bcryptjs and reads/writes account records in a local JSON file.
- Owns live room/player/match objects in process memory.
- Assigns roles, advances rounds/turns, checks submitted answers/words, updates outcomes, and emits Socket.IO events.
- Calls Groq to validate Game 4 word/category membership.

## 4. Room and game state

`server.js` maintains separate in-memory room maps for the games. Room codes are normalized to uppercase in server handlers. Each map holds game-specific fields such as players, host socket ID, scores/roles, current round or turn, and timeout handles.

Socket.IO rooms are used to broadcast game events to connected clients. On disconnect, handlers remove or deactivate players and may remove empty rooms. Room/match state is not restored after a server restart.

## 5. Account data path

1. The browser sends username/password JSON to `/api/signup` or `/api/login`.
2. The server normalizes usernames, hashes signup passwords, and compares login passwords with bcryptjs.
3. Records are read from and written to `user-profiles-persistent-db.json`.
4. The browser stores returned profile values in `localStorage`.
5. Game completion handlers update win totals in the same JSON-backed store.

The repository also contains Mongoose and a `User` model, but no MongoDB connection is used in this path.

## 6. External dependency: word validation

Game 4 sends the submitted word and selected category to Groq. The server expects a JSON boolean verdict. A failed request now retries once and does not eliminate the player when the provider remains unavailable. Groq credentials are read only from `GROQ_API_KEY`; the previously exposed credential was removed from source.

## 7. Architectural constraints and open decisions

- The current process-local room maps assume one Node process and are not shared across instances.
- The JSON account file is local to the server filesystem and is synchronously read/written.
- Browser-provided user and room parameters are part of the current flow; a trusted session/identity design is not present in the inspected code.
- It is undecided whether MongoDB is intended to replace JSON persistence or whether the Mongoose model is leftover scaffolding.
- No defined recovery, scaling, deployment, or monitoring design is present in the repository.

## 8. Approved target architecture

```text
Browser clients
  ├─ Account/profile UI
  ├─ Private friend-room UI
  ├─ Public matchmaking UI
  └─ Game clients
          │ HTTPS + authenticated Socket.IO
          ▼
Managed Node.js application
  ├─ Auth/session boundary
  ├─ Matchmaking and room lifecycle
  ├─ Server-authoritative game engines
  ├─ Coin ledger and rating/streak services
  ├─ PostgreSQL access/migrations
  └─ Groq adapter for Game 4 (credential via environment)
          │
          ├─ Managed PostgreSQL: accounts, profiles, match history,
          │  coin transactions, ratings, streaks, opt-in region data
          └─ Email provider: verification and account recovery
```

### Target trust boundaries

- HTTP and Socket.IO actions must resolve to an authenticated account, not trust a client-supplied username.
- The server owns match state, eligibility, scoring, ratings, streak updates, and all coin changes.
- PostgreSQL transactions protect coin entry/reward operations and durable match results.
- Optional postal PIN data is private. It is used only for opted-in same-PIN matching and area cohorts; it is not broadcast to players.
- Email, database, and AI credentials are deployment secrets and must not be committed.

### Target operational shape

Begin with a managed application and managed PostgreSQL in a region selected for the primary player base and budget. Keep a single realtime application instance until load and availability requirements justify horizontal scale. If multiple realtime instances are needed, add shared Socket.IO coordination (for example, a compatible adapter) and test room ownership, queue consistency, and reconnect behavior before rollout.

The exact hosting provider, region, email service, migration tooling, session store, and future shared realtime store remain open.

## 9. Target data responsibilities

- **PostgreSQL:** durable identity, profiles, friendships/invitations if approved, completed match records, coin ledger, rating history, streaks, and private opt-in PIN data.
- **Realtime service memory:** transient sockets, active-turn timers, connected player state, and short-lived queue/room state initially.
- **External services:** email delivery for verification/recovery and Groq word validation, isolated behind server-side adapters.

No schema, data migration, or target-state component in this section has been implemented yet.
