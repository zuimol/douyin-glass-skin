// 嵌入在重构界面里的抖音直播间（live.douyin.com iframe）
// 1) 隐藏原站左上角的「返回」按钮：在沉浸流里滚动进来，这个返回没有意义
// 2) 按设置收起底部礼物栏（跨域 iframe，父页面用 postMessage 下发偏好）
// 3) 把画面上的滚轮转发给父页面，保留「滚轮切换直播间」；聊天 / 观众栏的滚轮不转发
(() => {
  if (window.top === window) return; // 独立标签页打开 live.douyin.com 时不处理
let embeddedByDouyin = false;
try {
  const origins = [...(location.ancestorOrigins || [])];
  embeddedByDouyin = origins.some((o) => /^https:\/\/([a-z0-9-]+\.)*douyin\.com$/.test(o));
} catch {}
if (!embeddedByDouyin) {
  let ref = "";
  try { ref = document.referrer || ""; } catch {}
  embeddedByDouyin = /^https:\/\/([a-z0-9-]+\.)?douyin\.com\//i.test(ref);
}
if (!embeddedByDouyin) return;

  // 直播间的偏好由父页面（www.douyin.com）通过 postMessage 下发：
  // live.douyin.com 是跨域 iframe，读不到父页面 localStorage 里的设置。
  // 默认收起礼物栏；内容脚本启动后先发 ready，父页面随即回一次当前设置。
  let hideGift = true;
  const GIFT_CSS = "#BottomLayout{display:none!important}";
  const applyGiftPref = () => {
    let el = document.querySelector("style[data-dg-gift]");
    if (!hideGift) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.setAttribute("data-dg-gift", "");
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = GIFT_CSS;
  };
  applyGiftPref();
  window.addEventListener("message", (e) => {
    if (!/^https:\/\/([a-z0-9-]+\.)*douyin\.com$/.test(String(e.origin || ""))) return;
    const d = e.data;
    if (!d || d.source !== "dg-app" || d.kind !== "live-prefs") return;
    hideGift = d.hideGift !== false;
    applyGiftPref();
  });
  const announceReady = () => {
    try { window.parent.postMessage({ source: "dg-live", kind: "ready" }, "*"); } catch {}
  };
  announceReady();
  // 官方页面可能自己刷新一次，load 后再要一次设置
  window.addEventListener("load", announceReady);

  // 视频区不一定占满整个 iframe（右侧是聊天栏，收起侧边栏后视频会变宽）：
  // 把视频中心在 iframe 里的比例报给父页面，顶部胶囊才能一直对准画面正中间。
  let layoutRaf = 0;
  const reportLayout = () => {
    cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(() => {
      const v = document.querySelector("video");
      if (!v) return;
      const r = v.getBoundingClientRect();
      if (r.width < 40) return;
      const cx = Math.max(15, Math.min(85, ((r.left + r.width / 2) / Math.max(1, innerWidth)) * 100));
      try { window.parent.postMessage({ source: "dg-live", kind: "layout", cx }, "*"); } catch {}
    });
  };
  window.addEventListener("resize", reportLayout);
  const watchVideo = () => {
    const v = document.querySelector("video");
    if (!v) { setTimeout(watchVideo, 600); return; }
    if (!("ResizeObserver" in window)) { reportLayout(); return; }
    new ResizeObserver(reportLayout).observe(v);
    reportLayout();
  };
  watchVideo();

  const style = document.createElement("style");
  style.setAttribute("data-dg-live", "");
  style.textContent =
    '[data-e2e="fullscreen-back"]{display:none!important}' +
    'div:has(>[data-e2e="fullscreen-back"]){display:none!important}';
  (document.head || document.documentElement).appendChild(style);

  // 首次加载偶尔会卡进官方「网页全屏 / 剧场」隐藏态：body 被写成 visibility:hidden，
  // 视频停在开头、所有按钮都点不动。检测到就自动重载一次（同一房间 60 秒内只治一次）。
  const healKey = "dg-live-heal:" + location.pathname;
  let everPlayed = false;
  document.addEventListener("playing", () => {
    everPlayed = true;
    try { sessionStorage.removeItem(healKey); } catch {}
  }, true);
  const healStuckLoad = () => {
    if (everPlayed) return;
    try {
      const last = Number(sessionStorage.getItem(healKey) || 0);
      if (last && Date.now() - last < 60000) return;
    } catch {}
    const body = document.body;
    const v = document.querySelector("video");
    if (!body || !v) return;
    if (body.style.visibility !== "hidden" || body.style.overflow !== "hidden") return;
    if (!v.paused || v.readyState < 2) return;
    try { sessionStorage.setItem(healKey, String(Date.now())); } catch {}
    location.reload();
  };
  window.addEventListener("load", () => { setTimeout(healStuckLoad, 4000); });
  // load 事件最迟也可能被长连接推迟，再加一道从 document_start 起算的兜底
  setTimeout(healStuckLoad, 8000);

  let lastWheelAt = 0;
  window.addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.metaKey) return;
    if (Math.abs(e.deltaY) < 4) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest("#chatroom")) return; // 聊天 / 在线观众栏自己滚动
    const now = performance.now();
    if (now - lastWheelAt < 550) return;
    lastWheelAt = now;
    try {
      window.parent.postMessage({ source: "dg-live", kind: "wheel", dir: e.deltaY > 0 ? 1 : -1 }, "*");
    } catch {}
  }, { capture: true, passive: true });

  // 鼠标在直播间里移动 -> 让父页面显示顶部自绘按钮（静止后父页面自己收起）
  let lastMoveAt = 0;
  window.addEventListener("mousemove", () => {
    const now = performance.now();
    if (now - lastMoveAt < 200) return;
    lastMoveAt = now;
    try { window.parent.postMessage({ source: "dg-live", kind: "move" }, "*"); } catch {}
  }, { passive: true });
})();