# Example 5: a Lydia dialogue expansion

The smallest story mod: no plugin, no Papyrus, no quest. Only a script pack.

```
Lydia - more to say/
  OStimVN/scripts/lydia-dialogue-expansion/
    pack.json
    lydia-more.json
```

- Both scripts have `trigger: "manual"` and a `cast` bound to Lydia's id. When the player starts an OStim scene with
  Lydia (any way: OStim's own dialogue, a hotkey, another mod), the overlay shows a **Play** button for each script
  that can play, highest `priority` first. Picking one plays it in the running scene.
- The beats name no `scene`, so the script only adds dialogue and leaves the scene alone. Give beats a `scene` to move
  it as well.
- `lydia-burdens` needs Lydia as a follower (`requires.follower`), so it is offered only then.
- A choice adds to the flag `lydia.trust`, shared with other mods that read it (example 1 writes it too).

Preview in a browser: `tools\ui-serve.ps1`, then
http://127.0.0.1:8777/index.html?offers=lydia-whiterun,lydia-burdens
