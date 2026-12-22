@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo [Local Translator] 正在启动本地翻译与单词本服务 (http://127.0.0.1:38420)...

powershell -NoProfile -WindowStyle Hidden -Command "Start-Process node -ArgumentList 'src/server.js' -WorkingDirectory '%~dp0' -RedirectStandardError 'data\server.err.log' -WindowStyle Hidden"
timeout /t 1 /nobreak >nul

echo [Local Translator] 正在启动 Windows 托盘与全局快捷键助手 (Ctrl+Alt+T)...
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','desktop-helper\tray-helper.ps1' -WorkingDirectory '%~dp0' -WindowStyle Hidden"

start "" "http://127.0.0.1:38420/"
echo 启动完成！本窗口将在 2 秒后自动关闭。
timeout /t 2 /nobreak >nul
