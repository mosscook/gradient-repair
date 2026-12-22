# Gradient Repair

A color puzzle for up to four players, each on their own iPad. The board is a gradient cut into tiles and mixed up. Everyone runs around on it, picks tiles up and carries them back into place. When the gradient is whole again, the team moves on to the next level.

## How it plays

- Drag anywhere to run. The round button picks up the tile you are standing on, and drops it again.
- Dropping a tile on another one swaps them: the other tile flies to the spot yours came from.
- While you carry a tile, its empty spot is reserved for you. Nobody else can use it. Dropping the tile back there cancels the move.
- Players are crystals with stick arms and legs, or hovering eyedroppers that soak a tile up and squirt it out. The switch is on the choosing screen and in the menu, and it changes everyone in the game.
- Tiles with a dot are already right and stay put.
- If a player disconnects, the tile they were carrying goes back to its spot.

## Working on it

```sh
npm install
npm run dev        # http://localhost:8787, also reachable from an iPad on the same network
npm test           # rules, levels and the server
npm run typecheck
npm run deploy
```

With `npm run dev` running, `node scripts/playtest.mjs 3` has four robot players finish three levels in real browser pages. It needs `npx playwright install chromium` once.

## Where things are

- `src/shared`: the rules, the levels and the messages. Both sides use these.
- `src/worker`: the server. Each game is one Durable Object, which decides every pick up and drop.
- `src/client`: the page. `crystal-material.ts` traces light through the crystals, and `character.ts` and `dropper.ts` animate the two styles.

To change a level or add one, edit `SPECS` in `src/shared/levels.ts`. The tests check that no two tiles on a board look nearly alike.
