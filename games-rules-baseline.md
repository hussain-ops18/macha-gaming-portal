# Games Rules Baseline

> **Status:** Game-specific rules below are extracted from current code on 2026-12-04 and are not all owner-approved. Confirmed product-level decisions are listed separately. Planned features are not present in the current implementation.

## 1. Vaanga Kandu Pidikkalaam

### Rules currently represented in code

- Each round selects a team word and a different spy decoy word from the configured word pool.
- Active players are shuffled before role assignment.
- One detective is assigned when there are four or fewer active players; otherwise two detectives are assigned.
- The spy receives the decoy; team members receive the team word; detectives do not receive the target word.
- Team members and the spy draw; detectives cannot draw and see submitted drawings in the voting phase. The current code does not stream drawing strokes live.
- The drawing phase lasts 60 seconds in the client. A drawer can submit early; the client also submits on timeout.
- Voting is considered complete when the number of recorded votes reaches the active detective count.
- The team wins only when the detective vote(s) all identify the spy; otherwise the spy wins.

### Decisions needed

- Minimum supported room size and role allocation when too few players are present.
- Whether all expected drawings must be received before voting, and what happens for disconnected players.
- Whether a detective may change a vote or vote more than once.
- Whether the host should be permitted to start/rematch only, and how this is enforced server-side.

## 2. Takkunu Paaru Ushara Iru

### Rules currently represented in code

- A match uses up to ten clue/answer records selected from the data pool.
- Each round has a 15-second buzzer window.
- The first eligible player to buzz is the only player allowed to submit that round's answer.
- Answer checking trims whitespace and ignores case, but otherwise requires an exact match.
- Correct answer: `+1` point. Incorrect answer: `-1` point.
- If no one buzzes before the timer expires, the answer is shown and the match advances.
- A four-second pause follows a resolved or timed-out round.
- After ten rounds, the leaderboard is ordered by descending score.

### Decisions needed

- Whether incorrect answers should cost a point, and whether a player can buzz again after a wrong answer.
- Whether spelling variants, Tamil/Thanglish aliases, or speech-recognition normalization should count.
- Whether the round count and scoring should be configurable.
- Tie-breaker and no-player/empty-leaderboard behavior.

## 3. Naan Yaarunu Kandu Pudi

### Rules currently represented in code

- One player is the secret target; other active room players are investigators.
- The target is selected from a fixed answer bank while avoiding recently used answers until the pool is exhausted.
- Investigators take turns asking questions; each turn has a 30-second server timeout.
- Investigators can submit built-in or custom questions.
- The target can mark pending questions as `MATCHED` or `REJECTED`.
- A correct final guess ends the match; accepted aliases are normalized for case/spacing, and the current comparison also accepts substring matches.
- The game has a four-minute total server timer.
- A correct investigator guess awards wins to non-target players; total-time expiration awards a win to the secret target.

### Decisions needed

- Whether the target should answer all questions, or whether the current manual status controls are intended.
- Whether a target can submit a guess.
- Whether substring matching is acceptable or exact alias matching is required.
- What happens on turn timeout: skip the turn, penalize the player, or another action.
- How wins should be awarded if investigators guess correctly, and whether players need individual scores.

## 4. Antakshari Word Chain

### Rules currently represented in code

- Room creation randomly chooses one category: songs, movies, fruits, or foods.
- Players take turns; each turn is 30 seconds.
- After a valid word, the next word must begin with the previous word's final character.
- A word cannot be repeated during the same match.
- A repeated word, wrong starting character, expired turn, or AI-rejected category word eliminates that player.
- Groq is used to validate category membership; the prompt requests English, Tamil-script, and Thanglish inputs.
- If the AI validator is unavailable after its retry, the current implementation skips the submitted word, advances the turn, and does not eliminate the player. A negative category verdict still eliminates the player.
- The last remaining alive player wins.
- A host can start another match, which selects a new category and resets alive state.

### Decisions needed

- Tamil script letter handling, including compound characters, diacritics, and the exact definition of a word's final/first letter.
- Whether categories should be selected by the host or configurable.
- How to handle AI outages, ambiguous words, or false negatives without unfair elimination.
- Whether eliminated players stay in the match as spectators.
- Desired reset behavior for repeated matches and whether prior accepted-word history should persist.

## 5. Cross-game baseline decisions

The current source does not establish a single consistent policy for minimum players, reconnects, host departure, ties, abandoned rooms, or server restarts. These should be decided before these rules are treated as a release contract.

## 6. Owner-confirmed product rules

Confirmed during planning on 2026-12-04:

- There are two separate modes: private play with friends using room/invite codes, and public pool matchmaking.
- PostgreSQL is the target durable database.
- Accounts should use verified email/password with account recovery.
- Postal PIN is an optional, consent-based local feature. Initial local matchmaking is for the same PIN area; the exact PIN remains private and is not shared with other players.
- Public pool uses entry fees and fixed rewards in virtual coins. Coins are non-transferable, not purchasable, and not cashable. Cosmetics may be considered later.
- Track both per-game consecutive match-win streaks and consecutive-day play streaks.
- Leaderboards show both skill rating and wins.
- Use a mobile-first premium light theme with an optional persistent dark-theme toggle, and recommend managed hosting after requirements and budget are known.

These decisions authorize planning, not implementation details such as exact formulas, thresholds, database schema, or provider selection.

## 7. Rules still requiring definition

- Coin starting balance, earning sources, entry costs, fixed rewards, cancellations, forfeits, and abuse limits.
- Skill rating algorithm, game-by-game versus global rating, season duration, and ties.
- Daily streak timezone, what qualifies as a play day, and reset/grace policy.
- Local board labels and minimum anonymity/cohort size; do not publish a player's exact PIN.
- Same-PIN queue minimum size, queue expiry, player-count limits, and behavior when the pool is too small.
- Per-game minimum players, reconnect grace, host departure, vote/answer changes, and rematch reset behavior.
- Handling Groq outage or uncertain word validation without automatically unfairly eliminating a player.

Track implementation and acceptance gates in [roadmap.md](./roadmap.md).
