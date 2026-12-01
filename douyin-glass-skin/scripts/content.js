/* DG 覆盖层引导：Shadow DOM 隔离、隐藏并暂停原站、退出/恢复 */
(() => {
  "use strict";

  const HOST_ID = "dg-root-host";
  const hasChrome = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id;

  let host = null;
  let shadow = null;
  let wrapper = null;
  let mounted = false;
  let videoTimer = null;
  let watchTimer = null;
  let restorePill = null;
  let saved = null;
  let keyBlocker = null;
  let bodyObserver = null;

  const DG = {
    ready: null,
    mount,
    unmount,
    exit: exitTemporary,
    root: () => wrapper,
    shadowRoot: () => shadow,
    storage: { get: storageGet, set: storageSet },
  };
  let readyResolve;
  DG.ready = new Promise((resolve) => { readyResolve = resolve; });
  globalThis.DG = DG;

  /* ---------- 存储（扩展用 chrome.storage，测试环境退回 localStorage） ---------- */
  function storageGet(keys) {
    return new Promise((resolve) => {
      if (hasChrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(keys, resolve);
        return;
      }
      const out = {};
      for (const k of Object.keys(keys)) {
        try {
          const raw = localStorage.getItem("dg-ext-" + k);
          out[k] = raw === null ? keys[k] : JSON.parse(raw);
        } catch {
          out[k] = keys[k];
        }
      }
      resolve(out);
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      if (hasChrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set(obj, resolve);
        return;
      }
      for (const [k, v] of Object.entries(obj)) {
        try { localStorage.setItem("dg-ext-" + k, JSON.stringify(v)); } catch {}
      }
      resolve();
    });
  }

  /* ---------- 主世界取数桥 ---------- */
  function injectBridgeScript() {
    try {
      if (document.querySelector('script[data-dg-bridge="1"]')) return;
      const s = document.createElement("script");
      s.src = chrome.runtime.getURL("scripts/page-bridge.js");
      s.dataset.dgBridge = "1";
      s.onload = () => s.remove();
      (document.head || document.documentElement).appendChild(s);
    } catch {}
  }

  function setupBridge() {
    const api = globalThis.DG_API;
    if (!api || typeof api.enableBridge !== "function") return;
    if (!(hasChrome || globalThis.DG_FORCE_BRIDGE)) return;
    api.enableBridge();
    if (hasChrome) injectBridgeScript();
  }

  /* ---------- 挂载 ---------- */
  function mount() {
    if (mounted) return;
    if (!document.documentElement) {
      document.addEventListener("readystatechange", () => mount(), { once: true });
      return;
    }
    mounted = true;

    setupBridge();

    host = document.createElement("div");
    host.id = HOST_ID;
    shadow = host.attachShadow({ mode: "open" });

    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(globalThis.DG_CSS || "");
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement("style");
      style.textContent = globalThis.DG_CSS || "";
      shadow.appendChild(style);
    }

    const doc = new DOMParser().parseFromString(globalThis.DG_HTML || "<body></body>", "text/html");
    wrapper = document.createElement("div");
    wrapper.className = "dg-root";
    while (doc.body.firstChild) wrapper.appendChild(doc.body.firstChild);
    shadow.appendChild(wrapper);

    // 屏蔽原站的点击/快捷键/滚轮响应（冒泡到宿主时截断，不影响层内监听）
    for (const type of ["keydown", "keyup", "wheel", "click", "dblclick", "pointerdown", "touchstart", "contextmenu"]) {
      host.addEventListener(
        type,
        (e) => e.stopPropagation(),
        type === "wheel" || type === "touchstart" ? { passive: true } : undefined
      );
    }

    document.documentElement.appendChild(host);
    hideOriginal();
    startWatchers();

    // 原站键盘快捷键在 window 捕获阶段截断；文本框 / 可编辑区放行，
    // 让搜索建议的上下键、回车、评论回车等层内输入交互正常收到事件。
    keyBlocker = (e) => {
      const t = e.composedPath ? e.composedPath()[0] : e.target;
      const tag = t && t.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (t && t.isContentEditable)) return;
      e.stopPropagation();
    };
    window.addEventListener("keydown", keyBlocker, true);
    window.addEventListener("keyup", keyBlocker, true);

    // document_start 时 body 尚未生成：一旦插入立即隐藏，避免闪屏
    bodyObserver = new MutationObserver(() => { if (mounted) applyBodyHidden(); });
    bodyObserver.observe(document.documentElement, { childList: true, subtree: false });
    requestAnimationFrame(() => { if (mounted) applyBodyHidden(); });

    requestAnimationFrame(() => {
      readyResolve(DG);
      DG.readyResolved = true;
    });
  }

  /* ---------- 隐藏原站 ---------- */
  function hideOriginal() {
    if (!saved) {
      saved = {
        htmlBg: document.documentElement.style.background,
        htmlOverflow: document.documentElement.style.overflow,
        body: document.body
          ? { visibility: document.body.style.visibility, overflow: document.body.style.overflow }
          : null,
      };
    }
    document.documentElement.style.background = "#09090b";
    document.documentElement.style.overflow = "hidden";
    applyBodyHidden();
  }

  function applyBodyHidden() {
    const body = document.body;
    if (!body) return;
    if (body.style.visibility !== "hidden") body.style.visibility = "hidden";
    if (body.style.overflow !== "hidden") body.style.overflow = "hidden";
  }

  function restoreOriginal() {
    if (!saved) return;
    document.documentElement.style.background = saved.htmlBg || "";
    document.documentElement.style.overflow = saved.htmlOverflow || "";
    if (document.body && saved.body) {
      document.body.style.visibility = saved.body.visibility || "";
      document.body.style.overflow = saved.body.overflow || "";
    }
    saved = null;
  }

  /* ---------- 看护：宿主存在、原站保持隐藏、原站视频暂停 ---------- */
  function startWatchers() {
    stopWatchers();
    videoTimer = setInterval(() => {
      if (!mounted) return;
      document.querySelectorAll("video").forEach((v) => {
        try {
          if (!v.paused) v.pause();
          if (!v.muted) v.muted = true;
        } catch {}
      });
    }, 1000);

    watchTimer = setInterval(() => {
      if (!mounted) return;
      if (host && !host.isConnected && document.documentElement) {
        document.documentElement.appendChild(host);
      }
      applyBodyHidden();
    }, 1500);
  }

  function stopWatchers() {
    clearInterval(videoTimer);
    clearInterval(watchTimer);
    videoTimer = null;
    watchTimer = null;
  }

  /* ---------- 卸载 ---------- */
  function unmount() {
    if (!mounted) return;
    mounted = false;
    stopWatchers();
    if (keyBlocker) {
      window.removeEventListener("keydown", keyBlocker, true);
      window.removeEventListener("keyup", keyBlocker, true);
      keyBlocker = null;
    }
    if (bodyObserver) { bodyObserver.disconnect(); bodyObserver = null; }
    try { host && host.remove(); } catch {}
    host = null;
    shadow = null;
    wrapper = null;
    restoreOriginal();
  }

  function exitTemporary() {
    unmount();
    if (restorePill && restorePill.isConnected) return;
    restorePill = document.createElement("button");
    restorePill.textContent = "恢复重构界面";
    restorePill.style.cssText = [
      "position:fixed",
      "right:20px",
      "bottom:20px",
      "z-index:2147483001",
      "height:40px",
      "padding:0 18px",
      "border-radius:12px",
      "border:1px solid rgba(255,255,255,0.15)",
      "background:rgba(16,16,20,0.85)",
      "backdrop-filter:blur(16px)",
      "color:#38bdf8",
      "font:500 14px/1 system-ui,sans-serif",
      "cursor:pointer",
      "box-shadow:0 0 24px rgba(56,189,248,0.35)",
    ].join(";");
    restorePill.addEventListener("click", () => location.reload());
    (document.documentElement || document.body).appendChild(restorePill);
  }

  /* ---------- 启停 ---------- */
  async function boot() {
    const st = await storageGet({ dgEnabled: true });
    if (st.dgEnabled !== false) mount();

    if (hasChrome && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg) => {
        if (!msg || !msg.type) return;
        if (msg.type === "dg:get-tab-state") {
          return Promise.resolve({ mounted });
        }
        if (msg.type === "dg:exit") exitTemporary();
        if (msg.type === "dg:disable") unmount();
      });
    }
  }

  boot();
})();