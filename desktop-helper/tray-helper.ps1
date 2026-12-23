# Local Translator Windows Desktop Companion
# Provides: System Tray Icon + Global Hotkey (Ctrl + Alt + T) + Game Mode Pause

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$csharpCode = @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class HotkeyWindow : NativeWindow, IDisposable {
    public const int WM_HOTKEY = 0x0312;
    public const uint MOD_ALT = 0x0001;
    public const uint MOD_CONTROL = 0x0002;
    public const int HOTKEY_ID = 9001;

    [DllImport("user32.dll")]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll")]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    public event Action HotkeyPressed;
    public bool IsRegistered { get; private set; }

    public HotkeyWindow() {
        this.CreateHandle(new CreateParams());
        EnableHotkey();
    }

    public bool EnableHotkey() {
        if (IsRegistered) return true;
        IsRegistered = RegisterHotKey(this.Handle, HOTKEY_ID, MOD_CONTROL | MOD_ALT, (uint)Keys.T);
        return IsRegistered;
    }

    public void DisableHotkey() {
        if (!IsRegistered) return;
        UnregisterHotKey(this.Handle, HOTKEY_ID);
        IsRegistered = false;
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY_ID) {
            if (HotkeyPressed != null) HotkeyPressed();
        }
        base.WndProc(ref m);
    }

    public void Dispose() {
        DisableHotkey();
        this.DestroyHandle();
    }
}
"@

Add-Type -TypeDefinition $csharpCode -ReferencedAssemblies System.Windows.Forms

$ApiBase = "http://127.0.0.1:38420"
$ProjectDir = Split-Path -Parent $PSScriptRoot

function Ensure-ServerRunning {
    try {
        $r = Invoke-WebRequest -Uri "$ApiBase/api/health" -UseBasicParsing -TimeoutSec 1
        if ($r.StatusCode -eq 200) { return }
    } catch {}
    $nodeExe = @("$env:ProgramFiles\nodejs\node.exe", "$env:LocalAppData\Programs\nodejs\node.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $nodeExe) { $nodeExe = "node" }
    $serverScript = Join-Path $ProjectDir "src\server.js"
    Start-Process -FilePath $nodeExe -ArgumentList "`"$serverScript`"" -WorkingDirectory $ProjectDir -WindowStyle Hidden
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $r = Invoke-WebRequest -Uri "$ApiBase/api/health" -UseBasicParsing -TimeoutSec 1
            if ($r.StatusCode -eq 200) { return }
        } catch {}
    }
}

function Open-CompactPopup([string]$text) {
    Ensure-ServerRunning
    $encoded = [System.Uri]::EscapeDataString($text)
    $url = "$ApiBase/popup.html?text=$encoded"

    $candidates = @(
        "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles (x86)\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    )

    foreach ($browser in $candidates) {
        if (Test-Path $browser) {
            Start-Process -FilePath $browser -ArgumentList "--app=$url", "--window-size=540,460"
            return
        }
    }
    Start-Process $url
}

function Translate-Selection {
    try {
        $prevClip = $null
        if ([System.Windows.Forms.Clipboard]::ContainsText()) {
            $prevClip = [System.Windows.Forms.Clipboard]::GetText()
        }
        [System.Windows.Forms.Clipboard]::Clear()
        Start-Sleep -Milliseconds 60
        [System.Windows.Forms.SendKeys]::SendWait("^c")
        Start-Sleep -Milliseconds 140

        $selected = ""
        if ([System.Windows.Forms.Clipboard]::ContainsText()) {
            $selected = [System.Windows.Forms.Clipboard]::GetText().Trim()
        }

        if ($prevClip -ne $null) {
            try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {}
        }

        if ([string]::IsNullOrWhiteSpace($selected)) {
            $selected = if ($prevClip) { $prevClip.Trim() } else { "" }
        }
        Open-CompactPopup $selected
    } catch {
        Open-CompactPopup ""
    }
}

$hotkeyWin = New-Object HotkeyWindow
$hotkeyWin.add_HotkeyPressed({ Translate-Selection })

# Build System Tray Icon
$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Application
$tray.Text = "Local Translator (全局快捷键 Ctrl+Alt+T)"
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$itemOpen = $menu.Items.Add("🌐 打开翻译工作台")
$itemOpen.Add_Click({ Start-Process "$ApiBase/" })

$itemVocab = $menu.Items.Add("📖 打开我的单词本")
$itemVocab.Add_Click({ Start-Process "$ApiBase/?view=vocab" })

$itemReview = $menu.Items.Add("🧠 立即开始复习闪卡")
$itemReview.Add_Click({ Start-Process "$ApiBase/?view=review" })

$itemClip = $menu.Items.Add("📋 翻译当前剪贴板 (Ctrl+Alt+T)")
$itemClip.Add_Click({
    $txt = ""
    if ([System.Windows.Forms.Clipboard]::ContainsText()) {
        $txt = [System.Windows.Forms.Clipboard]::GetText().Trim()
    }
    Open-CompactPopup $txt
})

$menu.Items.Add("-") | Out-Null

$itemGameMode = $menu.Items.Add("🎮 游戏免打扰：关闭（热键已开启）")
$itemGameMode.Add_Click({
    if ($hotkeyWin.IsRegistered) {
        $hotkeyWin.DisableHotkey()
        $itemGameMode.Text = "🎮 游戏免打扰：已开启（点击恢复 Ctrl+Alt+T）"
        $tray.Text = "Local Translator (游戏免打扰 - 热键已暂停)"
        $tray.ShowBalloonTip(2000, "游戏免打扰已开启", "全局快捷键 Ctrl+Alt+T 已暂停，可安心打 DOTA2。", [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
        $hotkeyWin.EnableHotkey()
        $itemGameMode.Text = "🎮 游戏免打扰：关闭（热键已开启）"
        $tray.Text = "Local Translator (全局快捷键 Ctrl+Alt+T)"
        $tray.ShowBalloonTip(2000, "全局快捷键已恢复", "Ctrl+Alt+T 翻译快捷键已重新启用。", [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$menu.Items.Add("-") | Out-Null

$itemExit = $menu.Items.Add("❌ 退出托盘助手")
$itemExit.Add_Click({
    $tray.Visible = $false
    $tray.Dispose()
    if ($hotkeyWin) { $hotkeyWin.Dispose() }
    [System.Windows.Forms.Application]::Exit()
})

$tray.ContextMenuStrip = $menu
$tray.Add_DoubleClick({ Start-Process "$ApiBase/" })

$tray.ShowBalloonTip(3000, "Local Translator 已就绪", "全局快捷键已设为 Ctrl+Alt+T（不与 DOTA2 冲突）；托盘可一键开启游戏免打扰。", [System.Windows.Forms.ToolTipIcon]::Info)

[System.Windows.Forms.Application]::Run()
