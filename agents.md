# Agent and Contributor Guide

This guide describes repository-specific practices for future coding agents and contributors. Current behavior and the approved target direction are documented in [prd.md](./prd.md), [trd.md](./trd.md), [architecture.md](./architecture.md), [roadmap.md](./roadmap.md), [games-logics.md](./games-logics.md), and [games-rules-baseline.md](./games-rules-baseline.md).

## 1. Before making changes

- Inspect the relevant client and server code before editing; game rules often span both.
- Check `git status` and preserve existing user changes. Do not overwrite or revert unrelated work.
- Treat the current source as the behavior baseline. Do not turn inferred product ideas into requirements without confirmation.
- Keep changes limited to the requested feature and its directly related call sites.
- Before implementing a roadmap phase, inspect its exit criteria and remaining product decisions. Ask before making choices the documents leave open.
- Keep “implemented now” distinct from “approved target” in code comments, UI, and documentation.

## 2. Project conventions

- The project currently uses CommonJS JavaScript, Express, Socket.IO, and plain HTML/CSS/browser JavaScript.
- Keep game-specific Socket.IO event names consistent with existing groups: general Game 1 events, `tp_` for Game 2, `ny_` for Game 3, and `chain_` for Game 4.
- Keep authoritative game transitions and validation on the server; client timers and UI state are presentation, not proof of a server-side result.
- Keep the existing UI style and responsive/touch patterns when changing game pages.
- Do not add a framework, database, or dependency unless the task calls for it.

## 3. Data and secrets

- The active account flow uses `user-profiles-persistent-db.json`; the Mongoose model is not connected to it.
- Game rooms are held in memory by the server and are lost on process restart.
- Never add API keys, passwords, or other credentials to source files or documentation.
- Use environment configuration for external-service credentials. If an exposed credential is found, report it without copying its value into notes, logs, or generated documentation.
- Do not include real account data or password hashes in documentation or test output.
- The planned account store is PostgreSQL; do not treat the Mongoose model or JSON file as production persistence until a migration is implemented and verified.
- Postal PIN is optional and private; never include it in public profile payloads, logs, analytics, or screenshots. Only use it for the user's opted-in regional features.
- Coins are virtual, non-transferable, and non-cashable. All balances and rewards must be computed server-side and protected against duplicate submissions.
- Do not add coin purchase, transfer, or cash-out behavior; the owner explicitly excluded these.

## 4. Verification

- `package.json` currently has no build/lint command and its test command is a placeholder.
- Do not report the project as tested unless tests or a live scenario were actually run.
- When behavior changes, add or update focused tests if a test harness is available; otherwise state what could not be verified.
- For multiplayer changes, consider at least room create/join, host actions, round completion, disconnect, and rematch paths.
- For account changes, test verification, recovery, session expiry/revocation, and cross-account access boundaries.
- For economy changes, test concurrent entries, duplicate reward events, disconnects, and match cancellation without losing ledger consistency.

## 5. Documentation

- Keep documentation aligned with the implementation and label inferred or undecided behavior.
- Update directly related docs when changing game rules, persistence, runtime requirements, or architecture.
- Do not copy secret values or personal account data into docs.
- Use [roadmap.md](./roadmap.md) as the phase sequence; update its status only after implementation is verified.
