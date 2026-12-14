# LoveVerse local launcher (Windows PowerShell 5.1+).
# Used by setup.cmd / start-loveverse.cmd / stop-loveverse.cmd.
#   setup : checks Node, installs npm dependencies
#   start : starts the world server and the Expo web dev server, waits until
#           both answer, prints the URL and opens it
#   stop  : stops only the processes recorded by "start"
param(
  [Parameter(Position = 0)][ValidateSet('setup', 'start', 'stop', 'status')][string]$Action = 'start',
  [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$State = Join-Path $Root '.loveverse'
$Logs = Join-Path $State 'logs'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
Set-Location $Root

function Write-Step($msg) { Write-Host "[LoveVerse] $msg" -ForegroundColor Magenta }

function Test-NodeVersion {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js was not found. Install Node.js 23.6 or newer from https://nodejs.org and run setup.cmd again.' }
  $v = (& node -p "process.versions.node").Trim()
  $parts = $v.Split('.') | ForEach-Object { [int]$_ }
  if ($parts[0] -lt 23 -or ($parts[0] -eq 23 -and $parts[1] -lt 6)) {
    throw "Node.js $v is too old: the world server uses built-in TypeScript type stripping (Node 23.6+)."
  }
  Write-Step "Node.js $v"
}

function Test-PortFree([int]$port) {
  try {
    $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $port)
    $l.Start(); $l.Stop(); return $true
  } catch { return $false }
}

function Get-SavedPid($name) {
  $f = Join-Path $State "$name.pid"
  if (-not (Test-Path $f)) { return $null }
  $id = [int](Get-Content $f -Raw).Trim()
  if (Get-Process -Id $id -ErrorAction SilentlyContinue) { return $id }
  Remove-Item $f -ErrorAction SilentlyContinue
  return $null
}

function Stop-Saved($name) {
  $id = Get-SavedPid $name
  if ($id) {
    # /T stops the process tree that this launcher started (npx -> node -> metro)
    & taskkill.exe /PID $id /T /F | Out-Null
    Write-Step "Stopped $name (PID $id)"
  }
  Remove-Item (Join-Path $State "$name.pid") -ErrorAction SilentlyContinue
}

switch ($Action) {
  'setup' {
    Test-NodeVersion
    Write-Step 'Installing dependencies (npm install)...'
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    if (-not (Test-Path (Join-Path $Root '.env'))) {
      Write-Step 'No .env found: the app runs in isolated demo mode (no Supabase). See .env.example to connect a real project.'
    }
    Write-Step 'Setup complete. Run start-loveverse.cmd'
  }

  'start' {
    Test-NodeVersion
    if (-not (Test-Path (Join-Path $Root 'node_modules'))) { throw 'Dependencies are missing: run setup.cmd first.' }

    # ---- world server
    $portFile = Join-Path $State 'world-port'
    $worldPid = Get-SavedPid 'world'
    if ($worldPid -and (Test-Path $portFile)) {
      Write-Step "World server already running (PID $worldPid)"
    } else {
      Remove-Item $portFile -ErrorAction SilentlyContinue
      $env:LV_PORT_FILE = $portFile
      $p = Start-Process -FilePath 'node' -ArgumentList '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'server/world-server.mts' `
        -WorkingDirectory $Root -RedirectStandardOutput (Join-Path $Logs 'world.log') -RedirectStandardError (Join-Path $Logs 'world.err.log') `
        -WindowStyle Hidden -PassThru
      Set-Content -Path (Join-Path $State 'world.pid') -Value $p.Id -Encoding ascii
      $deadline = (Get-Date).AddSeconds(20)
      while (-not (Test-Path $portFile)) {
        if ($p.HasExited) { throw "World server exited. See $Logs\world.err.log" }
        if ((Get-Date) -gt $deadline) { throw "World server did not start in 20 s. See $Logs\world.log" }
        Start-Sleep -Milliseconds 250
      }
    }
    $worldPort = [int](Get-Content $portFile -Raw).Trim()
    $health = Invoke-RestMethod -Uri "http://localhost:$worldPort/health" -TimeoutSec 5
    if (-not $health.ok) { throw 'World server health check failed' }
    Write-Step "World server: ws://localhost:$worldPort/world (health OK)"

    # ---- Expo web
    $webPid = Get-SavedPid 'web'
    $webPortFile = Join-Path $State 'web-port'
    if ($webPid -and (Test-Path $webPortFile)) {
      $webPort = [int](Get-Content $webPortFile -Raw).Trim()
      Write-Step "Web dev server already running (PID $webPid)"
    } else {
      $webPort = 8081
      while (-not (Test-PortFree $webPort)) { $webPort++; if ($webPort -gt 8099) { throw 'No free port between 8081 and 8099' } }
      $env:EXPO_PUBLIC_WORLD_SERVER_PORT = "$worldPort"
      $env:BROWSER = 'none'
      $env:EXPO_NO_TELEMETRY = '1'
      Remove-Item Env:CI -ErrorAction SilentlyContinue
      $p = Start-Process -FilePath 'npx.cmd' -ArgumentList 'expo', 'start', '--web', '--port', "$webPort" `
        -WorkingDirectory $Root -RedirectStandardOutput (Join-Path $Logs 'web.log') -RedirectStandardError (Join-Path $Logs 'web.err.log') `
        -WindowStyle Hidden -PassThru
      Set-Content -Path (Join-Path $State 'web.pid') -Value $p.Id -Encoding ascii
      Set-Content -Path $webPortFile -Value $webPort -Encoding ascii
    }
    $url = "http://localhost:$webPort"
    Write-Step "Waiting for $url (first start bundles the app, this can take a minute)..."
    $deadline = (Get-Date).AddSeconds(240)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
      try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
        if ($r.StatusCode -eq 200) { $ready = $true; break }
      } catch { Start-Sleep -Seconds 2 }
    }
    if (-not $ready) { throw "The web dev server did not answer. See $Logs\web.log" }
    Write-Step "LoveVerse is running: $url"
    Write-Step 'Second client: open the same URL in another tab or device on your network and choose "Join the demo as Emma".'
    Write-Step 'Stop everything with stop-loveverse.cmd'
    if (-not $NoBrowser) { Start-Process $url }
  }

  'stop' {
    Stop-Saved 'web'
    Stop-Saved 'world'
    Remove-Item (Join-Path $State 'world-port'), (Join-Path $State 'web-port') -ErrorAction SilentlyContinue
    Write-Step 'Stopped.'
  }

  'status' {
    foreach ($n in 'world', 'web') {
      $id = Get-SavedPid $n
      if ($id) { Write-Step "$n running (PID $id)" } else { Write-Step "$n not running" }
    }
  }
}
