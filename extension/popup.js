const API_BASE = 'http://127.0.0.1:38420';

fetch(`${API_BASE}/api/health`)
  .then(r => r.json())
  .then(d => {
    const s = d.stats || {};
    document.getElementById('status').textContent = `本地服务运行中 · 收录 ${s.total || 0} 条 · 待复习 ${s.due || 0} 条`;
    if (s.due > 0) {
      document.getElementById('review-link').textContent = `🧠 开始复习闪卡 (${s.due} 条待复习)`;
    }
  })
  .catch(() => {
    document.getElementById('status').textContent = '⚠️ 未检测到本地服务，请先双击启动 start.bat';
  });

const toggle = document.getElementById('hover-toggle');
chrome.storage.sync.get({ hoverIconEnabled: true }, res => {
  toggle.checked = res.hoverIconEnabled !== false;
});
toggle.addEventListener('change', () => {
  chrome.storage.sync.set({ hoverIconEnabled: toggle.checked });
});
