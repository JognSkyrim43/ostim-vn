# Stage OStim VN into a mod folder layout:
#   <Out>\SKSE\Plugins\OStimVN.dll (+ .pdb in dev mode) and OStimVN.ini
#   <Out>\Magelight\OStimVN\views\OStimVN\  (the pages: index.html, characters.html, css, js, data)
#   <Out>\OStimVN\portraits\<pack>\         (the built-in portrait packs from packs\)
#   <Out>\OStimVN\scripts\<pack>\           (the built-in script packs from scripts\)
#   <Out>\Scripts\OStimVN.pex, Source\Scripts\OStimVN.psc   (the Papyrus API)
#   <Out>\OStimVN.esp, <Out>\MCM\Config\OStimVN\, <Out>\Scripts\OStimVN_MCM.pex, <Out>\Source\Scripts\OStimVN_MCM.psc
#                                           (the MCM, from mcm\: MCM Helper's config, the ESL plugin with its quest, its script)
# -Release (tools\release.ps1 uses it) builds the player file instead of a dev install:
#   no .pdb, no dev test material (view\js\test.js, scripts whose trigger is "test"), the committed .pex files only,
#   scrubbed with tools\pex-scrub.js, and OStimVN\docs\ (README.txt, LICENSE.txt, THIRD-PARTY-NOTICES.txt).
#   A dev install (no -Release) sets [Dev] Commands = 1 in the staged OStimVN.ini (the OSVTest command); a release keeps 0.
# usage: tools\stage.ps1 [-BuildDir <cmake build folder>] [-Out <folder>] [-Release]
#   -BuildDir defaults to the machine config's buildOut (env OSV_OUT or local.config.json, see tools\config.ps1)
param(
	[string]$BuildDir = "",
	[string]$Out = (Join-Path $PSScriptRoot "..\stage"),
	[switch]$Release
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "config.ps1"); $cfg = Get-OsvConfig
if (-not $BuildDir) { $BuildDir = $cfg.buildOut }
$root = $cfg.root
$version = (Get-Content -Raw (Join-Path $root "VERSION")).Trim()
$dll = Join-Path $BuildDir "OStimVN.dll"
if (-not (Test-Path $dll)) { throw "not built: $dll (run dll\build.cmd)" }

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
$plugins = Join-Path $Out "SKSE\Plugins"
$view = Join-Path $Out "Magelight\OStimVN\views\OStimVN"
New-Item -ItemType Directory -Force $plugins, $view | Out-Null

Copy-Item $dll $plugins
$pdb = Join-Path $BuildDir "OStimVN.pdb"
if (-not $Release -and (Test-Path $pdb)) { Copy-Item $pdb $plugins }
Copy-Item (Join-Path $root "dll\data\OStimVN.ini") $plugins
$ini = Join-Path $plugins "OStimVN.ini"
$iniText = [IO.File]::ReadAllText($ini)
if ($iniText -notmatch '(?m)^Commands = 0\r?$') { throw "dll\data\OStimVN.ini: no 'Commands = 0' line ([Dev])" }
# dev installs get the dev console command OSVTest ([Dev] Commands = 1); the player file keeps it off
if (-not $Release) { [IO.File]::WriteAllText($ini, ($iniText -replace '(?m)^Commands = 0(\r?)$', 'Commands = 1$1'), (New-Object Text.UTF8Encoding $false)) }
Copy-Item -Recurse (Join-Path $root "view\*") $view
Remove-Item -Recurse -Force (Join-Path $view "dev")   # the UI harness, scenarios and Studio are dev-only
if ($Release) {
	# OSVTest's page side (view/js/test.js); app.js runs without it
	Remove-Item -Force (Join-Path $view "js\test.js")
	$index = Join-Path $view "index.html"
	$html = [IO.File]::ReadAllText($index)
	$html = [regex]::Replace($html, '[ \t]*<script src="js/test\.js"></script>\r?\n', '')
	[IO.File]::WriteAllText($index, $html, (New-Object Text.UTF8Encoding $false))
}
# the built-in portrait packs: <Out>\OStimVN\portraits\<pack>\ (Data/OStimVN/portraits, docs/packs.md). Dev installs only:
# the player file ships no portraits for now (without a pack the stage simply shows none)
if (-not $Release) {
	$packs = Join-Path $Out "OStimVN\portraits"
	New-Item -ItemType Directory -Force $packs | Out-Null
	Copy-Item -Recurse (Join-Path $root "packs\*") $packs
}
# the built-in script packs: <Out>\OStimVN\scripts\<pack>\ (Data/OStimVN/scripts, docs/api.md)
$scripts = Join-Path $Out "OStimVN\scripts"
New-Item -ItemType Directory -Force $scripts | Out-Null
Copy-Item -Recurse (Join-Path $root "scripts\*") $scripts
if ($Release) {
	# dev tests (trigger "test", played by OSVTest) stay out of the player file; a pack left without scripts goes too
	Get-ChildItem $scripts -Directory | ForEach-Object {
		Get-ChildItem $_.FullName -Filter *.json | Where-Object { $_.Name -ne "pack.json" -and $_.Name -ne "quests.json" } | ForEach-Object {
			if ((Get-Content -Raw $_.FullName) -match '"trigger"\s*:\s*"test"') { Remove-Item $_.FullName }
		}
		if (-not (Get-ChildItem $_.FullName -Filter *.json | Where-Object { $_.Name -ne "pack.json" -and $_.Name -ne "quests.json" })) { Remove-Item -Recurse -Force $_.FullName }
	}
	if (-not (Get-ChildItem $scripts)) { Remove-Item -Force $scripts }
}

# Papyrus: both sources under Source\Scripts (the SE convention), the compiled scripts under Scripts.
# The repo commits the compiled .pex files (CI can't compile Papyrus): dll\papyrus\OStimVN.pex and
# mcm\Scripts\OStimVN_MCM.pex, scrubbed with tools\pex-scrub.js. A fresh local compile of the API
# (houseCARL compile_script against dll\papyrus\stubs, to out\papyrus\Scripts) wins in dev mode when it is newer.
$srcDir = Join-Path $Out "Source\Scripts"
$pexDir = Join-Path $Out "Scripts"
New-Item -ItemType Directory -Force $srcDir, $pexDir | Out-Null
function Use-Pex([string]$name, [string]$psc, [string[]]$candidates) {
	Copy-Item $psc $srcDir
	$found = $candidates | Where-Object { Test-Path $_ } | Sort-Object { (Get-Item $_).LastWriteTime } -Descending | Select-Object -First 1
	if (-not $found) { Write-Warning "no $name.pex: it is not staged (compile $psc)"; return }
	if ((Get-Item $found).LastWriteTime -lt (Get-Item $psc).LastWriteTime) { Write-Warning "$found is older than $psc : recompile it" }
	Copy-Item $found (Join-Path $pexDir "$name.pex")
}
$apiPex = @(Join-Path $root "dll\papyrus\OStimVN.pex")
if (-not $Release) { $apiPex += Join-Path $root "out\papyrus\Scripts\OStimVN.pex" }
Use-Pex "OStimVN" (Join-Path $root "dll\papyrus\OStimVN.psc") $apiPex

# the MCM (mcm\): OStimVN.esp (ESL, quest OSV_MCMQuest, made with houseCARL), MCM Helper's config, the MCM script.
# Compile mcm\Source\Scripts\OStimVN_MCM.psc with houseCARL compile_script (import_dirs = dll\papyrus;dll\papyrus\stubs,
# auto_imports=false, out_path = mcm) to mcm\Scripts\OStimVN_MCM.pex, then scrub it (node tools\pex-scrub.js).
$mcm = Join-Path $root "mcm"
Copy-Item (Join-Path $mcm "OStimVN.esp") $Out
Copy-Item -Recurse (Join-Path $mcm "MCM") (Join-Path $Out "MCM")
$translations = Join-Path $Out "Interface\Translations"
New-Item -ItemType Directory -Force $translations | Out-Null
Copy-Item (Join-Path $mcm "Interface\Translations\OStimVN_*.txt") $translations
# SKSE only loads the current language's file. Use the English labels for the other game languages.
foreach ($language in @("CZECH", "FRENCH", "GERMAN", "ITALIAN", "JAPANESE", "POLISH", "SPANISH")) {
	Copy-Item (Join-Path $translations "OStimVN_ENGLISH.txt") (Join-Path $translations "OStimVN_$language.txt")
}
Use-Pex "OStimVN_MCM" (Join-Path $mcm "Source\Scripts\OStimVN_MCM.psc") @(Join-Path $mcm "Scripts\OStimVN_MCM.pex")

if ($Release) {
	# no compiling user or machine name in the shipped scripts
	node (Join-Path $root "tools\pex-scrub.js") (Get-ChildItem $pexDir -Filter *.pex | ForEach-Object FullName)
	if ($LASTEXITCODE) { throw "pex-scrub failed" }
	$docs = Join-Path $Out "OStimVN\docs"
	New-Item -ItemType Directory -Force $docs | Out-Null
	Copy-Item (Join-Path $root "LICENSE") (Join-Path $docs "LICENSE.txt")
	Copy-Item (Join-Path $root "THIRD-PARTY-NOTICES.md") (Join-Path $docs "THIRD-PARTY-NOTICES.txt")
	$readme = (Get-Content -Raw (Join-Path $root "dll\data\README.txt")).Replace("{version}", $version)
	[IO.File]::WriteAllText((Join-Path $docs "README.txt"), $readme.Replace("`r`n", "`n").Replace("`n", "`r`n"), (New-Object Text.UTF8Encoding $false))
}

$ErrorActionPreference = "Continue"   # git writes to stderr with no commit yet; that must not stop staging
$sha = (cmd /c "git -C `"$root`" rev-parse --short HEAD 2>nul")
if (-not $sha) { $sha = "nocommit" }
$dirty = if (cmd /c "git -C `"$root`" status --porcelain 2>nul") { "+dirty" } else { "" }
$build = [ordered]@{ version = $version; git = "$sha$dirty" }
if (-not $Release) { $build.staged = (Get-Date -Format "yyyy-MM-dd HH:mm") }   # a release stays byte-identical per commit
$build | ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $view "build.json")
Write-Host "STAGED $Out (version $version, git $sha$dirty$(if ($Release) { ', release' }))"
