# Publish OStim VN to Nexus Mods

## Publish an existing GitHub release

1. Open **Actions → nexus → Run workflow** on `main` and enter a published tag such as `v0.10.1`.
2. Leave **dry_run** enabled. The workflow downloads the selected archives, checks them against
   `SHA256SUMS.txt`, and reads the version's changelog from the tag. With the API key configured, it verifies
   all three Nexus file groups, reports their latest active versions, and prints the calls for any selected
   version that is missing. The dry run only reads from Nexus.
3. To publish, run **nexus** again with the same tag and **dry_run** disabled. Use **player**, **studio**, and
   **jenassa** to choose the archives. The workflow only reads from GitHub.

The manual **release** workflow builds a new version and creates its GitHub draft. Enable **nexus** to run
the same Nexus steps after the draft is ready. **nexus_dry_run** defaults to enabled. Use **nexus** for tags
that already have a published GitHub release.

Each upload archives the previous Nexus file version. The player upload also updates the mod version and
adds the full changelog section. Reruns skip versions already in the file group, including archived
versions. If the player upload succeeded and adding the changelog failed, add the entry in Nexus.

## One-time setup

Create one file group for each archive in Nexus Manage Files. Use Main for OStim VN, Miscellaneous for
OStim VN Studio, and Optional for Jenassa - Coin and Company. Use the stable file group IDs shown in the
Files tab's **Advanced** option or under **Manage Files**. The v3 API lists them in `data.mod_files[].id`.

Use a personal [Nexus API key](https://www.nexusmods.com/settings/api-keys) for an account that can manage the
mod. From this repository, set the secret and variables.

```sh
gh secret set NEXUS_API_KEY
gh variable set NEXUS_GAME_DOMAIN --body skyrimspecialedition
gh variable set NEXUS_MOD_ID --body 201738
gh variable set NEXUS_PLAYER_FILE_ID --body "<OStim VN file group ID>"
gh variable set NEXUS_STUDIO_FILE_ID --body "<OStim VN Studio file group ID>"
gh variable set NEXUS_JENASSA_FILE_ID --body "<Jenassa file group ID>"
```

Without a key, a dry run prints a provisional plan with group membership and versions unverified.
