import { execFile } from 'node:child_process';
import { getSettings, getStats, updateSettings } from './db.js';

function parseHHMM(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isWithinQuietHours(nowDate, startStr, endStr) {
  const start = parseHHMM(startStr);
  const end = parseHHMM(endStr);
  if (start === null || end === null) return false;
  const cur = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (start <= end) {
    return cur >= start && cur < end;
  }
  // Crosses midnight, e.g. 23:00 -> 08:00
  return cur >= start || cur < end;
}

/**
 * Send a native Windows Toast notification (with WinForms balloon fallback)
 */
export function sendWindowsNotification({ title, body, url = 'http://127.0.0.1:38420/?view=review' }) {
  return new Promise((resolve) => {
    const safeTitle = String(title || '单词复习提醒').replace(/'/g, "''");
    const safeBody = String(body || '').replace(/'/g, "''");
    const safeUrl = String(url || '').replace(/'/g, "''");

    const psScript = `
      $ErrorActionPreference = 'Stop'
      try {
        [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
        $xml = @"
<toast activationType="protocol" launch="${safeUrl}">
  <visual>
    <binding template="ToastGeneric">
      <text>${safeTitle}</text>
      <text>${safeBody}</text>
    </binding>
  </visual>
  <actions>
    <action content="立即开始复习" activationType="protocol" arguments="${safeUrl}" />
  </actions>
</toast>
"@
        $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
        $doc.LoadXml($xml)
        $toast = New-Object Windows.UI.Notifications.ToastNotification $doc
        $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
        Write-Output 'toast-ok'
      } catch {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $n = New-Object System.Windows.Forms.NotifyIcon
        $n.Icon = [System.Drawing.SystemIcons]::Information
        $n.BalloonTipTitle = '${safeTitle}'
        $n.BalloonTipText = '${safeBody}'
        $n.Visible = $true
        $n.ShowBalloonTip(5000)
        Start-Sleep -Milliseconds 1500
        $n.Dispose()
        Write-Output 'balloon-ok'
      }
    `;

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 10000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: err.message });
        } else {
          resolve({ ok: true, method: String(stdout || '').trim() });
        }
      }
    );
  });
}

let schedulerTimer = null;
let lastScheduledMinuteKey = '';

export function startReminderScheduler(port = 38420) {
  if (schedulerTimer) clearInterval(schedulerTimer);

  const checkAndNotify = async () => {
    try {
      const settings = getSettings();
      if (settings.reminder_enabled !== 'true') return;

      const now = new Date();
      if (isWithinQuietHours(now, settings.quiet_hours_start, settings.quiet_hours_end)) {
        return;
      }

      const stats = getStats();
      if (stats.due <= 0) return;

      const nowMs = now.getTime();
      const lastMs = Number(settings.last_reminder_at || 0);
      const intervalMs = Math.max(15, Number(settings.reminder_interval_minutes || 120)) * 60 * 1000;

      // Trigger 1: Fixed daily schedule times (e.g., 09:30,14:30,21:00)
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const curHHMM = `${hh}:${mm}`;
      const minuteKey = `${now.toDateString()}-${curHHMM}`;
      const scheduleTimes = String(settings.reminder_schedule_times || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      const hitSchedule = scheduleTimes.includes(curHHMM) && lastScheduledMinuteKey !== minuteKey;
      // Trigger 2: Periodic interval elapsed
      const hitInterval = nowMs - lastMs >= intervalMs;

      if (!hitSchedule && !hitInterval) return;

      if (hitSchedule) lastScheduledMinuteKey = minuteKey;
      updateSettings({ last_reminder_at: String(nowMs) });

      await sendWindowsNotification({
        title: `📚 有 ${stats.due} 条待复习（单词本共 ${stats.total} 条）`,
        body: `今天已复习 ${stats.reviewed_today} 次，花 2 分钟刷完这一轮记忆曲线卡片吧！`,
        url: `http://127.0.0.1:${port}/?view=review`
      });
    } catch (err) {
      console.error('[Reminder] check failed:', err.message);
    }
  };

  // Check every 60 seconds
  schedulerTimer = setInterval(checkAndNotify, 60 * 1000);
  schedulerTimer.unref?.();
}
