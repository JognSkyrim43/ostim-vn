# Serve view/ on http://127.0.0.1:8777 so the UI harness works in any browser or preview pane
# (opened as a file or through an app's file viewer, its relative links to ../index.html can break).
# usage: tools\ui-serve.ps1 [-Port 8777]     then open http://127.0.0.1:8777/dev/harness.html   (Ctrl+C stops)
param([int]$Port = 8777)
$view = Resolve-Path (Join-Path $PSScriptRoot "..\view")
Write-Host "UI harness: http://127.0.0.1:$Port/dev/harness.html"
python (Join-Path $PSScriptRoot "ui-serve.py") $Port   # caching off, so Reload always shows the current files
