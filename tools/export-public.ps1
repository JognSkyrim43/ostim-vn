# Make out\public: a fresh git repository with one commit of the publishable tree (docs/release/plan.md section 5).
# Takes the working tree's files that git tracks (untracked files are left out, with a warning), minus the private
# workspace files:
# CLAUDE.md (every folder), .claude\, .privacy.local, local.config.json, notes\, backups\, out\, stage\, release\,
# docs\reviews\ and docs\ux\ (internal audits and UX reviews), docs\release\ (drafts of the release pages).
# CommonLibSSE-NG goes in as the submodule extern\commonlibsse-ng, pinned to the main repo's gitlink, else to the
# commit of the configured local checkout (`commonlib`). Nothing is downloaded or pushed.
# Then tools\privacy-check.js runs inside the export (files and history) with this repo's .privacy.local, and the
# script fails unless it is clean.
# usage: tools\export-public.ps1 [-AuthorName <name>] [-AuthorEmail <email>] [-Out <folder>] [-Message <text>]
param(
	[string]$AuthorName = "JognSkyrim43",
	[string]$AuthorEmail = "26386465+JognSkyrim43@users.noreply.github.com",
	[string]$Out = (Join-Path $PSScriptRoot "..\out\public"),
	[string]$Message = ""
)
$ErrorActionPreference = "Stop"
if (-not $AuthorName -or -not $AuthorEmail) { throw "set -AuthorName and -AuthorEmail (the public identity); the export is not committed without them" }
. (Join-Path $PSScriptRoot "config.ps1"); $cfg = Get-OsvConfig
$root = $cfg.root
$version = (Get-Content -Raw (Join-Path $root "VERSION")).Trim()
if (-not $Message) { $Message = "OStim VN $version" }

function Invoke-Git([string]$dir, [string[]]$gitArgs) {
	$o = & git -C $dir @gitArgs 2>&1
	if ($LASTEXITCODE) { throw "git $($gitArgs -join ' ') failed: $o" }
	return $o
}

# 1. the file list
$exclude = @(
	'(^|/)CLAUDE\.md$', '^\.claude/', '^\.privacy\.local$', '^local\.config\.json$',
	'^notes/', '^backups/', '^out/', '^stage/', '^release/',
	'^docs/reviews/', '^docs/ux/', '^docs/release/'
)
$untracked = @((Invoke-Git $root @("ls-files", "-o", "--exclude-standard")) | ForEach-Object { "$_" } | Where-Object { $_ })
if ($untracked) { Write-Warning "left out (not tracked by git): $($untracked -join ', ')" }
$dirty = @((Invoke-Git $root @("status", "--porcelain", "--untracked-files=no")) | Where-Object { $_ })
if ($dirty) { Write-Warning "tracked files have uncommitted changes; the export takes the working tree: $(($dirty | ForEach-Object { "$_".Substring(3) }) -join ', ')" }
$list = (Invoke-Git $root @("ls-files", "-c")) | ForEach-Object { "$_" } |
	Where-Object { $f = $_; -not ($exclude | Where-Object { $f -match $_ }) } |
	Where-Object { Test-Path -LiteralPath (Join-Path $root $_) -PathType Leaf } | Sort-Object -Unique

# 2. a fresh folder
# empty it rather than delete it: an editor or file watcher with the folder open keeps the folder itself locked
if (Test-Path $Out) { Get-ChildItem -LiteralPath $Out -Force | Remove-Item -Recurse -Force }
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
foreach ($f in $list) {
	$dst = Join-Path $Out $f
	New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
	Copy-Item -LiteralPath (Join-Path $root $f) $dst
}

# 3. temporary patches for files another change owns (each one is removed here once the source carries the fix)
$patches = @(
	@{ file = "tools/check-scripts.js"
	   old = 'const baseDir = process.env\.OSTIM_SCENES \|\| "[^"]*";'   # a regex: the old default named a local folder
	   new = 'const baseDir = require("./lib/config.js").load().ostimScenes || "";   // OSTIM_SCENES / local.config.json; "" = skip' }
)
foreach ($p in $patches) {
	$path = Join-Path $Out $p.file
	$text = [IO.File]::ReadAllText($path)
	if ([regex]::IsMatch($text, $p.old)) {
		[IO.File]::WriteAllText($path, [regex]::Replace($text, $p.old, $p.new.Replace('$', '$$')), (New-Object Text.UTF8Encoding $false))
		Write-Warning "patched $($p.file) in the export only: apply the same change in the repo (then drop it from export-public.ps1)"
	}
}

# 4. one commit
$env:GIT_AUTHOR_NAME = $AuthorName; $env:GIT_AUTHOR_EMAIL = $AuthorEmail
$env:GIT_COMMITTER_NAME = $AuthorName; $env:GIT_COMMITTER_EMAIL = $AuthorEmail
try {
	Invoke-Git $Out @("init", "-q", "-b", "main") | Out-Null
	Invoke-Git $Out @("config", "core.autocrlf", "false") | Out-Null
	Invoke-Git $Out @("add", "-A") | Out-Null
	# the CommonLib submodule: a gitlink only (no clone)
	$sha = $null
	$link = (& git -C $root ls-files -s -- extern/commonlibsse-ng 2>$null) | Where-Object { $_ -match '^160000 ' }
	if ($link) { $sha = ($link -split '\s+')[1] }
	elseif (Test-Path (Join-Path $cfg.commonlib ".git")) {
		$sha = (Invoke-Git $cfg.commonlib @("rev-parse", "HEAD")) | Select-Object -First 1
		Write-Warning "the main repo has no gitlink for extern/commonlibsse-ng: pinned to the local checkout's $sha"
	}
	if (-not $sha) { throw "no CommonLibSSE-NG commit to pin (add the submodule gitlink in the repo, or set commonlib)" }
	Invoke-Git $Out @("update-index", "--add", "--cacheinfo", "160000,$sha,extern/commonlibsse-ng") | Out-Null
	Invoke-Git $Out @("-c", "user.name=$AuthorName", "-c", "user.email=$AuthorEmail", "-c", "commit.gpgsign=false",
		"commit", "-q", "-m", $Message) | Out-Null
} finally {
	Remove-Item Env:GIT_AUTHOR_NAME, Env:GIT_AUTHOR_EMAIL, Env:GIT_COMMITTER_NAME, Env:GIT_COMMITTER_EMAIL -ErrorAction SilentlyContinue
}
$head = Invoke-Git $Out @("log", "-1", "--format=%h %an <%ae> %s")
Write-Host "EXPORTED $Out ($($list.Count) files, CommonLib $sha): $head"

# 5. privacy check of the export: its files and its history, with this repo's personal strings
$local = Join-Path $root ".privacy.local"
$pcArgs = @((Join-Path $Out "tools\privacy-check.js"), "--history", "all")
if (Test-Path $local) { $pcArgs += @("--local", $local) } else { Write-Warning "no .privacy.local: only the generic patterns are checked" }
& node @pcArgs
if ($LASTEXITCODE) { throw "privacy check failed inside the export ($Out): do not publish it" }
