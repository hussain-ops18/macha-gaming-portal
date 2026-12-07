# Macha Arena UI Design

## Brand direction

Macha Arena should feel like a confident, locally grounded multiplayer lounge: expressive, warm, competitive, and made by people who play together. Avoid generic sci-fi dashboards, excessive neon, synthetic microcopy, and repeated layouts that make every game feel identical.

## Approved color palette

| Token | Hex | Use |
|---|---|---|
| Arena Yellow | `#FFF21A` | Primary actions, active states, important game clues, and focus |
| Ink Black | `#171717` | Site canvas and high-contrast surfaces |
| Arena Violet | `#A66BFF` | Secondary emphasis, investigation, social/secondary controls |

Neutral surfaces may use restrained tints derived from Ink Black. The site opens in a light theme; a visible, persistent control may switch to a dark theme. Text and controls must meet contrast needs in both modes. Do not introduce additional saturated accent colors. Status must also use text/icons, not color alone.

## Visual system

- Make the light theme the default, using warm paper surfaces and Ink Black text. The dark theme uses Ink Black canvases and warm off-white text.
- Use strong editorial type, varied scale, generous whitespace, distinct compositions, and a spacious hero for every game.
- The game hub uses a gallery-led composition: a dramatic Ink Black stage, a centered oversized invitation, and staggered illustrated game cards on warm paper surfaces. Treat each illustration as a visual summary of the implemented game, not as a preview of invented features.
- Keep the game hub focused on game selection. Show signed-in account details and optional postal-PIN matching controls only on the separate profile page; load account details from the authenticated profile API rather than asking players to re-enter them.
- Aim for a considered, premium finish: tactile surfaces, fine borders, considered shadows, and restrained yellow/violet ornament. Avoid repeated, compressed, generic layouts and excessive glossy glass.
- Keep actions direct and legible; use yellow for the primary action and violet for secondary emphasis.
- Use the Macha Arena shield mark consistently in auth, hub, and game navigation.
- Keep the theme control available on every public page and remember the choice across navigation.
- Respect keyboard focus, touch targets, responsive layouts, and reduced-motion preferences.
- Avoid filler labels and fake stats. Only display progression values when backed by actual data; label illustrative content if shown.

## Game page identities

### Vaanga Kandu Pidikkalaam — Sketchbook / deduction

Use an editorial case-file layout with a drawing-board focus. Yellow marks the hidden clue and vote action. Explain the actual role split, drawing phase, submitted-sketch reveal, and detective vote. Do not claim that detective players see strokes live.

### Takkunu Paaru Ushara Iru — Buzzer / quick wit

Use a bold, centered buzzer stage with score and round information visible before secondary controls. Yellow is the strike cue; violet is for supporting interface emphasis. The guide must state the 15-second buzz window, first buzzer answer, exact normalized comparison, +1/-1 scoring, and ten-round format.

### Naan Yaarunu Kandu Pudi — Investigation / dossier

Use a dossier-like question log, clear role and turn status, and a visible time budget. Violet leads the investigation. The guide must distinguish the secret target's manual MATCHED/REJECTED decisions from automatic validation and explain investigator questions and final guesses.

### Antakshari Word Chain — Wordplay / chain

Use a typographic word-chain treatment with the category and required starting letter in the visual hierarchy. Violet marks chain continuity; yellow highlights the current turn. Explain category, 30-second turns, last-letter linking, no repeats, elimination, and the final-player win. Clarify that provider validation is part of the current implementation.

## Instructions and examples

Each game has its own standalone tutorial page, reached from that game's hero, with:

1. A game-specific role/rule explanation and numbered walkthrough based on current implementation.
2. One concrete example that demonstrates a turn, not a fictional feature.
3. Timers, scoring, and win conditions where relevant.

Keep instructions out of the active play surface, and make them readable on mobile and keyboard.
