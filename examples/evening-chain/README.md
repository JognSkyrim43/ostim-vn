# Example: an evening in three stories

`docs/api.md` section 5, "Then": one evening made of three stories with the same couple. A standing talk; then they
move to a chair for the second story; then to a bed for the third. Each story is an ordinary story of its own; an
end beat's `then` leads on to the next one in the same OStim scene. It also shows clothes (`docs/reference.md` section
9c): she takes her gloves off in one of OStim's undressing animations, kicks her boots off by the fire (and puts them
back on if the evening ends there), and on the bed they undress step by step. The bed story also uses the other
OStim features of section 9d: she wears a light (`equip`), her line plays a kiss face (`expression`), excitement is
set and the player's climax is held off (`climax: "hold"`), then allowed with a moaning face; when someone climaxes,
`onClimax` goes to the quiet `after` scene step (her moans muted, the light off).

```
evening-chain/
  OStimVN/scripts/evening-chain/
    pack.json, evening.json
```

No plugin: start it from the console in Riverwood's inn or a house with a chair and a bed near,
`OSVCall start evening-chain` (a partner selected in the console), or press Play in a scene started through OStim VN.

| Story | Where | How it goes on |
|---|---|---|
| `evening-chain` (Play button) | standing | "Sit down with her": she takes her gloves off (the beat `gloves` plays `OStim2PUndressGloves1MF`), then `then` `evening-chain-chair` on a chair; with no chair near, `evening-chain-stay` plays where they stand |
| `evening-chain-chair` | a chair (`talk`: `"undress": {"partner": ["feet"]}`; `stay`: `"dress"` the same) | "Carry her to bed": `then` `evening-chain-bed` on a bed; with no bed near, the scene ends |
| `evening-chain-bed` | a bed (`sit`: both take off top, gloves and boots, she wears a light; `lie`: `"undress": "all"`, excitement, the player's climax held; `slow`: allowed; `after`: when someone climaxes) | ends the evening |
| `evening-chain-stay` | standing | the fallback when no chair is near |

No story sets `setup.undress`: with `false` OStim would undress nobody, not even for a beat.

The chair, bed and stay stories have `trigger: "quest"`: they never show as Play buttons on their own.

## Requirements

Nothing besides OStim VN and its requirements: every scene is a base OStim scene.

| Scene | Pack | Used by |
|---|---|---|
| `OStim2PStandingHandHoldingLowMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingHugMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PUndressGloves1MF` (an undressing animation, plays once) | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingKissEmbraceMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingApartMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStimChair2PSittingOnLapMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-chair |
| `OStimChair2PSittingKneelingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-chair |
| `OStim2PSittingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-bed |
| `OStim2PBothLyingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-bed |
| `OStim2PStandingHugFromBehindMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-stay |
