# Starts Chore Pool (if it isn't running yet) and opens it in your browser.
# Used by the "Chore Pool" shortcut on the Desktop / Start menu / taskbar.
$project = Split-Path -Parent $PSScriptRoot
$url = 'http://localhost:5173'

function Test-ChorePool {
  try { (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}

if (-not (Test-ChorePool)) {
  if (-not (Test-Path (Join-Path $project 'node_modules'))) {
    Start-Process cmd.exe -ArgumentList '/c npm install' -WorkingDirectory $project -WindowStyle Hidden -Wait
  }
  # Always port 5173, so the app keeps the same saved data every time.
  Start-Process cmd.exe -ArgumentList '/c npm run dev -- --port 5173 --strictPort' -WorkingDirectory $project -WindowStyle Hidden
  for ($i = 0; $i -lt 60 -and -not (Test-ChorePool); $i++) { Start-Sleep -Milliseconds 500 }
}

Start-Process $url
