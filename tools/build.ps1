# Build OStimVN.dll with dll\build.cmd and keep the whole output in out\build.log.
# The console shows the last lines (the errors, when there are any), then BUILD OK or BUILD FAILED.
# The exit code matches: 0 when the DLL built, 1 when it didn't.
# usage: powershell -ExecutionPolicy Bypass -File tools\build.ps1 [-Clean] [-Tail <lines>]
#   -Clean   wipe the build folder first (dll\build.cmd clean)
#   -Tail    how many lines of the log to show at the end (default 30)
param(
	[switch]$Clean,
	[int]$Tail = 30
)
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root "out"
New-Item -ItemType Directory -Force $outDir | Out-Null
$log = Join-Path $outDir "build.log"
$cmd = Join-Path $root "dll\build.cmd"
$arg = if ($Clean) { "clean" } else { "" }

# cmd.exe runs the batch file; 2>&1 inside cmd keeps the compiler's stderr in the same log without PowerShell wrapping it
& cmd.exe /d /c "`"$cmd`" $arg 2>&1" | Out-File -FilePath $log -Encoding utf8
$code = $LASTEXITCODE

$lines = Get-Content $log
$lines | Where-Object { $_ -like "Reconfiguring:*" } | Write-Output
$lines = $lines | Where-Object { $_ -notlike "Reconfiguring:*" }
$errs = $lines | Where-Object { $_ -match ": (fatal )?error |error C\d+|error LNK\d+|CMake Error|FAILED:" }
if ($code -ne 0 -and $errs) {
	Write-Output "errors (first 20; the whole output is in $log):"
	$errs | Select-Object -First 20 | ForEach-Object { Write-Output "  $_" }
} else {
	$lines | Select-Object -Last $Tail | ForEach-Object { Write-Output $_ }
}
if ($code -eq 0) {
	Write-Output "BUILD OK (log: $log)"
	exit 0
}
Write-Output "BUILD FAILED (exit code $code; log: $log)"
exit 1
