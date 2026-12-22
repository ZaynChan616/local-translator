@echo off
chcp 65001 >nul
set "EXT_DIR=%~dp0extension"

:: Copy extension directory path to clipboard
powershell -NoProfile -Command "Set-Clipboard -Value '%EXT_DIR%'"

echo ============================================================
echo   Local Translator 浏览器扩展半自动安装向导
echo ============================================================
echo.
echo [1/2] 已自动把扩展文件夹路径复制到剪贴板：
echo       %EXT_DIR%
echo.
echo [2/2] 正在打开浏览器扩展管理页...
echo       请在打开的页面中：
echo         1) 打开右上角「开发者模式」
echo         2) 点击「加载已解压的扩展程序」
echo         3) 在弹出的文件夹地址栏按 Ctrl+V 粘贴并回车，点击「选择文件夹」
echo.

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
    start "" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "edge://extensions/"
) else (
    start "" "msedge" "edge://extensions/"
)

pause
