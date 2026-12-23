$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $projectDir 'data'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

# Locate node.exe reliably
$nodeExe = @(
    "$env:ProgramFiles\nodejs\node.exe",
    "$env:ProgramFiles (x86)\nodejs\node.exe",
    "$env:LocalAppData\Programs\nodejs\node.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $nodeExe) { $nodeExe = 'node' }

# Check if server is already listening on 38420
$serverUp = $false
try {
    $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:38420/api/health' -UseBasicParsing -TimeoutSec 1
    if ($resp.StatusCode -eq 200) { $serverUp = $true }
} catch {}

if (-not $serverUp) {
    $serverScript = Join-Path $projectDir 'src\server.js'
    $errLog = Join-Path $dataDir 'server.err.log'
    Start-Process -FilePath $nodeExe -ArgumentList "`"$serverScript`"" -WorkingDirectory $projectDir -RedirectStandardError $errLog -WindowStyle Hidden

    # Wait up to 4 seconds for server to become healthy
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:38420/api/health' -UseBasicParsing -TimeoutSec 1
            if ($resp.StatusCode -eq 200) { $serverUp = $true; break }
        } catch {}
    }
}

# Start tray helper if not already running
$trayRunning = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*tray-helper.ps1*' }
if (-not $trayRunning) {
    $trayScript = Join-Path $projectDir 'desktop-helper\tray-helper.ps1'
    Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',"`"$trayScript`"" -WorkingDirectory $projectDir -WindowStyle Hidden
}

# Open dashboard in browser
Start-Process 'http://127.0.0.1:38420/'
