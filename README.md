# botarena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/A1960606/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/A1960606/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is an offline, replayable browser arena for comparing autonomous bots in
sealed-bid delivery-order duels. The app is plain static HTML, CSS, and ES
modules: there is no build step, network request, external library, or external
font. Open `game/index.html` directly in a desktop Chrome window (`file://`) to
play.

## Running the app

1. Clone or download this directory.
2. Open `game/index.html` in Chrome (drag the file into a window, or use
   **File → Open File**).
3. Use the tabs to run a live duel, replay a seed, inspect the leaderboard,
   compare Taktik versions, or read the developer notes.

The same seeded inputs always produce the same order sequence and duel log. A
short log hash is shown in Arena and Replay and can be used to identify a run.
No server is required.

## Duel rules

A duel generates exactly 30 orders from the numeric seed. Every order has a
capacity size from 1–5 and a price ceiling from 8–28. It is played in two legs
using those same orders; the bots exchange seats in leg two and each starts that
leg with 24 capacity units.

For an order, a bot may return an integer bid or pass. A bid is valid only when
it is greater than `3 * size` (the delivery cost), no greater than the ceiling,
and the bot has enough remaining capacity. Invalid bids are recorded as passes
with a reason. The lowest valid bid wins, while equal valid bids go to seat 1
(the first bot in that leg). The winner spends the order size and earns
`bid - (3 * size)` points. If both bots pass, neither score nor capacity
changes. The log records every bid, validation reason, winner, post-order
capacity and scores, and a plain-language explanation.

## Bot interface

Bots are plain objects with this shape:

```js
{
  id: 'my-bot',
  name: 'My Bot',
  version: '1.0.0',
  decide(state) {
    // Return an integer bid, or null/0 to pass.
    return state.cost + 1;
  }
}
```

`decide` receives a fresh state object for the current order. The state includes
at least:

- `seed` and `orderIndex`;
- `size`, `ceiling`, and `cost` (`3 * size`);
- `remainingCapacity`, `score`, and `ordersRemaining` for this bot; and
- public `history` for earlier orders in the current leg, including both
  revealed bids, the winner, and post-order totals.

A bot must be deterministic: do not use `Math.random()`, time, DOM state, or
network data. The built-in `sprint`, `marge`, `taktik-v1`, `taktik-v2`, and
`zufall` bots demonstrate the interface. `taktik` remains an exported
compatibility alias for `taktik-v2`; it is not a separate registered bot.
`zufall` uses the duel seed and order index for deterministic pseudo-randomness.
Returning `null` or `0` is the supported pass value; any non-integer or
rule-breaking bid is treated as an invalid pass and explained in the log.

## Adding a bot

The engine and built-in bot definitions live under `game/src/`. To add a bot:

1. Create a deterministic module exporting an object with `id`, `name`,
   `version`, and `decide(state)`.
2. Register that object in the built-in bot registry used by the UI (the module
   that currently exports the built-in bot list).
3. Keep the implementation free of DOM APIs so it can be imported by Node tests.
4. Reload `game/index.html`; the new bot will appear in Arena, Replay,
   Leaderboard, and comparison controls where applicable.

Keep IDs stable once logs have been shared: a bot ID is part of a duel's
identity and deterministic hash.

## Export and import

The Developer tab can export the current duel log as JSON. Importing that JSON
validates the file and opens it in Replay. A log is ordinary JSON and can also
be round-tripped with `JSON.stringify`/`JSON.parse`; its canonical hash is
computed from the deterministic log contents.

## Node packaging

`main.ts` is a Node 22+ packaging entrypoint and uses only Node's standard
library plus the supplied `vendor/makefun-game.ts`. It copies `game/` and
`screenshots/` beside the entrypoint into `MAKEFUN_OUTPUT_DIR` (default
`/output`) and writes `dossier.json` using the required make.fun caps.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts
```

A refused dossier (for example, a missing screenshot or an oversized file) is
reported on stderr and exits non-zero. The `screenshots/` directory must contain
at least one PNG or JPEG for a successful package; up to four images are
accepted.

## Tests

Run the Node test suite from this directory:

```sh
node --test tests/
```

The tests cover bid validation, winner and capacity rules, deterministic order
and duel generation, leaderboard accounting, version comparison, and log JSON
round-tripping.
