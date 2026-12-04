# Example: an evening in three stories

`docs/api.md` section 5, "Then": one evening made of three stories with the same couple. A standing talk; then they
move to a chair for the second story; then to a bed for the third. Each story is an ordinary story of its own; an
end beat's `then` leads on to the next one in the same OStim scene.

```
evening-chain/
  OStimVN/scripts/evening-chain/
    pack.json, evening.json
```

No plugin: start it from the console in Riverwood's inn or a house with a chair and a bed near,
`OSVCall start evening-chain` (a partner selected in the console), or press Play in a scene started through OStim VN.

| Story | Where | How it goes on |
|---|---|---|
| `evening-chain` (Play button) | standing | "Sit down with her": `then` `evening-chain-chair` on a chair; with no chair near, `evening-chain-stay` plays where they stand |
| `evening-chain-chair` | a chair | "Carry her to bed": `then` `evening-chain-bed` on a bed; with no bed near, the scene ends |
| `evening-chain-bed` | a bed (`setup.undress`: they undress when they get there) | ends the evening |
| `evening-chain-stay` | standing | the fallback when no chair is near |

The chair, bed and stay stories have `trigger: "quest"`: they never show as Play buttons on their own.

## Requirements

Nothing besides OStim VN and its requirements: every scene is a base OStim scene.

| Scene | Pack | Used by |
|---|---|---|
| `OStim2PStandingHandHoldingLowMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingHugMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingKissEmbraceMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStim2PStandingApartMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain |
| `OStimChair2PSittingOnLapMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-chair |
| `OStimChair2PSittingKneelingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-chair |
| `OStim2PSittingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-bed |
| `OStim2PBothLyingMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-bed |
| `OStim2PStandingHugFromBehindMF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | evening-chain-stay |
