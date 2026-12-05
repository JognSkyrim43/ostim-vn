# Publish OStim VN to Nexus Mods

The manual `release` workflow builds the three archives from `VERSION` and attaches them to a draft GitHub release.
With Nexus enabled and dry-run disabled, the workflow then publishes a new version of each Nexus file group and
archives the version it replaces. It uses up to 255 characters from the matching section of `CHANGELOG.md` for each
file description. The player upload also updates the mod's version and adds the full section to the Nexus changelog.

## One-time setup

Create the OStim VN page on Nexus Mods and upload the first archive for each file group in the website's Manage
Files editor. Use Main for OStim VN, Miscellaneous for OStim VN Studio, and Optional for Jenassa - Coin and Company.
The [official upload action](https://github.com/Nexus-Mods/upload-action) requires an existing file group. The
[Nexus API](https://api.nexusmods.com/openapi.yaml) also exposes an experimental endpoint to create a file on an
existing mod page. This workflow uses the website for initial setup.

Get a personal API key from [Nexus Mods API Keys](https://www.nexusmods.com/settings/api-keys) while signed in
with a Nexus account that can manage the mod. Run these commands from the OStim VN repository, replacing the
placeholders. `gh secret set` prompts for the key.

```sh
gh secret set NEXUS_API_KEY
gh variable set NEXUS_GAME_DOMAIN --body skyrimspecialedition
gh variable set NEXUS_MOD_ID --body "<number in the Nexus mod page URL>"
gh variable set NEXUS_PLAYER_FILE_ID --body "<OStim VN file group ID>"
gh variable set NEXUS_STUDIO_FILE_ID --body "<OStim VN Studio file group ID>"
gh variable set NEXUS_JENASSA_FILE_ID --body "<Jenassa file group ID>"
```

`NEXUS_MOD_ID` is the number after `/mods/` in the website URL. To find the stable file group IDs, use the
**Advanced** option in the Nexus Files tab or the file's edit menu under **Manage Files**. You can also look up the
groups by name using the v3 API. The workflow makes the same lookup to confirm that all three groups belong to the mod.
Use the IDs from `data.mod_files[].id`. Individual download and version URLs can contain IDs for a specific version.

```powershell
$domain = 'skyrimspecialedition'
$modNumber = '<number in the Nexus mod page URL>'
$api = 'https://api.nexusmods.com/v3'
$headers = @{ apikey = [System.Net.NetworkCredential]::new('', (Read-Host 'Nexus API key' -AsSecureString)).Password }
try {
    $mod = Invoke-RestMethod "$api/games/$domain/mods/$modNumber" -Headers $headers
    $files = Invoke-RestMethod "$api/mods/$($mod.data.id)/files" -Headers $headers
    $files.data.mod_files | Select-Object name, id
} finally {
    Remove-Variable headers
}
```

## Run the release

1. Set `VERSION` and add its section to `CHANGELOG.md` on `main`. Choose a version that has yet to be published
   on GitHub.
2. Open **Actions → release → Run workflow**, choose `main`, and enable `nexus`. Leave `nexus_dry_run` enabled
   to print the Nexus API calls in the log. The run still prepares the GitHub draft. After building the archives
   locally, you can also run `node tools/nexus-release.js --dry-run` from the repository root without a key.
3. For a live upload, run the workflow with `nexus` enabled and `nexus_dry_run` disabled. The CLI equivalent is
   `gh workflow run release.yml --ref main -f nexus=true -f nexus_dry_run=false`. Missing Nexus settings produce a
   notice and leave the GitHub draft available.
4. Check the three file versions on Nexus and publish the GitHub draft when ready. Nexus files can go live while
   the GitHub release is still a draft. Keep the draft open until Nexus finishes so you can rerun if an upload fails.

On a rerun, the workflow checks each group for the exact version and skips any version that already exists.
Keep the same release commit and archives when retrying. If the player file was published but the mod changelog
update failed, add the matching section manually in Nexus. Once the GitHub release is published, the workflow's
existing version guard prevents a rerun for that version.
