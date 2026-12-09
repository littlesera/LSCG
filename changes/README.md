# Release notes

A change players should hear about gets a small file here, in the same pull request: `changes/<short-name>.json`.

```json
{
    "kind": "opt-in",
    "priority": 1,
    "title": "Short headline",
    "summary": "One or two sentences, written for players.",
    "docs": "https://github.com/littlesera/LSCG/wiki",
    "setting": { "screen": "General", "reveal": "Waking up" },
    "enabledBy": "ActivityModule.wakeOnLoversKiss",
    "tour": "waking"
}
```

Only `kind`, `title` and `summary` are required.

| Field | Meaning |
|---|---|
| `kind` | `new`, `opt-in` (off until the player turns it on), `changed` or `fix` |
| `priority` | Lower is listed first. The first few titles appear in the update notice |
| `docs` | Adds a "Learn more" button |
| `setting` | Adds a "Go to setting" button. `screen` is the settings screen's title; `reveal` is a tab, row label or heading on it |
| `enabledBy` | Shows whether the player has it on: `SomeModule.setting` |
| `tour` | A guided tour id (see `src/Tour/tours.ts`); adds a "Show me" button |

When releasing, `npm run release:prepare -- 1.2.3` moves these into `src/changelog/release-notes.json`, which the game
shows under **What's New** and which becomes the GitHub release. A release with no files here shows players no update
notice.
