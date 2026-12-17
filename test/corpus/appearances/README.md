# Appearance corpus

Real characters' appearances, captured from the game, for testing how Photolab reads layers. Each capture keeps the
following as BC had them:
- the item settings: opacity, moves, layer order and options;
- the layers it drew, in the order it drew them.

The cases in `cases.ts` check that the photo prompt's description matches what the game's own picture shows.

## Adding a capture

1. With the character in the room, open the browser console and paste `capture.console.js`, with `WHO` set to their
   name or member number. The capture is copied to the clipboard.
2. Save it here as `<what-it-shows>.json`, such as `kneeling-gown-wig.json`. Name it for the outfit, never for the player.
3. Add a `"reference"` field: in words, what the game's picture of them shows, and what it doesn't.
4. Add cases for it to `cases.ts`. `npm test` fails until every capture has at least one case.

Never copied: names, member numbers, crafted item names and descriptions, and text written on items. Check the file
before committing it anyway. A mod's item can carry a player's words in its own fields.

## Cases

- **Must-pass case:** a description has to say each `says` pattern and never any `never` pattern.
- **`gap` case:** a known limitation. It's expected to fail, and the run fails once it passes, so the fix gets
  graduated to a must-pass case.
- **Version 1 captures** (`kneeling-gown-wig`) are missing some data: colour indexes, and the ids in each layer's
  `AllowTypes`, which the loader rebuilds. Capture again with the current script to fill those in.
