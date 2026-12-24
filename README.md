# Gradient Repair

A calm color puzzle for up to four players, each on their own iPad. The board is a gradient cut into tiles and mixed up. Everyone floats over it as a lens of clear gel, soaks tiles up and carries them back into place. When the gradient flows again, the team moves on to the next level.

## How it plays

- Tap a tile to pick it up, and tap another to put it there. The two swap: the other tile flies to the spot yours came from.
- Or rest a finger on a tile to pick it up, and drag it next to other tiles to compare. It stays in the gel when you let go. A tap puts it down.
- Boards grow from 16×16 to 32×32 tiles. Each one is a grid of small puzzles called zones, and every tile belongs somewhere in the zone where you find it. While you carry a tile, its zone is outlined. You can take the tile anywhere to compare it, but put it down only inside the outline.
- A finished zone melts into a smooth gradient and is locked.
- Move by dragging anywhere, or with the joystick at the bottom left. The lens always comes to rest in the middle of a tile. Pinch to zoom.
- The tile you hold shows what its color is called. Save the ones you like, and find them again under Colors. A tap on a dotted tile shows its name too.
- While you carry a tile, its empty spot is reserved for you. Nobody else can use it. Dropping the tile back there cancels the move.
- Tiles with a dot are already right and stay put.
- If a player disconnects, the tile they were carrying goes back to its spot.

On a computer, use the mouse, the scroll wheel, the arrow keys or WASD, and Space.

## Working on it

```sh
npm install
npm run dev        # http://localhost:8787, also reachable from an iPad on the same network
npm test           # rules, levels, gestures and the server
npm run typecheck
npm run deploy
```

With `npm run dev` running, `node scripts/playtest.mjs 3` tries every gesture with simulated touches, then has four robot players finish three levels in real browser pages. From level 2 on the robots skip the tapping, because big boards take long. It needs `npx playwright install chromium` once.

## Where things are

- `src/shared`: the rules, the levels and the messages. Both sides use these.
- `src/worker`: the server. Each game is one Durable Object, which decides every pick up and drop.
- `src/client`: the page. `shader.ts` draws the board and the gel in one pass, `match.ts` turns fingers and server messages into movement, and `gestures.ts` tells taps, holds, drags and pinches apart.

## Levels and color

Each level is a mesh: a coarse grid of control colors, blended smoothly into one color per tile. `scripts/meshes.mjs` makes the control colors from a pattern (sweep, ribbons, rose, rings, vortex, blooms or drift) and adjusts them until tiles in one zone are clearly different and neighbors are close. To change a level or add one, edit the list in that script, then run it with the level numbers to redo, such as `node scripts/meshes.mjs 4 7`. It writes `src/shared/meshes.json`. The size and zones of each level are there too. The tests check both distances with CIEDE2000.

Colors are blended in OKLab, but their strength (the C in OKLCH) is blended separately. A plain blend between two opposite hues passes through gray, and this keeps the colors in between vivid.

## Color names

Each color shows its closest match, by CIEDE2000, from two lists:

- [color-names](https://github.com/meodai/color-names), about 32,000 names collected by a community. Copyright (c) 2017 David Aerne, [MIT License](https://github.com/meodai/color-names/blob/main/LICENSE).
- ISCC-NBS, the 267 plain color names published by the US National Bureau of Standards, as collected in [color-name-lists](https://github.com/meodai/color-name-lists) (CC0).

The nearest names are looked up in the browser, so new levels need no extra step. `node scripts/names.mjs` rewrites the ISCC-NBS list. Saved colors stay in the browser they were saved in.
