# Review notes in Skyrim

Enable **Review notes** in the OStim VN overlay's **Settings**. The setting starts off. While the overlay has keyboard focus, press **N** on a line or choice screen. To change the shortcut, select the key beside the setting and press a letter or number. The shortcut follows the physical key, so it keeps working when you switch Windows between English and Russian. If you're looking around, use the overlay's cursor shortcut to bring the keyboard focus back first.

The note panel holds the story at its current line. Pick the line, prompt or an individual choice if several targets are on screen. Choose **Note**, **Delete this line**, **Add a line after this**, or **Change to**. Enter saves from the text field, Shift+Enter adds a newline, and Esc cancels. Use Tab to move between the controls. A request to delete a line can have an empty text field. Skyrim continues running while you write.

An open note adds a marker to its line or choice screen. Press the shortcut or click the marker to see the saved notes. **Edit** loads one into the same editor. **Delete note** removes it from the open list. Notes are available after restarting Skyrim. The overlay records visits and choices only while review is enabled.

## Local files

On Skyrim SE and AE, the review folder is usually `Documents\My Games\Skyrim Special Edition\OStimVN\notes`. It sits next to the game's `SKSE` log folder, including with redirected Documents or on VR. The DLL creates the folder on the first write.

- `<pack>.jsonl` contains the notes for a pack. Each UTF-8 line is a full revision with its ID, timestamp, kind and status. Edits, deletions and resolutions append new records. The latest applicable revision supplies the status.
- `coverage/<pack>.jsonl` records distinct beat visits, choices taken and transitions for the authored version. The replay flag on a note indicates that an earlier recorded run visited the same story.
- `built-in/triggers.jsonl` stores notes on OStim VN's built-in, unscripted lines.

A new note captures the story and pairing version, the authored zero-based line or choice index, a line key, the speaker, displayed text and language, and the source text and language. It also captures the scene ID, place and cell when available, cast names and sexes, player sex, and the beat and choice history recorded in this run. The line key uses the source text, speaker role and occurrence among identical targets within the beat. It can survive inserting unrelated lines and changing translations. If source text or duplicate lines change, use the saved text and index to locate the original target.

## Process notes in bulk

Run the report from the repo. Pass the pack folder you are testing, or a directory containing several pack folders. By default the script uses the repo's `scripts` directory and derives the review folder from its configured SKSE log directory. Use `--notes` to point directly to another review folder.

```powershell
node tools/notes-report.js --packs "path/to/pack"
node tools/notes-report.js --notes "path/to/notes" --packs "path/to/pack" > review.md
node tools/notes-report.js --notes "path/to/notes" --resolve NOTE-ID
```

The report groups open notes by pack, story, version and beat. It compares recorded coverage with the authored graph and lists unvisited beats, choices and conditional transitions. It does not infer whether every combination of earlier choices was played. Use the [Studio workflow](mcp.md#apply-in-game-review-notes) to apply edits and resolve each note once its change has been verified.
