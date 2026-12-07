# Games Logic

> **Status:** The game sections below describe current implementation. The platform-level target section records owner-approved plans, not implemented gameplay.

## Shared structure

- Each game has a browser page and Socket.IO events handled by `server.js`.
- Players create or join a room by code; the server associates socket IDs with room players.
- The server stores active match state in memory and broadcasts turns, round results, and player lists.
- Host-facing controls are shown in the UI. Server-side authorization differs by event; do not assume every UI-only control is enforced by the server.

## 1. Vaanga Kandu Pidikkalaam — drawing and spy deduction

1. The server draws two different unused words from the Game 1 word pool: a team target and a spy decoy.
2. It shuffles active players and assigns detectives, one for lobbies of four or fewer active players and two otherwise. Another player is assigned as the spy; remaining players are team members.
3. Team members and the spy receive drawing controls. Detectives receive a restricted/locked drawing view; the current code does not stream drawing strokes to them live.
4. Players have a 60-second drawing phase. Drawings are submitted to the server; once all expected non-detective drawings arrive, the server starts voting and shares the submitted drawings.
5. Detectives vote for a drawing/player. If all recorded detective votes select the spy, the team wins; otherwise the spy wins.
6. The server updates win totals for the winning side and emits the result and scoreboard.

The code does not define a clearly enforced minimum player count. The behavior for very small rooms should be confirmed before treating it as a supported rule.

## 2. Takkunu Paaru Ushara Iru — clue buzzer

1. Room creation selects a shuffled pool of up to ten clue/answer records from `words-db.json`.
2. The host starts the match. Each round broadcasts its category/type and clues.
3. A round provides a 15-second buzzer window. The first valid room player to buzz locks the buzzer and gets the answer input.
4. The server compares the answer to the expected answer after trimming and lowercasing; matching is otherwise exact.
5. A correct answer adds one point; an incorrect answer subtracts one point. The server reveals the answer and schedules the next round after four seconds.
6. If nobody buzzes before timeout, the answer is revealed and the next round is scheduled after four seconds.
7. After ten rounds, the active players are sorted by score and the server emits the leaderboard. The host UI offers a rematch.

The browser also includes a Tamil speech-recognition input option in one client script. Browser and microphone support is not specified by the repository.

## 3. Naan Yaarunu Kandu Pudi — hidden-target investigation

1. The server chooses an unused secret target from a fixed bank, including people, games, films, food, fruit, and objects.
2. One player is assigned the secret-target role; the others are investigators. The secret target receives the answer and investigators receive the investigation role.
3. Investigators take turns in sequence. Each turn allows a submitted clue/question; the server advances to the next investigator and sets a 30-second turn timeout.
4. Questions are added to a shared log. The secret target can mark a pending question as `MATCHED` or `REJECTED`; this is a player decision, not an automatic answer engine.
5. Any room player can submit a final guess. The server normalizes spaces/case and checks it against the secret's accepted-answer list, including substring matches.
6. A correct guess ends the game and awards wins to non-target players. If the four-minute match timer expires, the target wins. The server emits the winner, secret, and standings.

The fixed auto-clues and secret/alias bank are defined in `server.js`.

## 4. Antakshari Word Chain — AI-validated word chain

1. Room creation randomly selects one category: `SONGS`, `MOVIES`, `FRUITS`, or `FOODS`.
2. The host starts the match; the server chooses the next active/alive player and grants a 30-second turn.
3. After the first word, each submitted word must start with the previous accepted word's final character.
4. Repeating an earlier word, using the wrong starting character, timing out, or receiving a negative category verdict eliminates the current player.
5. For a structurally valid new word, the server asks Groq to check whether it belongs to the selected category. The prompt requests support for English, Tamil script, and Thanglish.
6. The final remaining alive player wins. The server updates that account's win total and broadcasts the result.
7. If the Groq validator is unavailable after its retry, the submitted word is skipped, the turn advances, and the player is not eliminated. A negative category verdict still eliminates the player.

## 5. Cross-game observations

- Game rooms and timers are process-local.
- Game clients often run their own countdown display in parallel with server timers.
- Rematch behavior is not identical across games; confirm desired reset semantics before changing it.
- Only source behavior is captured here. No live multiplayer test was run to verify every sequence.

## 6. Planned platform-level game modes and progression

These decisions apply across the game catalog and are not currently implemented:

- **Private friends mode:** retain room/invite-code play; it does not depend on postal PIN or public matchmaking.
- **Public pool mode:** queue players separately from private rooms. The selected design includes virtual coin entry fees and fixed match rewards.
- **Coin boundary:** coins are earned/spent in the product, virtual, non-transferable, not purchasable, and not cashable. No real-money functionality is planned.
- **Progression:** track both consecutive match wins per game and consecutive-day play streaks.
- **Leaderboards:** show both skill rating and win totals. Rating algorithm, seasons, and tie policies remain to be decided.
- **Local matching/area boards:** optional consent-based same-postal-PIN cohort. Keep the actual PIN private and separate from room invite codes.

Before implementation, define entry/reward amounts and coin earning sources, daily-streak rules/timezone, rating calculation, match sizes, and area-board display policy. See [roadmap.md](./roadmap.md).
