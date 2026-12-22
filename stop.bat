@echo off
chcp 65001 >nul
echo [Local Translator] 正在停止本地服务与托盘助手...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*local-translator*server.js*' -or $_.CommandLine -like '*tray-helper.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo 已全部停止。
timeout /t 1 /nobreak >nul
