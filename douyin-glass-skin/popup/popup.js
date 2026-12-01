/* DG 弹出面板：总开关 + 刷新 */
const enabledEl = document.getElementById("dgEnabled");
const reloadBtn = document.getElementById("reloadBtn");
const statusEl = document.getElementById("status");
const versionEl = document.getElementById("dgVersion");
if (versionEl) versionEl.textContent = "v" + chrome.runtime.getManifest().version;

// 外观跟随主界面（app.js 把当前主题写进 chrome.storage.local 的 dgTheme）
function paintTheme(theme) {
  document.documentElement.dataset.theme = theme === "light" ? "light" : "dark";
}
try {
  if (chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ dgTheme: "dark" }, (res) => paintTheme(res && res.dgTheme));
    if (chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area === "local" && ch.dgTheme) paintTheme(ch.dgTheme.newValue);
      });
    }
  }
} catch {}

const isDouyin = (url) => /^https:\/\/(www\.)?douyin\.com\//.test(url || "");

chrome.storage.local.get({ dgEnabled: true }, (res) => {
  enabledEl.checked = res.dgEnabled !== false;
});

function reloadActiveTab(done) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !isDouyin(tab.url)) return done(false);
    chrome.tabs.reload(tab.id, {}, () => {
      if (chrome.runtime.lastError) return done(false);
      done(true);
    });
  });
}

enabledEl.addEventListener("change", () => {
  const on = enabledEl.checked;
  chrome.storage.local.set({ dgEnabled: on }, () => {
    statusEl.textContent = on ? "已启用，正在刷新页面…" : "已关闭，正在恢复原站…";
    reloadActiveTab((ok) => {
      if (!ok) {
        statusEl.textContent = "当前不是抖音页面，已保存设置。";
        return;
      }
      setTimeout(() => window.close(), 600);
    });
  });
});

reloadBtn.addEventListener("click", () => {
  statusEl.textContent = "正在刷新…";
  reloadActiveTab((ok) => {
    if (!ok) statusEl.textContent = "当前标签页不支持刷新。";
    else setTimeout(() => window.close(), 400);
  });
});