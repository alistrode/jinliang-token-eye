param(
  [switch]$NoBrowser,
  [int]$Port = 4173,
  [string]$Page = "intel-radar.html"
)

# ASCII-only launcher for the Jinliang Intel Radar (auto-monitor web).
# - If the local server is not healthy, start it hidden and wait.
# - Then open the intel radar page in the default browser.

$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$Port/$Page"
$healthUrl = "http://127.0.0.1:$Port/api/health"
$intelUrl = "http://127.0.0.1:$Port/api/intel"

function Show-LaunchError([string]$message) {
  try {
    $wsh = New-Object -ComObject WScript.Shell
    [void]$wsh.Popup($message, 0, "Jinliang Intel Radar", 16)
  } catch {
    # No UI available.
  }
}

function Test-JinliangServer {
  try {
    $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
    return ($response.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Test-IntelRadar {
  try {
    $response = Invoke-WebRequest -Uri $intelUrl -UseBasicParsing -TimeoutSec 5
    return ($response.StatusCode -eq 200)
  } catch {
    return $false
  }
}

if (-not (Test-JinliangServer)) {
  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCommand) {
    Show-LaunchError "Node.js 20+ was not found in PATH.`n`nInstall Node.js, or start the server manually:`ncd `"$project`"`nnpm start"
    exit 1
  }

  $previousPort = $env:PORT
  $env:PORT = "$Port"
  try {
    Start-Process -FilePath $nodeCommand.Source -ArgumentList @("server.mjs") -WorkingDirectory $project -WindowStyle Hidden | Out-Null

    $ready = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
      Start-Sleep -Milliseconds 500
      if (Test-JinliangServer) {
        $ready = $true
        break
      }
    }

    if (-not $ready) {
      Show-LaunchError "The Jinliang server did not become ready at http://127.0.0.1:$Port/`n`nCheck that port $Port is free, then run 'npm start' in:`n$project"
      exit 1
    }
  } finally {
    if ($null -eq $previousPort) {
      Remove-Item Env:PORT -ErrorAction SilentlyContinue
    } else {
      $env:PORT = $previousPort
    }
  }
}

if (-not (Test-IntelRadar)) {
  Show-LaunchError "The server is running, but the Intel Radar endpoint is not ready at $intelUrl.`n`nRestart the server with 'npm start' in:`n$project"
  exit 1
}

if (-not $NoBrowser) {
  Start-Process $url
}
