# Build the release archives into release\ (docs/release/plan.md sections 3 and 4):
#   release\OStimVN-<ver>.7z          the player file: the mod with its MCM, no dev material (tools\stage.ps1 -Release)
#   release\OStimVN-Studio-<ver>.7z   OStim VN Studio, the desktop app, as an MO2 mod: Tools\OStim VN Studio\
#                                     OStimVNStudio.exe (one portable exe with the web UI and the example packs in it;
#                                     uses the system WebView2) plus its licences. Installed like any mod and added as
#                                     an MO2 executable, like BodySlide. Needs -StudioExe (or the cargo build of
#                                     studio-app\src-tauri in its target\release folder); left out with a warning without it
#   release\OStimVN-Jenassa-<ver>.7z  the optional example story mod (examples\jenassa-showcase: plugin, SEQ, scripts,
#                                     story and portrait packs), installed as its own mod
#   release\SHA256SUMS.txt
# The version comes from VERSION. Every staged folder must pass tools\privacy-check.js, or nothing is packed.
# Without 7-Zip the player file is a .zip (a warning says so). Nothing is downloaded.
# usage: tools\release.ps1 [-BuildDir <cmake build folder>] [-Build] [-StudioExe <OStimVNStudio.exe>]
param(
	[string]$BuildDir = "",
	[switch]$Build,
	[string]$StudioExe = "",
	[string]$Out = (Join-Path $PSScriptRoot "..\release")
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "config.ps1"); $cfg = Get-OsvConfig
$root = $cfg.root
if (-not $BuildDir) { $BuildDir = $cfg.buildOut }
$version = (Get-Content -Raw (Join-Path $root "VERSION")).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "VERSION is not a version: '$version'" }
$work = Join-Path $root "out\release"
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force $work, $Out | Out-Null
$Out = (Resolve-Path $Out).Path

if ($Build) {
	$env:OSV_OUT = $BuildDir
	cmd /c "`"$(Join-Path $root 'dll\build.cmd')`""
	if ($LASTEXITCODE) { throw "build failed" }
}
$dll = Join-Path $BuildDir "OStimVN.dll"
if (-not (Test-Path $dll)) { throw "not built: $dll" }
# the DLL has no Windows version resource; CMakeLists.txt compiles VERSION in as OSV_VERSION_STRING (a NUL-ended literal)
$bytes = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($dll))
if (-not $bytes.Contains("`0$version`0")) { throw "OStimVN.dll was not built from VERSION $version : rebuild" }

# 1. the player file
$player = Join-Path $work "OStimVN-$version"
& (Join-Path $PSScriptRoot "stage.ps1") -BuildDir $BuildDir -Out $player -Release
$leaks = Get-ChildItem -Recurse $player | Where-Object { $_.Name -match '\.pdb$|^test\.js$' -or $_.FullName -match '\\views\\OStimVN\\dev\\' }
if ($leaks) { throw "dev files in the player file: $($leaks.FullName -join ', ')" }

# 2. helpers for the README files below
$crlf = { param($s) $s.Replace("`r`n", "`n").Replace("`n", "`r`n") }
$utf8 = New-Object Text.UTF8Encoding $false

# 2b. the Studio desktop app as an MO2 mod (Tools\OStim VN Studio\)
if (-not $StudioExe) { $StudioExe = Join-Path $root "studio-app\src-tauri\target\release\OStimVNStudio.exe" }
$studioApp = Join-Path $work "OStimVN-Studio-$version"
$studioLic = $null
if (Test-Path $StudioExe) {
	$appDir = Join-Path $studioApp "Tools\OStim VN Studio"
	New-Item -ItemType Directory -Force $appDir | Out-Null
	Copy-Item $StudioExe (Join-Path $appDir "OStimVNStudio.exe")
	Copy-Item (Join-Path $root "LICENSE") (Join-Path $appDir "LICENSE.txt")
	Copy-Item (Join-Path $root "THIRD-PARTY-NOTICES.md") (Join-Path $appDir "THIRD-PARTY-NOTICES.txt")
	# the crates' own licence texts (they name their authors' addresses: shipped as they are, see step 4)
	$studioLic = Join-Path $appDir "THIRD-PARTY-LICENSES-studio.txt"
	node (Join-Path $root "tools\studio-app-licenses.js") $studioLic
	if ($LASTEXITCODE) { throw "tools\studio-app-licenses.js failed" }
	[IO.File]::WriteAllText((Join-Path $appDir "README.txt"), (& $crlf @"
OStim VN Studio $version

Write and play OStim VN stories without the game. One portable program: no install step, nothing written next to it.
It keeps its own files in %LOCALAPPDATA%\OStimVN Studio (settings, your packs, the 3D previews) and exports mods to
Documents\OStim VN Studio\mods.

Install it like a mod in Mod Organizer 2, then add it as an executable (like BodySlide):
  1. Install this archive in MO2 and tick it (it has no plugin).
  2. In MO2: the executables menu (the gears next to Run) > Edit Executables > + > Add from file, then pick
     mods\<this mod>\Tools\OStim VN Studio\OStimVNStudio.exe. Apply.
  3. Pick "OStimVNStudio" in MO2's Run list and press Run. Run from MO2, it sees your game's Data folder with every
     enabled mod, so the first-run setup only has to scan your scenes (and make the 3D previews).
It also runs on its own (double-click the exe): then it looks for your MO2 instance and reads it.

Needs the Microsoft Edge WebView2 Runtime (part of Windows 10 and 11; the Studio says so if it is missing).
The 3D previews are made from your own game files and stay on your PC: never share them.

Licence: GNU GPL version 3 or later (LICENSE.txt). Source: the OStim VN repository on GitHub (studio-app/,
tools/osv-anim/). Third-party notices: THIRD-PARTY-NOTICES.txt and THIRD-PARTY-LICENSES-studio.txt.
"@), $utf8)
} else { Write-Warning "no Studio exe ($StudioExe): build it with cargo build --release in studio-app\src-tauri; OStimVN-Studio-$version is left out" }

# 3. the Jenassa example as its own mod (the folder as it is, minus the writers' README and TEST.md, plus a short README.txt)
$exampleDir = Join-Path $root "examples\jenassa-showcase"
if (Test-Path (Join-Path $exampleDir "TODO.md")) { throw "examples\jenassa-showcase has a TODO.md: it is not finished" }
$jenassa = Join-Path $work "OStimVN-Jenassa-$version"
New-Item -ItemType Directory -Force $jenassa | Out-Null
Get-ChildItem $exampleDir | Where-Object { $_.Name -notin "README.md", "TEST.md" } | ForEach-Object { Copy-Item -Recurse $_.FullName $jenassa }
foreach ($need in "OSVEx_JenassaShowcase.esp", "SEQ\OSVEx_JenassaShowcase.seq", "OStimVN\scripts\jenassa-showcase\pack.json") {
	if (-not (Test-Path (Join-Path $jenassa $need))) { throw "the Jenassa example has no $need" }
}
node (Join-Path $root "tools\pex-scrub.js") --check (Get-ChildItem (Join-Path $jenassa "Scripts") -Filter *.pex | ForEach-Object FullName)
if ($LASTEXITCODE) { throw "the Jenassa example's .pex files are not scrubbed (node tools\pex-scrub.js)" }
[IO.File]::WriteAllText((Join-Path $jenassa "OSVEx_JenassaShowcase-README.txt"), (& $crlf @"
Jenassa: Coin and Company (an example story for OStim VN $version)

A short story with Jenassa, the Dunmer sellsword in the Drunken Huntsman (Whiterun), for a female player.
Requires OStim VN $version or later. Recommended: Open Animations RE for OStim Standalone (without it, base OStim
scenes stand in, and one version of chapter 2 is off).

Install as its own mod and enable OSVEx_JenassaShowcase.esp (a light plugin). The quest "Coin and Company" starts by
itself: talk to Jenassa ("You look like you've seen a few fights."), then come back between 18:00 and 04:00 ("About
those terms."). Chapter 2 plays later, with Jenassa hired as a follower, from the Play button in an OStim scene.

Licence: CC0-1.0 (an OStim VN example; see the OStim VN repository's examples folder for the source).
"@), $utf8)

# 4. no personal or machine data in what ships
$vendor = @()
if ($studioLic) { $vendor += @("--vendor", $studioLic) }   # third-party licence texts, as their authors wrote them
$appDirs = if (Test-Path $studioApp) { @("--dir", $studioApp) } else { @() }
node (Join-Path $root "tools\privacy-check.js") --no-tracked --dir $player --dir $jenassa @appDirs @vendor
if ($LASTEXITCODE) { throw "privacy check failed on the staged release: nothing packed" }

# 5. archives (entries in a fixed order with the commit's time, so a commit packs the same bytes again)
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$stamp = (cmd /c "git -C `"$root`" log -1 --format=%cI 2>nul")
$time = if ($stamp) { [DateTimeOffset]::Parse($stamp) } else { [DateTimeOffset]::Now }
function New-Zip([string]$dir, [string]$zip) {
	if (Test-Path $zip) { Remove-Item $zip }
	$fs = [IO.File]::Open($zip, [IO.FileMode]::CreateNew)
	$za = New-Object IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
	try {
		$base = (Resolve-Path $dir).Path.TrimEnd('\') + '\'
		Get-ChildItem -Recurse -File $dir | Sort-Object FullName | ForEach-Object {
			$name = $_.FullName.Substring($base.Length).Replace('\', '/')
			$e = $za.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
			$e.LastWriteTime = $time
			$w = $e.Open(); $r = [IO.File]::OpenRead($_.FullName)
			try { $r.CopyTo($w) } finally { $r.Dispose(); $w.Dispose() }
		}
	} finally { $za.Dispose(); $fs.Dispose() }
}
$sevenZip = (Get-Command 7z.exe -ErrorAction SilentlyContinue).Source
if (-not $sevenZip) { foreach ($c in "$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe") { if (Test-Path $c) { $sevenZip = $c } } }
Get-ChildItem $Out -Filter "OStimVN-*" | Remove-Item
# a mod archive (its folder's contents at the root): .7z with 7-Zip, else .zip
function New-ModArchive([string]$dir, [string]$name) {
	if ($sevenZip) {
		$archive = Join-Path $Out "$name.7z"
		Push-Location $dir
		try { & $sevenZip a -t7z -mx=9 -bd $archive * | Out-Null; if ($LASTEXITCODE) { throw "7-Zip failed" } } finally { Pop-Location }
	} else {
		$archive = Join-Path $Out "$name.zip"
		New-Zip $dir $archive
	}
}
if (-not $sevenZip) { Write-Warning "7-Zip is not installed: the mod files are .zip for now; plan.md wants .7z" }
New-ModArchive $player "OStimVN-$version"
New-ModArchive $jenassa "OStimVN-Jenassa-$version"
if (Test-Path $studioApp) { New-ModArchive $studioApp "OStimVN-Studio-$version" }

$sums = Get-ChildItem $Out -File | Where-Object { $_.Name -like "OStimVN-*" } | Sort-Object Name | ForEach-Object {
	"{0}  {1}" -f (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower(), $_.Name
}
[IO.File]::WriteAllLines((Join-Path $Out "SHA256SUMS.txt"), [string[]]$sums)
Get-ChildItem $Out -File | ForEach-Object { Write-Host ("{0,-36} {1,12:N0} bytes" -f $_.Name, $_.Length) }
Write-Host "RELEASE $version -> $Out"
