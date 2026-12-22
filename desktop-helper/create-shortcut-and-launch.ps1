$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$desktopDir = [Environment]::GetFolderPath('Desktop')
$extDir = Join-Path $projectDir 'extension'

# 1. Create Desktop Shortcut: Local Translator.lnk (behaves like a native .exe launcher)
$wsh = New-Object -ComObject WScript.Shell
$shortcutPath = Join-Path $desktopDir 'Local Translator.lnk'
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = Join-Path $projectDir 'start.bat'
$sc.WorkingDirectory = $projectDir
$sc.WindowStyle = 7  # Minimized so no flashing console window
$sc.Description = 'Local Translator - 本地双模翻译与 SM-2 记忆词本 (全局热键 Ctrl+Alt+T)'
$sc.IconLocation = "$env:SystemRoot\System32\shell32.dll,14"
$sc.Save()

Write-Output "SHORTCUT_CREATED=$shortcutPath"

# 2. Stop any existing duplicate instances cleanly
Get-CimInstance Win32_Process | Where-Object {
    $_.CommandLine -like '*local-translator*server.js*' -or $_.CommandLine -like '*tray-helper.ps1*'
} | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

# 3. Start local Node server (background hidden)
Start-Process -FilePath 'node' -ArgumentList 'src/server.js' -WorkingDirectory $projectDir -WindowStyle Hidden
Start-Sleep -Milliseconds 900

# 4. Start Windows Tray & Global Hotkey Helper (Ctrl+Alt+T)
Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','desktop-helper\tray-helper.ps1' -WorkingDirectory $projectDir -WindowStyle Hidden

# 5. Copy extension path to clipboard & open Chrome/Edge extensions page + main dashboard
Set-Clipboard -Value $extDir

$chromeCandidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$edgeCandidates = @(
    "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)

$launched = $false
foreach ($c in $chromeCandidates) {
    if (Test-Path $c) {
        Start-Process -FilePath $c -ArgumentList 'http://127.0.0.1:38420/', 'chrome://extensions/'
        Write-Output "BROWSER_OPENED=Chrome"
        $launched = $true
        break
    }
}
if (-not $launched) {
    foreach ($e in $edgeCandidates) {
        if (Test-Path $e) {
            Start-Process -FilePath $e -ArgumentList 'http://127.0.0.1:38420/', 'edge://extensions/'
            Write-Output "BROWSER_OPENED=Edge"
            $launched = $true
            break
        }
    }
}
if (-not $launched) {
    Start-Process 'http://127.0.0.1:38420/'
    Write-Output "BROWSER_OPENED=Default"
}

Write-Output "EXT_DIR_COPIED=$extDir"
