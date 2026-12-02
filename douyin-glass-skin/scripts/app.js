/* DG · 抖音重构前端（扩展覆盖层版） */
(() => {
  "use strict";

  const DG = globalThis.DG;
  const DGX = globalThis.DG_API;
  const FEATURES = globalThis.DG_FEATURES;
  // 版本号单一来源：manifest.json；界面上显示出来，重载后一眼能确认文件确实更新
  const APP_VERSION = (() => {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
        return chrome.runtime.getManifest().version || "";
      }
    } catch {}
    return "";
  })();
  const root = () => (DG && DG.root ? DG.root() : document);
  const $ = (sel, scope = root()) => (scope ? scope.querySelector(sel) : null);
  const $$ = (sel, scope = root()) => (scope ? [...scope.querySelectorAll(sel)] : []);

  const ICON = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const reduceMotion = () => {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
  };

  const LEGACY_SETTINGS = { skipPromo: true, skipLive: true, autoplay: true, muted: true, volume: 0.7, rate: 1, endMode: "loop" };
  const settingsDefaults = () => (FEATURES && FEATURES.defaults ? FEATURES.defaults() : { ...LEGACY_SETTINGS });

  // 推荐流的 refresh_index 是递增种子；沿用上次用过的值，刷新页面后不会又拿到同一批视频
  const RECOMMEND_SEED_KEY = "dg-recommend-seed";
  function loadRecommendSeed() {
    try {
      const n = Number(localStorage.getItem(RECOMMEND_SEED_KEY));
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch { return 0; }
  }
  function setRecommendPage(page) {
    state.recommend.page = page;
    try { localStorage.setItem(RECOMMEND_SEED_KEY, String(page)); } catch {}
  }

  // 观看历史索引：抖音官方 /aweme/v1/web/history/read/ 记录了真正看过的视频。
  // 把 id 持久化成集合，推荐 / 关注 / 精选加载时直接跳过 —— 看过的不再刷出来。
  const WATCHED_IDS_KEY = "dg-watched-ids";
  const WATCHED_AT_KEY = "dg-watched-at";
  const WATCHED_MAX = 4000;
  function loadWatchedIds() {
    try {
      const arr = JSON.parse(localStorage.getItem(WATCHED_IDS_KEY) || "[]");
      return new Set(Array.isArray(arr) ? arr.map(String).filter(Boolean) : []);
    } catch { return new Set(); }
  }
  function loadWatchedAt() {
    try { return Number(localStorage.getItem(WATCHED_AT_KEY)) || 0; } catch { return 0; }
  }

  // 本地播放进度：用于「继续观看」、卡片进度线和玻璃迷你播放器
  const PROGRESS_KEY = "dg-progress";
  const progressStore = (() => {
    const m = new Map();
    try {
      const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}") || {};
      for (const [id, rec] of Object.entries(raw)) {
        const t = Number(rec && rec.t), d = Number(rec && rec.d);
        if (!id || !Number.isFinite(t) || !Number.isFinite(d) || d <= 0) continue;
        const keep = { t, d, at: Number(rec.at) || 0 };
        if (rec.title) keep.title = String(rec.title);
        if (rec.author) keep.author = String(rec.author);
        if (rec.cover) keep.cover = rec.cover;
        if (rec.kind) keep.kind = rec.kind;
        if (Array.isArray(rec.tags) && rec.tags.length) keep.tags = rec.tags.slice(0, 4);
        m.set(String(id), keep);
      }
    } catch {}
    return m;
  })();
  let progressSavedAt = 0;
  function saveProgressStore() {
    try {
      const out = {};
      let n = 0;
      for (const [id, rec] of progressStore) { out[id] = rec; if (++n >= 1500) break; }
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(out));
    } catch {}
  }
  function getProgress(id) { return id ? progressStore.get(String(id)) || null : null; }
  function setProgress(id, t, d, meta) {
    if (!id || !Number.isFinite(t) || !Number.isFinite(d) || d <= 0 || t < 1) return;
    const prev = progressStore.get(String(id));
    const rec = { t: Math.min(t, d), d, at: Date.now() };
    // 顺带记住最小展示信息，供「观看数据」面板使用（不改变原有续播逻辑）
    if (meta) {
      rec.title = String(meta.desc || (prev && prev.title) || "").slice(0, 120);
      rec.author = String((meta.author && meta.author.name) || (prev && prev.author) || "").slice(0, 40);
      rec.cover = meta.cover || (prev && prev.cover) || null;
      rec.kind = meta.kind || (prev && prev.kind) || "video";
      const tags = Array.isArray(meta.tags) ? meta.tags : (prev && prev.tags) || [];
      rec.tags = tags.filter(Boolean).slice(0, 4).map((x) => String(x).slice(0, 16));
    } else if (prev) {
      if (prev.title) rec.title = prev.title;
      if (prev.author) rec.author = prev.author;
      if (prev.cover) rec.cover = prev.cover;
      if (prev.kind) rec.kind = prev.kind;
      if (prev.tags) rec.tags = prev.tags;
    }
    progressStore.set(String(id), rec);
    const now = Date.now();
    if (now - progressSavedAt > 2500) { progressSavedAt = now; saveProgressStore(); }
  }
  function clearProgress(id) {
    if (!id) return;
    progressStore.delete(String(id));
    saveProgressStore();
  }

  const state = {
    view: "discover",
    kernel: { state: "starting" },
    loggedIn: false,
    me: null,
    feed: { mode: "discover", domMode: "", list: [], page: 1, hasMore: true, loading: false },
    recommend: { list: [], page: loadRecommendSeed(), index: 0, currentId: "", hasMore: true, loading: false, gen: 0, opening: false, failAt: 0 },
    following: { list: [], cursor: 0, index: 0, currentId: "", hasMore: true, loading: false, loaded: false, error: null },
    meTab: "works",
    meWorks: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    meLiked: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    meCollected: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    meHistory: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    history: { ids: loadWatchedIds(), at: loadWatchedAt(), loading: false, failAt: 0 },
    collectionFolders: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    collectionFolder: "",
    collectPick: { video: null, folder: "", busy: false, mode: "collect" },
    relations: { kind: "following", user: {}, list: [], offset: 0, hasMore: true, loading: false, error: null },
    folderManage: { busy: false },
    danmakuCompose: { v: null, slide: null },
    profileFeed: [],
    profileMode: "me",
    author: { secUid: "", user: null, loading: false, error: null },
    authorOrigin: null,
    userWorks: { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null },
    feedReturn: "discover",
    search: {
      active: false,
      q: "",
      tab: "all",
      sort: 0,
      publish: 0,
      view: "grid",
      seq: 0,
      needLogin: false,
      list: [],
      offset: 0,
      searchId: "",
      hasMore: true,
      loading: false,
      users: { list: [], offset: 0, hasMore: true, loading: false, loaded: false, needLogin: false, seq: 0 },
    },
    tag: "all",
    settings: settingsDefaults(),
    liked: new Set(),
    collected: new Set(),
    disliked: new Set(),
    comments: { video: null, cursor: 0, hasMore: false, loading: false, gen: 0, items: [], sort: "hot", query: "", reply: { id: "", to: "", name: "" }, mentions: [] },
    share: { video: null },
    desc: { video: null },
    ai: { video: null, gen: 0, data: null, loading: false },
    side: { video: null, tab: "comments" },
    works: { video: null, secUid: "", list: [], cursor: 0, hasMore: true, loading: false, error: null, gen: 0 },
    worksOrigin: null,
  };

  /* ---------------- 基础工具 ---------------- */
  const escapeHtml = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function fmtCount(n) {
    n = Number(n) || 0;
    if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + "亿";
    if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "万";
    return String(n);
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.round((ms || 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(h ? 2 : 1, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function fmtDate(ts) {
    if (!ts) return "";
    const t = Number(ts) * (String(ts).length > 12 ? 1 : 1000);
    const diff = Date.now() - t;
    if (diff < 60e3) return "刚刚";
    if (diff < 3600e3) return Math.floor(diff / 60e3) + "分钟前";
    if (diff < 86400e3) return Math.floor(diff / 3600e3) + "小时前";
    if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + "天前";
    const d = new Date(t);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  const fmtRate = (r) => (Math.abs(Number(r) - 1) < 1e-6 ? "1.0x" : String(Number(r) || 1) + "x");

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function selectedText() {
    try {
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
      return String(sel.getRangeAt(0).toString() || "");
    } catch { return ""; }
  }

  let toastTimer = null;
  function toast(text, kind = "info") {
    const el = $("#toast");
    el.textContent = text;
    el.classList.toggle("is-error", kind === "error");
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-on"), 3000);
  }

  function bad(code, message, hint = "") {
    const e = new Error(message);
    e.code = code;
    e.hint = hint;
    return e;
  }

  function withTimeout(promise, ms, message) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(bad("TIMEOUT", message || "接口响应超时")), ms)),
    ]);
  }

  /* ---------- 轻量二维码编码（字节模式 / 纠错 L / 版本 1–5，单块，掩码 0） ---------- */
  const QR_CAP_L = { 1: 17, 2: 32, 3: 53, 4: 78, 5: 106 };
  const QR_DATA_CW = { 1: 19, 2: 34, 3: 55, 4: 80, 5: 108 };
  const QR_ECC_CW = { 1: 7, 2: 10, 3: 15, 4: 20, 5: 26 };
  const QR_TOTAL_CW = { 1: 26, 2: 44, 3: 70, 4: 100, 5: 134 };
  function qrGfMul(a, b) {
    let r = 0;
    for (let i = 0; i < 8; i++) {
      if (b & 1) r ^= a;
      const hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1d;
      b >>= 1;
    }
    return r;
  }
  function qrGenPoly(n) {
    let g = [1];
    for (let i = 0; i < n; i++) {
      let root = 1;
      for (let k = 0; k < i; k++) root = qrGfMul(root, 2);
      const next = new Array(g.length + 1).fill(0);
      for (let j = 0; j < g.length; j++) {
        next[j] ^= g[j];
        next[j + 1] ^= qrGfMul(g[j], root);
      }
      g = next;
    }
    return g;
  }
  function qrEcc(data, eccCount) {
    const gen = qrGenPoly(eccCount);
    const res = data.concat(new Array(eccCount).fill(0));
    for (let i = 0; i < data.length; i++) {
      const f = res[i];
      if (!f) continue;
      for (let j = 0; j < gen.length; j++) res[i + j] ^= qrGfMul(gen[j], f);
    }
    return res.slice(data.length);
  }
  function qrEncode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let version = 0;
    for (let v = 1; v <= 5; v++) { if (bytes.length <= QR_CAP_L[v]) { version = v; break; } }
    if (!version) throw new Error("内容过长，无法生成二维码");
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    push(4, 4);
    push(bytes.length, 8);
    for (const b of bytes) push(b, 8);
    const capBits = QR_DATA_CW[version] * 8;
    const term = Math.min(4, capBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCw.push(v);
    }
    const pad = [0xec, 0x11]; let pi = 0;
    while (dataCw.length < QR_DATA_CW[version]) dataCw.push(pad[pi++ & 1]);
    const ecc = qrEcc(dataCw, QR_ECC_CW[version]);
    return { version, codewords: dataCw.concat(ecc) };
  }
  function qrMatrix(text) {
    const { version, codewords } = qrEncode(text);
    const size = 17 + 4 * version;
    const mat = Array.from({ length: size }, () => new Array(size).fill(0));
    const res = Array.from({ length: size }, () => new Array(size).fill(false));
    const setF = (r, c, dark) => { if (r >= 0 && r < size && c >= 0 && c < size) { mat[r][c] = dark ? 1 : 0; res[r][c] = true; } };
    const finder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        let dark = false;
        if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
          dark = dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        }
        mat[r][c] = dark ? 1 : 0; res[r][c] = true;
      }
    };
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { const d = i % 2 === 0; setF(6, i, d); setF(i, 6, d); }
    if (version >= 2) {
      const cx = size - 7, cy = size - 7;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
        const d = Math.max(Math.abs(dr), Math.abs(dc)) === 2 || (dr === 0 && dc === 0);
        setF(cy + dr, cx + dc, d);
      }
    }
    setF(size - 8, 8, true);
    for (let i = 0; i <= 8; i++) { res[8][i] = true; res[i][8] = true; }
    for (let i = 0; i < 8; i++) { res[size - 1 - i][8] = true; res[8][size - 1 - i] = true; }
    let bit = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const r = upward ? size - 1 - vert : vert;
          if (res[r][c]) continue;
          let b = 0;
          if (bit < totalBits) b = (codewords[bit >> 3] >> (7 - (bit & 7))) & 1;
          bit++;
          const mask = (r + c) % 2 === 0 ? 1 : 0;
          mat[r][c] = b ^ mask;
        }
      }
    }
    const dataBits = 0b01000;
    let rem = dataBits << 10;
    for (let i = 14; i >= 10; i--) { if ((rem >> i) & 1) rem ^= 0x537 << (i - 10); }
    const format = ((dataBits << 10) | (rem & 0x3ff)) ^ 0x5412;
    const fbit = (i) => (format >> i) & 1;
    const setM = (c, r, v) => { mat[r][c] = v ? 1 : 0; };
    for (let i = 0; i <= 5; i++) setM(8, i, fbit(i));
    setM(8, 7, fbit(6)); setM(8, 8, fbit(7)); setM(7, 8, fbit(8));
    for (let i = 9; i < 15; i++) setM(14 - i, 8, fbit(i));
    for (let i = 0; i < 8; i++) setM(size - 1 - i, 8, fbit(i));
    for (let i = 8; i < 15; i++) setM(8, size - 15 + i, fbit(i));
    setM(8, size - 8, true);
    return mat;
  }
  function qrSvg(text, scale = 6, margin = 4) {
    const mat = qrMatrix(text);
    const n = mat.length;
    const dim = (n + margin * 2) * scale;
    let p = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (mat[r][c]) p += `M${(c + margin) * scale} ${(r + margin) * scale}h${scale}v${scale}h-${scale}z`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${p}" fill="#101014"/></svg>`;
  }

  async function nativeJson(path, init) {
    const payload = await DGX.getJson(path, init);
    const err = DGX.statusError(payload);
    if (err) throw bad(err.code, err.message, err.hint);
    return payload;
  }

  async function nativePost(path, body, opts = {}) {
    const contentType = opts.contentType || "application/x-www-form-urlencoded; charset=UTF-8";
    const payload = contentType.indexOf("json") >= 0
      ? JSON.stringify(body || {})
      : new URLSearchParams(body || {}).toString();
    return nativeJson(path, { method: "POST", body: payload, contentType });
  }

  // 保留原 /api/* 调用形态，内部改为同源原生接口
  async function api(path, opts) {
    const u = new URL(path, "https://www.douyin.com");
    const p = u.pathname;

    if (p === "/api/status") {
      return {
        kernel: { state: "ready", port: 0, error: null },
        loggedIn: await DGX.checkLogin(true),
        page: { url: location.href, title: document.title },
      };
    }
    if (p === "/api/login") {
      DG.exit();
      return { opened: true, kernel: { state: "ready" } };
    }
    if (p === "/api/kernel/restart") {
      location.reload();
      return { restarting: true };
    }
    if (p === "/api/feed") {
      const mode = u.searchParams.get("mode") === "recommend" ? "recommend" : "discover";
      const page = Math.max(1, Number(u.searchParams.get("page") || 1));
      const payload = await nativeJson(mode === "recommend" ? DGX.PATHS.recommend(page) : DGX.PATHS.discover(page));
      const list = dedupeVideos(DGX.extractList(payload).map(DGX.toVideo));
      const hasMore =
        payload.has_more === 1 || payload.has_more === true
          ? true
          : mode === "discover"
          ? list.length > 0 && page < 15
          : list.length > 0;
      return { mode, page, list, hasMore };
    }
    if (p === "/api/detail") {
      const id = u.searchParams.get("id");
      if (!id) throw bad("APP", "缺少视频 id");
      const payload = await nativeJson(DGX.PATHS.detail(id));
      return { video: payload.aweme_detail ? DGX.toVideo(payload.aweme_detail) : null };
    }
    if (p === "/api/suggest-words") {
      const id = u.searchParams.get("id");
      const label = "大家都在搜：";
      if (!id) return { list: [], label };
      let words = [];
      try {
        const payload = await nativeJson(DGX.PATHS.suggestWords(id));
        for (const g of (payload.data || [])) for (const w of (g.words || [])) if (w && w.word) words.push(String(w.word));
      } catch (e) {}
      if (!words.length) {
        // 兜底：详情接口里的 suggest_words 字段（JSON 字符串）
        try {
          const d = await nativeJson(DGX.PATHS.detail(id));
          let sw = d && d.aweme_detail && d.aweme_detail.suggest_words;
          if (typeof sw === "string") { try { sw = JSON.parse(sw); } catch (e2) {} }
          for (const g of ((sw && sw.suggest_words) || [])) for (const w of (g.words || [])) if (w && w.word) words.push(String(w.word));
        } catch (e) {}
      }
      words = [...new Set(words.filter(Boolean))].slice(0, 4);
      return { list: words, label };
    }
    if (p === "/api/ai-summary") {
      const id = u.searchParams.get("id");
      if (!id) throw bad("APP", "缺少视频 id");
      const data = await DGX.videoSummary(id);
      return data || { text: "", intro: "", chapters: [], outro: "" };
    }
    if (p === "/api/comments") {
      const id = u.searchParams.get("id");
      const cursor = Number(u.searchParams.get("cursor") || 0);
      if (!id) throw bad("APP", "缺少视频 id");
      const payload = await nativeJson(DGX.PATHS.comments(id, cursor));
      return {
        list: (payload.comments || []).map(DGX.toComment),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || 0,
        total: payload.total || 0,
      };
    }
    if (p === "/api/replies") {
      const id = u.searchParams.get("id");
      const cid = u.searchParams.get("cid");
      const cursor = Number(u.searchParams.get("cursor") || 0);
      if (!id || !cid) throw bad("APP", "缺少评论 id");
      const payload = await nativeJson(DGX.PATHS.replies(id, cid, cursor));
      return {
        list: (payload.comments || []).map(DGX.toComment),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || 0,
        total: payload.total || 0,
      };
    }
    if (p === "/api/search") {
      const q = (u.searchParams.get("q") || "").trim();
      const offset = Number(u.searchParams.get("offset") || 0);
      const searchId = u.searchParams.get("search_id") || "";
      const tab = u.searchParams.get("tab") || "video";
      const sortType = Number(u.searchParams.get("sort") || 0) || 0;
      const publishTime = Number(u.searchParams.get("publish") || 0) || 0;
      if (!q) throw bad("APP", "请输入搜索词");
      if (tab === "all" || tab === "live") {
        // 综合：原站 general/search，混合返回视频与直播卡；直播：再从综合结果里筛出直播
        const gp = await nativeJson(DGX.PATHS.search(q, offset, sortType, publishTime));
        let list = DGX.extractList(gp, "search").map(DGX.toVideo);
        if (tab === "live") list = list.filter((v) => v.live);
        return { list, hasMore: gp.has_more === 1 || gp.has_more === true, offset, searchId: "" };
      }
      // 原站“视频”标签走 search/item，只返回视频，比“综合”搜索轻、快很多；
      // 若它不可用（个别账号 / 风控 / 需 search_id 未命中）再退回综合搜索，保证结果不丢。
      let list = [];
      let hasMore = false;
      let sid = searchId;
      let ok = false;
      try {
        const vp = await nativeJson(DGX.PATHS.searchVideo(q, offset, searchId, sortType, publishTime));
        list = (vp.data || [])
          .map((it) => (it && it.aweme_info) || null)
          .filter(Boolean)
          .map(DGX.toVideo);
        sid = (vp.extra && vp.extra.logid) || vp.search_id || searchId;
        hasMore = vp.has_more === 1 || vp.has_more === true;
        ok = true;
      } catch (e) {
        if (e && e.code === "NEED_LOGIN") throw e;
        ok = false;
      }
      if (!ok || (!list.length && offset === 0)) {
        const gp = await nativeJson(DGX.PATHS.search(q, offset, sortType, publishTime));
        list = DGX.extractList(gp, "search").map(DGX.toVideo);
        hasMore = gp.has_more === 1 || gp.has_more === true;
      }
      return { list, hasMore, offset, searchId: sid };
    }
    if (p === "/api/sug") {
      const q = (u.searchParams.get("q") || "").trim();
      if (!q) return { list: [] };
      const payload = await nativeJson(DGX.PATHS.searchSug(q));
      return {
        list: (payload.sug_list || [])
          .map((s) => String((s && s.content) || "").trim())
          .filter(Boolean),
      };
    }
    if (p === "/api/search-users") {
      const q = (u.searchParams.get("q") || "").trim();
      const offset = Number(u.searchParams.get("offset") || 0);
      if (!q) throw bad("APP", "请输入搜索词");
      const payload = await nativeJson(DGX.PATHS.searchUsers(q, offset));
      const raw = payload.user_list || payload.data || [];
      const list = raw.map((it) => DGX.toUser(it)).filter((x) => x && (x.secUid || x.name));
      const hasMore =
        payload.has_more === 1 || payload.has_more === true
          ? true
          : payload.has_more === 0 || payload.has_more === false
          ? false
          : list.length >= 20;
      return { list, hasMore, offset, cursor: payload.cursor || 0 };
    }
    if (p === "/api/atlist") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      const count = Number(u.searchParams.get("count") || 30);
      const payload = await nativeJson(DGX.PATHS.atList(cursor, count));
      const raw = payload.user_list || payload.data || [];
      const list = raw.map((it) => DGX.toUser(it)).filter((x) => x && (x.secUid || x.name));
      const hasMore =
        payload.has_more === 1 || payload.has_more === true
          ? true
          : payload.has_more === 0 || payload.has_more === false
          ? false
          : !!(payload.cursor && payload.cursor !== cursor);
      return { list, hasMore, cursor: payload.cursor || 0 };
    }
    if (p === "/api/live-status") {
      const uid = (u.searchParams.get("uid") || u.searchParams.get("uids") || "").split(",")[0].trim();
      if (!uid) return { live: false, roomRef: "" };
      try {
        const payload = await nativeJson(DGX.PATHS.liveStatus(uid));
        const ul = payload.data && payload.data[0] && payload.data[0].user_live && payload.data[0].user_live[0];
        if (ul && [1, 2, 5, 7].includes(ul.live_status)) {
          return { live: true, roomRef: String(ul.room_id_str || ul.room_id || "") };
        }
      } catch {}
      return { live: false, roomRef: "" };
    }
    if (p === "/api/user") {
      const sec = u.searchParams.get("sec");
      const cursor = Number(u.searchParams.get("cursor") || 0);
      if (!sec) throw bad("APP", "缺少 sec_user_id");
      const payload = await nativeJson(DGX.PATHS.userPosts(sec, cursor));
      return {
        list: (payload.aweme_list || []).map(DGX.toVideo),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.max_cursor || 0,
      };
    }
    if (p === "/api/follow") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      const payload = await nativeJson(DGX.PATHS.followFeed(cursor));
      return {
        list: DGX.extractList(payload, "follow").map(DGX.toVideo),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || 0,
      };
    }
    if (p === "/api/liked") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      const sec = u.searchParams.get("sec") || "";
      const payload = await nativeJson(DGX.PATHS.liked(cursor, sec));
      return {
        list: (payload.aweme_list || []).map(DGX.toVideo),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.max_cursor || 0,
      };
    }
    if (p === "/api/collection") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      let payload;
      try {
        payload = await nativeJson(DGX.PATHS.collection(cursor), {
          method: "POST",
          body: JSON.stringify({ cursor, count: 20 }),
          contentType: "application/json",
        });
      } catch (e) {
        // 匿名访问收藏接口会返回 status_code 5 / HTTP 403
        if (e.code === "5" || e.code === 403) throw bad("NEED_LOGIN", "收藏列表需要登录", "请先在抖音原站完成登录，然后刷新页面。");
        throw e;
      }
      return {
        list: (payload.aweme_list || []).map(DGX.toVideo),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || payload.max_cursor || 0,
      };
    }
    if (p === "/api/collects") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      const payload = await nativeJson(DGX.PATHS.collects(cursor));
      return {
        list: (payload.collects_list || []).map((f) => ({
          id: String(f.collects_id_str || f.collects_id || ""),
          name: f.collects_name || "收藏夹",
          cover: f.collects_cover && f.collects_cover.url_list ? f.collects_cover.url_list[0] || null : null,
          total: f.total_number || 0,
        })),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || 0,
      };
    }
    if (p === "/api/collect-videos") {
      const folder = u.searchParams.get("folder");
      const cursor = Number(u.searchParams.get("cursor") || 0);
      if (!folder) throw bad("APP", "缺少收藏夹 id");
      const payload = await nativeJson(DGX.PATHS.collectVideos(folder, cursor));
      return {
        list: (payload.aweme_list || []).map(DGX.toVideo),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.cursor || 0,
      };
    }
    if (p === "/api/relations") {
      const kind = u.searchParams.get("kind") === "followers" ? "followers" : "following";
      const userId = u.searchParams.get("user_id") || "";
      const secUserId = u.searchParams.get("sec_user_id") || "";
      const offset = Number(u.searchParams.get("offset") || 0);
      const path = kind === "followers"
        ? DGX.PATHS.followerList(userId, secUserId, offset)
        : DGX.PATHS.followingList(userId, secUserId, offset);
      const payload = await nativeJson(path);
      const listKey = kind === "followers" ? "followers" : "followings";
      const arr = Array.isArray(payload[listKey]) ? payload[listKey] : [];
      return {
        list: arr.map((x) => {
          const uu = DGX.toUser(x);
          uu.uid = String(x.uid != null ? x.uid : uu.uid || "");
          uu.followStatus = Number(x.follow_status != null ? x.follow_status : uu.followStatus) || 0;
          uu.followerStatus = Number(x.follower_status || 0) || 0;
          return uu;
        }),
        hasMore: payload.has_more === 1 || payload.has_more === true,
        offset: Number(payload.offset || offset + arr.length || 0),
      };
    }
    if (p === "/api/history") {
      const cursor = Number(u.searchParams.get("cursor") || 0);
      const payload = await nativeJson(DGX.PATHS.history(cursor));
      const dates = payload.aweme_date || {};
      const list = (payload.aweme_list || []).map((a) => {
        const v = DGX.toVideo(a);
        v.watchedAt = dates[a.aweme_id] || 0;
        return v;
      });
      // 翻历史列表时顺带把 id 并进「看过」索引：历史翻得越深，推荐过滤得越彻底
      let grew = false;
      for (const v of list) {
        if (v && v.id && !state.history.ids.has(String(v.id))) { state.history.ids.add(String(v.id)); grew = true; }
      }
      if (grew) { state.history.at = Date.now(); saveWatchedIds(); }
      return {
        list,
        hasMore: payload.has_more === 1 || payload.has_more === true,
        cursor: payload.max_cursor || 0,
      };
    }
    if (p === "/api/me") {
      const payload = await nativeJson(DGX.PATHS.selfProfile());
      const uu = payload.user || {};
      const av = uu.avatar_thumb && uu.avatar_thumb.url_list ? uu.avatar_thumb.url_list[0] : null;
      return {
        user: {
          name: uu.nickname || "我",
          avatar: av,
          uid: uu.sec_uid || "",
          liveUid: uu.uid ? String(uu.uid) : "",
          uniqueId: uu.unique_id || "",
          signature: uu.signature || "",
          stats: {
            followers: uu.follower_count || 0,
            following: uu.following_count || 0,
            likes: uu.total_favorited || 0,
            works: uu.aweme_count || 0,
          },
        },
      };
    }
    if (p === "/api/profile") {
      const sec = u.searchParams.get("sec");
      if (!sec) throw bad("APP", "缺少 sec_user_id");
      const payload = await nativeJson(DGX.PATHS.userProfile(sec));
      const uu = payload.user || {};
      const av = uu.avatar_thumb && uu.avatar_thumb.url_list ? uu.avatar_thumb.url_list[0] : null;
      if (!uu.nickname && !uu.sec_uid) throw bad("EMPTY", "作者主页暂时不可用");
      return {
        user: {
          name: uu.nickname || "抖音用户",
          avatar: av,
          uid: uu.sec_uid || sec,
          liveUid: uu.uid ? String(uu.uid) : "",
          uniqueId: uu.unique_id || "",
          signature: uu.signature || "",
          followStatus: Number(uu.follow_status != null ? uu.follow_status : 0) || 0,
          stats: {
            followers: uu.follower_count || 0,
            following: uu.following_count || 0,
            likes: uu.total_favorited || 0,
            works: uu.aweme_count || 0,
          },
        },
      };
    }
    throw bad("APP", "未知接口 " + p);
  }

  /* ---------------- 状态 / 登录 ---------------- */
  async function refreshStatus() {
    try {
      const loggedIn = await DGX.checkLogin(true);
      const wasLoggedIn = state.loggedIn;
      state.loggedIn = !!loggedIn;
      if (state.loggedIn && !state.me) loadMe();
      if (!state.loggedIn) {
        state.me = null;
        state.collectionFolder = "";
        state.collectionFolders = { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null };
      }
      renderUser();
      if (wasLoggedIn !== state.loggedIn) renderProfile();
    } catch {}
  }

  async function loadMe() {
    try {
      const d = await api("/api/me");
      state.me = d.user;
      renderUser();
      renderProfile();
      refreshHistoryIndex().catch(() => {});
    } catch {}
  }

  // ---------------- 观看历史去重 ----------------
  function hasWatched(id) {
    return !!(state.settings.skipWatched && id && state.history.ids.has(String(id)));
  }

  function saveWatchedIds() {
    try {
      let arr = [...state.history.ids];
      if (arr.length > WATCHED_MAX) {
        arr = arr.slice(arr.length - WATCHED_MAX);
        state.history.ids = new Set(arr);
      }
      localStorage.setItem(WATCHED_IDS_KEY, JSON.stringify(arr));
      // 只记录真正的「服务端历史同步时间」；本插件内播放只增加 id，不伪造同步时间
      if (state.history.at) localStorage.setItem(WATCHED_AT_KEY, String(state.history.at));
    } catch {}
  }

  // 插件内实际播放过的视频也算「看过」：官方网页端的播放上报我们发不了，
  // 不补这一步的话，只在插件里看过的视频不会出现在抖音历史里，下次还会被推回来。
  let watchedSaveTimer = 0;
  let watchedTimer = 0;
  function markWatched(v) {
    if (!state.settings.skipWatched) return;
    if (!v || !v.id || v.live) return;
    const id = String(v.id);
    if (state.history.ids.has(id)) return;
    state.history.ids.add(id);
    clearTimeout(watchedSaveTimer);
    watchedSaveTimer = setTimeout(saveWatchedIds, 1500);
  }

  // 官方观看历史 / 推荐靠播放上报同步；自建播放器不会自动发，这里按官方形状补上
  const reportedPlays = new Set();
  const reportedHistory = new Set();
  let reportFails = 0;
  let reportAt = 0;
  let playReportTimer = 0;
  async function reportPlay(v) {
    if (!state.settings.reportPlays || !state.loggedIn) return;
    if (!v || !v.id || v.live || v.kind === "images") return;
    const id = String(v.id);
    if (reportedPlays.has(id)) return;
    if (Date.now() - reportAt < 2000) return; // 同一时间只发一条
    if (reportFails >= 3) return; // 连续失败就本会话停止，避免触发风控
    reportedPlays.add(id);
    reportAt = Date.now();
    if (reportedPlays.size > 3000) reportedPlays.delete(reportedPlays.values().next().value);
    try {
      await nativePost(DGX.PATHS.awemeStats(), {
        aweme_type: 0,
        item_id: id,
        play_delta: 1,
        source: 0,
      });
      reportFails = 0;
    } catch {
      reportFails++;
      reportedPlays.delete(id); // 下次再试
    }
  }

  // 官方播放时会调用 history/write 真正写入观看历史（匿名返回 8 用户未登录）
  async function reportHistory(v, prevId) {
    if (!state.settings.reportPlays || !state.loggedIn) return;
    if (!v || !v.id || v.live) return;
    const id = String(v.id);
    if (reportedHistory.has(id)) return;
    reportedHistory.add(id);
    if (reportedHistory.size > 3000) reportedHistory.delete(reportedHistory.values().next().value);
    try {
      await nativePost(DGX.PATHS.historyWrite(), {
        aweme_id: id,
        author_id: (v.author && v.author.uid) || "",
        pre_item_seen: !!prevId,
        pre_item_id: prevId || "",
      });
    } catch {
      reportedHistory.delete(id); // 登录态异常时允许下次重试
    }
  }

  let historyTask = null;
  // 拉取观看历史 id（默认前 6 页 ≈ 120 条）；5 分钟内不重复请求，失败 1 分钟后可重试
  function refreshHistoryIndex({ force = false, maxPages = 8 } = {}) {
    if (!state.loggedIn) return Promise.resolve(0);
    const now = Date.now();
    if (!force && now - state.history.at < 5 * 60e3) return Promise.resolve(0);
    if (!force && now - state.history.failAt < 60e3) return Promise.resolve(0);
    if (state.history.loading) return historyTask || Promise.resolve(0);
    state.history.loading = true;
    const before = state.history.ids.size;
    historyTask = (async () => {
      let cursor = 0;
      let pages = 0;
      let hasMore = true;
      try {
        while (pages < maxPages && hasMore) {
          if (pages) await sleep(250);
          const d = await api(`/api/history?cursor=${cursor}`);
          // /api/history 处理器本身也会并进索引；这里查漏补缺即可
          for (const v of d.list || []) {
            if (v && v.id) state.history.ids.add(String(v.id));
          }
          hasMore = !!d.hasMore;
          pages++;
          if (!hasMore || !d.cursor || d.cursor === cursor) break;
          cursor = d.cursor;
        }
        state.history.at = Date.now();
        state.history.failAt = 0;
      } catch {
        state.history.failAt = Date.now();
      } finally {
        state.history.loading = false;
        historyTask = null;
        saveWatchedIds();
      }
      // 新拿到的历史条目要立刻作用到当前精选网格（首屏常常先渲染、后同步）
      const added = Math.max(0, state.history.ids.size - before);
      if (added && state.view === "discover" && !state.search.active) pruneWatchedFromGrid();
      return added;
    })();
    return historyTask;
  }

  function renderUser() {
    const slot = $("#user-slot");
    if (state.loggedIn) {
      const name = state.me?.name || "已登录";
      const avatar = state.me?.avatar;
      slot.innerHTML = `
        <button class="user-chip" data-action="profile" title="${escapeHtml(name)}">
          ${avatar ? `<img src="${escapeHtml(avatar)}" referrerpolicy="no-referrer" alt="" />` : ""}
          <span>${escapeHtml(name)}</span>
        </button>`;
    } else {
      slot.innerHTML = `<button class="btn btn-primary" data-action="login">${ICON("login")}登录</button>`;
    }
  }

  /* ---------------- 视图切换 ---------------- */
  // 沉浸流「返回」按钮：从精选 / 搜索结果 / 作者主页点进视频时显示；推荐 / 关注是主标签，不显示
  function syncFeedBack() {
    const btn = $("#feed-back");
    if (!btn) return;
    const entered = slides[activeIndex] && slides[activeIndex].querySelector(".feed-stage.is-entered");
    const fromGrid = state.feed.mode === "discover" || state.feed.mode === "profile" || state.feed.mode === "live";
    btn.classList.toggle("is-hidden", state.view !== "feed" || !fromGrid || !!entered);
    // 刷新只对推荐 / 关注流有意义；从精选、作者作品、直播间进来的流里不显示，避免点了没反应或串到推荐
    const refresh = $("#refresh-btn");
    if (refresh) {
      const canRefresh = state.view !== "feed" || ((state.feed.mode === "recommend" || state.feed.mode === "following") && !entered);
      refresh.classList.toggle("is-hidden", !canRefresh);
    }
  }
  function showView(name) {
    const prevView = state.view;
    state.view = name;
    if (name === "feed") stopMiniPlayer({ restore: true });
    if (name === "discover") state.feed.mode = "discover";
    $("#view-discover").classList.toggle("is-hidden", name !== "discover");
    $("#view-feed").classList.toggle("is-hidden", name !== "feed");
    $("#view-following").classList.toggle("is-hidden", name !== "following");
    $("#view-profile").classList.toggle("is-hidden", name !== "profile");
    // 作者主页复用了 profile 视图，但不算「我的」，导航不应高亮；搜索态也不高亮任何导航
    const navName = state.search.active ? "" : isAuthorProfile() ? "" : name;
    $$(".nav-item[data-nav]").forEach((b) => b.classList.toggle("is-active", b.dataset.nav === navName));
    if (name !== "feed") {
      pauseAllVideos();
      if (prevView === "feed") {
        const cur = slides[activeIndex];
        if (cur) startMiniPlayer(cur);
      }
      hideDislikeUndo();
      // 离开沉浸流时收起右侧抽屉，避免布局偏移残留
      if ($("#side-panel")?.classList.contains("is-open")) closeSidePanel();
      const r = root();
      if (r) { r.classList.remove("is-bare"); r.classList.remove("is-auto-hide"); }
      clearTimeout(chromeIdleTimer);
    } else { wakeChrome(); requestAnimationFrame(() => feedScroll?.focus?.()); }
    const scroller = root();
    if (scroller) scroller.scrollTop = 0;
    renderProfile();
    syncFeedBack();
  }

  /* ---------------- 卡片网格 ---------------- */
  function tagsOf(list) {
    const map = new Map();
    for (const v of list) for (const t of v.tags || []) map.set(t, (map.get(t) || 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
  }

  function renderPills() {
    const box = $("#tag-pills");
    if (state.search.active) { box.classList.add("is-hidden"); return; }
    box.classList.remove("is-hidden");
    const list = state.feed.list;
    const tags = tagsOf(list);
    const counts = { all: list.length };
    const pills = [`<button class="pill ${state.tag === "all" ? "is-active" : ""}" data-tag="all">全部<b>${counts.all}</b></button>`]
      .concat(tags.map(([t, c]) => `<button class="pill ${state.tag === t ? "is-active" : ""}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}<b>${c}</b></button>`));
    box.innerHTML = pills.join("");
  }

  function filteredList() {
    // 精选网格按历史过滤看过的视频；搜索结果保持原样（用户是主动找内容）
    const list = state.search.active ? state.search.list : state.feed.list.filter((v) => !hasWatched(v.id));
    if (state.tag === "all") return list;
    return list.filter((v) => (v.tags || []).includes(state.tag));
  }

  function cardHtml(v, index, hero = false, opts = {}) {
    const liked = state.liked.has(v.id) || v.liked === true;
    const pg = getProgress(v.id);
    const pgPct = pg && pg.d ? Math.min(100, Math.round((pg.t / pg.d) * 100)) : 0;
    const dur = v.kind === "images" ? "图文" : fmtDuration(v.durationMs);
    const avatar = v.author.avatar || "";
    const tags = (v.tags || []).slice(0, 2).map((t) => `<span>#${escapeHtml(t)}</span>`).join("");
    return `
      <article class="card${hero ? " is-hero" : ""}${pgPct > 1 && pgPct < 98 ? " is-resume" : ""}" data-id="${escapeHtml(v.id)}" data-index="${index}" tabindex="0" role="button" style="animation-delay:${Math.min(index, 11) * 30}ms">
        <div class="card-media" style="--cover:url('${escapeHtml(v.cover || "")}')">
          <img src="${escapeHtml(v.cover || "")}" alt="" loading="${index < 8 ? "eager" : "lazy"}" decoding="async" referrerpolicy="no-referrer" />
          ${!v.live && v.kind !== "images" && v.play ? `<video class="card-hover-video" muted loop playsinline preload="none" data-hover-src="${escapeHtml(v.play)}"></video>` : ""}
          <div class="scrub"></div>
          <span class="card-play">${ICON("triangle")}</span>
          <span class="duration">${dur}</span>
          ${v.stats && v.stats.digg ? `<span class="card-like">${ICON("heart")}${fmtCount(v.stats.digg)}</span>` : ""}
          ${v.mix && v.mix.name ? `<span class="mix-badge">合集 · ${escapeHtml(v.mix.name.slice(0, 12))}</span>` : ""}
          ${pgPct > 1 ? `<span class="card-progress"><i style="width:${pgPct}%"></i></span>` : ""}
          ${opts.move ? `<button type="button" class="card-move" data-move-video="${escapeHtml(v.id)}" title="移动到其他收藏夹" aria-label="移动到其他收藏夹">${ICON("bookmark")}<span>移动</span></button>` : ""}
          ${v.live ? `<span class="live-badge"><b>LIVE</b> 直播</span>` : ""}
        </div>
        <div class="card-body">
          <div class="card-author">
            ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : ""}
            <span>${escapeHtml(v.author.name)}</span>
            <time>${escapeHtml(fmtDate(v.createTime))}</time>
          </div>
          <h3 class="card-title">${escapeHtml(v.desc || "无标题")}</h3>
          <div class="card-foot">
            <span class="stat ${liked ? "is-liked" : ""}" style="${liked ? "color:var(--dg-primary)" : ""}">${ICON("heart")}${fmtCount(v.stats.digg)}</span>
            <span class="stat">${ICON("message")}${fmtCount(v.stats.comment)}</span>
            <div class="tags">${tags}</div>
          </div>
        </div>
      </article>`;
  }

  function skeletonMarkup(n = 12) {
    return Array.from({ length: n }, () => `
      <article class="card is-skeleton">
        <div class="sk sk-media"></div>
        <div class="card-body">
          <div class="sk sk-line" style="width:40%"></div>
          <div class="sk sk-line"></div>
          <div class="sk sk-line short"></div>
        </div>
      </article>`).join("");
  }

  function skeletons(n = 12) {
    $("#grid").innerHTML = skeletonMarkup(n);
  }

  function renderGrid({ append = false } = {}) {
    const grid = $("#grid");
    let list = filteredList();
    // 精选网格按 5 列对齐：还有后续内容时只渲染 5 的整数倍，避免底部出现半排
    if (!state.search.active && state.feed.hasMore && list.length % 5 !== 0) {
      const cap = Math.floor(list.length / 5) * 5;
      if (cap >= 5) list = list.slice(0, cap);
    }
    grid.setAttribute("aria-busy", "false");
    if (!list.length) {
      const login = state.search.active && state.search.needLogin;
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON(login ? "login" : "sparkle")}</span>
        <h2>${login ? "搜索需要登录" : state.search.active ? "没有找到相关内容" : "暂时没有内容"}</h2>
        <p>${login ? "登录后即可搜索。" : state.search.active ? "换个关键词试试。" : "刷新试试。"}</p>
        ${login ? `<button class="btn btn-primary" data-action="login">${ICON("login")}去登录</button>` : ""}
      </div>`;
      return;
    }
    if (append) {
      // 只追加新卡片，不重建已有 DOM，避免整页重放入场动画造成闪烁
      const exist = new Set([...grid.querySelectorAll(".card")].map((c) => c.dataset.id));
      const fresh = list.filter((v) => !exist.has(v.id));
      if (fresh.length) {
        const start = grid.querySelectorAll(".card").length;
        const frag = document.createElement("div");
        frag.innerHTML = fresh.map((v, i) => cardHtml(v, start + i)).join("");
        [...frag.children].forEach((n) => n.classList.add("is-appended"));
        [...frag.children].forEach((n) => grid.appendChild(n));
        fadeInCardImages(grid);
      }
      renderHeadMeta(list);
      return;
    }
    grid.innerHTML = list.map((v, i) => cardHtml(v, i, false)).join("");
    fadeInCardImages(grid);
    renderHeadMeta(list);
  }

  // 观看历史异步补齐后：只移除已看过的卡片，不整表重绘，避免闪烁
  function pruneWatchedFromGrid() {
    const grid = $("#grid");
    if (!grid) return;
    let changed = false;
    [...grid.querySelectorAll(".card")].forEach((c) => { if (hasWatched(c.dataset.id)) { c.remove(); changed = true; } });
    if (changed) renderHeadMeta(filteredList());
  }

  // 封面模糊占位 -> 图片加载完成后淡入，避免大图空窗
  function fadeInCardImages(scope) {
    if (!scope) return;
    $$(".card-media img", scope).forEach((img) => {
      if (img.complete && img.naturalWidth) { img.classList.add("is-loaded"); return; }
      img.addEventListener("load", () => img.classList.add("is-loaded"), { once: true });
      img.addEventListener("error", () => img.classList.add("is-loaded"), { once: true });
    });
  }

  function renderHeadMeta(list) {
    const box = $("#head-meta");
    if (!box) return;
    const likes = list.reduce((s, v) => s + (v.stats.digg || 0), 0);
    const comments = list.reduce((s, v) => s + (v.stats.comment || 0), 0);
    box.innerHTML = `
      <div class="meta-item"><b>${list.length}</b><span>内容</span></div>
      <div class="meta-item"><b>${fmtCount(likes)}</b><span>点赞</span></div>
      <div class="meta-item"><b>${fmtCount(comments)}</b><span>评论</span></div>`;
  }

  // 鼠标光斑：每个卡片一帧只写一次 CSS 变量，避免高频 style 写入
  function bindSpotlight(grid) {
    if (!grid) return;
    grid.addEventListener("mousemove", (e) => {
      if (state.settings.liteMode) return;
      const card = e.target.closest(".card");
      if (!card) return;
      const r = card.getBoundingClientRect();
      card._spot = {
        mx: Math.round(((e.clientX - r.left) / r.width) * 1000) / 10,
        my: Math.round(((e.clientY - r.top) / r.height) * 1000) / 10,
      };
      if (card._spotRaf) return;
      card._spotRaf = requestAnimationFrame(() => {
        card._spotRaf = 0;
        const p = card._spot;
        if (!p) return;
        card.style.setProperty("--mx", p.mx + "%");
        card.style.setProperty("--my", p.my + "%");
      });
    });
  }

  function setPageTitle(over) {
    const title = $(".page-title");
    const eyebrow = $(".eyebrow");
    if (over) {
      eyebrow.innerHTML = `<span class="breath-dot"></span>SEARCH · 搜索`;
      title.textContent = over;
    } else {
      eyebrow.innerHTML = `<span class="breath-dot"></span>DISCOVER · 精选`;
      title.textContent = "今天，看点好的";
    }
  }

  /* ---------------- 拉取信息流 ---------------- */
  async function loadFeed({ reset = false } = {}) {
    if (state.search.active) return loadSearch({ reset });
    if (state.feed.loading) return;
    // 后台同步观看历史（拿新条目后 refreshHistoryIndex 会自己重绘精选网格）
    refreshHistoryIndex().catch(() => {});
    state.feed.loading = true;
    if (reset) {
      state.feed.page = 0;
      state.feed.hasMore = true;
      state.feed.list = [];
      state.tag = "all";
      skeletons();
    }
    $("#load-more").classList.add("is-on");
    try {
      const page = state.feed.page + 1;
      const d = await api(`/api/feed?mode=${state.feed.mode}&page=${page}`);
      const seen = new Set(state.feed.list.map((v) => v.id));
      const fresh = d.list.filter((v) => !seen.has(v.id));
      state.feed.list = state.feed.list.concat(fresh);
      state.feed.page = page;
      state.feed.hasMore = d.hasMore && fresh.length > 0;
      renderPills();
      renderGrid({ append: !reset && state.feed.list.length > fresh.length });
    } catch (e) {
      toast(e.message, "error");
      if (reset) {
        $("#grid").innerHTML = `<div class="empty" style="grid-column:1/-1">
          <span class="empty-icon">${ICON("refresh")}</span>
          <h2>读取失败</h2><p>${escapeHtml(e.message)}</p>
          <button class="btn btn-primary" data-action="retry">${ICON("refresh")}重试</button>
        </div>`;
      }
    } finally {
      state.feed.loading = false;
      $("#load-more").classList.remove("is-on");
    }
  }

  async function loadSearch({ reset = false } = {}) {
    if (state.search.loading) return;
    const mySeq = state.search.seq;
    state.search.loading = true;
    if (reset) {
      state.search.offset = 0;
      state.search.list = [];
      state.search.hasMore = true;
      state.search.needLogin = false;
      skeletons();
    }
    $("#load-more").classList.add("is-on");
    try {
      const d = await api(`/api/search?q=${encodeURIComponent(state.search.q)}&offset=${state.search.offset}&tab=${encodeURIComponent(state.search.tab)}&sort=${state.search.sort || 0}&publish=${state.search.publish || 0}&search_id=${encodeURIComponent(state.search.searchId || "")}`);
      // 关键词已切换：丢弃上一轮搜索的返回
      if (mySeq !== state.search.seq) return;
      const seen = new Set(state.search.list.map((v) => v.id));
      state.search.list = state.search.list.concat(d.list.filter((v) => !seen.has(v.id)));
      state.search.offset += 20;
      state.search.searchId = d.searchId || state.search.searchId;
      state.search.hasMore = d.hasMore;
      renderGrid();
    } catch (e) {
      if (mySeq !== state.search.seq) return;
      // 搜索接口需要登录态：就地提示，不强行退出重构界面
      if (e.code === "NEED_LOGIN") {
        state.search.needLogin = true;
        if (reset) renderGrid();
      } else {
        toast(e.message, "error");
        if (reset) renderGrid();
      }
    } finally {
      if (mySeq === state.search.seq) {
        state.search.loading = false;
        $("#load-more").classList.remove("is-on");
      }
    }
  }

  /* ---------------- 搜索建议下拉 ---------------- */
  const sug = { items: [], active: -1, timer: 0, seq: 0 };
  const SEARCH_HISTORY_KEY = "dg-search-history";

  function readSearchHistory() {
    try {
      const arr = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || "[]");
      return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()).slice(0, 8) : [];
    } catch { return []; }
  }
  function rememberSearch(q) {
    const text = String(q || "").trim();
    if (!text) return;
    const list = readSearchHistory().filter((x) => x !== text);
    list.unshift(text);
    try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list.slice(0, 8))); } catch {}
  }
  function showSearchHistory() {
    const list = readSearchHistory();
    if (!list.length) { hideSearchSug(); return; }
    sug.items = list;
    sug.active = -1;
    renderSearchSug();
  }

  function hideSearchSug() {
    sug.items = [];
    sug.active = -1;
    sug.seq++;
    clearTimeout(sug.timer);
    const box = $("#search-sug");
    if (box) {
      box.classList.add("is-hidden");
      box.innerHTML = "";
    }
  }

  function renderSearchSug() {
    const box = $("#search-sug");
    if (!box) return;
    if (!sug.items.length) { hideSearchSug(); return; }
    box.innerHTML = sug.items
      .map((t, i) => `<button type="button" class="sug-item${i === sug.active ? " is-active" : ""}" role="option" data-sug="${escapeHtml(t)}" aria-selected="${i === sug.active}">${ICON("search")}<span>${escapeHtml(t)}</span></button>`)
      .join("");
    box.classList.remove("is-hidden");
  }

  async function fetchSearchSug(q) {
    const seq = ++sug.seq;
    try {
      const d = await api(`/api/sug?q=${encodeURIComponent(q)}`);
      if (seq !== sug.seq) return;
      sug.items = d.list || [];
      sug.active = -1;
      renderSearchSug();
    } catch {
      if (seq === sug.seq) hideSearchSug();
    }
  }

  function onSearchInput() {
    const input = $("#search-input");
    if (!input) return;
    const q = input.value.trim();
    clearTimeout(sug.timer);
    if (!q) { hideSearchSug(); return; }
    sug.timer = setTimeout(() => fetchSearchSug(q), 200);
  }

  function chooseSug(text) {
    const input = $("#search-input");
    if (input) input.value = text;
    hideSearchSug();
    runSearch(text);
  }

  function runSearch(query) {
    const q = String(query || "").trim();
    if (!q) return;
    rememberSearch(q);
    // 每次搜索自增序号：旧关键词的慢请求回来后直接丢弃，避免串结果
    const seq = (state.search.seq || 0) + 1;
    const prevView = state.search.view || "grid";
    state.search = {
      active: true, q, tab: "all", sort: 0, publish: 0, view: prevView, seq, needLogin: false,
      list: [], offset: 0, searchId: "", hasMore: true, loading: false,
      users: { list: [], offset: 0, hasMore: true, loading: false, loaded: false, needLogin: false, seq },
    };
    state.tag = "all";
    hideSearchSug();
    const input = $("#search-input");
    if (input) input.value = q;
    setPageTitle("搜索 · " + q);
    showView("discover");
    $$(".nav-item[data-nav]").forEach((b) => b.classList.remove("is-active"));
    renderPills();
    renderSearchTabs();
    skeletons();
    loadSearch({ reset: true });
  }

  function renderSearchTabs() {
    const box = $("#search-tabs");
    const grid = $("#grid");
    const ug = $("#user-grid");
    const on = state.search.active;
    if (box) box.classList.toggle("is-hidden", !on);
    if (!on) {
      if (grid) grid.classList.remove("is-hidden", "is-single");
      if (ug) ug.classList.add("is-hidden");
      return;
    }
    if (box) {
      $$(".search-tab", box).forEach((b) => b.classList.toggle("is-active", b.dataset.searchTab === state.search.tab));
      $$(".search-view", box).forEach((b) => b.classList.toggle("is-active", b.dataset.searchView === state.search.view));
    }
    const userTab = state.search.tab === "user";
    if (grid) {
      grid.classList.toggle("is-hidden", userTab);
      grid.classList.toggle("is-single", !userTab && state.search.view === "single");
    }
    if (ug) ug.classList.toggle("is-hidden", !userTab);
  }

  function applySearchView(view) {
    state.search.view = view === "single" ? "single" : "grid";
    renderSearchTabs();
  }

  function switchSearchTab(tab) {
    if (!state.search.active) return;
    const t = ["all", "video", "user", "live"].includes(tab) ? tab : "all";
    if (t === state.search.tab) { renderSearchTabs(); return; }
    state.search.tab = t;
    renderSearchTabs();
    if (t === "user") {
      if (!state.search.users.loaded && !state.search.users.loading) loadUsers({ reset: true });
      else renderUserGrid();
    } else {
      loadSearch({ reset: true });
    }
  }

  /* ---------------- 用户搜索结果 ---------------- */
  function userCardHtml(u, index) {
    const av = u.avatar
      ? `<img src="${escapeHtml(u.avatar)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
      : `<span class="user-fallback">${escapeHtml(String(u.name || "?").slice(0, 1))}</span>`;
    const verify = u.verified ? `<span class="user-verify" title="${escapeHtml(u.verified)}">${ICON("check")}</span>` : "";
    const meta = [
      u.uniqueId ? `<span class="user-uid">@${escapeHtml(u.uniqueId)}</span>` : "",
      `<span><b>${fmtCount(u.followers)}</b> 粉丝</span>`,
      `<span><b>${fmtCount(u.likes)}</b> 获赞</span>`,
      `<span><b>${fmtCount(u.works)}</b> 作品</span>`,
    ].filter(Boolean).join("");
    const isLive = !!u.live;
    const avatarAttr =
      `data-user-avatar data-user-uid="${escapeHtml(u.uid || u.id || "")}" data-user-sec="${escapeHtml(u.secUid)}"` +
      (isLive ? ` data-live-room="${escapeHtml(u.roomRef || "")}"` : "");
    const live = isLive ? `<span class="user-live"><i></i>直播中</span>` : "";
    return `
      <article class="user-card" data-user-sec="${escapeHtml(u.secUid)}" style="animation-delay:${Math.min(index, 11) * 24}ms">
        <div class="user-avatar${isLive ? " is-live" : ""}" ${avatarAttr}${isLive ? ` title="点击进入直播间"` : ""}>${av}${live}</div>
        <div class="user-main">
          <div class="user-name">${escapeHtml(u.name)}${verify}</div>
          ${u.signature ? `<p class="user-sign">${escapeHtml(u.signature)}</p>` : ""}
          <div class="user-meta">${meta}</div>
        </div>
        <button class="btn btn-secondary btn-sm user-open" type="button">查看主页${ICON("arrow-right")}</button>
      </article>`;
  }

  function renderUserGrid() {
    const box = $("#user-grid");
    if (!box) return;
    const s = state.search.users;
    if (s.loading && !s.list.length && !s.loaded) {
      box.innerHTML = Array.from({ length: 6 }, () => `
        <article class="user-card is-skeleton">
          <div class="sk user-sk-avatar"></div>
          <div class="user-main"><div class="sk sk-line" style="width:36%"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>
        </article>`).join("");
      return;
    }
    if (!s.list.length) {
      const login = s.needLogin;
      box.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON(login ? "login" : "users")}</span>
        <h2>${login ? "搜索用户需要登录" : "没有找到相关用户"}</h2>
        <p>${login ? "登录后即可搜索。" : "换个关键词试试。"}</p>
        ${login ? `<button class="btn btn-primary" data-action="login">${ICON("login")}去登录</button>` : ""}
      </div>`;
      return;
    }
    box.innerHTML = s.list.map(userCardHtml).join("") +
      (s.hasMore ? `<div class="users-more-row"><button class="btn btn-secondary" type="button" data-users-more>${ICON("refresh")}加载更多用户</button></div>` : "");
  }

  async function loadUsers({ reset = false } = {}) {
    const s = state.search.users;
    if (!state.search.active || s.loading) return;
    if (!reset && !s.hasMore) return;
    const mySeq = s.seq;
    s.loading = true;
    if (reset) {
      s.offset = 0;
      s.list = [];
      s.hasMore = true;
      s.loaded = false;
      s.needLogin = false;
    }
    renderUserGrid();
    try {
      const d = await api(`/api/search-users?q=${encodeURIComponent(state.search.q)}&offset=${s.offset}`);
      if (mySeq !== state.search.users.seq) return;
      const seen = new Set(s.list.map((u) => u.secUid || u.id));
      s.list = s.list.concat((d.list || []).filter((u) => !seen.has(u.secUid || u.id)));
      s.offset += 20;
      s.hasMore = d.hasMore;
      s.loaded = true;
      renderUserGrid();
      enrichLiveStatus();
    } catch (e) {
      if (mySeq !== state.search.users.seq) return;
      if (e.code === "NEED_LOGIN") {
        s.needLogin = true;
        s.loaded = true;
        s.hasMore = false;
      } else {
        toast(e.message, "error");
        s.loaded = true;
      }
      renderUserGrid();
    } finally {
      if (mySeq === state.search.users.seq) s.loading = false;
    }
  }

  /* 给搜索结果里的用户补全「是否在直播」：逐个查 check_user_live_status（并发 4、缓存 60s），命中则加直播标识 + 房间号 */
  const liveCache = new Map();
  async function fetchLiveOf(uid) {
    const hit = liveCache.get(uid);
    if (hit && Date.now() - hit.at < 60000) return hit;
    let rec = { live: false, roomRef: "", at: Date.now() };
    try {
      const d = await api(`/api/live-status?uid=${encodeURIComponent(uid)}`);
      rec = { live: !!d.live, roomRef: d.roomRef || "", at: Date.now() };
    } catch {}
    liveCache.set(uid, rec);
    while (liveCache.size > 500) liveCache.delete(liveCache.keys().next().value);
    return rec;
  }
  async function enrichLiveStatus() {
    const s = state.search.users;
    const pending = s.list.filter(
      (u) => !u._liveChecked && !(u.live && u.roomRef) && /^\d+$/.test(String(u.uid || u.id || ""))
    );
    if (!pending.length) return;
    pending.forEach((u) => (u._liveChecked = true));
    let changed = false;
    const queue = pending.slice();
    const worker = async () => {
      while (queue.length) {
        const u = queue.shift();
        const rec = await fetchLiveOf(String(u.uid || u.id));
        if (rec.live) {
          if (!u.live) { u.live = true; changed = true; }
          if (rec.roomRef && u.roomRef !== rec.roomRef) { u.roomRef = rec.roomRef; changed = true; }
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (changed) renderUserGrid();
  }

  // 点头像进直播间：不再跳原生直播页，直接在重构界面里打开内嵌直播流
  function enterUserLive(roomRef, uid, info = {}) {
    const who = String(uid || info.uid || "");
    if (roomRef) { openLiveInside(roomRef, { ...info, uid: who }); return; }
    if (who) {
      toast("正在进入直播间…");
      fetchLiveOf(who).then((rec) => {
        if (rec && rec.roomRef) openLiveInside(rec.roomRef, { ...info, uid: who });
        else toast("直播间暂时无法进入", "error");
      });
      return;
    }
    toast("直播间暂时无法进入", "error");
  }

  // 从触发「进直播间」的元素上就地收集主播资料（用户卡片 / 个人页头像 / 视频作者头像）
  function liveInfoFromEl(el) {
    if (!el) return {};
    const card = el.closest(".user-card");
    if (card) {
      const img = card.querySelector(".user-avatar img");
      return {
        name: (card.querySelector(".user-name")?.textContent || "").trim() || "主播",
        avatar: img ? img.src : "",
        secUid: el.dataset.userSec || card.dataset.userSec || "",
      };
    }
    const head = el.closest(".profile-head");
    if (head) {
      const img = head.querySelector("img");
      return {
        name: (head.querySelector("h2")?.textContent || "").trim() || "主播",
        avatar: img ? img.src : "",
        secUid: isAuthorProfile() ? state.author.secUid : (state.me && state.me.uid) || "",
      };
    }
    const slide = el.closest(".feed-item");
    const v = slide && slide._video;
    if (v) return { name: v.author?.name || "主播", avatar: v.author?.avatar || "", secUid: v.author?.secUid || "", title: v.desc || "" };
    return {};
  }

  // 沉浸流里作者若正在直播：头像加粉环 + 「直播」徽标，点头像进直播间（点名字仍进主页）
  const feedLiveChecked = new WeakSet();
  async function markFeedAuthorLive(slide) {
    if (!slide || feedLiveChecked.has(slide)) return;
    const v = slide._video;
    const uid = v && v.author && v.author.uid;
    if (!uid || !/^\d+$/.test(String(uid))) return;
    feedLiveChecked.add(slide);
    const rec = await fetchLiveOf(String(uid));
    if (!rec || !rec.live) return;
    const av = slide.querySelector(".rail-avatar");
    if (!av || !av.isConnected) return;
    av.classList.add("is-live");
    av.dataset.liveRoom = rec.roomRef || "";
    av.dataset.userUid = String(uid);
    av.title = "正在直播 · 点击进入直播间";
    av.setAttribute("aria-label", "进入直播间");
    if (!av.querySelector(".rail-live")) av.insertAdjacentHTML("beforeend", `<span class="rail-live"><i></i>直播</span>`);
  }

  // 个人页 / 作者主页头像：在播时加「直播中」徽标与粉环，点头像进直播间
  async function markProfileAvatarLive(scope, uid) {
    if (!scope || !uid || !/^\d+$/.test(String(uid))) return;
    const btn = scope.querySelector("[data-profile-avatar]");
    if (!btn) return;
    const rec = await fetchLiveOf(String(uid));
    if (!rec || !rec.live || !btn.isConnected) return;
    btn.classList.add("is-live");
    btn.dataset.liveRoom = rec.roomRef || "";
    btn.dataset.userUid = String(uid);
    btn.title = "正在直播 · 点击进入直播间";
    btn.setAttribute("aria-label", "进入直播间");
    if (!btn.querySelector(".profile-live")) btn.insertAdjacentHTML("beforeend", `<span class="profile-live"><i></i>直播中</span>`);
  }

  /* ---------------- 沉浸流 ---------------- */
  let feedScroll = null;
  let feedObserver = null;
  let slides = [];
  let activeIndex = -1;
  let currentFeed = []; // 当前沉浸流真正渲染的条目（已过滤推广/直播/不可播放）
  const skippedIds = new Set();
  // 主动点开的直播间不受「跳过直播」设置影响（信息流里仍按设置跳过）
  const forcedLiveIds = new Set();
  const brokenIds = new Set(); // 运行期确认无法播放的视频，永久从流里剔除，不再出现
  let liveEntrySeq = 0;

  function openLiveRoom(v) {
    const room = (v && v.liveRoom) || {};
    const id = room.webRid || room.roomId || "";
    const url = id ? `https://live.douyin.com/${encodeURIComponent(id)}` : "https://live.douyin.com/";
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // 直播卡片：用抖音直播自己的房间页（iframe）播放，画面 / 弹幕 / 礼物都由官方页面负责
  function liveItemHtml(v, index) {
    const room = v.liveRoom || {};
    const webRid = room.webRid || "";
    const cover = v.cover || room.cover || "";
    const title = room.title || v.desc || "正在直播";
    const avatar = v.author.avatar
      ? `<img src="${escapeHtml(v.author.avatar)}" alt="" referrerpolicy="no-referrer" />`
      : `<span>${escapeHtml(String(v.author.name || "直").slice(0, 1))}</span>`;
    const viewers = room.viewers ? `${escapeHtml(String(room.viewers))} 人在看` : "直播进行中";
    const fill = cover
      ? `<div class="feed-fill" aria-hidden="true" style="background-image:url(&quot;${escapeHtml(cover)}&quot;)"></div>`
      : "";

    // 默认只渲染轻量预览卡（封面 + 主播信息 + 进入按钮），不创建 iframe；
    // 点「进入直播间」才挂官方房间，滚动 / 切换全程没有跨进程加载、弹幕连接和礼物特效开销。
    const stageBody = `
        <div class="live-cover">
          ${fill}
          ${cover ? `<img class="live-poster" src="${escapeHtml(cover)}" alt="" referrerpolicy="no-referrer" />` : ""}
          <div class="live-veil"></div>
          <div class="live-card">
            <span class="live-pill"><i></i>LIVE</span>
            <h2 class="live-title">${escapeHtml(title)}</h2>
            <div class="live-anchor" data-act="author" role="button" tabindex="0" title="查看主播主页">
              <span class="live-anchor-avatar">${avatar}</span>
              <span class="live-anchor-meta">
                <b>${escapeHtml(v.author.name || room.anchor || "主播")}</b>
                <span>${viewers}</span>
              </span>
            </div>
            ${webRid
              ? `<button class="live-enter" data-act="live-enter">进入直播间${ICON("arrow-right")}</button>`
              : `<button class="live-enter" data-act="open-live">在抖音直播打开${ICON("arrow-right")}</button>`}
          </div>
        </div>
        <div class="live-frame" data-web-rid="${escapeHtml(webRid)}">
          <div class="live-loading"><span class="loader">${ICON("loader")}</span><span>正在连接直播间…</span></div>
          <div class="live-mount"></div>
          <div class="live-ctl">
            <button class="icon-btn live-ctl-toggle" data-act="live-ctl" title="直播间菜单" aria-label="直播间菜单" aria-expanded="false">${ICON("more")}</button>
            <button class="icon-btn" data-act="live-reload" title="重新连接直播间" aria-label="刷新直播">${ICON("refresh")}</button>
            <button class="icon-btn" data-act="open-live" title="在抖音直播打开" aria-label="在抖音直播打开">${ICON("arrow-right")}</button>
            <button class="icon-btn" data-act="bare" title="沉浸模式：隐藏所有界面" aria-label="隐藏界面">${ICON("theater")}</button>
            <button class="icon-btn" data-act="close" title="退出直播间，回到预览" aria-label="退出直播间">${ICON("x")}</button>
          </div>
        </div>`;

    return `
      <section class="feed-item is-live" data-id="${escapeHtml(v.id)}" data-index="${index}">
        <div class="feed-stage is-live${webRid ? " can-embed" : ""}">
          ${stageBody}
          <div class="feed-rail">
            <button class="rail-avatar" data-act="author" title="查看作者主页" aria-label="进入作者主页">
              ${v.author.avatar ? `<img src="${escapeHtml(v.author.avatar)}" alt="" referrerpolicy="no-referrer" />` : `<span>${escapeHtml(String(v.author.name || "直").slice(0, 1))}</span>`}
            </button>
            <div class="rail-nav">
              <button data-act="prev-video" title="上一条" aria-label="上一条">${ICON("chevron-down")}</button>
              <button data-act="next-video" title="下一条" aria-label="下一条">${ICON("chevron-down")}</button>
            </div>
          </div>
        </div>
      </section>`;
  }

  // 进入 / 退出完整直播间：预览卡与 iframe 只是同一个 stage 的两种状态
  function enterLiveSlide(slide) {
    if (!slide) return;
    const frame = slide.querySelector(".live-frame");
    if (!frame || !frame.dataset.webRid) return;
    slide.querySelector(".feed-stage")?.classList.add("is-entered");
    startLiveSlide(slide);
    syncFeedBack();
  }

  function exitLiveSlide(slide) {
    if (!slide) return;
    stopLiveSlide(slide);
    slide.querySelector(".feed-stage")?.classList.remove("is-entered");
    syncFeedBack();
  }

  // 点头像临时插进来的直播间：退出时回到进入前那条视频，而不是落到精选页
  function returnToLiveOrigin(slide) {
    const originId = slide && slide._liveOriginId;
    stopLiveSlide(slide);
    slide?.querySelector(".feed-stage")?.classList.remove("is-entered");
    const idx = originId ? currentFeed.findIndex((v) => v.id === originId) : -1;
    if (idx < 0 || !feedScroll) { showView(state.feedReturn || "discover"); return; }
    feedScroll.scrollTop = idx * feedScroll.clientHeight;
    requestAnimationFrame(() => activateSlide(idx));
    syncFeedBack();
  }

  // 沉浸流真正“返回”的落点：直播间内先退出；临时直播间回到原视频；其余回上一视图
  function backFromFeed() {
    if (state.view !== "feed") return;
    const entered = slides.find((s) => s.querySelector(".feed-stage.is-entered"));
    const guess = feedScroll ? slides[Math.round(feedScroll.scrollTop / Math.max(1, feedScroll.clientHeight))] : null;
    const cur = entered || slides[activeIndex] || guess || null;
    if (cur && cur._liveOriginId) { returnToLiveOrigin(cur); return; }
    if (entered) { exitLiveSlide(entered); return; }
    // 推荐 / 关注流里本来就是直播卡片：退回上一条视频，别把整个流关掉
    const v = cur && cur._video;
    if (v && v.live && (state.feed.mode === "recommend" || state.feed.mode === "following")) {
      const curIdx = cur ? slides.indexOf(cur) : activeIndex;
      const idx = Math.max(0, (curIdx >= 0 ? curIdx : 0) - 1);
      if (idx !== curIdx && feedScroll) {
        feedScroll.scrollTop = idx * feedScroll.clientHeight;
        requestAnimationFrame(() => activateSlide(idx));
        return;
      }
    }
    // 从「作品」标签临时打开的作者作品流：返回到进入前的视频流，而不是掉回精选页
    if (state.worksOrigin) {
      const o = state.worksOrigin;
      state.worksOrigin = null;
      if (o && o.list && o.list.length) {
        openFeed(o.list, Math.min(o.index || 0, o.list.length - 1), o.mode, o.returnView);
        return;
      }
    }
    showView(state.feedReturn || "discover");
  }

  // 直播间的偏好（礼物栏等）走 postMessage：live.douyin.com 是跨域 iframe，
  // 读不到 www.douyin.com 的 localStorage；内容脚本启动后会先发 ready 来要一次。
  function livePrefsMessage() {
    return { source: "dg-app", kind: "live-prefs", hideGift: state.settings.hideLiveGift !== false };
  }
  function pushLivePrefs(win) {
    if (win) {
      try { win.postMessage(livePrefsMessage(), "https://live.douyin.com"); } catch {}
      return;
    }
    slides.forEach((s) => {
      const f = s.querySelector(".live-iframe");
      if (f && f.contentWindow) { try { f.contentWindow.postMessage(livePrefsMessage(), "https://live.douyin.com"); } catch {} }
    });
  }

  // 直播间右上角的自绘菜单：默认只显示一个低透明度的「⋯」按钮，悬停变亮，
// 点开才展开刷新 / 打开 / 沉浸 / 退出四个按钮；静止一段时间或按 Esc 自动收起。
  function openLiveCtl(slide, hold = 6000) {
    if (!slide) return;
    const stage = slide.querySelector(".feed-stage");
    if (!stage || !stage.classList.contains("is-entered")) return;
    stage.classList.add("is-ctl-open");
    const toggle = slide.querySelector(".live-ctl-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
    clearTimeout(slide._ctlTimer);
    slide._ctlTimer = setTimeout(() => {
      const ctl = slide.querySelector(".live-ctl");
      if (ctl && ctl.matches(":hover")) {
        openLiveCtl(slide, 2500);
        return;
      }
      closeLiveCtl(slide);
    }, hold);
  }

  function closeLiveCtl(slide) {
    if (!slide) return;
    clearTimeout(slide._ctlTimer);
    slide._ctlTimer = 0;
    slide.querySelector(".feed-stage")?.classList.remove("is-ctl-open");
    const toggle = slide.querySelector(".live-ctl-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }

  // 只有当前直播间挂 iframe；离开 / 切到下一条时卸载，避免后台继续拉流
  function startLiveSlide(slide) {
    if (!slide) return;
    const frame = slide.querySelector(".live-frame");
    if (!frame) return;
    const room = (slide._video && slide._video.liveRoom) || {};
    const rid = room.webRid || frame.dataset.webRid || "";
    if (!rid) return;
    const mount = frame.querySelector(".live-mount");
    if (!mount || mount.querySelector("iframe")) return;
    const iframe = document.createElement("iframe");
    iframe.className = "live-iframe";
    iframe.title = room.title ? `${room.title} · 抖音直播` : "抖音直播";
    iframe.setAttribute("allow", "autoplay; fullscreen; encrypted-media; picture-in-picture");
    iframe.setAttribute("allowfullscreen", "");
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener("load", () => {
      // load 只代表 HTML 就绪，官方播放器还要约 1 秒起播，遮罩晚一点收起避免闪黑
      pushLivePrefs(iframe.contentWindow);
      setTimeout(() => {
        frame.classList.add("is-loaded");
        slide.querySelector(".live-hint")?.classList.remove("is-on");
      }, 800);
    }, { once: true });
    // 页面可能先白屏很久，提示先保留；12 秒后兜底收起加载遮罩
    setTimeout(() => frame.classList.add("is-loaded"), 12000);
    // 必须先挂到 DOM、拿到真实尺寸再设 src：官方播放器在 0×0 视口里初始化会卡进
    //「网页全屏 / 剧场」隐藏态（body visibility:hidden），表现为黑屏且按钮点不动
    mount.appendChild(iframe);
    requestAnimationFrame(() => { iframe.src = `https://live.douyin.com/${encodeURIComponent(rid)}`; });
    frame.classList.add("is-connected");
    const hint = slide.querySelector(".live-hint");
    if (hint) {
      hint.classList.add("is-on");
      setTimeout(() => hint.classList.remove("is-on"), 6000);
    }
  }

  function stopLiveSlide(slide) {
    if (!slide) return;
    clearTimeout(slide._liveTimer);
    slide._liveTimer = 0;
    closeLiveCtl(slide);
    const frame = slide.querySelector(".live-frame");
    if (!frame) return;
    const mount = frame.querySelector(".live-mount");
    if (mount) mount.textContent = "";
    frame.classList.remove("is-loaded", "is-connected");
  }

  function stopAllLive() {
    slides.forEach((s) => {
      stopLiveSlide(s);
      s.querySelector(".feed-stage")?.classList.remove("is-entered");
    });
  }

  function feedItemHtml(v, index) {
    if (v.live) return liveItemHtml(v, index);
    const liked = state.liked.has(v.id) || v.liked === true;
    const collected = state.collected.has(v.id);
    const followedAuthor = Number(v.author.followStatus || 0) > 0;
    const isImages = v.kind === "images";
    const fillUrl = v.cover || (v.images && v.images[0]) || "";
    // 竖屏视频在宽屏居中含有侧边留白，用封面放大模糊填充，避免大片纯黑
    const fill = fillUrl
      ? `<div class="feed-fill" aria-hidden="true" style="background-image:url(&quot;${escapeHtml(fillUrl)}&quot;)"></div>`
      : "";
    const media = isImages
      ? `<img class="poster" src="${escapeHtml(v.images[0] || v.cover || "")}" alt="" referrerpolicy="no-referrer" />`
      : `<video playsinline preload="none" poster="${escapeHtml(v.cover || "")}" muted></video>`;

    const qualities = v.quality || [];
    const qDefault = preferredQualityIndex(v);
    const qLabel = qualities.length ? qualities[qDefault].label : "默认";
    const qOptions = qualities.length > 1
      ? qualities
          .map((q, i) => `<button class="vc-opt ${i === qDefault ? "is-on" : ""}" data-quality="${i}">${q.label}<small>${q.codec}</small></button>`)
          .join("")
      : "";
    const rateOptions = [0.5, 0.75, 1, 1.25, 1.5, 2]
      .map((r) => `<button class="vc-opt ${Math.abs(r - (state.settings.rate || 1)) < 1e-6 ? "is-on" : ""}" data-rate="${r}">${fmtRate(r)}</button>`)
      .join("");
    const vol = Math.round(Math.min(1, Math.max(0, Number(state.settings.volume ?? 0.7))) * 100);
    const fit = state.settings.videoFit || "smart";
    const fitLabels = { contain: "完整", cover: "裁切", smart: "自动" };
    const fitLabel = fitLabels[fit] || "自动";

    const controls = isImages ? "" : `
          <div class="feed-controls">
            <button class="vc-btn" data-act="toggle" title="播放/暂停" aria-label="播放/暂停">${ICON("play")}</button>
            <span class="vc-time"><b data-time>0:00</b><span>/</span><span data-dur>0:00</span></span>
            <div class="vc-volume">
              <button class="vc-btn" data-act="mute" title="静音">${ICON(state.settings.muted ? "mute" : "volume")}</button>
              <input class="vc-range" type="range" min="0" max="100" step="1" value="${vol}" data-volume aria-label="音量" />
            </div>
            <div class="vc-spacer"></div>
            <div class="vc-menu" data-menu="speed">
              <button class="vc-text" data-open="speed" title="倍速">${fmtRate(state.settings.rate || 1)}</button>
              <div class="vc-pop">${rateOptions}</div>
            </div>
            <div class="vc-menu" data-menu="quality">
              <button class="vc-text" data-open="quality" title="清晰度">${escapeHtml(qLabel)}</button>
              <div class="vc-pop">${qOptions}</div>
            </div>
            <div class="vc-menu" data-menu="fit">
              <button class="vc-text" data-open="fit" title="画面缩放">${fitLabel}</button>
              <div class="vc-pop">
                <button class="vc-opt ${fit === "contain" ? "is-on" : ""}" data-fit="contain">完整</button>
                <button class="vc-opt ${fit === "cover" ? "is-on" : ""}" data-fit="cover">裁切</button>
                <button class="vc-opt ${fit === "smart" ? "is-on" : ""}" data-fit="smart">自动</button>
              </div>
            </div>
            <button class="vc-btn" data-act="pip" title="画中画" aria-label="画中画">${ICON("pip")}</button>
            <button class="vc-btn ${state.settings.danmaku ? "is-on" : ""}" data-act="danmaku" title="弹幕" aria-label="弹幕">${ICON("danmaku")}</button>
            <button class="vc-btn" data-act="bare" title="沉浸模式" aria-label="沉浸模式">${ICON("theater")}</button>
            <button class="vc-btn" data-act="fullscreen" title="全屏" aria-label="全屏">${ICON("maximize")}</button>
          </div>`;

    return `
      <section class="feed-item" data-id="${escapeHtml(v.id)}" data-index="${index}">
        <div class="feed-stage ${isImages ? "is-image" : ""}">
          ${fill}
          ${media}
          <div class="feed-scrim"></div>
          ${isImages ? "" : `<div class="feed-danmaku" aria-hidden="true"></div>`}
          ${isImages ? "" : `<div class="feed-center"><button class="big-play" data-act="play" aria-label="播放">${ICON("triangle")}</button></div>`}
          <div class="feed-rail">
            <button class="rail-avatar${followedAuthor ? " is-following" : ""}" data-act="author" data-author-uid="${escapeHtml(v.author.uid || "")}" title="查看 @${escapeHtml(v.author.uniqueId || v.author.name)} 的主页" aria-label="进入作者主页">
              ${v.author.avatar
                ? `<img src="${escapeHtml(v.author.avatar)}" alt="" referrerpolicy="no-referrer" />`
                : `<span>${escapeHtml(String(v.author.name || "?").slice(0, 1))}</span>`}
              ${state.loggedIn && v.author.uid ? `<span class="rail-follow-badge" data-act="rail-follow" role="button" title="关注作者" aria-label="关注作者">+</span>` : ""}
            </button>
            <div class="rail-act"><button data-act="like" class="${liked ? "is-on" : ""}" title="点赞">${ICON("heart")}</button><span data-count="like">${fmtCount(v.stats.digg)}</span></div>
            <div class="rail-act"><button data-act="comment" title="评论">${ICON("message")}</button><span data-count="comment">${fmtCount(v.stats.comment)}</span></div>
            <div class="rail-act"><button data-act="collect" class="${collected ? "is-on" : ""}" title="收藏">${ICON("bookmark")}</button><span data-count="collect">${fmtCount(v.stats.collect + (collected ? 1 : 0))}</span></div>
            <div class="rail-act"><button data-act="share" title="复制链接">${ICON("share")}</button><span>分享</span></div>
            <div class="rail-act"><button data-act="dislike" title="不感兴趣">${ICON("eye-off")}</button><span>不感兴趣</span></div>
            <div class="rail-nav">
              <button data-act="prev-video" title="上一条视频" aria-label="上一条视频">${ICON("chevron-down")}</button>
              <button data-act="next-video" title="下一条视频" aria-label="下一条视频">${ICON("chevron-down")}</button>
            </div>
          </div>
          <div class="feed-info">
            <button class="feed-author" type="button" data-act="author" title="查看 @${escapeHtml(v.author.uniqueId || v.author.name)} 的主页">
              <b>${escapeHtml(v.author.name)}</b>
              ${v.author.uniqueId ? `<span>@${escapeHtml(v.author.uniqueId)}</span>` : ""}
            </button>
            ${v.mix && v.mix.name ? `<div class="feed-tags"><button type="button" class="feed-chip" data-act="search-mix" data-q="${escapeHtml(v.mix.name)}" title="查看合集">${ICON("list")}合集 · ${escapeHtml(v.mix.name)}</button></div>` : ""}
            <div class="feed-desc-row">
              <p class="feed-desc">${escapeHtml(v.desc || "无标题")}</p>
            </div>
            ${(v.aiGenerated || (v.tags && v.tags.length)) ? `<div class="feed-tags">${v.aiGenerated ? `<span class="feed-chip feed-ai" title="${escapeHtml(v.aiLabel || "疑似使用了 AI 生成技术")}">${ICON("sparkle")}${escapeHtml(v.aiLabel || "疑似使用了 AI 生成技术")}</span>` : ""}${(v.tags || []).slice(0, 4).map((t) => `<button type="button" class="feed-chip" data-act="search-tag" data-q="${escapeHtml(t)}" title="查看话题">#${escapeHtml(t)}</button>`).join("")}</div>` : ""}
            <button type="button" class="feed-music" data-act="search-music" data-q="${escapeHtml((v.music && v.music.title) || "原声")}" title="查看同款音乐">
              <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
              ${ICON("music")}
              <span>${escapeHtml(v.music?.title || "原声")}</span>
            </button>
          </div>
          ${controls}
          ${(!v.live && !isImages) ? `<div class="feed-dm-bar">
            <input class="feed-dm-input" data-dm-input type="text" maxlength="50" placeholder="发弹幕…" autocomplete="off" />
            <button class="feed-dm-btn" data-act="dm-send-inline" type="button">发送</button>
          </div>` : ""}
          ${isImages ? "" : `<div class="progress" data-act="seek"><div class="progress-heat" aria-hidden="true"></div><div class="progress-track"><div class="progress-fill"></div></div><div class="progress-tip" aria-hidden="true"></div></div>`}
        </div>
      </section>`;
  }

  /* ---------------- 播放控件 ---------------- */
  function syncVideoUi(slide, video) {
    if (!slide || !video) return;
    const toggle = slide.querySelector('[data-act="toggle"]');
    if (toggle) toggle.innerHTML = ICON(video.paused ? "play" : "pause");
    const muteBtn = slide.querySelector('[data-act="mute"]');
    if (muteBtn) {
      const silenced = video.muted || video.volume === 0;
      muteBtn.innerHTML = ICON(silenced ? "mute" : "volume");
      muteBtn.classList.toggle("is-on", !silenced);
    }
    const range = slide.querySelector("[data-volume]");
    if (range) range.value = String(Math.round(Math.min(1, Math.max(0, video.volume)) * 100));
  }

  function syncTime(slide, video) {
    if (!slide || !video) return;
    const t = slide.querySelector("[data-time]");
    if (t) t.textContent = fmtDuration((video.currentTime || 0) * 1000);
    const d = slide.querySelector("[data-dur]");
    if (d) d.textContent = fmtDuration((isFinite(video.duration) ? video.duration : 0) * 1000);
  }

  /* ---------------- 弹幕 ---------------- */
  const danmakuCache = new Map();
  const DANMAKU_BLOCK_KEY = "dg-" + "danmaku-block";
  function danmakuBlockWords() {
    try {
      const raw = localStorage.getItem(DANMAKU_BLOCK_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 60) : [];
    } catch { return []; }
  }
  function saveDanmakuBlockWords(words) {
    const list = (Array.isArray(words) ? words : []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 60);
    try { localStorage.setItem(DANMAKU_BLOCK_KEY, JSON.stringify(list)); } catch {}
    return list;
  }
  function isDanmakuBlocked(text, words) {
    const t = String(text || "").toLowerCase();
    if (!t) return true;
    return (words || []).some((w) => w && t.indexOf(w.toLowerCase()) >= 0);
  }
  const DANMAKU_SPEED = { slow: 88, normal: 128, fast: 184 };
  function danmakuSpeedPx() {
    return DANMAKU_SPEED[state.settings.danmakuSpeed] || DANMAKU_SPEED.normal;
  }
  function danmakuOpacity() {
    const n = Number(state.settings.danmakuOpacity);
    return Number.isFinite(n) ? Math.min(1, Math.max(0.2, n)) : 0.9;
  }
  const DANMAKU_FONT = { sm: 15, md: 18, lg: 22 };
  function danmakuFontPx() {
    return DANMAKU_FONT[state.settings.danmakuFont] || 18;
  }
  function danmakuAreaFrac() {
    const map = { quarter: 0.25, half: 0.5, full: 1 };
    let f = map[state.settings.danmakuArea] || 0.5;
    if (state.settings.danmakuSmart) f = Math.min(f, 0.45);
    return f;
  }
  function applyDanmakuVars(overlay) {
    if (!overlay || !overlay.style) return;
    overlay.style.setProperty("--dm-opacity", String(danmakuOpacity()));
    overlay.style.setProperty("--dm-font", danmakuFontPx() + "px");
    overlay.style.setProperty("--dm-area-h", Math.round(danmakuAreaFrac() * 100) + "%");
  }
  async function fetchDanmaku(v) {
    if (!v || !v.id || v.live || v.kind === "images") return null;
    const id = String(v.id);
    const cached = danmakuCache.get(id);
    if (cached) return cached;
    const rec = { list: [], loading: true, error: null, at: 0 };
    danmakuCache.set(id, rec);
    while (danmakuCache.size > 60) {
      const oldest = danmakuCache.keys().next().value;
      if (oldest === id) break;
      danmakuCache.delete(oldest);
    }
    try {
      let offset = 0, page = 0, all = [], hasMore = true;
      const blockWords = danmakuBlockWords();
      while (hasMore && page < 2) {
        const payload = await nativeJson(DGX.PATHS.danmakuList(id, offset, 50));
        const arr = Array.isArray(payload.danmaku_list) ? payload.danmaku_list : [];
        for (const d of arr) {
          const text = String(d.text || "").trim();
          if (!text || isDanmakuBlocked(text, blockWords)) continue;
          all.push({ id: String(d.danmaku_id || ""), text, time: Math.max(0, Number(d.offset_time) || 0), uid: String(d.user_id || "") });
        }
        hasMore = !!payload.has_more && arr.length > 0;
        offset += arr.length || 50;
        page++;
      }
      all.sort((a, b) => a.time - b.time);
      // 接口分页会重叠（第 2 页可能包含第 1 页的条目），先按 id 去重；
      // 再把 2 秒内完全相同的文本合并成一条，避免刷屏内容重复出现
      const seen = new Set();
      const out = [];
      for (const d of all) {
        const key = d.id ? "id:" + d.id : "t:" + d.text + "@" + d.time;
        if (seen.has(key)) continue;
        seen.add(key);
        const prev = out.length ? out[out.length - 1] : null;
        if (prev && prev.text === d.text && Math.abs(d.time - prev.time) <= 2000) continue;
        out.push(d);
      }
      rec.list = out;
    } catch (e) {
      rec.error = e;
    } finally {
      rec.loading = false;
      rec.at = Date.now();
    }
    return rec;
  }
  function lowerBoundTime(list, t) {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].time < t) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function stopDanmaku(slide) {
    if (!slide || !slide._dm) return;
    if (slide._dm.raf) cancelAnimationFrame(slide._dm.raf);
    slide._dm.raf = 0;
    slide._dm.list = [];
    const ov = slide.querySelector(".feed-danmaku");
    if (ov) ov.textContent = "";
    const heat = slide.querySelector(".progress-heat");
    if (heat) heat.textContent = "";
    slide._dm = null;
  }
  function setupDanmaku(slide, v) {
    if (!slide) return;
    stopDanmaku(slide);
    const overlay = slide.querySelector(".feed-danmaku");
    if (!overlay) return;
    applyDanmakuVars(overlay);
    if (!state.settings.danmaku || (v && (v.live || v.kind === "images"))) return;
    slide._dm = { list: [], idx: 0, lastTime: -1, laneFree: [], queue: [], pausedAt: 0, raf: 0, overlay, recent: new Map() };
    const video = slide.querySelector("video");
    if (video && !slide._dmBound) {
      slide._dmBound = true;
      // 只在播放时跑动画循环，暂停 / 无弹幕时完全停掉 rAF，避免空转
      video.addEventListener("play", () => {
        const d = slide._dm;
        // 暂停期间弹幕动画也被冻结，恢复播放时把轨道占用时间整体后移，
        // 否则旧弹幕还停在画面上、新弹幕却会被判定为“轨道已空”而叠上去
        if (d && d.pausedAt) {
          const dt = performance.now() - d.pausedAt;
          d.pausedAt = 0;
          if (d.laneFree) d.laneFree = d.laneFree.map((t) => t + dt);
        }
        startDanmakuLoop(slide);
      });
      video.addEventListener("pause", () => {
        const d = slide._dm;
        if (d) d.pausedAt = performance.now();
      });
    }
    fetchDanmaku(v).then((rec) => {
      if (!slide._dm || slide._dm.overlay !== overlay) return;
      slide._dm.list = (rec && rec.list) || [];
      slide._dm.idx = 0;
      renderHeatbar(slide, slide._dm.list);
      startDanmakuLoop(slide);
    });
  }
  function startDanmakuLoop(slide) {
    const dm = slide && slide._dm;
    if (!dm || dm.raf || !dm.list.length || state.view !== "feed") return;
    const video = slide.querySelector("video");
    if (!video || video.paused) {
      if (dm.overlay) dm.overlay.classList.add("is-paused");
      return;
    }
    dm.raf = requestAnimationFrame(() => danmakuTick(slide));
  }
  function danmakuTick(slide) {
    const dm = slide && slide._dm;
    if (!dm) return;
    const video = slide.querySelector("video");
    if (state.view !== "feed" || !video || video.paused || !dm.list.length) {
      dm.raf = 0;
      if (dm.overlay && video && video.paused) dm.overlay.classList.add("is-paused");
      return;
    }
    const overlay = dm.overlay;
    const tMs = (video.currentTime || 0) * 1000;
    if (overlay) overlay.classList.remove("is-paused");
    if (dm.lastTime < 0 || tMs + 300 < dm.lastTime) {
      // 首次播放或向后拖动：定位到当前时间附近，并清空旧弹幕
      dm.idx = lowerBoundTime(dm.list, tMs - 120);
      dm.lastTime = tMs;
      dm.queue = [];
      dm.laneFree = [];
      if (overlay) overlay.textContent = "";
    } else if (tMs > dm.lastTime + 2500) {
      // 缓冲后时间向前大跳：重定位，丢掉已经过期的排队弹幕
      dm.idx = lowerBoundTime(dm.list, tMs - 120);
      dm.queue = [];
    }
    const now = performance.now();
    const recent = dm.recent || (dm.recent = new Map());
    const queue = dm.queue || (dm.queue = []);
    while (dm.idx < dm.list.length && dm.list[dm.idx].time <= tMs + 70) {
      const it = dm.list[dm.idx++];
      if (it.time < tMs - 1500) continue;
      const rid = it.id || it.text + "@" + it.time;
      if (now - (recent.get(rid) || 0) <= 2500) continue; // 同一轮播放里不重复发射
      recent.set(rid, now);
      queue.push(it);
    }
    if (recent.size > 400) for (const [k, v] of recent) { if (now - v > 10000) recent.delete(k); }
    drainDanmakuQueue(dm, tMs, now);
    dm.lastTime = tMs;
    dm.raf = requestAnimationFrame(() => danmakuTick(slide));
  }
  // 同一时刻到点的弹幕可能远多于轨道数，先排队，按空轨道逐条放；
  // 直接全塞进去会让多条弹幕挤在同一条轨道上互相重叠
  function drainDanmakuQueue(dm, tMs, now) {
    const q = dm.queue;
    if (!q || !q.length) return;
    while (q.length) {
      const it = q[0];
      // 排队太久、已经明显落后于当前播放时间，就丢弃，避免弹幕延迟堆积
      if (it.time < tMs - 2000) { q.shift(); continue; }
      if (!emitDanmaku(dm, it, now)) break; // 没有空闲轨道，留到下一帧
      q.shift();
    }
    if (q.length > 400) q.splice(0, q.length - 400);
  }
  function emitDanmaku(dm, item, nowMs) {
    const overlay = dm.overlay;
    if (!overlay || !overlay.isConnected) return false;
    const stage = overlay.closest(".feed-stage");
    const w = (stage && stage.clientWidth) || overlay.clientWidth || 0;
    if (!w) return false;
    const laneH = Math.round(danmakuFontPx() * 1.55) + 6;
    const lanes = Math.max(1, Math.min(10, Math.floor((overlay.clientHeight || 150) / laneH)));
    if (!dm.laneFree || dm.laneFree.length !== lanes) dm.laneFree = new Array(lanes).fill(0);
    let lane = -1;
    for (let i = 0; i < lanes; i++) { if (dm.laneFree[i] <= nowMs) { lane = i; break; } }
    if (lane < 0) return false; // 轨道全满：不硬塞，交给队列等下一帧，避免重叠
    const el = document.createElement("span");
    el.className = "dg-dm-item";
    el.textContent = item.text;
    overlay.appendChild(el);
    const elW = el.offsetWidth || 0;
    const speed = danmakuSpeedPx();
    dm.laneFree[lane] = nowMs + ((elW + 80) / speed) * 1000;
    el.style.left = `${Math.round(w)}px`;
    el.style.top = `${6 + lane * laneH}px`;
    el.style.setProperty("--dm-travel", `${Math.round(w + elW)}px`);
    const dur = Math.max(2600, Math.round(((w + elW) / speed) * 1000));
    el.style.animationDuration = `${dur}ms`;
    el.addEventListener("animationend", () => el.remove(), { once: true });
    el.addEventListener("animationcancel", () => el.remove(), { once: true });
    return true;
  }
  function syncDanmakuControls() {
    slides.forEach((s) => {
      const btn = s.querySelector('[data-act="danmaku"]');
      if (btn) btn.classList.toggle("is-on", !!state.settings.danmaku);
      const ov = s.querySelector(".feed-danmaku");
      if (ov) applyDanmakuVars(ov);
    });
  }

  function togglePlay(video, slide) {
    if (!video) return;
    if (video.paused) {
      video.play().then(() => slide?.querySelector(".feed-stage")?.classList.remove("is-paused")).catch(() => {});
    } else {
      video.pause();
      slide?.querySelector(".feed-stage")?.classList.add("is-paused");
    }
    syncVideoUi(slide, video);
  }

  function switchQuality(slide, index, { silent = false } = {}) {
    const v = slide && slide._video;
    const q = v && v.quality ? v.quality[index] : null;
    const video = slide && slide.querySelector("video");
    if (!q || !video) return;
    slide._qualityIndex = index;
    slide._manualQuality = true;
    const t = video.currentTime || 0;
    const playing = !video.paused;
    video.src = q.url;
    video.load();
    // 立刻续播：仍在用户点击的有效激活期内
    if (playing) { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
    video.addEventListener("loadedmetadata", () => {
      try { if (t > 0) video.currentTime = Math.min(t, Math.max(0, (video.duration || t) - 0.2)); } catch {}
      if (playing) video.play().catch(() => {});
      syncTime(slide, video);
    }, { once: true });
    const btn = slide.querySelector('[data-open="quality"]');
    if (btn) btn.textContent = q.label;
    slide.querySelectorAll("[data-quality]").forEach((b) => b.classList.toggle("is-on", Number(b.dataset.quality) === index));
    if (!silent) toast("清晰度：" + q.label + (q.codec ? " · " + q.codec : ""));
  }

  function applyRate(rate) {
    state.settings.rate = Number(rate) || 1;
    saveSettings();
    slides.forEach((s) => {
      const vid = s.querySelector("video");
      if (vid) vid.playbackRate = state.settings.rate;
      const btn = s.querySelector('[data-open="speed"]');
      if (btn) btn.textContent = fmtRate(state.settings.rate);
      s.querySelectorAll("[data-rate]").forEach((b) => b.classList.toggle("is-on", Math.abs(Number(b.dataset.rate) - state.settings.rate) < 1e-6));
    });
    closeMenus();
    toast("倍速：" + fmtRate(state.settings.rate));
  }

  function applyEndMode(mode, { silent = false } = {}) {
    state.settings.endMode = mode === "next" ? "next" : "loop";
    saveSettings();
    const label = state.settings.endMode === "next" ? "下一条" : "循环";
    slides.forEach((s) => {
      const btn = s.querySelector('[data-open="end"]');
      if (btn) btn.textContent = label;
      s.querySelectorAll("[data-end]").forEach((b) => b.classList.toggle("is-on", b.dataset.end === state.settings.endMode));
    });
    closeMenus();
    if (!silent) toast(state.settings.endMode === "next" ? "播放结束后：下一条" : "播放结束后：循环");
  }

  function closeMenus(scope = root()) {
    if (!scope) return;
    scope.querySelectorAll(".vc-menu.is-open").forEach((m) => m.classList.remove("is-open"));
  }

  function toggleFullscreen(stage) {
    if (!stage) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stage.requestFullscreen().catch(() => toast("当前环境不支持全屏", "error"));
    }
  }

  function togglePictureInPicture(video) {
    if (!video) return;
    if (!document.pictureInPictureEnabled) { toast("当前环境不支持画中画", "error"); return; }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else {
      video.requestPictureInPicture().catch(() => toast("无法进入画中画", "error"));
    }
  }

  function setVolume(slide, value) {
    const volume = Math.min(1, Math.max(0, value));
    state.settings.volume = volume;
    state.settings.muted = volume === 0;
    saveSettings();
    slides.forEach((s) => {
      const vid = s.querySelector("video");
      if (!vid) return;
      vid.volume = volume;
      vid.muted = volume === 0;
      syncVideoUi(s, vid);
    });
  }

  // 接口偶尔会在同一批或跨批返回重复条目，渲染前按 id 去重
  function dedupeVideos(list) {
    const seen = new Set();
    const out = [];
    for (const v of list) {
      if (!v || !v.id || seen.has(v.id)) continue;
      seen.add(v.id);
      out.push(v);
    }
    return out;
  }

  // 进入沉浸流前先剔除：推广 / 直播（按设置）以及根本没有播放地址的条目，
// 避免先看到一屏黑色再被「跳过」。
  function filterFeedItems(list) {
    let removed = 0;
    const out = [];
    for (const v of list) {
      const skipAd = v.promo && state.settings.skipPromo;
      const skipLive = v.live && state.settings.skipLive && !forcedLiveIds.has(v.id);
      const skipAI = v.aiGenerated && state.settings.skipAI;
      const broken = brokenIds.has(v.id);
      // 直播卡片没有 video/play，但有封面，不能按「不可播放」剔除
      const noMedia = v.live
        ? false
        : v.kind === "images"
        ? !(v.images && v.images.length)
        : !(v.play || (v.quality && v.quality.length));
      if (skipAd || skipLive || skipAI || broken || noMedia) { removed++; continue; }
      out.push(v);
    }
    return { list: out, removed };
  }

  function openFeed(list, index = 0, mode, returnView, opts = {}) {
    stopMiniPlayer({ restore: false });
    state.worksOrigin = null; // 新的顶层信息流：清除「作品」临时流的返回点
    const clean = dedupeVideos(list).filter((v) => !state.disliked.has(v.id));
    if (!clean.length) { if (!opts.quiet) toast("没有可播放的内容", "error"); return; }
    const targetId = clean[index] && clean[index].id;
    const filtered = filterFeedItems(clean);
    // 首批全是推广/直播/暂无地址时静默返回，交给调用方继续补拉（如推荐流 fillRecommend），不弹提示
    if (!filtered.list.length) { if (!opts.quiet) toast("这些内容暂时无法播放", "error"); return; }
    const start = targetId ? filtered.list.findIndex((v) => v.id === targetId) : -1;
    index = start >= 0 ? start : Math.min(index, filtered.list.length - 1);
    if (mode) state.feed.mode = mode;
    state.feed.domMode = state.feed.mode;
    state.feedReturn = returnView || "discover";
    currentFeed = filtered.list.slice();
    if (mode === "profile") state.profileFeed = currentFeed;
    const box = $("#feed-scroll");
    stopAllLive();
    slides.forEach(stopDanmaku);
    box.innerHTML = currentFeed.map(feedItemHtml).join("");
    slides = $$(".feed-item", box);
    activeIndex = -1;
    slides.forEach((s, i) => { s._video = currentFeed[i]; s._qualityIndex = 0; s._resumeApplied = false; });
    showView("feed");
    feedScroll = box;
    box.scrollTop = index * box.clientHeight;

    if (feedObserver) feedObserver.disconnect();
    feedObserver = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting && en.intersectionRatio >= 0.55) {
            const idx = Number(en.target.dataset.index);
            activateSlide(idx);
          }
        }
      },
      { root: box, threshold: [0.55, 0.8] }
    );
    slides.forEach((s) => feedObserver.observe(s));
    requestAnimationFrame(() => { activateSlide(index); box.focus(); });
    setTimeout(() => activateSlide(index), 250);
  }

  // 把「某个主播正在直播」转成一张直播卡，直接在当前界面的沉浸流里播放
  function makeLiveEntry(roomRef, info = {}) {
    const name = info.name || "主播";
    const title = info.title || `${name} 的直播间`;
    return {
      id: `live-entry-${roomRef || info.uid || "room"}-${++liveEntrySeq}`,
      kind: "video",
      live: true,
      desc: title,
      createTime: 0,
      cover: info.cover || null,
      images: [],
      play: null,
      quality: [],
      liveRoom: {
        webRid: roomRef,
        roomId: roomRef,
        anchor: name,
        anchorSecUid: info.secUid || "",
        avatar: info.avatar || null,
        title,
        viewers: 0,
      },
      author: {
        name,
        secUid: info.secUid || "",
        uid: String(info.uid || ""),
        uniqueId: info.uniqueId || "",
        avatar: info.avatar || null,
        signature: "",
      },
      stats: { digg: 0, comment: 0, share: 0, collect: 0, play: 0 },
      tags: [],
      music: null,
    };
  }

  function openLiveInside(roomRef, info = {}) {
    const v = makeLiveEntry(roomRef, info);
    forcedLiveIds.add(v.id);
    let list, index, mode, returnView, originId = "";
    if (state.view === "feed" && slides.length) {
      // 正在看视频流：把直播间插到当前视频后面，看完还能滑回原视频
      // activeIndex 可能还没从 -1 落定，用滚动位置兜底，避免误走“只有直播”的分支
      const curIndex = activeIndex >= 0
        ? activeIndex
        : Math.max(0, Math.min(slides.length - 1, Math.round((feedScroll ? feedScroll.scrollTop : 0) / Math.max(1, feedScroll ? feedScroll.clientHeight : 1))));
      originId = (slides[curIndex] && slides[curIndex]._video && slides[curIndex]._video.id) || "";
      list = currentFeed.slice(0, curIndex + 1).concat([v], currentFeed.slice(curIndex + 1));
      index = curIndex + 1;
      mode = state.feed.mode;
      returnView = state.feedReturn;
    } else {
      list = [v];
      index = 0;
      mode = "live";
      returnView = state.view === "profile" ? "profile" : state.view === "following" ? "following" : "discover";
    }
    openFeed(list, index, mode, returnView);
    const at = currentFeed.findIndex((x) => x.id === v.id);
    const slide = slides[at >= 0 ? at : index];
    if (!slide) { toast("直播间暂时无法进入", "error"); return; }
    // 记下来直播间之前看的是哪条，退出时直接回到它，而不是离开推荐/关注流
    if (originId) slide._liveOriginId = originId;
    enterLiveSlide(slide);
    toast("正在连接直播间…");
  }

  function toggleBare(force) {
    const r = root();
    if (!r) return;
    const on = force === undefined ? !r.classList.contains("is-bare") : !!force;
    r.classList.toggle("is-bare", on);
    if (on) toast("已隐藏界面 · 按 H 或 Esc 恢复");
  }

  function preferredQualityIndex(v) {
    const list = (v && v.quality) || [];
    if (!list.length) return 0;
    if (state.settings.autoBestQuality) return 0;
    const idx = list.findIndex((q) => q.height && q.height <= 720);
    return idx >= 0 ? idx : list.length - 1;
  }

  function ensureVideoSrc(slide) {
    const video = slide.querySelector("video");
    if (!video) return null;
    const v = slide._video || {};
    if (!video.getAttribute("src") && (v.play || (v.quality && v.quality.length))) {
      if (!slide._manualQuality) slide._qualityIndex = preferredQualityIndex(v);
      const q = v.quality && v.quality[slide._qualityIndex || 0];
      // 同源直连官方播放地址；清晰度由设置/手动选择决定
      video.src = (q && q.url) || v.play;
      video.load();
      syncTime(slide, video);
      if (!slide._fallbackBound) {
        slide._fallbackBound = true;
        video.addEventListener("error", () => {
          const next = (slide._qualityIndex || 0) + 1;
          if (v.quality && next < v.quality.length) switchQuality(slide, next, { silent: true });
          else {
            refreshVideoSource(slide).then((ok) => {
              if (!ok) autoSkipBrokenSlide(slide, Number(slide.dataset.index), "error");
            });
          }
        });
      }
    }
    return video;
  }

  // 推荐流 / 长时间停留后播放地址可能过期，重新拉一次详情换新的地址再播
  function refreshVideoSource(slide) {
    const v = slide && slide._video;
    if (!v || !v.id || v.live || v.kind === "images") return Promise.resolve(false);
    const now = Date.now();
    if (slide._srcRefreshAt && now - slide._srcRefreshAt < 8000) return Promise.resolve(false);
    slide._srcRefreshAt = now;
    return api(`/api/detail?id=${encodeURIComponent(v.id)}`).then((d) => {
      const fv = d && d.video;
      if (!fv || (!fv.play && !(fv.quality && fv.quality.length))) return false;
      v.play = fv.play || v.play;
      if (fv.quality && fv.quality.length) v.quality = fv.quality;
      if (fv.width) v.width = fv.width;
      if (fv.height) v.height = fv.height;
      const video = slide.querySelector("video");
      if (!video) return false;
      slide._qualityIndex = 0;
      slide._manualQuality = false;
      const q = v.quality && v.quality[0];
      video.src = (q && q.url) || v.play;
      video.load();
      try { video.play().catch(() => {}); } catch {}
      applySmartFraming(slide, v, video);
      return true;
    }).catch(() => false);
  }

  // 横屏智能构图：横屏视频在竖屏舞台里右侧留出操作列通道，画面不再被头像/按钮压住
  function applySmartFraming(slide, v, videoEl) {
    const stage = slide && slide.querySelector(".feed-stage");
    if (!stage) return;
    let w = Number(v && v.width) || 0;
    let h = Number(v && v.height) || 0;
    if ((!w || !h) && videoEl && videoEl.videoWidth) { w = videoEl.videoWidth; h = videoEl.videoHeight; }
    const fit = state.settings.videoFit || "smart";
    // 完整(contain) / 铺满(cover) / 自动(smart)
    let cover = fit === "cover";
    if (fit === "smart" && w > 0 && h > 0) {
      const sw = stage.clientWidth, sh = stage.clientHeight;
      if (sw > 0 && sh > 0) {
        const va = w / h, sa = sw / sh;
        const fillRatio = va > sa ? sa / va : va / sa; // 1=正好同比例，越小黑边/比例差越大
        // 自动：只在「轻微裁切就能补齐」时铺满（裁掉不超过 ~13%）。
        // 比例差得多（如方形视频放进竖屏）时，一边其实已经占满窗口，再放大只会多裁掉内容，
        // 这时保持完整、绝不继续放大。
        cover = fillRatio >= 0.87;
      }
    }
    stage.classList.toggle("is-cover", cover);
  }

  // 自动跳过无法播放的视频：命中错误 / 长时间无画面时滚到下一条，避免卡死当前一条
  function watchPlaybackHealth(slide, index) {
    if (!slide) return;
    clearInterval(slide._healthTimer);
    clearTimeout(slide._healthDeadline);
    const v = slide._video || {};
    if (v.live || v.kind === "images") return;
    let lastAdvance = Date.now();
    let lastTime = 0;
    const bail = (reason) => {
      clearInterval(slide._healthTimer); slide._healthTimer = 0;
      clearTimeout(slide._healthDeadline); slide._healthDeadline = 0;
      autoSkipBrokenSlide(slide, index, reason);
    };
    // 12 秒内没有出现任何可播放帧 / 进度，判定这条坏了
    slide._healthDeadline = setTimeout(() => {
      if (activeIndex !== index) return;
      const vid = slide.querySelector("video");
      const progressed = vid && !vid.paused && (vid.currentTime > 0.3 || vid.readyState >= 2);
      if (!progressed) bail("timeout");
    }, 12000);
    slide._healthTimer = setInterval(() => {
      if (activeIndex !== index) { clearInterval(slide._healthTimer); slide._healthTimer = 0; return; }
      const vid = slide.querySelector("video");
      if (!vid) return;
      if (vid.error) { bail("error"); return; }
      if (!vid.paused && vid.currentTime !== lastTime) { lastTime = vid.currentTime; lastAdvance = Date.now(); }
      // 正在播却画面长时间不前进（readyState 卡住）也算坏
      if (!vid.paused && vid.readyState < 2 && Date.now() - lastAdvance > 12000) bail("stuck");
    }, 1500);
  }
  function autoSkipBrokenSlide(slide, index, reason) {
    if (slide._autoSkipped) return;
    slide._autoSkipped = true;
    if (activeIndex !== index || state.view !== "feed") return;
    const v = slide._video || {};
    // 静默处理：把它标记为坏片并从流里直接移除，不弹任何提示，避免打断观看
    const purge = () => {
      if (v.id) brokenIds.add(v.id);
      if (state.view !== "feed") return;
      if (slides[index] === slide) removeFeedItem(v.id);
      else if (v.id) removeFeedItem(v.id);
    };
    if (reason === "error") {
      // 先尝试刷新一次播放地址（可能只是地址过期），成功就不动
      refreshVideoSource(slide).then((ok) => { if (ok) { slide._autoSkipped = false; return; } purge(); }).catch(purge);
      return;
    }
    purge();
  }

  function activateSlide(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const slide = slides[index];
    if (!slide) return;
    const v = slide._video;
    if (state.feed.mode === "recommend") {
      state.recommend.index = index;
      state.recommend.currentId = (v && v.id) || "";
    } else if (state.feed.mode === "following") {
      state.following.index = index;
      state.following.currentId = (v && v.id) || "";
    }
    slides.forEach((s, i) => {
      if (i === index) return;
      const vid = s.querySelector("video");
      if (vid && !vid.paused) vid.pause();
      clearEndNext(s);
      clearInterval(s._healthTimer); s._healthTimer = 0;
      clearTimeout(s._healthDeadline); s._healthDeadline = 0;
      stopLiveSlide(s);
      stopDanmaku(s);
      s.querySelector(".feed-stage")?.classList.remove("is-entered");
      s.querySelector(".feed-stage")?.classList.add("is-paused");
    });
    // 直播卡片：默认只是预览卡，不占用任何播放 / 网络资源
    if (v && v.live) {
      clearTimeout(slide._liveTimer);
      slide._liveTimer = 0;
      releaseFarVideos(index);
      maybeSkip(v, index);
      prefetchFeedAhead(index);
      return;
    }
    const video = ensureVideoSrc(slide);
    applySmartFraming(slide, v, video);
    // 地址已失效（NETWORK_NO_SOURCE / error）时主动刷新一次播放地址
    if (video && !v.live && (video.error || (video.networkState === 3 && video.readyState === 0))) refreshVideoSource(slide);
    setupDanmaku(slide, v);
    if (video) {
      video.muted = state.settings.muted;
      video.volume = Math.min(1, Math.max(0, Number(state.settings.volume ?? 0.7)));
      video.playbackRate = Number(state.settings.rate) || 1;
      const stage = slide.querySelector(".feed-stage");
      if (state.settings.autoplay) {
        video.play()
          .then(() => { stage?.classList.remove("is-paused"); syncVideoUi(slide, video); })
          .catch(() => { stage?.classList.add("is-paused"); syncVideoUi(slide, video); });
      } else {
        stage?.classList.add("is-paused");
      }
      syncVideoUi(slide, video);
      syncTime(slide, video);
      // 只按需预加载；远离当前视频的 src 会被释放
      if (state.settings.preloadNext !== false) {
        const next = slides[index + 1];
        if (next) { const nv = ensureVideoSrc(next); if (nv) nv.preload = "metadata"; }
      }
    }
    updateProgress(slide, video);
    releaseFarVideos(index);
    maybeSkip(v, index);
    prefetchFeedAhead(index);
    markFeedAuthorLive(slide);
    // 在当前这条停留超过 1.2 秒就算看过（快划过去的不算）
    clearTimeout(watchedTimer);
    if (v && v.id && !v.live) {
      watchedTimer = setTimeout(() => {
        if (state.view === "feed" && activeIndex === index) markWatched(v);
      }, 1200);
    }
    // 真正播放了 3 秒以上，按官方方式上报播放（同步抖音历史 / 推荐）
    clearTimeout(playReportTimer);
    if (v && v.id && !v.live) {
      playReportTimer = setTimeout(() => {
        if (state.view !== "feed" || activeIndex !== index) return;
        const vid = slide.querySelector("video");
        if (vid && !vid.paused && vid.currentTime >= 2) {
          const prev = index > 0 ? slides[index - 1]?._video?.id : "";
          reportPlay(v);
          reportHistory(v, prev);
        }
      }, 3000);
    }
    // 评论关闭时空闲预取当前视频首屏；开着时由 openComments 负责，避免重复请求
    const sp = $("#side-panel");
    const sideOpen = !!sp && sp.classList.contains("is-open");
    const sideTab = sideOpen ? sp.dataset.active : "";
    const commentsOpen = sideOpen && sideTab === "comments";
    if (!commentsOpen) prefetchComments(v);
    // 统一侧栏开着时切换视频：当前标签页内容跟着换成当前视频的
    if (sideOpen && sideTab === "desc" && state.desc.video?.id !== v.id) {
      openDescription(v);
    }
    if (sideOpen && sideTab === "ai" && state.ai.video?.id !== v.id && v && v.id && !v.live && v.kind !== "images") {
      openAISummary(v);
    }
    if (sideOpen && sideTab === "works" && v && v.id && state.works.secUid !== (v.author && v.author.secUid)) {
      openWorks(v);
    }
    // 评论区开着时切换视频：评论跟着换成当前视频的
    if (state.settings.commentsFollow && v && v.id && !v.live && commentsOpen && state.comments.video?.id !== v.id) {
      openComments(v);
    }
    syncFeedBack();
    watchPlaybackHealth(slide, index);
  }

  // 释放距离当前位置较远的视频，避免多枚 video 同时占用解码器和网络
  function releaseFarVideos(index) {
    slides.forEach((s, i) => {
      clearTimeout(s._releaseTimer);
      if (Math.abs(i - index) <= 1) return;
      s._releaseTimer = setTimeout(() => {
        if (Math.abs(Number(s.dataset.index) - activeIndex) <= 1) return;
        if (s._video && s._video.live) return; // 直播间由 startLiveSlide / stopLiveSlide 管理
        const vid = s.querySelector("video");
        if (!vid || !vid.getAttribute("src")) return;
        try { vid.pause(); vid.removeAttribute("src"); vid.load(); } catch {}
        s.querySelector(".feed-stage")?.classList.add("is-paused");
      }, 2500);
    });
  }

  // 距离末尾还剩若干条时静默预取下一批，形成连续预加载（滑动窗口），避免滑到最后一条才请求
  function prefetchFeedAhead(index) {
    if (!slides.length || index < slides.length - 6) return;
    if (state.feed.mode === "recommend") {
      const s = state.recommend;
      // 接口刚失败过就先等 30 秒，避免连续重试持续触发风控
      if (Date.now() - s.failAt < 30000) return;
      if (!s.loading && s.hasMore) loadMoreRecommend({ silent: true });
    } else if (state.feed.mode === "following") {
      const s = state.following;
      if (!s.loading && s.hasMore) loadMoreFollowing({ silent: true });
    } else if (state.feed.mode === "discover") {
      // 从精选点进的流也能持续追加：剩余不多时静默拉取下一组精选并接在流尾部
      if (!state.feed.loading && state.feed.hasMore) loadMoreDiscoverFeed({ silent: true });
    }
  }

  function maybeSkip(v, index) {
    if (!v) return;
    if (skippedIds.has(v.id)) return;
    if ((v.promo && state.settings.skipPromo) || (v.live && state.settings.skipLive && !forcedLiveIds.has(v.id))) {
      skippedIds.add(v.id);
      toast(v.live ? "已跳过直播内容" : "已跳过推广视频");
      setTimeout(() => goRelative(1), 800);
    }
  }

  function goRelative(delta) {
    let cur = activeIndex;
    if (cur < 0 && feedScroll) {
      cur = Math.round(feedScroll.scrollTop / Math.max(1, feedScroll.clientHeight));
    }
    cur = Math.max(0, Math.min(slides.length - 1, cur));
    const next = Math.min(slides.length - 1, Math.max(0, cur + delta));
    if (next === cur) {
      if (delta > 0) {
        const before = slides.length;
        let pending = null;
        if (state.feed.mode === "recommend") pending = loadMoreRecommend();
        else if (state.feed.mode === "following") pending = loadMoreFollowing();
        else if (state.feed.mode === "discover") pending = loadMoreDiscoverFeed({ silent: true });
        else { toast("已经是最后一条了"); return; }
        // 已经滑到末尾但下一批还没回来：等它加载完成后自动继续翻页
        if (pending && pending.then) {
          pending.then(() => { if (slides.length > before) goRelative(delta); }).catch(() => {});
        }
      }
      return;
    }
    slides[next].scrollIntoView({ behavior: reduceMotion() || state.settings.liteMode ? "auto" : "smooth", block: "start" });
  }

  async function fillRecommend() {
    if (state.feed.mode !== "recommend") return;
    if (state.recommend.loading) return;
    if (state.recommend.list.length >= 12 || !state.recommend.hasMore) return;
    state.recommend.loading = true;
    const gen = state.recommend.gen;
    try {
      let first = true;
      for (const page of [state.recommend.page + 1, state.recommend.page + 2]) {
        if (state.recommend.list.length >= 12) break;
        if (!first) await sleep(400); // 两页补量之间稍作间隔，避免连发触发风控
        first = false;
        const d = await api(`/api/feed?mode=recommend&page=${page}`);
        if (gen !== state.recommend.gen) return;
        setRecommendPage(page);
        state.recommend.failAt = 0;
        state.recommend.hasMore = d.hasMore === true || (d.list && d.list.length > 0);
        const seen = new Set(state.recommend.list.map((v) => v.id));
        const fresh = dedupeVideos(d.list).filter((v) => !seen.has(v.id) && !hasWatched(v.id));
        if (fresh.length) {
          state.recommend.list = state.recommend.list.concat(fresh);
          appendFeedItems(fresh);
        }
        if (!d.hasMore) break;
      }
    } catch {
      if (gen === state.recommend.gen) state.recommend.failAt = Date.now();
    } finally {
      if (gen === state.recommend.gen) state.recommend.loading = false;
    }
  }

  async function loadMoreRecommend({ silent = false } = {}) {
    if (state.recommend.loading) return;
    state.recommend.loading = true;
    const gen = state.recommend.gen;
    try {
      const page = state.recommend.page + 1;
      const d = await api(`/api/feed?mode=recommend&page=${page}`);
      if (gen !== state.recommend.gen) return;
      // 即使这一批全是重复内容也推进种子，下一次请求才是新的批次
      setRecommendPage(page);
      state.recommend.failAt = 0;
      state.recommend.hasMore = d.hasMore === true || (d.list && d.list.length > 0);
      const seen = new Set(state.recommend.list.map((v) => v.id));
      const fresh = dedupeVideos(d.list || []).filter((v) => !seen.has(v.id) && !hasWatched(v.id));
      if (fresh.length) {
        state.recommend.list = state.recommend.list.concat(fresh);
        appendFeedItems(fresh);
        if (!silent) toast("已加载更多推荐");
      } else if (!silent) {
        toast("暂时没有更多了");
      }
    } catch (e) {
      if (gen === state.recommend.gen) state.recommend.failAt = Date.now();
      if (!silent) toast(e.code === "BAD_JSON" || e.code === "EMPTY" ? "推荐接口返回异常，请稍后重试" : e.message, "error");
    } finally {
      if (gen === state.recommend.gen) state.recommend.loading = false;
    }
  }

  // 精选来源的沉浸流：滚到接近尾部时静默拉下一页精选并接在流尾，形成连续预加载
  async function loadMoreDiscoverFeed({ silent = true } = {}) {
    if (state.feed.mode !== "discover") return;
    if (state.feed.loading || !state.feed.hasMore) return;
    const before = state.feed.list.length;
    await loadFeed({});
    const added = state.feed.list.slice(before);
    if (added && added.length) {
      appendFeedItems(added);
      if (!silent) toast("已加载更多");
    }
  }

  function resumeFeed() {
    if (!slides.length) return;
    const fallback = state.feed.mode === "recommend" ? state.recommend.index
      : state.feed.mode === "following" ? state.following.index : 0;
    const index = Math.max(0, Math.min(activeIndex >= 0 ? activeIndex : fallback, slides.length - 1));
    activeIndex = -1;
    if (feedScroll) feedScroll.scrollTop = index * feedScroll.clientHeight;
    activateSlide(index);
  }

  /* ---------------- 玻璃迷你播放器 ---------------- */
  let miniPlayer = { active: false, slide: null, video: null, parent: null, marker: null, raf: 0 };

  function startMiniPlayer(slide) {
    if (!slide || miniPlayer.active) return;
    const v = slide._video;
    if (!v || v.live || v.kind === "images") return;
    const video = slide.querySelector("video");
    if (!video) return;
    const parent = video.parentElement;
    if (!parent) return;
    const marker = document.createComment("dg-mini");
    parent.insertBefore(marker, video);
    const stage = $("#mini-stage");
    if (!stage) { marker.remove(); return; }
    stage.appendChild(video);
    miniPlayer = { active: true, slide, video, parent, marker, raf: 0 };
    const title = $("#mini-title");
    const author = $("#mini-author");
    if (title) title.textContent = v.desc || "正在播放";
    if (author) author.textContent = v.author?.name ? "@" + v.author.name : "";
    $("#mini-player")?.classList.remove("is-hidden");
    try {
      video.muted = !!state.settings.muted;
      video.play().catch(() => {});
    } catch {}
    if (!miniPlayer.raf) miniTick();
  }

  function miniTick() {
    if (!miniPlayer.active) return;
    const { video } = miniPlayer;
    const fill = $("#mini-progress-fill");
    if (fill && video && video.duration) {
      fill.style.width = Math.min(100, (video.currentTime / video.duration) * 100) + "%";
    }
    miniPlayer.raf = requestAnimationFrame(miniTick);
  }

  function stopMiniPlayer({ restore = false } = {}) {
    if (!miniPlayer.active) return;
    cancelAnimationFrame(miniPlayer.raf);
    const { video, parent, marker } = miniPlayer;
    try { video.pause(); } catch {}
    if (restore && parent && marker && marker.parentNode) parent.insertBefore(video, marker);
    else if (video) { try { video.remove(); } catch {} }
    if (marker && marker.parentNode) marker.remove();
    $("#mini-player")?.classList.add("is-hidden");
    const stage = $("#mini-stage");
    if (stage) stage.textContent = "";
    miniPlayer = { active: false, slide: null, video: null, parent: null, marker: null, raf: 0 };
  }

  function expandMiniPlayer() {
    const slide = miniPlayer.slide;
    const idx = slide ? slides.indexOf(slide) : -1;
    stopMiniPlayer({ restore: true });
    showView("feed");
    const navMode = state.feed.mode === "recommend" ? "recommend" : state.feed.mode === "following" ? "following" : "discover";
    markNav(navMode);
    if (idx >= 0) { activeIndex = -1; activateSlide(idx); }
  }

  /* ---------------- 作者快捷关注 ---------------- */
  async function railToggleFollow(v, btn) {
    if (!v || !v.author || !v.author.uid) return;
    if (!state.loggedIn) { toast("登录后才能关注", "error"); return; }
    const following = Number(v.author.followStatus || 0) > 0;
    btn.disabled = true;
    try {
      const d = await nativePost(DGX.PATHS.followUser(), { user_id: v.author.uid, type: following ? 0 : 1 });
      const fs = d && d.follow_status != null ? Number(d.follow_status) : (following ? 0 : 1);
      v.author.followStatus = fs;
      const now = fs === 1 || fs === 2;
      const avatar = btn.closest(".rail-avatar");
      if (avatar) avatar.classList.toggle("is-following", now);
      toast(now ? "已关注" : "已取消关注");
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能关注" : e.message || "操作失败，请稍后重试", "error");
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------- 沉浸自动隐藏 ---------------- */
  let chromeIdleTimer = 0;
  function wakeChrome() {
    const r = root();
    if (!r) return;
    r.classList.remove("is-auto-hide");
    clearTimeout(chromeIdleTimer);
    if (state.view !== "feed" || r.classList.contains("is-bare")) return;
    chromeIdleTimer = setTimeout(() => {
      const r2 = root();
      if (!r2 || state.view !== "feed" || r2.classList.contains("is-bare")) return;
      const s = slides[activeIndex];
      const vd = s && s.querySelector("video");
      if (!vd || vd.paused) return;
      r2.classList.add("is-auto-hide");
    }, 2600);
  }

  /* ---------------- 卡片悬停预览 ---------------- */
  function bindCardPreview(box) {
    if (!box || box._previewBound) return;
    box._previewBound = true;
    box.addEventListener("pointerover", (e) => {
      const card = e.target.closest(".card");
      if (!card || !box.contains(card)) return;
      if (e.relatedTarget && card.contains(e.relatedTarget)) return;
      const vid = card.querySelector("video.card-hover-video");
      if (!vid) return;
      card.classList.add("is-previewing");
      const src = vid.dataset.hoverSrc;
      if (src && vid.getAttribute("src") !== src) { try { vid.src = src; } catch {} }
      vid.play().catch(() => {});
    });
    box.addEventListener("pointerout", (e) => {
      const card = e.target.closest(".card");
      if (!card) return;
      if (e.relatedTarget && card.contains(e.relatedTarget)) return;
      card.classList.remove("is-previewing");
      const vid = card.querySelector("video.card-hover-video");
      if (vid) {
        try { vid.pause(); vid.removeAttribute("src"); vid.load(); } catch {}
      }
    });
  }

  /* ---------------- 弹幕热力条 ---------------- */
  function renderHeatbar(slide, list) {
    const heat = slide && slide.querySelector(".progress-heat");
    if (!heat) return;
    heat.textContent = "";
    if (!list || !list.length) return;
    const video = slide.querySelector("video");
    const durMs = Math.max(1000, (video && isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : 0) || (list[list.length - 1].time + 1000));
    const bins = 48;
    const arr = new Array(bins).fill(0);
    for (const d of list) {
      const i = Math.min(bins - 1, Math.max(0, Math.floor((d.time / durMs) * bins)));
      arr[i]++;
    }
    const max = Math.max(1, ...arr);
    heat.innerHTML = arr.map((n, i) => n
      ? `<i style="left:${(i / bins * 100).toFixed(2)}%;opacity:${(0.25 + 0.75 * (n / max)).toFixed(2)}"></i>`
      : "").join("");
  }

  function burstHeart(x, y) {
    const r = root();
    if (!r) return;
    const el = document.createElement("span");
    el.className = "dg-heart-burst";
    el.innerHTML = ICON("heart");
    el.style.left = x + "px";
    el.style.top = y + "px";
    r.appendChild(el);
    setTimeout(() => el.remove(), 820);
  }

  function appendFeedItems(list) {
    const seen = new Set(currentFeed.map((v) => v.id));
    const filtered = filterFeedItems(dedupeVideos(list).filter((v) => !seen.has(v.id) && !state.disliked.has(v.id)));
    if (!filtered.list.length) return;
    const clean = filtered.list;
    currentFeed = currentFeed.concat(clean);
    const box = $("#feed-scroll");
    const start = slides.length;
    box.insertAdjacentHTML("beforeend", clean.map((v, i) => feedItemHtml(v, start + i)).join(""));
    slides = $$(".feed-item", box);
    slides.forEach((s, i) => {
      if (!s._video) { s._video = currentFeed[i]; s._qualityIndex = 0; s._resumeApplied = false; }
      if (feedObserver) feedObserver.observe(s);
    });
  }

  /* ---------------- 不感兴趣 ---------------- */
  let dislikeUndoTimer = null;
  let lastDislike = null; // { id, video, index }：撤销时把视频放回原位

  function hideDislikeUndo() {
    clearTimeout(dislikeUndoTimer);
    dislikeUndoTimer = null;
    const el = $("#dislike-undo");
    if (el) { el.classList.add("is-hidden"); el.dataset.id = ""; }
  }

  function showDislikeUndo(id) {
    const el = $("#dislike-undo");
    if (!el) return;
    el.dataset.id = id || "";
    el.classList.remove("is-hidden");
    clearTimeout(dislikeUndoTimer);
    dislikeUndoTimer = setTimeout(hideDislikeUndo, 8000);
  }

  function removeFeedItem(id) {
    const idx = slides.findIndex((s) => s.dataset.id === id);
    if (idx < 0) return;
    slides[idx].remove();
    slides.splice(idx, 1);
    currentFeed = currentFeed.filter((v) => v.id !== id);
    if (state.feed.mode === "profile") state.profileFeed = currentFeed;
    slides.forEach((s, i) => { s.dataset.index = String(i); s._video = currentFeed[i]; });
    if (!slides.length) {
      if (state.feed.mode === "recommend") { loadMoreRecommend().then(() => { if (!slides.length) showView(state.feedReturn || "discover"); }); return; }
      if (state.feed.mode === "following") { loadMoreFollowing().then(() => { if (!slides.length) showView(state.feedReturn || "discover"); }); return; }
      showView(state.feedReturn || "discover");
      return;
    }
    const next = Math.min(idx, slides.length - 1);
    if (state.feed.mode === "recommend") {
      state.recommend.index = next;
      state.recommend.currentId = (currentFeed[next] && currentFeed[next].id) || "";
    } else if (state.feed.mode === "following") {
      state.following.index = next;
      state.following.currentId = (currentFeed[next] && currentFeed[next].id) || "";
    }
    activeIndex = -1;
    if (feedScroll) feedScroll.scrollTop = next * feedScroll.clientHeight;
    activateSlide(next);
  }

  async function dislikeCurrent(v) {
    if (!v) return;
    if (state.disliked.has(v.id)) return;
    if (!state.loggedIn) { toast("登录后才能标记不感兴趣", "error"); return; }
    try {
      await nativePost(DGX.PATHS.dislike(v.id), { aweme_id: v.id });
      state.disliked.add(v.id);
      const at = slides.findIndex((s) => s.dataset.id === v.id);
      lastDislike = { id: v.id, video: v, index: at >= 0 ? at : slides.length };
      toast("操作成功，将减少此类视频出现");
      removeFeedItem(v.id);
      showDislikeUndo(v.id);
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能标记不感兴趣" : e.message || "操作失败，请稍后重试", "error");
    }
  }

  async function revokeDislike(id) {
    if (!id) return;
    try {
      await nativePost(DGX.PATHS.undoDislike(id), { aweme_id: id });
      state.disliked.delete(id);
      hideDislikeUndo();
      const restore = lastDislike && lastDislike.id === id ? lastDislike : null;
      lastDislike = null;
      // 撤销时把刚移除的视频放回原位，而不是只解除服务端标记
      if (restore && state.view === "feed"
        && (state.feed.mode === "recommend" || state.feed.mode === "following")
        && !slides.some((s) => s.dataset.id === id)) {
        const list = currentFeed.slice();
        const idx = Math.max(0, Math.min(restore.index, list.length));
        list.splice(idx, 0, restore.video);
        openFeed(list, idx, state.feed.mode, state.feedReturn);
      }
      toast("已撤销");
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能撤销" : e.message || "撤销失败，请稍后重试", "error");
    }
  }

  async function toggleLike(v, btn, slide) {
    if (!v) return;
    if (!state.loggedIn) { toast("登录后才能点赞", "error"); return; }
    const on = !(state.liked.has(v.id) || v.liked === true);
    v.stats.digg = Math.max(0, Number(v.stats.digg || 0) + (on ? 1 : -1));
    v.liked = on;
    if (on) state.liked.add(v.id); else state.liked.delete(v.id);
    syncLikeUi(v, btn, slide);
    try {
      const d = await nativePost(DGX.PATHS.digg(), { aweme_id: v.id, type: on ? 1 : 0, item_type: Number(v.awemeType) || 0 });
      // 服务端返回的 is_digg 与预期不一致时，以服务端为准
      if (d && d.is_digg !== undefined && (d.is_digg === 1 || d.is_digg === true) !== on) {
        v.liked = !on;
        if (v.liked) state.liked.add(v.id); else state.liked.delete(v.id);
        v.stats.digg = Math.max(0, Number(v.stats.digg || 0) + (v.liked ? 1 : -1));
        syncLikeUi(v, btn, slide);
      }
    } catch (e) {
      // 失败回滚，避免界面显示一个没写进抖音的赞
      v.stats.digg = Math.max(0, Number(v.stats.digg || 0) + (on ? -1 : 1));
      v.liked = !on;
      if (v.liked) state.liked.add(v.id); else state.liked.delete(v.id);
      syncLikeUi(v, btn, slide);
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能点赞" : e.message || "点赞失败，请稍后重试", "error");
    }
  }

  function syncLikeUi(v, btn, slide) {
    const on = !!(v.liked || state.liked.has(v.id));
    if (btn) btn.classList.toggle("is-on", on);
    const count = slide && slide.querySelector('[data-count="like"]');
    if (count) count.textContent = fmtCount(Number(v.stats.digg || 0));
  }

  function updateProgress(slide, video) {    const fill = slide.querySelector(".progress-fill");
    if (!fill) return;
    const pct = video && video.duration ? (video.currentTime / video.duration) * 100 : 0;
    fill.style.width = pct + "%";
  }

  // 播完推荐：结束浮层 + 倒计时连播（仅当设置里选择「播完下一条」）
  function clearEndNext(slide) {
    if (!slide) return;
    if (slide._endTimer) { clearInterval(slide._endTimer); slide._endTimer = 0; }
    const card = slide.querySelector(".feed-endcard");
    if (card) card.remove();
  }
  function showEndNext(slide) {
    if (!slide) return;
    clearEndNext(slide);
    const stage = slide.querySelector(".feed-stage");
    if (!stage) return;
    const nextSlide = slides[activeIndex + 1];
    const nv = nextSlide && nextSlide._video;
    const card = document.createElement("div");
    card.className = "feed-endcard";
    card.innerHTML = `<div class="endcard-inner">
      <div class="endcard-label">即将播放下一条</div>
      <div class="endcard-title">${escapeHtml((nv && nv.desc) || "继续下滑，发现更多精彩")}</div>
      <div class="endcard-count">3 秒</div>
      <div class="endcard-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-end-next="cancel">取消</button>
        <button type="button" class="btn btn-primary btn-sm" data-end-next="go">立即播放</button>
      </div>
    </div>`;
    stage.appendChild(card);
    let n = 3;
    const go = () => { clearEndNext(slide); goRelative(1); };
    const cnt = card.querySelector(".endcard-count");
    slide._endTimer = setInterval(() => {
      n -= 1;
      if (cnt) cnt.textContent = n + " 秒";
      if (n <= 0) go();
    }, 1000);
    card.addEventListener("click", (e) => {
      const b = e.target.closest("[data-end-next]");
      if (!b) return;
      if (b.dataset.endNext === "cancel") { clearEndNext(slide); }
      else go();
    });
  }

  function pauseAllVideos() {
    stopAllLive();
    $$("video").forEach((v) => {
      if (v.closest("#mini-player")) return;
      try { v.pause(); } catch {}
    });
  }

  /* ---------------- 评论 ---------------- */
  // 首屏评论预取缓存：打开评论或切换视频时直接命中，避免每次都等网络
  const commentsCache = new Map();
  const COMMENTS_CACHE_MS = 60000;

  function commentsCacheGet(videoId, cursor) {
    const key = videoId + ":" + (cursor || 0);
    const hit = commentsCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > COMMENTS_CACHE_MS) { commentsCache.delete(key); return null; }
    commentsCache.delete(key);
    commentsCache.set(key, hit); // LRU：命中后移到队尾
    return hit.data;
  }

  function commentsCachePut(videoId, cursor, data) {
    const key = videoId + ":" + (cursor || 0);
    commentsCache.delete(key);
    commentsCache.set(key, { at: Date.now(), data });
    while (commentsCache.size > 30) commentsCache.delete(commentsCache.keys().next().value);
  }

  async function fetchComments(videoId, cursor) {
    const cached = commentsCacheGet(videoId, cursor);
    if (cached) return cached;
    const d = await api(`/api/comments?id=${encodeURIComponent(videoId)}&cursor=${cursor || 0}`);
    commentsCachePut(videoId, cursor, d);
    return d;
  }

  // 空闲时预取首屏评论；不阻塞视频起播，失败静默
  function prefetchComments(video) {
    if (state.settings.commentsPrefetch === false || !video || !video.id || video.live) return;
    if (commentsCacheGet(video.id, 0)) return;
    const run = () => {
      if (state.settings.commentsPrefetch === false || commentsCacheGet(video.id, 0)) return;
      fetchComments(video.id, 0).catch(() => {});
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 600);
  }

  // 评论区开着时顺手预取下一条，滚轮切换就能秒开
  function prefetchNextComments() {
    const next = slides[activeIndex + 1];
    const nv = next && next._video;
    if (!nv || !nv.id) return;
    setTimeout(() => {
      const sp = $("#side-panel");
      if (sp && sp.classList.contains("is-open") && sp.dataset.active === "comments" && state.comments.video?.id !== nv.id) prefetchComments(nv);
    }, 600);
  }

  /* ---------------- 统一侧栏：AI / 评论 / 简介 / 作品 ---------------- */
  function sidePanelEl() { return $("#side-panel"); }

  function openSidePanel(video, tab) {
    const el = sidePanelEl();
    if (!el) return;
    if (video) state.side.video = video;
    state.side.tab = tab;
    el.dataset.active = tab;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    $$(".side-tab", el).forEach((b) => {
      const on = b.dataset.sideTab === tab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    root()?.classList.add("is-comments");
  }

  function closeSidePanel() {
    closeComments();
    closeDescription();
    closeAISummary();
    closeWorks();
    const el = sidePanelEl();
    if (el) { el.classList.remove("is-open"); el.setAttribute("aria-hidden", "true"); }
    root()?.classList.remove("is-comments");
  }

  function switchSideTab(tab) {
    const video = state.side.video;
    if (!video) return;
    if (tab === "ai") return openAISummary(video);
    if (tab === "desc") return openDescription(video);
    if (tab === "works") return openWorks(video);
    return openComments(video);
  }

  /* ---------------- 作者作品 ---------------- */
  function workItemHtml(v, i) {
    const dur = v.kind === "images" ? "图文" : fmtDuration(v.durationMs);
    const cover = v.cover ? `<img src="${escapeHtml(v.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : "";
    return `<button type="button" class="work-item" data-work-index="${i}" title="${escapeHtml(v.desc || "")}">
      <span class="work-thumb">${cover}<b class="work-dur">${escapeHtml(dur)}</b></span>
      <span class="work-info">
        <span class="work-title">${escapeHtml(v.desc || "无标题")}</span>
        <span class="work-stats">${ICON("heart")}${fmtCount(v.stats.digg)}${ICON("message")}${fmtCount(v.stats.comment)}</span>
      </span>
    </button>`;
  }

  function renderWorks() {
    const body = $("#works-body");
    if (!body) return;
    const w = state.works;
    if (w.loading && !w.list.length) { body.innerHTML = `<div class="comments-loading">正在读取作品…</div>`; return; }
    if (w.error && !w.list.length) {
      body.innerHTML = `<div class="empty" style="margin:40px auto 0"><span class="empty-icon">${ICON("x")}</span><h2>作品读取失败</h2><p>${escapeHtml(w.error.message || "接口返回异常")}</p></div>`;
      return;
    }
    if (!w.list.length) {
      body.innerHTML = `<div class="empty" style="margin:40px auto 0"><span class="empty-icon">${ICON("play")}</span><h2>还没有发布作品</h2></div>`;
      return;
    }
    body.innerHTML = w.list.map((v, i) => workItemHtml(v, i)).join("")
      + (w.hasMore ? `<button type="button" class="btn btn-secondary btn-sm works-more" data-works-more="1">加载更多</button>` : "");
  }

  async function openWorks(video) {
    if (!video || !video.author || !video.author.secUid) { toast("无法获取该作者作品"); return; }
    const sec = video.author.secUid;
    closeComments();
    closeDescription();
    closeAISummary();
    const w = state.works;
    const same = w.secUid === sec && w.list.length;
    openSidePanel(video, "works");
    if (same) { renderWorks(); return; }
    w.video = video;
    w.secUid = sec;
    w.list = [];
    w.cursor = 0;
    w.hasMore = true;
    w.error = null;
    w.loading = true;
    w.gen = (w.gen || 0) + 1;
    renderWorks();
    await loadWorks(w.gen);
  }

  async function loadWorks(gen) {
    const w = state.works;
    if (w.loading && w.list.length) return;
    w.loading = true;
    try {
      const d = await api(`/api/user?sec=${encodeURIComponent(w.secUid)}&cursor=${w.cursor || 0}`);
      if (gen !== w.gen) return;
      const seen = new Set(w.list.map((x) => x.id));
      w.list = w.list.concat((d.list || []).filter((x) => !seen.has(x.id)));
      w.cursor = d.cursor || 0;
      w.hasMore = !!d.hasMore;
      w.error = null;
    } catch (e) {
      if (gen === w.gen) w.error = e;
    } finally {
      if (gen === w.gen) { w.loading = false; renderWorks(); }
    }
  }

  function closeWorks() {
    const w = state.works;
    w.gen = (w.gen || 0) + 1;
    w.loading = false;
    w.error = null;
  }

  /* ---------------- 简介抽屉 ---------------- */
  function renderDescription(v) {
    const text = String((v && v.desc) || "").trim();
    const title = $("#desc-title");
    if (title) title.textContent = text ? `简介 · ${text.length} 字` : "视频简介";
    const body = $("#desc-body");
    if (!body) return;
    const tags = (v && v.tags) || [];
    const avatar = v && v.author && v.author.avatar
      ? `<img src="${escapeHtml(v.author.avatar)}" alt="" referrerpolicy="no-referrer" />`
      : "";
    const date = fmtDate(v && v.createTime);
    body.innerHTML = `
      <div class="desc-author">
        <span class="desc-avatar">${avatar || escapeHtml(String((v && v.author && v.author.name) || "?").slice(0, 1))}</span>
        <span class="desc-author-meta">
          <b>${escapeHtml((v && v.author && v.author.name) || "未知作者")}</b>
          <span>${escapeHtml(date || "")}${v && v.music && v.music.title ? " · " + escapeHtml(v.music.title) : ""}</span>
        </span>
      </div>
      ${text
        ? `<p class="desc-full">${escapeHtml(text)}</p>`
        : `<p class="desc-empty">这条视频没有简介</p>`}
      ${tags.length ? `<div class="desc-tags">${tags.map((t) => `<span class="desc-tag">#${escapeHtml(t)}</span>`).join("")}</div>` : ""}
    `;
    body.scrollTop = 0;
  }

  function openDescription(v) {
    if (!v) return;
    closeComments();
    closeAISummary();
    state.desc.video = v;
    renderDescription(v);
    openSidePanel(v, "desc");
  }

  function closeDescription() {
    state.desc.video = null;
  }

  async function openComments(video) {
    closeDescription();
    closeAISummary();
    const c = state.comments;
    c.gen = (c.gen || 0) + 1;
    c.video = video;
    c.cursor = 0;
    c.hasMore = true;
    c.loading = false;
    clearCommentReply();
    c.mentions = [];
    c.items = [];
    c.query = "";
    hideMentionPicker();
    $$("#comments-tools .comment-sort-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.commentSort === c.sort));
    const cached = commentsCacheGet(video.id, 0);
    const cTitle = $("#comments-title");
    if (cTitle) cTitle.textContent = `评论 · ${fmtCount(video.stats.comment)}`;
    renderCommentSuggest(video);
    $("#comments-body").innerHTML = cached ? "" : `<div class="comments-loading">正在读取评论…</div>`;
    $("#comments-body").scrollTop = 0;
    openSidePanel(video, "comments");
    await loadComments(c.gen);
    prefetchNextComments();
  }

  async function loadComments(gen = state.comments.gen) {
    const c = state.comments;
    if (!c.video || c.loading) return;
    const videoId = c.video.id;
    c.loading = true;
    try {
      const d = await fetchComments(videoId, c.cursor);
      if (gen !== c.gen || c.video?.id !== videoId) return;
      c.cursor = d.cursor || 0;
      c.hasMore = d.hasMore;
      const seen = new Set((c.items || []).map((x) => x.id));
      c.items = (c.items || []).concat((d.list || []).filter((x) => !seen.has(x.id)));
      renderCommentList();
    } catch (e) {
      if (gen !== c.gen || c.video?.id !== videoId) return;
      $("#comments-body").innerHTML = `<div class="empty" style="margin:40px auto 0"><span class="empty-icon">${ICON("x")}</span><h2>评论读取失败</h2><p>${escapeHtml(e.message)}</p></div>`;
    } finally {
      if (gen === c.gen) c.loading = false;
    }
  }

  // 评论列表：按「最热 / 最新」排序并按关键词本地过滤，保持样式与回复交互不变
  function renderCommentList() {
    const c = state.comments;
    const body = $("#comments-body");
    if (!body) return;
    const q = String(c.query || "").trim().toLowerCase();
    let items = (c.items || []).slice();
    if (q) items = items.filter((x) => ((x.text || "") + " " + ((x.author && x.author.name) || "")).toLowerCase().includes(q));
    if (c.sort === "new") items.sort((a, b) => (Number(b.createTime) || 0) - (Number(a.createTime) || 0));
    else items.sort((a, b) => (Number(b.digg) || 0) - (Number(a.digg) || 0));
    const more = c.hasMore ? `<button class="btn btn-secondary btn-sm" id="comments-more" style="margin:12px auto 4px;display:flex">加载更多评论</button>` : "";
    if (!items.length) {
      body.innerHTML = q
        ? `<div class="empty" style="margin:48px auto 0"><span class="empty-icon">${ICON("search")}</span><h2>没有匹配的评论</h2><p>换个关键词试试。</p></div>${more}`
        : `<div class="empty" style="margin:48px auto 0"><span class="empty-icon">${ICON("message")}</span><h2>还没有评论</h2><p>抢先说点什么吧。</p></div>${more}`;
      return;
    }
    body.innerHTML = items.map((x) => commentHtml(x)).join("") + more;
  }

  // 评论区上方「大家都在搜」：调用原站 suggest_words 接口取真实搜索词（非本地猜测）
  async function renderCommentSuggest(v) {
    const box = $("#comments-suggest");
    if (!box) return;
    box.classList.add("is-hidden"); box.innerHTML = "";
    if (!v || !v.id || v.live || v.kind === "images") return;
    const vid = v.id;
    let data;
    try { data = await api(`/api/suggest-words?id=${encodeURIComponent(vid)}`); } catch (e) { return; }
    if (!state.comments.video || state.comments.video.id !== vid) return; // 已切到别的视频，丢弃旧结果
    const words = (data && data.list) || [];
    if (!words.length) return;
    const label = (data && data.label) || "大家都在搜：";
    box.innerHTML = `<span class="label">${escapeHtml(label)}</span>` +
      words.map((p) => `<button type="button" class="comment-suggest-link" data-suggest-q="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join("");
    box.classList.remove("is-hidden");
  }

  // 点击评论里的 @：有 sec_uid 直接进主页，否则按昵称搜一次再进
  function openMentionTarget(el) {
    if (!el) return;
    const sec = el.dataset.mentionSec || "";
    const name = el.dataset.mentionName || "";
    closeComments();
    if (sec) { openUserProfile(sec); return; }
    if (!name) return;
    if (!state.loggedIn) { toast("登录后才能查看用户主页", "error"); return; }
    api(`/api/search-users?q=${encodeURIComponent(name)}&offset=0`)
      .then((d) => {
        const u = (d.list || []).find((x) => x.secUid) || (d.list || [])[0];
        if (u && u.secUid) openUserProfile(u.secUid);
        else toast("没有找到该用户");
      })
      .catch(() => toast("没有找到该用户"));
  }

  function commentTextHtml(c) {
    const text = c.text || "";
    const ms = (Array.isArray(c.mentions) ? c.mentions : []).slice().sort((a, b) => a.start - b.start);
    if (!ms.length) return escapeHtml(text);
    let out = "", pos = 0;
    for (const m of ms) {
      if (m.start < pos || m.start >= text.length) continue;
      out += escapeHtml(text.slice(pos, m.start));
      const label = "@" + (m.name || text.slice(m.start, m.end).replace(/^@/, ""));
      out += `<button type="button" class="comment-mention" data-mention-sec="${escapeHtml(m.secUid || "")}" data-mention-uid="${escapeHtml(m.uid || "")}" data-mention-name="${escapeHtml(m.name || "")}" title="查看 @${escapeHtml(m.name || "")} 的主页">${escapeHtml(label)}</button>`;
      pos = m.end;
    }
    out += escapeHtml(text.slice(pos));
    return out;
  }

  function commentHtml(c, isReply = false, parentId = "") {
    const toggle = !isReply && c.replies > 0
      ? `<button class="reply-toggle" data-replies="${escapeHtml(c.id)}" data-count="${c.replies}">展开 ${fmtCount(c.replies)} 条回复</button>`
      : "";
    const replyCount = isReply && c.replies > 0 ? `<span>${c.replies} 条回复</span>` : "";
    const replyTarget = isReply ? (c.replyId || parentId) : c.id;
    const replyTo = isReply ? c.id : "";
    // 楼中楼：回复某条子评论时，昵称右侧用三角箭头指向被回复人
    const replyToName = isReply ? String(c.replyToName || "").trim() : "";
    const nameHtml = `${escapeHtml(c.author.name)}${replyToName && replyToName !== c.author.name
      ? `<span class="reply-arrow" aria-hidden="true">▸</span><span class="reply-target">${escapeHtml(replyToName)}</span>`
      : ""}`;
    const imgs = Array.isArray(c.images) ? c.images : [];
    const imagesHtml = imgs.length
      ? `<div class="comment-images">${imgs
          .map((im) => `<button type="button" class="comment-image" data-comment-image="${escapeHtml(im.url || im.thumb)}" aria-label="查看图片"><img src="${escapeHtml(im.thumb || im.url)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></button>`)
          .join("")}</div>`
      : "";
    return `
      <div class="comment${isReply ? " is-reply" : ""}" data-cid="${escapeHtml(c.id)}" data-reply-name="${escapeHtml(c.author.name)}">
        ${c.author.avatar ? `<img src="${escapeHtml(c.author.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}
        <div class="comment-main">
          <div class="comment-name">${nameHtml}</div>
          ${c.text ? `<p class="comment-text">${commentTextHtml(c)}</p>` : ""}
          ${imagesHtml}
          <div class="comment-meta">
            <span>${escapeHtml(fmtDate(c.createTime))}</span>
            ${c.ipLabel ? `<span class="comment-ip">${escapeHtml(c.ipLabel)}</span>` : ""}
            <button type="button" class="comment-like${c.userDigg ? " is-on" : ""}" data-comment-like data-cid="${escapeHtml(c.id)}" data-count="${c.digg || 0}" data-digg="${c.userDigg ? 1 : 0}" aria-pressed="${c.userDigg ? "true" : "false"}" title="点赞">${ICON("heart")}<span class="comment-like-count">${fmtCount(c.digg)}</span></button>
            ${replyCount}
            <button class="comment-reply-btn" data-reply-cid="${escapeHtml(replyTarget)}" data-reply-to="${escapeHtml(replyTo)}">回复</button>
            ${toggle}
          </div>
          ${isReply ? "" : `<div class="reply-list" data-reply-list hidden></div>`}
        </div>
      </div>`;
  }

  async function apiReplies(path) {
    try {
      return await withTimeout(api(path), 10000, "回复加载超时，请重试");
    } catch (e) {
      if (e.code !== "TIMEOUT") throw e;
      return withTimeout(api(path), 10000, "回复加载超时，请重试");
    }
  }

  async function toggleReplies(btn) {
    const comment = btn.closest(".comment");
    const list = comment && comment.querySelector("[data-reply-list]");
    const video = state.comments.video;
    if (!list || !video) return;
    if (list.dataset.loaded === "1") {
      const open = list.hidden;
      list.hidden = !open;
      btn.textContent = open ? "收起回复" : `展开 ${fmtCount(btn.dataset.count)} 条回复`;
      return;
    }
    btn.disabled = true;
    btn.textContent = "加载回复…";
    try {
      const d = await apiReplies(`/api/replies?id=${encodeURIComponent(video.id)}&cid=${encodeURIComponent(btn.dataset.replies)}&cursor=0`);
      list.dataset.loaded = "1";
      list.dataset.cursor = d.cursor || 0;
      list.innerHTML = d.list.map((c) => commentHtml(c, true, btn.dataset.replies)).join("");
      if (d.hasMore) {
        list.insertAdjacentHTML("beforeend", `<button class="btn btn-secondary btn-sm reply-more" data-replies-more="${escapeHtml(btn.dataset.replies)}">加载更多回复</button>`);
      }
      list.hidden = false;
      btn.textContent = "收起回复";
      btn.disabled = false;
    } catch (e) {
      btn.disabled = false;
      btn.textContent = `展开 ${fmtCount(btn.dataset.count)} 条回复`;
      toast(e.message, "error");
    }
  }

  async function loadMoreReplies(btn) {
    const list = btn.closest("[data-reply-list]");
    const video = state.comments.video;
    if (!list || !video) return;
    const cid = btn.dataset.repliesMore;
    btn.remove();
    list.insertAdjacentHTML("beforeend", `<div class="comments-loading">正在加载回复…</div>`);
    try {
      const d = await apiReplies(`/api/replies?id=${encodeURIComponent(video.id)}&cid=${encodeURIComponent(cid)}&cursor=${list.dataset.cursor || 0}`);
      list.querySelector(".comments-loading")?.remove();
      list.insertAdjacentHTML("beforeend", d.list.map((c) => commentHtml(c, true, cid)).join(""));
      list.dataset.cursor = d.cursor || 0;
      if (d.hasMore) {
        list.insertAdjacentHTML("beforeend", `<button class="btn btn-secondary btn-sm reply-more" data-replies-more="${escapeHtml(cid)}">加载更多回复</button>`);
      }
    } catch (e) {
      list.querySelector(".comments-loading")?.remove();
      toast(e.message, "error");
    }
  }

  function closeComments() {
    state.comments.gen = (state.comments.gen || 0) + 1;
    state.comments.loading = false;
    clearCommentReply();
    state.comments.mentions = [];
    hideMentionPicker();
  }

  /* ---------------- AI 视频总结 ---------------- */
  async function openAISummary(video) {
    if (!video || !video.id) return;
    if (video.live || video.kind === "images") { toast("这条视频暂不支持 AI 总结"); return; }
    closeComments();
    closeDescription();
    const a = state.ai;
    a.gen = (a.gen || 0) + 1;
    a.video = video;
    a.data = null;
    a.loading = true;
    const body = $("#ai-body");
    if (!body) return;
    body.innerHTML = `<div class="comments-loading">正在生成 AI 总结…</div>`;
    openSidePanel(video, "ai");
    root()?.classList.add("is-comments");
    const gen = a.gen, vid = video.id;
    try {
      const data = await api(`/api/ai-summary?id=${encodeURIComponent(vid)}`);
      if (gen !== a.gen || state.ai.video?.id !== vid) return;
      a.data = data; a.loading = false;
      body.innerHTML = renderSummaryHtml(data);
    } catch (e) {
      if (gen !== a.gen || state.ai.video?.id !== vid) return;
      a.loading = false;
      body.innerHTML = `<div class="empty" style="margin:40px auto 0"><span class="empty-icon">${ICON("sparkle")}</span><h2>AI 总结暂时无法生成</h2><p>${escapeHtml(e && e.message || "请稍后再试")}</p></div>`;
    }
  }

  function closeAISummary() {
    const a = state.ai;
    a.gen = (a.gen || 0) + 1;
    a.video = null;
    a.loading = false;
  }

  function cleanMd(s) {
    return String(s || "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^#{1,6}\s*/gm, "")
      .trim();
  }

  function renderSummaryHtml(data) {
    if (!data) return "";
    if (data.chapters && data.chapters.length) {
      const lead = data.intro ? `<p class="ai-lead">${escapeHtml(cleanMd(data.intro))}</p>` : "";
      const items = data.chapters.map((c) => `
        <div class="ai-chapter">
          <div class="ai-chapter-head">${c.ts ? `<span class="ai-ts">${escapeHtml(c.ts)}</span>` : ""}${c.title ? `<span class="ai-ctitle">${escapeHtml(cleanMd(c.title))}</span>` : ""}</div>
          <p class="ai-ctext">${escapeHtml(cleanMd(c.text))}</p>
        </div>`).join("");
      const outro = data.outro ? `<p class="ai-outro">${escapeHtml(cleanMd(data.outro))}</p>` : "";
      return `<div class="ai-summary">${lead}${items}${outro}</div>`;
    }
    const text = String(data.text || "").trim();
    if (!text) return `<div class="empty" style="margin:40px auto 0"><span class="empty-icon">${ICON("sparkle")}</span><h2>暂无 AI 总结</h2><p>这条视频可能没有可总结的对话内容。</p></div>`;
    const html = text.split(/\n{2,}/).map((p) => {
      const s = p.trim();
      if (!s) return "";
      if (/^[•·\-\*]\s+/.test(s)) return `<p class="ai-li">${escapeHtml(cleanMd(s.replace(/^[•·\-\*]\s+/, "")))}</p>`;
      return `<p class="ai-p">${escapeHtml(cleanMd(s))}</p>`;
    }).join("");
    return `<div class="ai-summary">${html}</div>`;
  }

  /* ---------------- 发送评论 / 回复 ---------------- */
  function clearCommentReply() {
    state.comments.reply = { id: "", to: "", name: "" };
    const bar = $("#comment-reply-bar");
    if (bar) bar.classList.add("is-hidden");
  }

  function setCommentReply(btn) {
    const comment = btn.closest(".comment");
    if (!comment) return;
    const id = btn.dataset.replyCid || "";
    const to = btn.dataset.replyTo || "";
    const name = comment.dataset.replyName || "";
    state.comments.reply = { id, to, name };
    const bar = $("#comment-reply-bar");
    const label = $("#comment-reply-name");
    if (label) label.textContent = name ? `@${name}` : "这条评论";
    if (bar) bar.classList.remove("is-hidden");
    $("#comment-input")?.focus();
  }

  /* ---------------- 评论 @ 好友 ---------------- */
  const mention = { open: false, list: [], loading: false, cursor: 0, hasMore: true, seq: 0, query: "", anchor: -1 };

  function hideMentionPicker() {
    mention.open = false;
    mention.list = [];
    mention.query = "";
    mention.anchor = -1;
    const pop = $("#mention-pop");
    if (pop) { pop.classList.add("is-hidden"); pop.innerHTML = ""; }
    $("#comment-at")?.classList.remove("is-on");
  }

  function renderMentionPicker() {
    const pop = $("#mention-pop");
    if (!pop || !mention.open) return;
    if (mention.loading && !mention.list.length) {
      pop.innerHTML = `<div class="mention-empty">正在搜索好友…</div>`;
    } else if (!mention.list.length) {
      pop.innerHTML = `<div class="mention-empty">${mention.query ? "没有找到相关好友" : "还没有可 @ 的好友"}</div>`;
    } else {
      pop.innerHTML = mention.list
        .slice(0, 30)
        .map((u, i) => `
        <button type="button" class="mention-item" role="option" data-mention="${i}">
          <span class="mention-avatar">${u.avatar ? `<img src="${escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml((u.name || "?").slice(0, 1))}</span>
          <span class="mention-meta"><b>${escapeHtml(u.name || "抖音用户")}</b><span>${u.uniqueId ? "@" + escapeHtml(u.uniqueId) : escapeHtml(String(u.signature || "")).slice(0, 16)}</span></span>
        </button>`)
        .join("");
    }
    pop.classList.remove("is-hidden");
  }

  // 空关键词列出好友（atlist）；有关键词时联user search，边输边筛（对齐原版 @ 体验）
  async function loadMentionList({ reset = false } = {}) {
    const q = mention.query || "";
    const seq = ++mention.seq;
    if (reset) { mention.cursor = 0; mention.hasMore = true; mention.list = []; }
    mention.loading = true;
    renderMentionPicker();
    try {
      let list = [];
      if (q) {
        const d = await api(`/api/search-users?q=${encodeURIComponent(q)}&offset=0`);
        list = (d.list || []).map((u) => ({ ...u }));
      } else {
        const d = await api(`/api/atlist?cursor=${mention.cursor || 0}&count=30`);
        list = d.list || [];
        mention.cursor = d.cursor || 0;
        mention.hasMore = !!d.hasMore;
      }
      if (seq !== mention.seq) return;
      mention.list = list;
    } catch (e) {
      if (seq !== mention.seq) return;
      if (e.code === "NEED_LOGIN") { mention.list = []; mention.hasMore = false; }
      else { toast(e.message || "@ 好友读取失败", "error"); mention.hasMore = false; }
    } finally {
      if (seq === mention.seq) { mention.loading = false; renderMentionPicker(); }
    }
  }

  function openMentionPicker() {
    if (!state.loggedIn) { toast("登录后才能 @ 好友", "error"); return; }
    mention.open = true;
    mention.query = "";
    mention.anchor = -1;
    $("#comment-at")?.classList.add("is-on");
    loadMentionList({ reset: true });
  }

  // 直接在输入框里打「@」即弹出好友框，@ 后面的字符实时筛选（含搜索）
  function onCommentInput() {
    pruneMentions();
    const input = $("#comment-input");
    if (!input) return;
    const caret = input.selectionStart != null ? input.selectionStart : input.value.length;
    const before = (input.value || "").slice(0, caret);
    const m = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (m) {
      const q = m[1];
      const at = before.lastIndexOf("@");
      if (!mention.open || mention.query !== q || mention.anchor !== at) {
        if (!state.loggedIn) { toast("登录后才能 @ 好友", "error"); return; }
        mention.open = true;
        mention.query = q;
        mention.anchor = at;
        $("#comment-at")?.classList.add("is-on");
        loadMentionList({ reset: true });
      }
    } else if (mention.open && mention.anchor >= 0) {
      hideMentionPicker();
    }
  }

  function insertMention(user) {
    const input = $("#comment-input");
    if (!input) return;
    const token = "@" + (user.name || "抖音用户") + " ";
    const v = input.value || "";
    const caret = input.selectionStart != null ? input.selectionStart : v.length;
    const start = mention.anchor >= 0 && mention.anchor <= caret ? mention.anchor : caret;
    input.value = v.slice(0, start) + token + v.slice(caret);
    const pos = start + token.length;
    try { input.setSelectionRange(pos, pos); } catch {}
    input.focus();
    const list = state.comments.mentions || (state.comments.mentions = []);
    const key = user.secUid || user.id || user.name;
    if (!list.some((m) => (m.secUid || m.id) === key)) {
      list.push({ id: String(user.id || ""), secUid: user.secUid || "", name: user.name || "抖音用户" });
    }
    hideMentionPicker();
  }

  function buildMentionExtras(text) {
    const list = state.comments.mentions || [];
    const out = [];
    for (const m of list) {
      const token = "@" + m.name;
      const idx = text.indexOf(token);
      if (idx < 0) continue;
      const entry = { start: idx, end: idx + token.length, type: 0, nickname: m.name };
      if (m.id) entry.user_id = String(m.id);
      if (m.secUid) entry.sec_uid = m.secUid;
      out.push(entry);
    }
    return out;
  }

  function pruneMentions() {
    const input = $("#comment-input");
    const text = input ? input.value : "";
    const list = state.comments.mentions;
    if (!Array.isArray(list) || !list.length) return;
    state.comments.mentions = list.filter((m) => text.indexOf("@" + m.name) >= 0);
  }

  function bumpCommentCount(v, delta) {
    if (!v) return;
    v.stats.comment = Math.max(0, (v.stats.comment || 0) + delta);
    const slide = slides.find((s) => s.dataset.id === v.id);
    if (slide) {
      const count = $(`[data-count="comment"]`, slide);
      if (count) count.textContent = fmtCount(v.stats.comment);
    }
    const title = $("#comments-title");
    if (title && state.comments.video?.id === v.id) title.textContent = `评论 · ${fmtCount(v.stats.comment)}`;
  }

  async function reloadCommentsAfterPost(video) {
    const c = state.comments;
    if (!video || c.video?.id !== video.id) return;
    for (const key of [...commentsCache.keys()]) {
      if (key.indexOf(video.id + ":") === 0) commentsCache.delete(key);
    }
    c.gen = (c.gen || 0) + 1;
    c.cursor = 0;
    c.hasMore = true;
    c.loading = false;
    c.items = [];
    $("#comments-body").innerHTML = `<div class="comments-loading">正在刷新评论…</div>`;
    await loadComments(c.gen);
  }

  async function submitComment() {
    const input = $("#comment-input");
    const send = $("#comment-send");
    const text = (input && input.value ? input.value : "").trim();
    if (!text) { toast("请输入评论内容"); input?.focus(); return; }
    const video = state.comments.video;
    if (!video) { toast("请先打开一条视频"); return; }
    if (!state.loggedIn) { toast("登录后才能评论", "error"); return; }
    if (send && send.disabled) return;
    const reply = state.comments.reply || { id: "", to: "" };
    const body = {
      aweme_id: video.id,
      text,
      text_extra: JSON.stringify(buildMentionExtras(text)),
      comment_send_celltime: String(Date.now()),
      comment_video_celltime: String(Date.now()),
    };
    if (reply.id) body.reply_id = reply.id;
    if (reply.to) body.reply_to_reply_id = reply.to;
    const rootId = reply.id;
    if (send) { send.disabled = true; send.textContent = "发送中…"; }
    try {
      await nativePost(DGX.PATHS.commentPublish(), body);
      if (input) input.value = "";
      state.comments.mentions = [];
      hideMentionPicker();
      clearCommentReply();
      toast(rootId ? "回复已发送" : "评论已发送");
      bumpCommentCount(video, 1);
      await reloadCommentsAfterPost(video);
      if (rootId && state.comments.video?.id === video.id) {
        const toggle = $(`.reply-toggle[data-replies="${rootId}"]`, $("#comments-body"));
        if (toggle) await toggleReplies(toggle);
      }
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能评论" : e.message || "发送失败，请稍后重试", "error");
    } finally {
      if (send) { send.disabled = false; send.textContent = "发送"; }
    }
  }

  /* ---------------- 弹层 ---------------- */
  const openModal = (id) => { $(`#${id}`).classList.remove("is-hidden"); };
  const closeModal = (id) => { $(`#${id}`).classList.add("is-hidden"); };

  /* ---------------- 分享面板 ---------------- */
  function shareUrlFor(v) {
    // 优先用规范短链（够短，可生成二维码；也能直接打开视频）
    if (v && v.id) return `https://www.douyin.com/video/${v.id}`;
    return (v && v.shareUrl) || "";
  }
  function openShare(video) {
    if (!video) return;
    state.share.video = video;
    const url = shareUrlFor(video);
    const desc = $("#share-desc");
    if (desc) desc.textContent = (video.desc || video.author?.name || "").slice(0, 90) || "分享这条抖音视频";
    const inp = $("#share-url");
    if (inp) inp.value = url;
    const qr = $("#share-qr");
    if (qr) {
      try { qr.innerHTML = qrSvg(url, 8, 4); qr.classList.remove("is-empty"); }
      catch (e) { qr.innerHTML = "二维码生成失败"; qr.classList.add("is-empty"); }
    }
    openModal("share-modal");
    loadShareFriends(video.id || (String(url).match(/video\/(\d+)/) || [])[1] || "");
  }
  async function copyShareUrl() {
    const inp = $("#share-url");
    const url = inp ? inp.value : "";
    try { await navigator.clipboard.writeText(url); toast("链接已复制"); }
    catch { if (inp) { inp.focus(); inp.select(); } toast(url); }
  }
  async function systemShare() {
    const v = state.share.video;
    const url = shareUrlFor(v);
    const data = { title: (v && v.desc ? String(v.desc).slice(0, 60) : "抖音视频"), text: "分享一个抖音视频", url };
    if (navigator.share) {
      try { await navigator.share(data); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); toast("已复制链接，可粘贴给好友或群聊"); }
    catch { toast(url); }
  }

  /* ---- 直接分享给好友：隐藏同源 iframe 加载原生视频页，由站点自身代码补签名并发送 ---- */
  const shareNative = { frame: null, awemeId: null, doc: null, poll: 0, muteTimer: 0 };
  const SELF_UID = "99957325430";

  function clearShareNative() {
    if (shareNative.poll) { clearInterval(shareNative.poll); shareNative.poll = 0; }
    if (shareNative.muteTimer) { clearInterval(shareNative.muteTimer); shareNative.muteTimer = 0; }
    if (shareNative.frame) { try { shareNative.frame.remove(); } catch (e) {} }
    shareNative.frame = null; shareNative.doc = null; shareNative.awemeId = null;
  }

  const muteFrameVideo = (doc) => {
    try { doc.querySelectorAll("video").forEach((v) => { try { v.muted = true; } catch (e) {} try { v.pause(); } catch (e) {} }); } catch (e) {}
  };

  function setShareFriendsState(text) {
    const box = $("#share-friends-list");
    if (box) box.innerHTML = `<div class="share-friends-empty">${escapeHtml(text || "")}</div>`;
  }

  function renderShareFriends(items) {
    const box = $("#share-friends-list");
    if (!box) return;
    if (!items || !items.length) { setShareFriendsState("暂无可分享的好友"); return; }
    box.innerHTML = items.map((it) => {
      const av = it.avatar
        ? `<img class="share-friend-av" referrerpolicy="no-referrer" src="${escapeHtml(it.avatar)}" alt="" loading="lazy">`
        : `<span class="share-friend-av placeholder"></span>`;
      return `<button type="button" class="share-friend" data-share-uid="${escapeHtml(it.uid)}">${av}<span class="share-friend-name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</span><span class="share-friend-state"></span></button>`;
    }).join("");
  }

  function loadShareFriends(awemeId) {
    if (!awemeId) { setShareFriendsState("无法获取视频信息"); return; }
    if (shareNative.awemeId === awemeId && shareNative.frame) {
      if (!$("#share-friends-list")?.querySelector("[data-share-uid]")) startScrapeFriends(awemeId);
      return;
    }
    clearShareNative();
    setShareFriendsState("正在加载好友…");
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:400px;height:860px;border:0;opacity:0;pointer-events:none;visibility:visible;z-index:-1;";
    frame.src = `https://www.douyin.com/video/${encodeURIComponent(awemeId)}`;
    shareNative.frame = frame; shareNative.awemeId = awemeId;
    (document.body || document.documentElement).appendChild(frame);
    shareNative.muteTimer = setInterval(() => { try { muteFrameVideo(frame.contentDocument); } catch (e) {} }, 800);
    frame.addEventListener("load", () => { startScrapeFriends(awemeId); });
  }

  function startScrapeFriends(awemeId) {
    if (shareNative.poll) clearInterval(shareNative.poll);
    let ticks = 0, shareClicked = false;
    shareNative.poll = setInterval(() => {
      ticks++;
      let doc = null;
      try { doc = shareNative.frame && shareNative.frame.contentDocument; } catch (e) { doc = null; }
      if (!doc) { if (ticks > 100) { clearInterval(shareNative.poll); shareNative.poll = 0; setShareFriendsState("加载超时，请重试"); } return; }
      muteFrameVideo(doc);
      if (ticks > 100) { clearInterval(shareNative.poll); shareNative.poll = 0; setShareFriendsState("未能加载好友列表"); return; }
      if (!shareClicked) {
        const btn = doc.querySelector('[data-e2e="video-player-share"]');
        if (btn) {
          try { btn.dispatchEvent(new doc.defaultView.MouseEvent("click", { bubbles: true, cancelable: true, view: doc.defaultView })); }
          catch (e) { try { btn.click(); } catch (e2) {} }
          shareClicked = true;
        }
        return;
      }
      const scope = doc.querySelector("#video-share-container") || doc;
      const nodes = [...scope.querySelectorAll("[data-userid]")];
      const items = [], seen = new Set();
      for (const el of nodes) {
        const uid = el.getAttribute("data-userid");
        if (!uid || seen.has(uid) || uid === SELF_UID) continue;
        const label = (el.textContent || "").trim();
        if (!/分享|发送/.test(label)) continue;
        const row = el.parentElement;
        let name = "", avatar = "";
        if (row) {
          const span = row.querySelector("span");
          name = (span ? span.textContent : row.textContent || "").replace(/分享|发送/g, "").trim();
          const img = row.querySelector("img");
          avatar = img ? (img.getAttribute("src") || "") : "";
        }
        if (!name) name = "好友";
        seen.add(uid); items.push({ uid, name, avatar });
      }
      if (items.length) {
        clearInterval(shareNative.poll); shareNative.poll = 0;
        renderShareFriends(items);
      }
    }, 500);
  }

  async function sendToShareFriend(uid, btn) {
    if (btn) { btn.classList.add("is-sending"); }
    const doc = (() => { try { return shareNative.frame && shareNative.frame.contentDocument; } catch (e) { return null; } })();
    if (!doc) { if (btn) btn.classList.remove("is-sending"); toast("分享面板不可用，请重试", "error"); return; }
    const target = doc.querySelector(`[data-userid="${String(uid).replace(/["\\]/g, "\\$&")}"]`);
    if (!target) { if (btn) btn.classList.remove("is-sending"); toast("该好友已不在列表中", "error"); return; }
    const label = (target.textContent || "").trim();
    if (label && !/分享/.test(label)) { if (btn) { btn.classList.remove("is-sending"); btn.classList.add("is-sent"); } return; }
    try { target.dispatchEvent(new doc.defaultView.MouseEvent("click", { bubbles: true, cancelable: true, view: doc.defaultView })); }
    catch (e) { try { target.click(); } catch (e2) { if (btn) btn.classList.remove("is-sending"); toast("发送失败", "error"); return; } }
    await new Promise((r) => setTimeout(r, 1400));
    let ok = true;
    try { const txt = doc.body ? doc.body.textContent || "" : ""; if (/分享失败|发送失败|操作频繁|不能分享/.test(txt)) ok = false; } catch (e) {}
    if (btn) { btn.classList.remove("is-sending"); if (ok) btn.classList.add("is-sent"); }
    toast(ok ? "已发送给好友" : "发送失败，请稍后重试", ok ? "" : "error");
  }

  // 生成一张可保存的分享图：封面 + 标题 + 作者 + 视频二维码
  function generateSharePoster() {
    const v = state.share.video;
    if (!v) return;
    const url = shareUrlFor(v);
    const W = 720, H = 1040;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const font = (w, s) => `${w} ${s}px -apple-system,"Segoe UI",system-ui,sans-serif`;
    const finish = () => {
      try {
        cv.toBlob((b) => {
          if (!b) { toast("生成失败", "error"); return; }
          const a = document.createElement("a");
          a.href = URL.createObjectURL(b);
          a.download = `douyin-${v.id}.png`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          toast("分享图已生成");
        }, "image/png");
      } catch (e) { toast("生成分享图失败", "error"); }
    };
    const paint = (img) => {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, "#0c1324"); g.addColorStop(1, "#141a2b");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const cx = 40, cy = 150, cw = W - 80, ch = Math.round((cw * 9) / 16);
      ctx.save();
      ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, 22); ctx.clip();
      ctx.fillStyle = "#05070d"; ctx.fillRect(cx, cy, cw, ch);
      if (img) { try { ctx.drawImage(img, cx, cy, cw, ch); } catch {} }
      ctx.restore();
      ctx.fillStyle = "#fff"; ctx.font = font(700, 30); ctx.fillText("抖音 · 视频分享", 40, 80);
      ctx.fillStyle = "rgba(255,255,255,.72)"; ctx.font = font(500, 22); ctx.fillText("@" + ((v.author && v.author.name) || "抖音用户"), 40, 122);
      ctx.fillStyle = "#fff"; ctx.font = font(600, 30);
      let y = cy + ch + 58, cur = "", lines = 0;
      for (const ch2 of String(v.desc || "抖音视频")) {
        if (ctx.measureText(cur + ch2).width > W - 80) {
          ctx.fillText(cur, 40, y); y += 42; cur = ch2; lines++;
          if (lines >= 2) { cur = ""; break; }
        } else cur += ch2;
      }
      if (cur && lines < 2) ctx.fillText(cur, 40, y);
      ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.font = font(500, 22);
      ctx.fillText("作者：" + ((v.author && v.author.name) || "抖音用户"), 40, H - 170);
      const qr = qrMatrix(url);
      const n = qr.length, qs = 6, qd = n * qs, qx = W - 40 - qd, qy = H - 40 - qd;
      ctx.fillStyle = "#fff"; ctx.fillRect(qx - 14, qy - 14, qd + 28, qd + 28);
      ctx.fillStyle = "#000";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr[r][c]) ctx.fillRect(qx + c * qs, qy + r * qs, qs, qs);
      finish();
    };
    if (v.cover) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      let done = false;
      const go = () => { if (done) return; done = true; paint(img.complete && img.naturalWidth ? img : null); };
      img.onload = go; img.onerror = () => go();
      img.src = v.cover;
      setTimeout(go, 3000);
    } else paint(null);
  }
  /* ---------------- 登录 ---------------- */
  // 直接用原站登录：隐藏覆盖层，回到抖音原站扫码，登录后点「恢复重构界面」回来
  function goOriginalLogin() {
    if (DG && DG.exit) DG.exit();
    else location.reload();
  }

  /* ---------------- 设置 ---------------- */
  // 设置页完全由 features.js 的 registry 驱动：新增开关只需改 registry。
  function settingRowHtml(f) {
    const value = state.settings[f.id];
    const changed = JSON.stringify(value) !== JSON.stringify(f.def);
    const resetBtn = changed
      ? `<button class="setting-reset" type="button" data-reset-setting="${escapeHtml(f.id)}" title="恢复默认" aria-label="恢复默认">${ICON("refresh")}</button>`
      : "";
    if (f.type === "select") {
      return `<div class="setting setting-wide">
        <span><b>${escapeHtml(f.label)}</b><i>${escapeHtml(f.desc || "")}</i></span>
        <div class="segmented" role="radiogroup" aria-label="${escapeHtml(f.label)}" data-setting-segmented="${escapeHtml(f.id)}">
          ${f.options.map((o) => `<button type="button" role="radio" class="seg-btn ${o.value === value ? "is-on" : ""}" data-setting-value="${escapeHtml(o.value)}" aria-checked="${o.value === value}">${escapeHtml(o.label)}</button>`).join("")}
        </div>
        ${resetBtn}
      </div>`;
    }
    return `<label class="setting">
      <span><b>${escapeHtml(f.label)}</b><i>${escapeHtml(f.desc || "")}</i></span>
      <input type="checkbox" data-setting="${escapeHtml(f.id)}" ${value ? "checked" : ""} />
      ${resetBtn}
    </label>`;
  }

  function closeSettingMenus(except) {
    $$(".setting-control.is-open", $("#settings-list") || root()).forEach((box) => {
      if (box === except) return;
      box.classList.remove("is-open");
      const btn = $(".setting-select", box);
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  }

  function syncSettingSelect(id) {
    const f = FEATURES && FEATURES.byId ? FEATURES.byId(id) : null;
    if (!f || !f.options) return;
    const value = state.settings[id];
    const current = f.options.find((o) => o.value === value) || f.options[0];
    const box = $(`[data-setting-select-root="${id}"]`);
    if (box) {
      const label = $("[data-setting-value-label]", box);
      if (label) label.textContent = current ? current.label : String(value);
      $$("[data-setting-value]", box).forEach((btn) => {
        const on = btn.dataset.settingValue === value;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-selected", on ? "true" : "false");
        const old = $(".setting-check", btn);
        if (on && !old) btn.insertAdjacentHTML("beforeend", `<span class="setting-check">${ICON("check")}</span>`);
        else if (!on && old) old.remove();
      });
    }
    const seg = $(`[data-setting-segmented="${id}"]`);
    if (seg) {
      $$("[data-setting-value]", seg).forEach((btn) => {
        const on = btn.dataset.settingValue === value;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-checked", on ? "true" : "false");
      });
    }
  }

  let settingsTabGroup = "";
  let settingsQuery = "";
  // 设置面板只展示用户真正需要选择的功能；预载、预取、跳过、同步等内部优化一律常开、不露出
  function visibleFeatures() {
    return FEATURES ? FEATURES.list.filter((f) => !f.hidden) : [];
  }
  function settingsGroups() {
    const groups = [];
    if (!FEATURES) return groups;
    for (const f of visibleFeatures()) if (!groups.includes(f.group)) groups.push(f.group);
    return groups;
  }

  function renderSettingsTabs() {
    const bar = $("#settings-tabs");
    if (!bar) return;
    const groups = settingsGroups();
    if (!settingsTabGroup || !groups.includes(settingsTabGroup)) settingsTabGroup = groups[0] || "";
    bar.innerHTML = groups
      .map((g) => `<button type="button" class="settings-tab ${g === settingsTabGroup ? "is-on" : ""}" role="tab" aria-selected="${g === settingsTabGroup}" data-settings-tab="${escapeHtml(g)}">${escapeHtml(g)}</button>`)
      .join("");
  }

  function renderSettingsList() {
    const box = $("#settings-list");
    if (!box || !FEATURES) return;
    const q = settingsQuery.trim().toLowerCase();
    let items;
    if (q) {
      items = visibleFeatures().filter((f) => (`${f.label} ${f.desc || ""} ${f.group}`).toLowerCase().includes(q));
    } else {
      const groups = settingsGroups();
      if (!settingsTabGroup || !groups.includes(settingsTabGroup)) settingsTabGroup = groups[0] || "";
      renderSettingsTabs();
      items = visibleFeatures().filter((f) => f.group === settingsTabGroup);
    }
    box.innerHTML = items.length ? items.map(settingRowHtml).join("") : `<div class="settings-empty">没有匹配的设置</div>`;
    const foot = $(".modal-foot");
    if (foot && APP_VERSION) {
      foot.innerHTML = `<b>v${escapeHtml(APP_VERSION)}</b>`;
    }
  }

  function applySettingsUI() {
    $$("[data-setting]").forEach((input) => {
      if (input.type === "checkbox") input.checked = !!state.settings[input.dataset.setting];
      else if (input.tagName === "SELECT") input.value = state.settings[input.dataset.setting];
    });
    $$("[data-setting-select-root]").forEach((box) => syncSettingSelect(box.dataset.settingSelectRoot));
    $$("[data-setting-segmented]").forEach((seg) => syncSettingSelect(seg.dataset.settingSegmented));
  }

  // 只影响界面外观、可随时切换的功能（不需要重建播放器）
  function applyFeatureSettings() {
    const r = root();
    if (!r) return;
    r.classList.toggle("is-lite", !!state.settings.liteMode);
    r.classList.toggle("is-glow", state.settings.feedGlow !== false && !state.settings.liteMode);
    r.classList.toggle("no-dm-input", state.settings.danmakuInput === false);
    applyTheme();
  }

  // 主题：data-theme 走 CSS 变量，默认深色；auto 跟随系统
  function applyTheme() {
    const r = root();
    if (!r || !r.setAttribute) return;
    const pref = state.settings.theme || "dark";
    let theme = pref;
    if (pref === "auto") {
      let light = false;
      try {
        light = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
      } catch {}
      theme = light ? "light" : "dark";
    }
    if (theme !== "light") theme = "dark";
    r.setAttribute("data-theme", theme);
    if (r.style) r.style.colorScheme = theme;
    const btn = $("#theme-btn");
    if (btn) {
      const light = theme === "light";
      btn.innerHTML = ICON(light ? "sun" : "moon");
      const label = light ? "切换到深色" : "切换到浅色";
      btn.setAttribute("title", label);
      btn.setAttribute("aria-label", label);
    }
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ dgTheme: theme });
      }
    } catch {}
  }

  function toggleTheme() {
    const r = root();
    const cur = r && r.getAttribute ? r.getAttribute("data-theme") : "dark";
    updateSetting("theme", cur === "light" ? "dark" : "light");
  }

  function updateSetting(id, value) {
    const f = FEATURES && FEATURES.byId ? FEATURES.byId(id) : null;
    if (!f) return;
    state.settings[id] = f.type === "select" ? String(value) : !!value;
    saveSettings();
    if (id === "muted") {
      slides.forEach((s) => {
        const vid = s.querySelector("video");
        if (vid) { vid.muted = state.settings.muted; syncVideoUi(s, vid); }
      });
    }
    if (id === "endMode") applyEndMode(state.settings.endMode, { silent: true });
    if (id === "videoFit") {
      const labels = { contain: "完整", cover: "裁切", smart: "自动" };
      const label = labels[state.settings.videoFit] || "自动";
      slides.forEach((s) => {
        applySmartFraming(s, s._video, s.querySelector("video"));
        const b = s.querySelector('[data-open="fit"]');
        if (b) b.textContent = label;
        s.querySelectorAll("[data-fit]").forEach((o) => o.classList.toggle("is-on", o.dataset.fit === state.settings.videoFit));
      });
    }
    if (id === "hideLiveGift") pushLivePrefs();
    if (id === "danmaku" || id === "danmakuSpeed" || id === "danmakuOpacity" || id === "danmakuFont" || id === "danmakuArea" || id === "danmakuSmart") {
      if (id === "danmaku" && !state.settings.danmaku) {
        slides.forEach(stopDanmaku);
      } else if (id === "danmaku" && state.settings.danmaku) {
        const cur = slides[activeIndex];
        if (cur) setupDanmaku(cur, cur._video);
      }
      syncDanmakuControls();
    }
    if (id === "skipWatched") {
      if (state.settings.skipWatched) refreshHistoryIndex({ force: !state.history.ids.size }).catch(() => {});
      if (state.view === "discover" && !state.search.active) renderGrid();
    }
    syncSettingSelect(id);
    applyFeatureSettings();
  }

  function resetSettings() {
    state.settings = settingsDefaults();
    saveSettings();
    renderSettingsList();
    applySettingsUI();
    applyFeatureSettings();
    applyEndMode(state.settings.endMode, { silent: true });
    pushLivePrefs();
    if (state.view === "discover" && !state.search.active) renderGrid();
    slides.forEach((s) => {
      const vid = s.querySelector("video");
      if (!vid) return;
      vid.muted = state.settings.muted;
      vid.volume = Math.min(1, Math.max(0, Number(state.settings.volume ?? 0.7)));
      syncVideoUi(s, vid);
      applySmartFraming(s, s._video, vid);
    });
  }

  function saveSettings() {
    if (FEATURES && FEATURES.save) FEATURES.save(state.settings);
    else localStorage.setItem("dg-settings", JSON.stringify(state.settings));
  }

  function loadSettings() {
    if (FEATURES && FEATURES.load) state.settings = FEATURES.load();
    else {
      try {
        const raw = localStorage.getItem("dg-settings");
        if (raw) Object.assign(state.settings, JSON.parse(raw));
      } catch {}
    }
  }

  /* ---------------- 个人页 ---------------- */
  // 数据驱动的「我的」分栏：新增一栏只需在这里加一条，渲染和分页自动复用。
  const ME_TABS = [
    {
      id: "works",
      key: "meWorks",
      label: "作品",
      icon: "play",
      emptyTitle: "还没有发布作品",
      emptyDesc: "在抖音发布视频后，这里会同步显示。",
      fetch: (s, me) => api(`/api/user?sec=${encodeURIComponent(me.uid)}&cursor=${s.cursor}`),
    },
    {
      id: "liked",
      key: "meLiked",
      label: "喜欢",
      icon: "heart",
      emptyTitle: "还没有喜欢的视频",
      emptyDesc: "在视频上点心，就会出现在这里。",
      fetch: (s, me) => withTimeout(
        api(`/api/liked?sec=${encodeURIComponent(me.uid)}&cursor=${s.cursor}`),
        12000,
        "「喜欢」列表响应超时，请稍后重试"
      ),
    },
    {
      id: "collected",
      key: "meCollected",
      label: "收藏",
      icon: "bookmark",
      emptyTitle: "还没有收藏的视频",
      emptyDesc: "在视频上点收藏，就会出现在这里。",
      fetch: (s) => withTimeout(
        state.collectionFolder
          ? api(`/api/collect-videos?folder=${encodeURIComponent(state.collectionFolder)}&cursor=${s.cursor}`)
          : api(`/api/collection?cursor=${s.cursor}`),
        12000,
        "「收藏」列表响应超时，请稍后重试"
      ),
    },
    {
      id: "history",
      key: "meHistory",
      label: "历史",
      icon: "eye",
      emptyTitle: "还没有观看记录",
      emptyDesc: "看过的视频会按时间出现在这里。",
      fetch: (s) => withTimeout(
        api(`/api/history?cursor=${s.cursor}`),
        12000,
        "「历史」列表响应超时，请稍后重试"
      ),
    },
  ];
  const ME_TAB_BY_ID = new Map(ME_TABS.map((t) => [t.id, t]));

  function meTabConfig(tab = state.meTab) {
    return ME_TAB_BY_ID.get(tab) || ME_TABS[0];
  }

  function meStore(tab = state.meTab) {
    return state[meTabConfig(tab).key];
  }

  function resetCollectedGrid() {
    const s = state.meCollected;
    s.list = [];
    s.cursor = 0;
    s.hasMore = true;
    s.loaded = false;
    s.error = null;
  }

  async function loadCollectionFolders({ reset = false } = {}) {
    const f = state.collectionFolders;
    if (f.loading) return;
    if (!reset && (f.loaded || !f.hasMore)) return;
    if (!state.loggedIn) return;
    if (reset) {
      f.list = [];
      f.cursor = 0;
      f.hasMore = true;
      f.loaded = false;
      f.error = null;
    }
    f.loading = true;
    renderFolderStrip();
    try {
      const d = await api(`/api/collects?cursor=${f.cursor}`);
      const seen = new Set(f.list.map((x) => x.id));
      f.list = f.list.concat(d.list.filter((x) => x.id && !seen.has(x.id)));
      f.cursor = d.cursor;
      f.hasMore = d.hasMore;
      f.loaded = true;
      f.error = null;
    } catch (e) {
      f.error = e;
      f.hasMore = false;
    } finally {
      f.loading = false;
      if (state.meTab === "collected") renderFolderStrip();
    }
  }

  function folderChipHtml(folder) {
    const cover = folder.cover
      ? `<span class="folder-cover"><img src="${escapeHtml(folder.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></span>`
      : `<span class="folder-cover">${ICON("bookmark")}</span>`;
    return `<button class="folder-chip ${state.collectionFolder === folder.id ? "is-active" : ""}" data-folder="${escapeHtml(folder.id)}">
      ${cover}
      <span class="folder-meta"><span class="folder-name">${escapeHtml(folder.name)}</span><span class="folder-count">${fmtCount(folder.total)} 条</span></span>
    </button>`;
  }

  function renderFolderStrip() {
    const strip = $("#folder-strip");
    if (!strip) return;
    if (isAuthorProfile() || state.meTab !== "collected") {
      strip.hidden = true;
      strip.innerHTML = "";
      return;
    }
    const f = state.collectionFolders;
    const parts = [`<button class="folder-chip ${state.collectionFolder ? "" : "is-active"}" data-folder="">
      <span class="folder-cover">${ICON("grid")}</span>
      <span class="folder-meta"><span class="folder-name">全部收藏</span><span class="folder-count">${fmtCount(state.meCollected.list.length)} 条已加载</span></span>
    </button>`];
    parts.push(...f.list.map(folderChipHtml));
    parts.push(`<button class="folder-chip folder-manage-chip" data-folders-manage type="button"><span class="folder-cover">${ICON("settings")}</span><span class="folder-meta"><span class="folder-name">管理</span><span class="folder-count">新建 / 改名 / 删除</span></span></button>`);
    if (f.loading && !f.list.length) parts.push(`<span class="folder-strip-note">正在读取收藏夹…</span>`);
    else if (f.error) parts.push(`<span class="folder-strip-note">${f.error.code === "NEED_LOGIN" ? "登录后可查看收藏夹" : "收藏夹读取失败"}</span>`);
    if (f.hasMore) parts.push(`<button class="folder-more" data-folders-more>更多收藏夹</button>`);
    strip.hidden = false;
    strip.innerHTML = parts.join("");
  }

  function selectCollectionFolder(id) {
    id = String(id || "");
    if (id === state.collectionFolder) return;
    state.collectionFolder = id;
    resetCollectedGrid();
    renderFolderStrip();
    renderProfileTabs();
    renderMeGrid();
    loadMeContent();
  }

  /* ---------------- 收藏到收藏夹 ---------------- */
  function collectFolderOption(id, name, count, cover, active) {
    const art = cover
      ? `<span class="folder-cover"><img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></span>`
      : `<span class="folder-cover">${ICON(id ? "bookmark" : "grid")}</span>`;
    const note = count == null ? "" : `<span class="folder-count">${fmtCount(count)} 条</span>`;
    return `<button type="button" class="folder-chip ${active ? "is-active" : ""}" data-collect-folder="${escapeHtml(id)}">
      ${art}
      <span class="folder-meta"><span class="folder-name">${escapeHtml(name)}</span>${note}</span>
    </button>`;
  }

  function renderCollectList() {
    const box = $("#collect-list");
    if (!box) return;
    const f = state.collectionFolders;
    const pick = state.collectPick;
    const isMove = pick.mode === "move";
    const folders = f.list.filter((folder) => !(isMove && state.collectionFolder && folder.id === state.collectionFolder));
    const rows = isMove ? [] : [collectFolderOption("", "默认收藏夹", null, null, pick.folder === "")];
    rows.push(...folders.map((folder) =>
      collectFolderOption(folder.id, folder.name, folder.total, folder.cover, pick.folder === folder.id)
    ));
    if (f.loading && !f.list.length) rows.push(`<div class="collect-loading">正在读取收藏夹…</div>`);
    else if (f.error) rows.push(`<div class="collect-empty">${f.error.code === "NEED_LOGIN" ? "登录后可选择收藏夹" : "收藏夹读取失败，请稍后重试"}</div>`);
    else if (!f.list.length && f.loaded) rows.push(`<div class="collect-empty">${isMove ? "还没有可移动到的收藏夹，先在管理里新建一个" : "暂无其他收藏夹，可先收藏到默认收藏夹"}</div>`);
    box.innerHTML = rows.join("");
    box.setAttribute("aria-busy", f.loading ? "true" : "false");
    const btn = $("#collect-confirm");
    if (btn) {
      btn.disabled = !!pick.busy || (isMove && !pick.folder);
      btn.textContent = pick.busy ? "处理中…" : isMove ? "移动到该收藏夹" : pick.folder ? "添加至收藏夹" : "收藏到默认收藏夹";
    }
  }

  async function ensureCollectFolders() {
    if (!state.loggedIn) { renderCollectList(); return; }
    if (!state.collectionFolders.loaded && !state.collectionFolders.loading) {
      await loadCollectionFolders({ reset: true });
    }
    if (!$("#collect-modal").classList.contains("is-hidden")) renderCollectList();
  }

  function openCollectPicker(v) {
    if (!v) return;
    if (state.collected.has(v.id)) { uncollectVideo(v); return; }
    if (!state.loggedIn) { toast("登录后才能收藏视频", "error"); return; }
    state.collectPick = { video: v, folder: "", busy: false, mode: "collect" };
    const desc = $("#collect-video-desc");
    if (desc) desc.textContent = v.desc ? `选择收藏夹：${v.desc.slice(0, 60)}` : "";
    renderCollectList();
    openModal("collect-modal");
    ensureCollectFolders();
  }

  function markCollected(v, on) {
    if (!v) return;
    if (on) state.collected.add(v.id); else state.collected.delete(v.id);
    resetCollectedGrid();
    const slide = slides.find((s) => s.dataset.id === v.id);
    if (!slide) return;
    const btn = $(`[data-act="collect"]`, slide);
    if (btn) btn.classList.toggle("is-on", on);
    const count = $(`[data-count="collect"]`, slide);
    if (count) count.textContent = fmtCount(v.stats.collect + (on ? 1 : 0));
  }

  async function collectVideo(v, folderId) {
    if (!v) return false;
    const folder = folderId ? state.collectionFolders.list.find((f) => f.id === folderId) : null;
    await nativePost(DGX.PATHS.collect(), { aweme_id: v.id, action: 1, aweme_type: v.awemeType || 0 });
    markCollected(v, true);
    if (!folderId) { toast("已收藏"); return true; }
    try {
      await nativePost(DGX.PATHS.collectMove(v.id, folderId, folder ? folder.name : "", "0"), {});
      toast("视频收藏成功，可以在「我的」主页-收藏夹查看");
    } catch {
      toast("已收藏到默认收藏夹，但移动到指定收藏夹失败", "error");
    }
    return true;
  }

  async function uncollectVideo(v) {
    if (!v) return;
    if (!state.loggedIn) { toast("登录后才能取消收藏", "error"); return; }
    try {
      await nativePost(DGX.PATHS.collect(), { aweme_id: v.id, action: 0, aweme_type: v.awemeType || 0 });
      markCollected(v, false);
      toast("已取消收藏");
    } catch (e) {
      toast(e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403 ? "登录后才能取消收藏" : e.message || "取消收藏失败", "error");
    }
  }

  async function confirmCollect() {
    const pick = state.collectPick;
    if (!pick.video || pick.busy) return;
    if (pick.mode === "move") {
      if (!pick.folder) { toast("请选择要移动到的收藏夹"); return; }
      pick.busy = true;
      renderCollectList();
      try {
        await moveCollectedVideo(pick.video, pick.folder);
        closeModal("collect-modal");
        state.collectPick = { video: null, folder: "", busy: false, mode: "collect" };
      } catch (e) {
        toast(e.message || "移动失败，请稍后重试", "error");
      } finally {
        pick.busy = false;
        renderCollectList();
      }
      return;
    }
    pick.busy = true;
    renderCollectList();
    try {
      await collectVideo(pick.video, pick.folder);
      closeModal("collect-modal");
      state.collectPick = { video: null, folder: "", busy: false, mode: "collect" };
      if (state.meTab === "collected") { resetCollectedGrid(); loadCollectionFolders({ reset: true }); loadMeContent(); }
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能收藏视频" : e.message || "收藏失败，请稍后重试", "error");
    } finally {
      pick.busy = false;
      renderCollectList();
    }
  }

  /* ---------------- 观看数据 ---------------- */
  function fmtWatchTime(sec) {
    const n = Math.max(0, Number(sec) || 0);
    if (n >= 3600) return (n / 3600).toFixed(n >= 36000 ? 0 : 1) + " 小时";
    if (n >= 60) return Math.round(n / 60) + " 分钟";
    return Math.round(n) + " 秒";
  }
  function statCardHtml(label, value, hint) {
    return `<div class="stat-card"><b>${escapeHtml(value)}</b><span>${escapeHtml(label)}</span>${hint ? `<i>${escapeHtml(hint)}</i>` : ""}</div>`;
  }
  function openStats() {
    renderStats();
    openModal("stats-modal");
  }
  function aggregateBy(list, keyFn) {
    const m = new Map();
    for (const e of list) {
      const sec = Math.min(Number(e.t) || 0, Number(e.d) || 0);
      for (const k of keyFn(e)) {
        if (!k) continue;
        const o = m.get(k) || { name: k, count: 0, sec: 0 };
        o.count += 1;
        o.sec += sec;
        m.set(k, o);
      }
    }
    return [...m.values()].sort((a, b) => b.sec - a.sec || b.count - a.count);
  }
  function prefRowsHtml(rows, limit) {
    if (!rows.length) return "";
    const top = rows.slice(0, limit);
    const max = top[0].sec || top[0].count || 1;
    return top.map((r) => {
      const val = r.sec > 0 ? r.sec : r.count;
      const pct = Math.max(4, Math.round((val / max) * 100));
      return `<div class="stats-pref"><span class="stats-pref-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</span><i class="stats-bar"><i style="width:${pct}%"></i></i><em>${r.count} 条 · ${fmtWatchTime(r.sec)}</em></div>`;
    }).join("");
  }
  function renderStats() {
    const cards = $("#stats-cards");
    const breakdown = $("#stats-breakdown");
    const recentBox = $("#stats-recent");
    if (!cards || !recentBox) return;
    const list = [...progressStore.entries()].map(([id, rec]) => ({ id, ...rec }));
    let totalSec = 0, done = 0, cont = 0;
    for (const e of list) {
      totalSec += Math.min(Number(e.t) || 0, Number(e.d) || 0);
      const p = e.d ? (Number(e.t) || 0) / e.d : 0;
      if (p >= 0.9) done++; else if (p > 0.05) cont++;
    }
    const watched = Math.max(state.history.ids.size, list.length);
    cards.innerHTML =
      statCardHtml("看过内容", fmtCount(watched), "本机记录") +
      statCardHtml("累计时长", fmtWatchTime(totalSec), "已播放部分") +
      statCardHtml("看到结尾", fmtCount(done), list.length ? Math.round((done / list.length) * 100) + "%" : "—") +
      statCardHtml("进行中", fmtCount(cont), "可继续观看");

    if (breakdown) {
      const tags = aggregateBy(list, (e) => (Array.isArray(e.tags) ? e.tags : []));
      breakdown.innerHTML = tags.length
        ? prefRowsHtml(tags, 12)
        : `<div class="stats-empty">多看几条，这里会按话题显示你常看哪类内容。</div>`;
    }

    const recent = list.filter((e) => e.at).sort((a, b) => b.at - a.at).slice(0, 8);
    if (!recent.length) {
      recentBox.innerHTML = `<div class="stats-empty">还没有本地观看记录，去推荐里看几条吧。</div>`;
      return;
    }
    recentBox.innerHTML = recent.map((e) => {
      const pct = e.d ? Math.min(100, Math.round((e.t / e.d) * 100)) : 0;
      const tag = e.tags && e.tags[0] ? ` · #${e.tags[0]}` : "";
      return `<button type="button" class="stats-row" data-stats-play="${escapeHtml(e.id)}">
        ${e.cover ? `<img class="stats-thumb" src="${escapeHtml(e.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="stats-thumb"></span>`}
        <span class="stats-copy"><b>${escapeHtml(e.title || "无标题")}</b><span>${escapeHtml(e.author ? "@" + e.author : "未知作者")}${escapeHtml(tag)} · ${pct}%</span><i class="stats-bar"><i style="width:${pct}%"></i></i></span>
      </button>`;
    }).join("");
  }
  async function playFromStats(id) {
    if (!id) return;
    closeModal("stats-modal");
    try {
      const d = await api(`/api/detail?id=${encodeURIComponent(id)}`);
      if (!d.video) { toast("视频暂时无法播放", "error"); return; }
      openFeed([d.video], 0, "discover", "discover");
    } catch (e) {
      toast(e.message || "视频暂时无法播放", "error");
    }
  }

  /* ---------------- 关注 / 粉丝列表 ---------------- */
  function relationSourceUser() {
    return isAuthorProfile() ? (state.author && state.author.user) : state.me;
  }
  function openRelations(kind) {
    if (!state.loggedIn) { toast("登录后才能查看关注和粉丝", "error"); return; }
    const u = relationSourceUser();
    if (!u) { toast("账号资料还没加载好", "error"); return; }
    state.relations = {
      kind: kind === "followers" ? "followers" : "following",
      user: { uid: u.liveUid || "", secUid: u.uid || u.secUid || "" },
      list: [], offset: 0, hasMore: true, loading: false, loaded: false, error: null,
    };
    const title = $("#relations-title");
    if (title) title.textContent = state.relations.kind === "followers" ? "粉丝" : "关注";
    renderRelations();
    openModal("relations-modal");
    loadRelations({ reset: true });
  }
  async function loadRelations({ reset = false } = {}) {
    const r = state.relations;
    if (r.loading) return;
    if (!reset && (!r.hasMore || r.loaded)) return;
    if (reset) { r.list = []; r.offset = 0; r.hasMore = true; r.loaded = false; r.error = null; }
    r.loading = true;
    renderRelations();
    try {
      const d = await api(`/api/relations?kind=${encodeURIComponent(r.kind)}&user_id=${encodeURIComponent(r.user.uid || "")}` +
        `&sec_user_id=${encodeURIComponent(r.user.secUid || "")}&offset=${r.offset || 0}`);
      const seen = new Set(r.list.map((x) => x.id));
      r.list = r.list.concat(d.list.filter((x) => x.id && !seen.has(x.id)));
      r.offset = d.offset || r.offset + d.list.length;
      r.hasMore = !!d.hasMore;
      r.loaded = true;
      r.error = null;
    } catch (e) {
      r.error = e;
      r.hasMore = false;
    } finally {
      r.loading = false;
      renderRelations();
    }
  }
  function relationRowHtml(u) {
    const following = Number(u.followStatus || 0) > 0;
    const canFollow = state.loggedIn && !!u.uid && (!state.me || u.uid !== state.me.liveUid);
    return `<div class="relation-item">
      ${u.avatar ? `<img class="relation-avatar" src="${escapeHtml(u.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="relation-avatar">${escapeHtml(String(u.name || "?").slice(0, 1))}</span>`}
      <div class="relation-main"><b>${escapeHtml(u.name || "抖音用户")}</b><span>${escapeHtml(u.uniqueId ? "@" + u.uniqueId : (u.signature || " "))}</span></div>
      ${canFollow ? `<button type="button" class="btn ${following ? "btn-secondary" : "btn-primary"} btn-sm relation-follow" data-relation-follow data-uid="${escapeHtml(u.uid)}" data-following="${following ? 1 : 0}">${following ? "已关注" : "关注"}</button>` : ""}
    </div>`;
  }
  function renderRelations() {
    const box = $("#relations-list");
    if (!box) return;
    const r = state.relations;
    const more = $("#relations-more");
    if (more) more.style.display = r.hasMore && r.list.length ? "" : "none";
    if (r.loading && !r.list.length) { box.innerHTML = `<div class="relations-loading">正在读取…</div>`; return; }
    if (r.error && !r.list.length) {
      const needLogin = r.error.code === "NEED_LOGIN";
      box.innerHTML = `<div class="empty" style="padding:34px 0 20px"><span class="empty-icon">${ICON(needLogin ? "login" : "x")}</span><h2>${needLogin ? "需要登录" : "读取失败"}</h2><p>${escapeHtml(r.error.message || "接口返回异常")}</p></div>`;
      return;
    }
    if (!r.list.length) { box.innerHTML = `<div class="relations-empty">${r.kind === "followers" ? "还没有粉丝" : "还没有关注任何人"}</div>`; return; }
    box.innerHTML = r.list.map(relationRowHtml).join("");
    if (r.loading) box.insertAdjacentHTML("beforeend", `<div class="relations-loading">正在加载…</div>`);
  }
  async function toggleRelationFollow(btn) {
    const uid = btn && btn.dataset.uid;
    if (!uid) return;
    if (!state.loggedIn) { toast("登录后才能关注", "error"); return; }
    const following = btn.dataset.following === "1";
    btn.disabled = true;
    try {
      const d = await nativePost(DGX.PATHS.followUser(), { user_id: uid, type: following ? 0 : 1 });
      const fs = d && d.follow_status != null ? Number(d.follow_status) : (following ? 0 : 1);
      const now = fs === 1 || fs === 2;
      const item = state.relations.list.find((x) => String(x.uid) === String(uid));
      if (item) item.followStatus = fs;
      btn.dataset.following = now ? "1" : "0";
      btn.textContent = now ? "已关注" : "关注";
      btn.classList.toggle("btn-primary", !now);
      btn.classList.toggle("btn-secondary", now);
      toast(now ? "已关注" : "已取消关注");
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能关注" : e.message || "操作失败，请稍后重试", "error");
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------- 收藏夹管理 ---------------- */
  function openFolderManager() {
    if (!state.loggedIn) { toast("登录后才能管理收藏夹", "error"); return; }
    renderFolderManager();
    openModal("folders-modal");
    if (!state.collectionFolders.loaded && !state.collectionFolders.loading) {
      loadCollectionFolders({ reset: true }).then(renderFolderManager);
    }
  }
  function renderFolderManager() {
    const box = $("#folders-list");
    if (!box) return;
    const f = state.collectionFolders;
    if (!f.list.length) {
      box.innerHTML = `<div class="relations-empty">${f.loading ? "正在读取收藏夹…" : "还没有收藏夹，先新建一个。"}</div>`;
      return;
    }
    box.innerHTML = f.list.map((folder) => `
      <div class="folder-manage-row" data-folder-row="${escapeHtml(folder.id)}">
        <input class="folder-rename-input" type="text" maxlength="30" value="${escapeHtml(folder.name)}" aria-label="收藏夹名称" />
        <span class="folder-manage-count">${fmtCount(folder.total)} 条</span>
        <button type="button" class="btn btn-secondary btn-sm" data-folder-rename="${escapeHtml(folder.id)}">保存</button>
        <button type="button" class="btn btn-ghost btn-sm danger" data-folder-delete="${escapeHtml(folder.id)}">删除</button>
      </div>`).join("");
  }
  async function createFolder() {
    const input = $("#folder-new-name");
    const name = (input && input.value ? input.value : "").trim();
    if (!name) { toast("请输入收藏夹名称"); input?.focus(); return; }
    const btn = $("#folder-create-btn");
    if (btn) btn.disabled = true;
    try {
      await nativeJson(DGX.PATHS.collectsMaintain({ action: 1, name, secret: "" }));
      if (input) input.value = "";
      toast("已新建收藏夹");
      await loadCollectionFolders({ reset: true });
      renderFolderManager();
      renderFolderStrip();
    } catch (e) {
      toast(e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403 ? "登录后才能新建收藏夹" : e.message || "新建失败", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function renameFolder(id) {
    const row = $(`[data-folder-row="${id}"]`);
    const input = row && row.querySelector(".folder-rename-input");
    const name = (input && input.value ? input.value : "").trim();
    if (!name) { toast("名称不能为空"); return; }
    try {
      await nativeJson(DGX.PATHS.collectsMaintain({ collectsId: id, action: 0, name, secret: "" }));
      toast("已重命名");
      await loadCollectionFolders({ reset: true });
      renderFolderManager();
      renderFolderStrip();
    } catch (e) {
      toast(e.message || "重命名失败", "error");
    }
  }
  async function deleteFolder(id, btn) {
    if (!btn.dataset.confirm) {
      btn.dataset.confirm = "1";
      btn.textContent = "确认删除";
      setTimeout(() => { if (btn.isConnected) { delete btn.dataset.confirm; btn.textContent = "删除"; } }, 3000);
      return;
    }
    try {
      await nativeJson(DGX.PATHS.collectsMaintain({ collectsId: id, action: 2 }));
      toast("收藏夹已删除");
      if (state.collectionFolder === id) state.collectionFolder = "";
      await loadCollectionFolders({ reset: true });
      renderFolderManager();
      renderFolderStrip();
      resetCollectedGrid();
      if (state.meTab === "collected") loadMeContent();
    } catch (e) {
      toast(e.message || "删除失败", "error");
    }
  }

  /* ---------------- 移动已收藏视频 ---------------- */
  function openMovePickerById(id) {
    const list = state.meCollected.list || [];
    const v = list.find((x) => x.id === id);
    if (!v) { toast("找不到这条视频", "error"); return; }
    if (!state.loggedIn) { toast("登录后才能移动收藏", "error"); return; }
    if (!state.collectionFolders.list.length) { toast("还没有可移动到的收藏夹，先新建一个"); return; }
    state.collectPick = { video: v, folder: "", busy: false, mode: "move" };
    const desc = $("#collect-video-desc");
    if (desc) desc.textContent = v.desc ? `移动：${v.desc.slice(0, 60)}` : "";
    renderCollectList();
    openModal("collect-modal");
    ensureCollectFolders();
  }
  async function moveCollectedVideo(v, folderId) {
    const folder = state.collectionFolders.list.find((f) => f.id === folderId);
    if (!folder) throw bad("APP", "请选择收藏夹");
    await nativePost(DGX.PATHS.collectMove(v.id, folderId, folder.name, state.collectionFolder || "0"), {});
    toast("已移动到「" + folder.name + "」");
    resetCollectedGrid();
    await loadCollectionFolders({ reset: true });
    renderFolderStrip();
    if (state.meTab === "collected") loadMeContent();
  }

  /* ---------------- 弹幕发送 / 屏蔽 ---------------- */
  function openDanmakuCompose(slide, v) {
    if (!v || v.live || v.kind === "images") { toast("这条内容不支持弹幕"); return; }
    state.danmakuCompose = { v, slide };
    const input = $("#dm-input");
    if (input) input.value = "";
    const block = $("#dm-block-input");
    const words = danmakuBlockWords();
    if (block) block.value = words.join("，");
    const hint = $("#dm-block-hint");
    if (hint) {
      hint.textContent = (state.loggedIn ? "" : "登录后可发送弹幕；") +
        (words.length ? `已屏蔽 ${words.length} 个关键词` : "未设置屏蔽词");
    }
    const sendBtn = $("#dm-send");
    if (sendBtn) sendBtn.disabled = !state.loggedIn;
    openModal("danmaku-modal");
    if (state.loggedIn) setTimeout(() => input?.focus(), 60);
  }
  async function sendDanmaku() {
    const { v, slide } = state.danmakuCompose || {};
    if (!v) return;
    if (!state.loggedIn) { toast("登录后才能发弹幕", "error"); return; }
    const input = $("#dm-input");
    const text = (input && input.value ? input.value : "").trim();
    if (!text) { toast("请输入弹幕内容"); input?.focus(); return; }
    const btn = $("#dm-send");
    if (btn) btn.disabled = true;
    try {
      const video = slide && slide.querySelector("video");
      const ms = Math.round((video ? video.currentTime : 0) * 1000);
      await nativePost(DGX.PATHS.danmakuPost(v.id, ms, text, (state.me && state.me.liveUid) || ""), {});
      if (input) input.value = "";
      closeModal("danmaku-modal");
      toast("弹幕已发送");
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能发弹幕" : e.message || "发送失败，请稍后重试", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  // 视频底部居中的弹幕输入：点/回车直接发送，不再弹窗
  async function sendInlineDanmaku(slide, v) {
    if (!v || v.live || v.kind === "images") return;
    const input = slide && slide.querySelector("[data-dm-input]");
    if (!state.loggedIn) { toast("登录后才能发弹幕", "error"); input?.focus(); return; }
    const text = (input && input.value ? input.value : "").trim();
    if (!text) { input?.focus(); return; }
    const video = slide.querySelector("video");
    const ms = Math.round((video ? video.currentTime : 0) * 1000);
    input.disabled = true;
    try {
      await nativePost(DGX.PATHS.danmakuPost(v.id, ms, text, (state.me && state.me.liveUid) || ""), {});
      input.value = "";
      toast("弹幕已发送");
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能发弹幕" : e.message || "发送失败，请稍后重试", "error");
    } finally {
      input.disabled = false;
      input?.focus();
    }
  }
  function saveDanmakuBlockFromInput() {
    const raw = ($("#dm-block-input") && $("#dm-block-input").value) || "";
    const words = saveDanmakuBlockWords(raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean));
    danmakuCache.clear();
    const cur = slides[activeIndex];
    if (cur && cur._video) setupDanmaku(cur, cur._video);
    const hint = $("#dm-block-hint");
    if (hint) hint.textContent = words.length ? `已屏蔽 ${words.length} 个关键词` : "未设置屏蔽词";
    toast("屏蔽词已保存");
  }

  function profileTabsHtml() {    return ME_TABS.map((t) => `
      <button class="pill ${state.meTab === t.id ? "is-active" : ""}" data-me-tab="${t.id}">${t.label}<b>${state[t.key].list.length}</b></button>
    `).join("");
  }

  function renderProfileTabs() {
    const tabs = $("#profile-tabs");
    if (!tabs) return;
    // 作者主页没有「作品/喜欢/收藏」分栏，只展示该作者作品
    tabs.hidden = isAuthorProfile();
    tabs.innerHTML = tabs.hidden ? "" : profileTabsHtml();
  }

  function renderMeGrid() {
    const grid = $("#me-grid");
    if (!grid) return;
    const cfg = meTabConfig();
    const s = meStore(cfg.id);
    grid.setAttribute("aria-busy", s.loading ? "true" : "false");
    if (s.loading && !s.list.length) {
      grid.innerHTML = skeletonMarkup(8);
      return;
    }
    if (s.error) {
      const needLogin = s.error.code === "NEED_LOGIN";
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON(needLogin ? "login" : "x")}</span>
        <h2>${needLogin ? "需要登录" : escapeHtml(cfg.label + "读取失败")}</h2>
        <p>${escapeHtml(s.error.message || "接口返回异常")}</p>
        ${needLogin
          ? `<button class="btn btn-primary" data-action="login">${ICON("login")}立即登录</button>`
          : `<button class="btn btn-primary" data-action="retry-me">${ICON("refresh")}重试</button>`}
      </div>`;
      return;
    }
    if (!s.list.length) {
      const emptyTitle = cfg.id === "collected" && state.collectionFolder ? "这个收藏夹还是空的" : cfg.emptyTitle;
      const emptyDesc = cfg.id === "collected" && state.collectionFolder ? "换个收藏夹，或去精选看看新的内容。" : cfg.emptyDesc;
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON(cfg.icon)}</span>
        <h2>${escapeHtml(emptyTitle)}</h2>
        <p>${escapeHtml(emptyDesc)}</p>
        <button class="btn btn-secondary" data-nav="discover">${ICON("compass")}去精选看看</button>
      </div>`;
      return;
    }
    grid.innerHTML = s.list.map((v, i) => cardHtml(v, i, false, { move: cfg.id === "collected" })).join("");
    fadeInCardImages(grid);
  }

  function isAuthorProfile() {
    return state.profileMode === "author";
  }

  // 从作者主页离开到其他主视图时清掉作者态，避免「我的」页残留别人的资料
  function leaveAuthorMode() {
    if (!isAuthorProfile()) return;
    state.profileMode = "me";
    state.authorOrigin = null;
  }

  // 离开搜索态：切到主标签时清掉，避免返回时又落回搜索结果、标题/导航也残留
  function clearSearchMode() {
    if (!state.search.active) return;
    state.search.active = false;
    hideSearchSug();
    setPageTitle(null);
    renderSearchTabs();
  }

  function renderProfile() {
    if (isAuthorProfile()) { renderAuthorProfile(); return; }
    const empty = $("#profile-empty");
    const card = $("#profile-card");
    if (!empty || !card) return;
    if (!state.loggedIn) {
      empty.classList.remove("is-hidden");
      card.classList.add("is-hidden");
      return;
    }
    empty.classList.add("is-hidden");
    card.classList.remove("is-hidden");
    const head = $("#profile-head");
    const u = state.me;
    if (!head) return;
    if (!u) {
      head.innerHTML = `<div class="profile-loading"><span class="loader"><svg><use href="#i-loader"/></svg></span>正在读取账号资料…</div>`;
      return;
    }
    head.innerHTML = `
      <div class="profile-head">
        ${u.avatar ? `<button type="button" class="profile-avatar" data-profile-avatar data-user-uid="${escapeHtml(u.liveUid || "")}" title="查看头像"><img src="${escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" /></button>` : ""}
        <div class="profile-info">
          <h2>${escapeHtml(u.name || "抖音用户")}</h2>
          <p>${escapeHtml(u.signature || (u.uniqueId ? "@" + u.uniqueId : "已连接抖音账号"))}</p>
          <div class="profile-stats">
            <div><b>${fmtCount(u.stats.works)}</b><span>作品</span></div>
            <button type="button" class="profile-stat-btn" data-relations="followers"><b>${fmtCount(u.stats.followers)}</b><span>粉丝</span></button>
            <button type="button" class="profile-stat-btn" data-relations="following"><b>${fmtCount(u.stats.following)}</b><span>关注</span></button>
            <div><b>${fmtCount(u.stats.likes)}</b><span>获赞</span></div>
          </div>
        </div>
      </div>`;
    markProfileAvatarLive(head, u.liveUid);
    renderProfileTabs();
    renderFolderStrip();
    const f = state.collectionFolders;
    if (state.meTab === "collected" && !f.loaded && !f.loading && !f.error) loadCollectionFolders();
    renderMeGrid();
    const s = meStore();
    if (state.view === "profile" && !s.loaded && !s.loading) loadMeContent();
  }

  /* ---------------- 作者主页 ---------------- */
  function renderAuthorProfile() {
    const empty = $("#profile-empty");
    const card = $("#profile-card");
    if (!empty || !card) return;
    empty.classList.add("is-hidden");
    card.classList.remove("is-hidden");
    const head = $("#profile-head");
    if (head) {
      const a = state.author;
      const u = a.user;
      const back = `<div class="author-toolbar">
        <button class="btn btn-secondary btn-sm" data-action="close-author">${ICON("arrow-left")}返回视频</button>
        <span class="eyebrow">CREATOR · 作者主页</span>
      </div>`;
      if (!u) {
        const err = a.error;
        head.innerHTML = `${back}${err
          ? `<div class="empty" style="padding:40px 0 30px"><span class="empty-icon">${ICON("x")}</span><h2>作者主页读取失败</h2><p>${escapeHtml(err.message || "接口返回异常")}</p><button class="btn btn-secondary" data-action="retry-author">${ICON("refresh")}重试</button></div>`
          : `<div class="profile-loading"><span class="loader"><svg><use href="#i-loader"/></svg></span>正在读取作者主页…</div>`}`;
      } else {
        const following = Number(u.followStatus) === 1 || Number(u.followStatus) === 2;
        const canFollow = state.loggedIn && !!u.liveUid && (!state.me || !state.me.liveUid || state.me.liveUid !== u.liveUid);
        head.innerHTML = `${back}
          <div class="profile-head">
            ${u.avatar ? `<button type="button" class="profile-avatar" data-profile-avatar data-user-uid="${escapeHtml(u.liveUid || "")}" title="查看头像"><img src="${escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" /></button>` : ""}
            <div class="profile-info">
              <h2>${escapeHtml(u.name || "抖音用户")}</h2>
              <p>${escapeHtml(u.signature || (u.uniqueId ? "@" + u.uniqueId : "作者主页"))}</p>
              <div class="profile-stats">
                <div><b>${fmtCount(u.stats.works)}</b><span>作品</span></div>
                <button type="button" class="profile-stat-btn" data-relations="followers"><b>${fmtCount(u.stats.followers)}</b><span>粉丝</span></button>
                <button type="button" class="profile-stat-btn" data-relations="following"><b>${fmtCount(u.stats.following)}</b><span>关注</span></button>
                <div><b>${fmtCount(u.stats.likes)}</b><span>获赞</span></div>
              </div>
              ${canFollow ? `<div class="author-actions"><button class="btn ${following ? "btn-secondary" : "btn-primary"} btn-sm" data-action="toggle-follow" data-uid="${escapeHtml(u.liveUid)}" data-following="${following ? 1 : 0}">${following ? ICON("check") + "已关注" : "关注"}</button></div>` : ""}
            </div>
          </div>`;
        markProfileAvatarLive(head, u.liveUid);
      }
    }
    renderProfileTabs();
    renderFolderStrip();
    renderAuthorGrid();
    const s = state.userWorks;
    if (state.view === "profile" && state.author.user && !s.loaded && !s.loading) loadAuthorWorks();
  }

  async function toggleFollow(btn) {
    const uid = btn && btn.dataset.uid;
    if (!uid) return;
    if (!state.loggedIn) { toast("登录后才能关注", "error"); return; }
    const following = btn.dataset.following === "1";
    const targetType = following ? 0 : 1;
    btn.disabled = true;
    try {
      const d = await nativePost(DGX.PATHS.followUser(), { user_id: uid, type: targetType });
      const fs = d && d.follow_status != null ? Number(d.follow_status) : targetType;
      const now = fs === 1 || fs === 2;
      const u = state.author.user;
      if (u) {
        if (now !== following) {
          if (u.stats) u.stats.followers = Math.max(0, Number(u.stats.followers || 0) + (now ? 1 : -1));
        }
        u.followStatus = fs;
      }
      toast(now ? "已关注" : "已取消关注");
      renderAuthorProfile();
    } catch (e) {
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能关注" : e.message || "操作失败，请稍后重试", "error");
      btn.disabled = false;
    }
  }

  async function toggleCommentLike(btn) {
    const cid = btn && btn.dataset.cid;
    const video = state.comments.video;
    if (!cid || !video) return;
    if (!state.loggedIn) { toast("登录后才能点赞", "error"); return; }
    const wasOn = btn.dataset.digg === "1";
    const on = !wasOn;
    const base = Number(btn.dataset.count || 0) || 0;
    const countEl = btn.querySelector(".comment-like-count");
    const apply = (active, n) => {
      btn.dataset.digg = active ? "1" : "0";
      btn.dataset.count = String(n);
      btn.classList.toggle("is-on", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      if (countEl) countEl.textContent = fmtCount(n);
    };
    apply(on, Math.max(0, base + (on ? 1 : -1)));
    btn.disabled = true;
    try {
      const d = await nativePost(DGX.PATHS.commentDigg(cid, video.id, on ? 1 : 0), {});
      let serverDigg = on;
      if (d && d.is_digg !== undefined) serverDigg = d.is_digg === 1 || d.is_digg === true;
      else if (d && d.digg_type !== undefined) serverDigg = Number(d.digg_type) === 1;
      if (serverDigg !== on) apply(serverDigg, Math.max(0, base + (serverDigg ? 1 : -1)));
    } catch (e) {
      apply(wasOn, base);
      const needLogin = e.code === "NEED_LOGIN" || e.code === "5" || e.code === 403;
      toast(needLogin ? "登录后才能点赞" : e.message || "操作失败，请稍后重试", "error");
    } finally {
      btn.disabled = false;
    }
  }

  function renderAuthorGrid() {
    const grid = $("#me-grid");
    if (!grid) return;
    const s = state.userWorks;
    grid.setAttribute("aria-busy", s.loading ? "true" : "false");
    if (s.loading && !s.list.length) { grid.innerHTML = skeletonMarkup(8); return; }
    if (s.error) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON("x")}</span>
        <h2>作品读取失败</h2>
        <p>${escapeHtml(s.error.message || "接口返回异常")}</p>
        <button class="btn btn-secondary" data-action="retry-author-works">${ICON("refresh")}重试</button>
      </div>`;
      return;
    }
    if (!s.list.length) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <span class="empty-icon">${ICON("play")}</span>
        <h2>还没有发布作品</h2>
        <p>这位作者暂时没有公开作品。</p>
      </div>`;
      return;
    }
    grid.innerHTML = s.list.map((v, i) => cardHtml(v, i)).join("");
    fadeInCardImages(grid);
  }

  async function loadAuthorProfile() {
    const a = state.author;
    if (!a.secUid || a.loading) return;
    a.loading = true;
    a.error = null;
    const sec = a.secUid;
    renderAuthorProfile();
    try {
      const d = await api(`/api/profile?sec=${encodeURIComponent(sec)}`);
      if (state.profileMode !== "author" || state.author.secUid !== sec) return;
      state.author.user = d.user;
    } catch (e) {
      if (state.profileMode === "author" && state.author.secUid === sec) state.author.error = e;
    } finally {
      a.loading = false;
      if (state.profileMode === "author" && state.author.secUid === sec) {
        renderAuthorProfile();
        if (state.author.user && state.view === "profile") loadAuthorWorks();
      }
    }
  }

  async function loadAuthorWorks({ reset = false } = {}) {
    const a = state.author;
    const s = state.userWorks;
    if (!a.secUid || s.loading) return;
    if (!reset && (s.loaded || !s.hasMore)) return;
    if (reset) {
      s.list = [];
      s.cursor = 0;
      s.hasMore = true;
      s.loaded = false;
      s.error = null;
    }
    const sec = a.secUid;
    s.loading = true;
    renderAuthorGrid();
    try {
      const d = await api(`/api/user?sec=${encodeURIComponent(sec)}&cursor=${s.cursor}`);
      if (state.profileMode !== "author" || state.author.secUid !== sec) return;
      const seen = new Set(s.list.map((v) => v.id));
      s.list = s.list.concat(dedupeVideos(d.list).filter((v) => !seen.has(v.id)));
      s.cursor = d.cursor;
      s.hasMore = d.hasMore;
      s.loaded = true;
      s.error = null;
    } catch (e) {
      if (state.profileMode === "author" && state.author.secUid === sec) {
        s.error = e;
        s.hasMore = false;
      }
    } finally {
      s.loading = false;
      if (state.profileMode === "author" && state.author.secUid === sec) renderAuthorGrid();
    }
  }

  function openAuthorProfile(v) {
    const sec = v && v.author && v.author.secUid;
    if (!sec) { toast("作者主页暂不可用", "error"); return; }
    state.authorOrigin = {
      list: currentFeed,
      index: Math.max(0, activeIndex),
      mode: state.feed.mode,
      returnView: state.feedReturn,
      domMode: state.feed.domMode,
    };
    state.profileMode = "author";
    state.author = { secUid: sec, user: null, loading: false, error: null };
    state.userWorks = { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null };
    showView("profile");
    loadAuthorProfile();
  }

  // 从搜索结果直接打开某用户主页（不沿用沉浸流的来源，关闭后回到搜索）
  function openUserProfile(secUid) {
    if (!secUid) { toast("用户主页暂不可用", "error"); return; }
    state.authorOrigin = null;
    state.profileMode = "author";
    state.author = { secUid, user: null, loading: false, error: null };
    state.userWorks = { list: [], cursor: 0, hasMore: true, loading: false, loaded: false, error: null };
    showView("profile");
    loadAuthorProfile();
  }

  function closeAuthorProfile() {    const origin = state.authorOrigin;
    state.profileMode = "me";
    state.authorOrigin = null;
    if (origin && origin.list && origin.list.length && origin.list === currentFeed && slides.length) {
      showView("feed");
      resumeFeed();
      return;
    }
    if (origin && origin.list && origin.list.length) {
      openFeed(origin.list, Math.min(origin.index || 0, origin.list.length - 1), origin.mode, origin.returnView);
      return;
    }
    showView("discover");
  }

  async function loadMeContent({ reset = false } = {}) {
    if (!state.loggedIn) return;
    if (!state.me) { await loadMe(); if (!state.me) return; }
    const cfg = meTabConfig();
    const s = meStore(cfg.id);
    if (s.loading) return;
    if (!reset && (!s.hasMore || s.loaded && !s.list.length)) return;
    if (reset) {
      s.list = [];
      s.cursor = 0;
      s.hasMore = true;
      s.error = null;
      renderMeGrid();
    }
    if (!state.me.uid) {
      s.error = bad("APP", "账号信息不完整，请重新登录");
      s.hasMore = false;
      renderMeGrid();
      return;
    }
    s.loading = true;
    renderMeGrid();
    try {
      const d = await cfg.fetch(s, state.me);
      const seen = new Set(s.list.map((v) => v.id));
      s.list = s.list.concat(dedupeVideos(d.list).filter((v) => !seen.has(v.id)));
      s.cursor = d.cursor;
      s.hasMore = d.hasMore;
      s.loaded = true;
      s.error = null;
    } catch (e) {
      s.error = e;
      s.hasMore = false;
    } finally {
      s.loading = false;
      renderProfileTabs();
      if (state.meTab === "collected") renderFolderStrip();
      renderMeGrid();
    }
  }

  function setMeTab(tab) {
    if (!ME_TAB_BY_ID.has(tab) || tab === state.meTab) return;
    state.meTab = tab;
    renderProfileTabs();
    renderFolderStrip();
    if (tab === "collected" && !state.collectionFolders.loaded && !state.collectionFolders.loading) loadCollectionFolders();
    renderMeGrid();
    const s = meStore(tab);
    if (!s.loaded && !s.loading) loadMeContent();
  }

  /* ---------------- 关注流 ---------------- */
  function markNav(name) {
    $$(".nav-item[data-nav]").forEach((b) => b.classList.toggle("is-active", b.dataset.nav === name));
  }

  function showFollowingMessage(html) {
    const box = $("#following-empty");
    if (!box) return;
    box.innerHTML = html;
    box.classList.remove("is-hidden");
  }

  async function openFollowing({ reset = false } = {}) {
    const s = state.following;
    if (reset) {
      s.list = [];
      s.cursor = 0;
      s.index = 0;
      s.currentId = "";
      s.hasMore = true;
      s.loaded = false;
      s.error = null;
    }
    // 关注流仍在屏幕上（只是切到了别的页面）：原地继续
    if (!reset && slides.length && state.feed.domMode === "following") {
      showView("feed");
      state.feed.mode = "following";
      markNav("following");
      resumeFeed();
      return;
    }
    if (s.list.length) {
      let at = 0;
      if (s.currentId) {
        const i = s.list.findIndex((v) => v.id === s.currentId);
        if (i >= 0) at = i;
      }
      openFeed(s.list, at, "following", "discover");
      markNav("following");
      return;
    }
    showView("following");
    showFollowingMessage(`<div class="profile-loading"><span class="loader"><svg><use href="#i-loader"/></svg></span>正在读取关注流…</div>`);
    if (s.loading) return;
    s.loading = true;
    // 首次运行先等历史索引就绪（最多 3 秒）；已有缓存就后台刷新
    if (state.loggedIn) {
      if (!state.history.ids.size) {
        await withTimeout(refreshHistoryIndex({ force: true, maxPages: 3 }), 3000, "历史索引准备超时").catch(() => {});
      } else {
        refreshHistoryIndex().catch(() => {});
      }
    }
    try {
      let d = await api(`/api/follow?cursor=${s.cursor}`);
      const seen = new Set(s.list.map((v) => v.id));
      // 整页都是看过的：继续往下一批翻，最多多取两页
      let fresh = [];
      let guard = 0;
      while (true) {
        fresh = dedupeVideos(d.list || []).filter((v) => !seen.has(v.id) && !hasWatched(v.id));
        s.cursor = d.cursor;
        s.hasMore = d.hasMore;
        if (fresh.length || !d.hasMore || guard >= 2) break;
        guard++;
        await sleep(300);
        d = await api(`/api/follow?cursor=${s.cursor}`);
      }
      s.list = s.list.concat(fresh);
      s.loaded = true;
      s.error = null;
      if (s.list.length) {
        openFeed(s.list, 0, "following", "discover");
        markNav("following");
      } else {
        showFollowingMessage(`<span class="empty-icon">${ICON("users")}</span>
          <h2>关注流暂时为空</h2><p>去关注一些创作者，或先看看精选内容。</p>
          <button class="btn btn-primary" data-nav="discover">${ICON("compass")}去精选看看</button>`);
      }
    } catch (e) {
      s.error = e;
      const login = e.code === "NEED_LOGIN";
      showFollowingMessage(`<span class="empty-icon">${ICON(login ? "login" : "x")}</span>
        <h2>${login ? "关注流需要登录" : "关注流读取失败"}</h2>
        <p>${escapeHtml(login ? "登录后即可查看关注更新。" : e.message)}</p>
        ${login
          ? `<button class="btn btn-primary" data-action="login">${ICON("login")}立即登录</button>`
          : `<button class="btn btn-primary" data-action="retry-following">${ICON("refresh")}重试</button>`}`);
    } finally {
      s.loading = false;
    }
  }

  async function loadMoreFollowing({ silent = false } = {}) {
    const s = state.following;
    if (s.loading) return;
    if (!s.hasMore) { if (!silent) toast("已经是最后一条了"); return; }
    s.loading = true;
    try {
      const d = await api(`/api/follow?cursor=${s.cursor}`);
      const seen = new Set(s.list.map((v) => v.id));
      const fresh = dedupeVideos(d.list).filter((v) => !seen.has(v.id) && !hasWatched(v.id));
      s.cursor = d.cursor;
      s.hasMore = d.hasMore;
      if (fresh.length) {
        s.list = s.list.concat(fresh);
        appendFeedItems(fresh);
        if (!silent) toast("已加载更多关注更新");
      } else if (!d.hasMore && !silent) {
        toast("暂时没有更多了");
      }
    } catch (e) {
      if (!silent) toast(e.message, "error");
    } finally {
      s.loading = false;
    }
  }

  /* ---------------- 推荐流 ---------------- */
  function recommendResumeIndex() {
    const target = state.recommend.currentId;
    if (!target) return 0;
    const at = state.recommend.list.findIndex((v) => v.id === target);
    return at >= 0 ? at : 0;
  }

  async function openRecommend({ fresh = false } = {}) {
    const prevView = state.view;
    const revertIfNeeded = () => {
      if (prevView === "feed") return;
      showView(prevView);
      if (prevView === "discover" && !state.feed.list.length && !state.search.active) loadFeed({ reset: true });
    };
    showView("feed");
    markNav("recommend");
    // 沉浸流还保留着推荐内容（只是被切到别的页面）：原地继续，不重建、不重新请求
    if (!fresh && slides.length && state.feed.domMode === "recommend") {
      state.feed.mode = "recommend";
      resumeFeed();
      return;
    }
    // 已经加载过推荐：直接恢复离开时那条视频，不再刷新列表
    if (!fresh && state.recommend.list.length) {
      openFeed(state.recommend.list, recommendResumeIndex(), "recommend", "discover");
      markNav("recommend");
      return;
    }
    const rec = state.recommend;
    if (!fresh && rec.opening) return;
    rec.opening = true;
    const gen = fresh ? ++rec.gen : rec.gen;
    if (fresh) rec.loading = false;
    // 首次运行先等历史索引就绪（最多 3 秒），之后只在后台刷新，不阻塞
    if (state.loggedIn) {
      if (!state.history.ids.size) {
        await withTimeout(refreshHistoryIndex({ force: true, maxPages: 3 }), 3000, "历史索引准备超时").catch(() => {});
      } else {
        refreshHistoryIndex().catch(() => {});
      }
    }
    try {
      let page = rec.page + 1;
      let d;
      let guard = 0;
      while (true) {
        try {
          d = await api(`/api/feed?mode=recommend&page=${page}`);
        } catch (err) {
          if (gen !== rec.gen) return;
          const retryable = err.code === "BAD_JSON" || err.code === "EMPTY";
          // 某个种子可能被风控拒绝；退回 seed 1 再试一次
          if (!retryable || page <= 1) throw err;
          page = 1;
          d = await api(`/api/feed?mode=recommend&page=1`);
        }
        if (gen !== rec.gen) return;
        if (!d.list || !d.list.length) break;
        // 整批都是看过的视频：继续取下一页，避免开出一个空白推荐流
        if (d.list.some((v) => !hasWatched(v.id)) || guard >= 2 || d.hasMore !== true) break;
        guard++;
        page++;
        await sleep(300);
      }
      rec.list = (d.list || []).filter((v) => !hasWatched(v.id));
      setRecommendPage(page);
      rec.index = 0;
      rec.currentId = (rec.list[0] && rec.list[0].id) || "";
      rec.hasMore = d.hasMore === true || rec.list.length > 0;
      rec.failAt = 0;
      if (!rec.list.length) {
        toast("推荐流暂时为空", "error");
        revertIfNeeded();
        return;
      }
      openFeed(rec.list, 0, "recommend", "discover", { quiet: true });
      markNav("recommend");
      fillRecommend();
    } catch (err) {
      if (gen === rec.gen) {
        rec.failAt = Date.now();
        toast(err.code === "BAD_JSON" || err.code === "EMPTY" ? "推荐接口返回异常，请点刷新重试" : err.message, "error");
        // 没有可显示的推荐内容时不要停留在空的沉浸页，回到点进来之前的页面
        if (!state.recommend.list.length) revertIfNeeded();
      }
    } finally {
      if (gen === rec.gen) rec.opening = false;
    }
  }

  /* ---------------- 交互绑定 ---------------- */
  function bind() {
    root().addEventListener("click", async (e) => {
      if (!e.target.closest(".search") && sug.items.length) hideSearchSug();
      const nav = e.target.closest("[data-nav]");
      if (nav) {
        e.preventDefault();
        const name = nav.dataset.nav;
        if (name === "discover") {
          leaveAuthorMode();
          state.search.active = false;
          hideSearchSug();
          renderSearchTabs();
          state.feed.mode = "discover";
          setPageTitle(null);
          showView("discover");
          if (!state.feed.list.length) loadFeed({ reset: true });
          else { renderPills(); renderGrid(); }
        } else if (name === "recommend") {
          leaveAuthorMode();
          clearSearchMode();
          await openRecommend();
        } else if (name === "following") {
          leaveAuthorMode();
          clearSearchMode();
          await openFollowing();
        } else if (name === "profile") {
          leaveAuthorMode();
          clearSearchMode();
          if (isAuthorProfile()) { state.profileMode = "me"; state.authorOrigin = null; }
          showView("profile");
        } else if (name === "live") {
          window.open("https://live.douyin.com/?from_nav=1", "_blank", "noopener,noreferrer");
        }
        return;
      }

      const sugPick = e.target.closest("[data-sug]");
      if (sugPick) { e.preventDefault(); chooseSug(sugPick.dataset.sug); return; }

      const sTab = e.target.closest("[data-search-tab]");
      if (sTab) { switchSearchTab(sTab.dataset.searchTab); return; }

      const sView = e.target.closest("[data-search-view]");
      if (sView) { applySearchView(sView.dataset.searchView); return; }

      const sq = e.target.closest("[data-suggest-q]");
      if (sq) { closeSidePanel(); runSearch(sq.dataset.suggestQ || ""); return; }

      const filterPop = $("#search-filter-pop");
      if (filterPop && !filterPop.classList.contains("is-hidden") && !e.target.closest("#search-filter")) {
        filterPop.classList.add("is-hidden");
        const ft = $("[data-filter-toggle]");
        if (ft) ft.setAttribute("aria-expanded", "false");
      }
      const filterToggle = e.target.closest("[data-filter-toggle]");
      if (filterToggle) {
        const open = filterPop && !filterPop.classList.contains("is-hidden");
        if (filterPop) filterPop.classList.toggle("is-hidden", open);
        filterToggle.setAttribute("aria-expanded", String(!open));
        return;
      }
      const sortBtn = e.target.closest("[data-sort]");
      if (sortBtn && state.search.active) {
        state.search.sort = Number(sortBtn.dataset.sort) || 0;
        $$("#search-filter-pop [data-sort]").forEach((b) => b.classList.toggle("is-on", b === sortBtn));
        loadSearch({ reset: true });
        return;
      }
      const pubBtn = e.target.closest("[data-publish]");
      if (pubBtn && state.search.active) {
        state.search.publish = Number(pubBtn.dataset.publish) || 0;
        $$("#search-filter-pop [data-publish]").forEach((b) => b.classList.toggle("is-on", b === pubBtn));
        loadSearch({ reset: true });
        return;
      }

      const moreUsers = e.target.closest("[data-users-more]");
      if (moreUsers) { loadUsers(); return; }

      const liveAvatar = e.target.closest("[data-live-room]");
      // 沉浸流里的头像由 #feed-scroll 自己的点击处理，这里跳过，避免同一次点击进两次直播间
      if (liveAvatar && !liveAvatar.closest(".feed-item")) {
        e.stopPropagation();
        enterUserLive(liveAvatar.dataset.liveRoom, liveAvatar.dataset.userUid, liveInfoFromEl(liveAvatar));
        return;
      }

      const uCard = e.target.closest("[data-user-sec]");
      if (uCard) { openUserProfile(uCard.dataset.userSec); return; }

      // 个人页 / 作者页头像：在播时已由上面的 data-live-room 分支进直播间，其它时候点开看大图
      const profileAv = e.target.closest("[data-profile-avatar]");
      if (profileAv && profileAv.dataset.liveRoom === undefined) {
        const img = profileAv.querySelector("img");
        const lb = $("#lightbox-img");
        if (img && lb) { lb.src = img.src; openModal("image-lightbox"); }
        return;
      }

      const meTab = e.target.closest("[data-me-tab]");
      if (meTab) { setMeTab(meTab.dataset.meTab); return; }

      const relBtn = e.target.closest("[data-relations]");
      if (relBtn) { openRelations(relBtn.dataset.relations); return; }
      if (e.target.closest("[data-folders-manage]")) { openFolderManager(); return; }
      const relFollow = e.target.closest("[data-relation-follow]");
      if (relFollow) { toggleRelationFollow(relFollow); return; }
      const folderRename = e.target.closest("[data-folder-rename]");
      if (folderRename) { renameFolder(folderRename.dataset.folderRename); return; }
      const folderDelete = e.target.closest("[data-folder-delete]");
      if (folderDelete) { deleteFolder(folderDelete.dataset.folderDelete, folderDelete); return; }

      const folder = e.target.closest("[data-folder]");
      if (folder) { selectCollectionFolder(folder.dataset.folder); return; }

      const pickFolder = e.target.closest("[data-collect-folder]");
      if (pickFolder) {
        state.collectPick.folder = pickFolder.dataset.collectFolder || "";
        renderCollectList();
        return;
      }
      if (e.target.closest("[data-folders-more]")) { loadCollectionFolders(); return; }

      const actionEl = e.target.closest("[data-action]");
      const action = actionEl?.dataset.action;
      if (action === "login") { goOriginalLogin(); return; }
      if (action === "toggle-follow") { toggleFollow(actionEl); return; }
      if (action === "retry") { loadFeed({ reset: true }); return; }
      if (action === "retry-following") { openFollowing({ reset: true }); return; }
      if (action === "retry-me") {
        const s = meStore();
        s.error = null;
        loadMeContent({ reset: true });
        return;
      }
      if (action === "profile") {
        leaveAuthorMode();
        clearSearchMode();
        if (isAuthorProfile()) { state.profileMode = "me"; state.authorOrigin = null; }
        showView("profile");
        return;
      }
      if (action === "close-author") { closeAuthorProfile(); return; }
      if (action === "retry-author") { state.author.error = null; loadAuthorProfile(); return; }
      if (action === "retry-author-works") { loadAuthorWorks({ reset: true }); return; }
    });

    $("#feed-back").addEventListener("click", () => {
      backFromFeed();
    });

    $("#refresh-btn").addEventListener("click", () => {
      if (state.view === "feed") {
        if (state.feed.mode === "following") {
          openFollowing({ reset: true });
          return;
        }
        // 只有推荐流用“换一批”刷新；从精选 / 搜索 / 作者作品点进的视频流不能切到推荐
        if (state.feed.mode !== "recommend") return;
        // 刷新时保留已用过的种子页号，请求下一批，避免又拿到同样的视频
        state.recommend.gen += 1;
        state.recommend.loading = false;
        state.recommend.opening = false;
        state.recommend.failAt = 0;
        state.recommend.list = [];
        state.recommend.index = 0;
        state.recommend.currentId = "";
        state.recommend.hasMore = true;
        openRecommend({ fresh: true });
      } else if (state.view === "following") {
        openFollowing({ reset: true });
      } else if (state.view === "profile") {
        renderProfile();
        if (state.meTab === "collected") loadCollectionFolders({ reset: true });
        loadMeContent({ reset: true });
      } else if (state.search.active) {
        if (state.search.tab === "user") loadUsers({ reset: true });
        else loadSearch({ reset: true });
      } else {
        loadFeed({ reset: true });
      }
    });

    $("#search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = $("#search-input").value.trim();
      if (!q) return;
      runSearch(q);
    });

    const searchInput = $("#search-input");
    const sugBox = $("#search-sug");
    if (sugBox) sugBox.addEventListener("mousedown", (e) => e.preventDefault());
    if (searchInput) {
      searchInput.addEventListener("input", onSearchInput);
      searchInput.addEventListener("focus", () => {
        if (!searchInput.value.trim()) { showSearchHistory(); return; }
        if (sug.items.length) renderSearchSug();
      });
      searchInput.addEventListener("blur", () => setTimeout(() => { if (sug.items.length) hideSearchSug(); }, 160));
      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (sug.items.length) { e.stopPropagation(); hideSearchSug(); }
          return;
        }
        if (!sug.items.length) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          sug.active = (sug.active + 1) % sug.items.length;
          renderSearchSug();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          sug.active = (sug.active - 1 + sug.items.length) % sug.items.length;
          renderSearchSug();
        } else if (e.key === "Enter" && sug.active >= 0) {
          e.preventDefault();
          chooseSug(sug.items[sug.active]);
        }
      });
    }

    $("#grid").addEventListener("click", (e) => {
      const card = e.target.closest(".card");
      if (!card) return;
      const list = filteredList();
      const idx = list.findIndex((v) => v.id === card.dataset.id);
      if (idx >= 0) openFeed(list, idx, "discover");
    });

    bindSpotlight($("#grid"));

    const meGrid = $("#me-grid");
    if (meGrid) {
      meGrid.addEventListener("click", (e) => {
        const mv = e.target.closest("[data-move-video]");
        if (mv) { e.stopPropagation(); openMovePickerById(mv.dataset.moveVideo); return; }
        const card = e.target.closest(".card");
        if (!card) return;
        const list = isAuthorProfile() ? state.userWorks.list : meStore().list;
        const idx = list.findIndex((v) => v.id === card.dataset.id);
        if (idx >= 0) { state.profileFeed = list; openFeed(list, idx, "profile", "profile"); }
      });
      bindSpotlight(meGrid);
    }

    // 卡片悬停静音预览
    bindCardPreview($("#grid"));
    bindCardPreview($("#me-grid"));

    $("#tag-pills").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      state.tag = pill.dataset.tag;
      renderPills();
      renderGrid();
    });

    // 沉浸流内的交互
    $("#feed-scroll").addEventListener("click", async (e) => {
      const slide = e.target.closest(".feed-item");
      if (!slide) return;
      const v = slide._video;
      const actEl = e.target.closest("[data-act]");
      const act = actEl?.dataset.act;
      // 预览卡整卡可点：和原版一样，点封面 / 标题就进入直播间
      if (!act && v && v.live && e.target.closest(".live-cover")) {
        const frame = slide.querySelector(".live-frame");
        if (frame && frame.dataset.webRid) { enterLiveSlide(slide); return; }
      }
      if (act) {
        if (act === "toggle" || act === "play") {
          togglePlay(slide.querySelector("video"), slide);
          return;
        }
        if (act === "fullscreen") {
          toggleFullscreen(slide.querySelector(".feed-stage"));
          return;
        }
        if (act === "pip") {
          togglePictureInPicture(slide.querySelector("video"));
          return;
        }
        if (act === "danmaku") {
          updateSetting("danmaku", !state.settings.danmaku);
          return;
        }
        if (act === "dm-send-inline") {
          sendInlineDanmaku(slide, v);
          return;
        }
        if (act === "like") {
          await toggleLike(v, actEl, slide);
          return;
        }
        if (act === "collect") {
          openCollectPicker(v);
          return;
        }
        if (act === "prev-video") { goRelative(-1); return; }
        if (act === "next-video") { goRelative(1); return; }
        if (act === "bare") { toggleBare(); return; }
        if (act === "comment") { openComments(v); return; }
        if (act === "share") { openShare(v); return; }
        if (act === "ai-summary") { openAISummary(v); return; }
        if (act === "search-tag" || act === "search-music" || act === "search-mix") {
          const q = (actEl.dataset.q || "").trim();
          if (q) { closeMenus(slide); runSearch(q); }
          return;
        }
        if (act === "rail-follow") { await railToggleFollow(v, actEl); return; }
        if (act === "author") {
          if (actEl.dataset.liveRoom !== undefined) {
            enterUserLive(actEl.dataset.liveRoom, actEl.dataset.userUid || actEl.dataset.authorUid, {
              name: v.author?.name,
              avatar: v.author?.avatar,
              secUid: v.author?.secUid,
              title: v.desc,
            });
            return;
          }
          openAuthorProfile(v);
          return;
        }
        if (act === "live-ctl") {
          const stage = slide.querySelector(".feed-stage");
          if (!stage || !stage.classList.contains("is-entered")) return;
          if (stage.classList.contains("is-ctl-open")) closeLiveCtl(slide);
          else openLiveCtl(slide);
          return;
        }
        if (act === "open-live") { openLiveRoom(v); return; }
        if (act === "live-enter") { enterLiveSlide(slide); return; }
        if (act === "live-reload") {
          const frame = slide.querySelector(".live-frame");
          if (!frame) return;
          closeLiveCtl(slide);
          // 整帧重建：比 iframe.src = iframe.src 更干净，顺带复位互动 / 加载状态
          stopLiveSlide(slide);
          startLiveSlide(slide);
          toast("正在重新连接直播间…");
          return;
        }
        if (act === "dislike") { await dislikeCurrent(v); return; }
        if (act === "mute") {
          state.settings.muted = !state.settings.muted;
          saveSettings();
          slides.forEach((s) => {
            const vid = s.querySelector("video");
            if (!vid) return;
            vid.muted = state.settings.muted;
            if (!vid.muted && vid.volume === 0) vid.volume = state.settings.volume || 0.7;
            syncVideoUi(s, vid);
          });
          return;
        }
        if (act === "close") {
          // 点头像临时进入的直播间：✕ 直接回到进入前那条视频
          if (v && v.live && slide._liveOriginId) { returnToLiveOrigin(slide); return; }
          // 直播间里的 ✕ 先退出房间回到预览卡；预览 / 普通视频的 ✕ 仍返回上一视图
          const stage = slide.querySelector(".feed-stage");
          if (v && v.live && stage && stage.classList.contains("is-entered")) { exitLiveSlide(slide); return; }
          showView(state.feedReturn || "discover");
          return;
        }
        if (act === "seek") {
          const video = slide.querySelector("video");
          if (!video || !video.duration) return;
          const r = actEl.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          video.currentTime = ratio * video.duration;
          return;
        }
      }
      const openBtn = e.target.closest("[data-open]");
      if (openBtn) {
        const menu = openBtn.closest(".vc-menu");
        const wasOpen = menu.classList.contains("is-open");
        closeMenus(slide);
        if (!wasOpen) menu.classList.add("is-open");
        return;
      }
      const qOpt = e.target.closest("[data-quality]");
      if (qOpt) {
        switchQuality(slide, Number(qOpt.dataset.quality));
        closeMenus(slide);
        return;
      }
      const rOpt = e.target.closest("[data-rate]");
      if (rOpt) { applyRate(Number(rOpt.dataset.rate)); return; }
      const eOpt = e.target.closest("[data-end]");
      if (eOpt) { applyEndMode(eOpt.dataset.end); return; }
      const fOpt = e.target.closest("[data-fit]");
      if (fOpt) { updateSetting("videoFit", fOpt.dataset.fit); closeMenus(slide); return; }

      // 控制条空白/滑杆点击不触发播放切换
      if (e.target.closest(".feed-controls")) return;
      // 发弹幕输入框区域不触发播放切换
      if (e.target.closest(".feed-dm-bar")) return;

      // 直播卡片没有本地播放器，空白点击只收起菜单
      if (v && v.live) { closeMenus(slide); return; }

      // 简介：点开后进入右侧简介抽屉，完整内容可拖动选中复制；
      // 正在选择文字时不打断选择，也不打开抽屉
      const desc = e.target.closest(".feed-desc");
      if (desc) {
        if (selectedText()) return;
        openDescription(v);
        return;
      }

      // 空白点击：播放/暂停，并收起菜单
      closeMenus(slide);
      togglePlay(slide.querySelector("video"), slide);
    });

    const undoBar = $("#dislike-undo");
    if (undoBar) {
      undoBar.addEventListener("click", (e) => {
        if (!e.target.closest('[data-act="undo-dislike"]')) return;
        revokeDislike(undoBar.dataset.id || "");
      });
    }

    $("#feed-scroll").addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      const inp = e.target.closest("[data-dm-input]");
      if (!inp) return;
      e.preventDefault();
      const slide = inp.closest(".feed-item");
      if (slide) sendInlineDanmaku(slide, slide._video);
    });

    $("#feed-scroll").addEventListener("timeupdate", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      const slide = e.target.closest(".feed-item");
      updateProgress(slide, e.target);
      syncTime(slide, e.target);
      const v = slide && slide._video;
      if (v && !v.live && e.target.duration) setProgress(v.id, e.target.currentTime, e.target.duration, v);
    }, true);

    $("#feed-scroll").addEventListener("loadedmetadata", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      const slide = e.target.closest(".feed-item");
      e.target.playbackRate = Number(state.settings.rate) || 1;
      const v = slide && slide._video;
      const pg = v && !v.live ? getProgress(v.id) : null;
      if (pg && pg.t > 3 && pg.d > 0 && pg.t < pg.d - 2 && slide && !slide._resumeApplied) {
        slide._resumeApplied = true;
        try { e.target.currentTime = pg.t; } catch {}
      }
      syncTime(slide, e.target);
      syncVideoUi(slide, e.target);
      applySmartFraming(slide, v, e.target);
      if (slide && slide._dm) renderHeatbar(slide, slide._dm.list);
    }, true);

    $("#feed-scroll").addEventListener("playing", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      const slide = e.target.closest(".feed-item");
      slide?.querySelector(".feed-stage")?.classList.remove("is-paused");
      syncVideoUi(slide, e.target);
    }, true);

    $("#feed-scroll").addEventListener("pause", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      const slide = e.target.closest(".feed-item");
      const stage = slide?.querySelector(".feed-stage");
      if (stage && !e.target.ended) stage.classList.add("is-paused");
      syncVideoUi(slide, e.target);
      const v = slide && slide._video;
      if (v && !v.live && e.target.duration) { setProgress(v.id, e.target.currentTime, e.target.duration, v); saveProgressStore(); }
    }, true);

    // 播放结束：按设置循环，或自动滚到下一条
    $("#feed-scroll").addEventListener("ended", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      const slide = e.target.closest(".feed-item");
      if (!slide || Number(slide.dataset.index) !== activeIndex) return;
      if (state.settings.endMode === "next") {
        showEndNext(slide);
      } else {
        try { e.target.currentTime = 0; e.target.play().catch(() => {}); } catch {}
      }
    }, true);

    $("#feed-scroll").addEventListener("volumechange", (e) => {
      if (e.target.tagName !== "VIDEO") return;
      syncVideoUi(e.target.closest(".feed-item"), e.target);
    }, true);

    $("#feed-scroll").addEventListener("input", (e) => {
      const range = e.target;
      if (!range || !range.matches || !range.matches("[data-volume]")) return;
      setVolume(range.closest(".feed-item"), Number(range.value) / 100);
    });

    // 进度条拖动：按下后跟随指针实时跳转，松开结束
    let seekDrag = null;
    const applySeek = (clientX) => {
      if (!seekDrag) return;
      const { bar, video } = seekDrag;
      if (!video || !video.duration) return;
      const r = bar.getBoundingClientRect();
      if (!r.width) return;
      const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      video.currentTime = ratio * video.duration;
      updateProgress(bar.closest(".feed-item"), video);
    };
    $("#feed-scroll").addEventListener("pointerdown", (e) => {
      const bar = e.target.closest('[data-act="seek"]');
      if (!bar) return;
      const slide = bar.closest(".feed-item");
      const video = slide && slide.querySelector("video");
      if (!video || !video.duration) return;
      seekDrag = { bar, video };
      try { bar.setPointerCapture(e.pointerId); } catch {}
      applySeek(e.clientX);
      e.preventDefault();
    });
    $("#feed-scroll").addEventListener("pointermove", (e) => { if (seekDrag) applySeek(e.clientX); });
    const endSeek = () => { seekDrag = null; };
    window.addEventListener("pointerup", endSeek);
    window.addEventListener("pointercancel", endSeek);

    // 进度条悬停时间提示（拖动时不显示）
    const hideSeekTips = () => $$(".progress-tip").forEach((t) => t.classList.remove("is-on"));
    $("#feed-scroll").addEventListener("pointermove", (e) => {
      if (seekDrag) return;
      const bar = e.target.closest('.progress[data-act="seek"]');
      if (!bar) { hideSeekTips(); return; }
      const video = bar.closest(".feed-item")?.querySelector("video");
      const tip = bar.querySelector(".progress-tip");
      if (!video || !video.duration || !tip) return;
      const r = bar.getBoundingClientRect();
      if (!r.width) return;
      const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      tip.textContent = fmtDuration(ratio * video.duration * 1000);
      tip.style.left = ratio * r.width + "px";
      tip.classList.add("is-on");
    });
    $("#feed-scroll").addEventListener("pointerleave", hideSeekTips);

    // 评论 / 简介抽屉拖拽调宽（记忆宽度）
    let drawerResize = null;
    root().addEventListener("pointerdown", (e) => {
      const h = e.target.closest("[data-resize-drawer]");
      if (!h) return;
      drawerResize = { pointerId: e.pointerId };
      try { h.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    window.addEventListener("pointermove", (e) => {
      if (!drawerResize) return;
      const maxW = Math.min(920, Math.max(420, window.innerWidth - 360));
      const w = Math.min(maxW, Math.max(360, window.innerWidth - e.clientX));
      root().style.setProperty("--dg-comments-w", Math.round(w) + "px");
    });
    window.addEventListener("pointerup", () => {
      if (!drawerResize) return;
      drawerResize = null;
      try {
        const w = parseFloat(getComputedStyle(root()).getPropertyValue("--dg-comments-w"));
        if (Number.isFinite(w) && w > 0) localStorage.setItem("dg-comments-w", String(Math.round(w)));
      } catch {}
    });

    // Shift + 滚轮：在当前视频上直接调音量
    $("#feed-scroll").addEventListener("wheel", (e) => {
      if (!e.shiftKey) return;
      const slide = e.target.closest(".feed-item");
      if (!slide) return;
      const video = slide.querySelector("video");
      if (!video) return;
      e.preventDefault();
      const next = Math.min(1, Math.max(0, (video.volume || 0) - e.deltaY * 0.0012));
      setVolume(slide, next);
      if (next > 0) { video.muted = false; state.settings.muted = false; }
      toast("音量 " + Math.round(next * 100) + "%");
    }, { passive: false });

    // 普通滚轮：整页切换上/下一条。自己接管可避免 scroll-snap + smooth 偶尔卡住不动
    let wheelNavAt = 0;
    $("#feed-scroll").addEventListener("wheel", (e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaY) < 6) return;
      const slide = e.target.closest(".feed-item");
      if (slide && slide.querySelector(".feed-stage.is-entered")) return;
      e.preventDefault();
      const now = Date.now();
      if (now < wheelNavAt) { wheelNavAt = now + 180; return; }
      wheelNavAt = now + 600;
      goRelative(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    $("#feed-scroll").addEventListener("dblclick", (e) => {
      if (e.target.closest("[data-act]")) return;
      if (e.target.closest(".feed-rail, .feed-controls, .feed-info, .progress, .feed-back, .live-enter, .live-ctl")) return;
      const slide = e.target.closest(".feed-item");
      const v = slide && slide._video;
      if (!slide || !v || v.live || v.kind === "images") return;
      const btn = slide.querySelector('[data-act="like"]');
      if (!btn) return;
      if (!(v.liked || state.liked.has(v.id))) toggleLike(v, btn, slide);
      burstHeart(e.clientX, e.clientY);
    });

    // 长按画面 2x 倍速，松开恢复
    let speedHold = null;
    const clearSpeedHold = () => {
      if (!speedHold) return;
      if (speedHold.timer) clearTimeout(speedHold.timer);
      if (speedHold.active && speedHold.slide) {
        const vid = speedHold.slide.querySelector("video");
        if (vid) vid.playbackRate = Number(state.settings.rate) || 1;
        speedHold.slide.querySelector(".feed-stage")?.classList.remove("is-speedup");
      }
      speedHold = null;
    };
    $("#feed-scroll").addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest("[data-act], .feed-rail, .feed-controls, .feed-info, .progress, .feed-danmaku, .comments, .feed-back, .live-ctl, .big-play")) return;
      const slide = e.target.closest(".feed-item");
      const v = slide && slide._video;
      const vid = slide && slide.querySelector("video");
      if (!slide || !v || !vid || v.live || v.kind === "images") return;
      speedHold = { timer: setTimeout(() => {
        if (!speedHold) return;
        speedHold.active = true;
        speedHold.slide = slide;
        vid.playbackRate = 2;
        slide.querySelector(".feed-stage")?.classList.add("is-speedup");
      }, 350) };
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => window.addEventListener(ev, clearSpeedHold, { passive: true }));

    // 卡片键盘可达性：Enter / 空格 打开
    $("#grid").addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.classList && e.target.classList.contains("card")) {
        e.preventDefault();
        e.target.click();
      }
    });

    // 指针活动时唤出隐藏的界面
    ["pointermove", "pointerdown", "wheel", "touchstart"].forEach((ev) => {
      window.addEventListener(ev, wakeChrome, { passive: true });
    });

    document.addEventListener("fullscreenchange", () => {
      const icon = document.fullscreenElement ? "minimize" : "maximize";
      $$("[data-act='fullscreen']").forEach((b) => { b.innerHTML = ICON(icon); });
    });

    // 统一侧栏：关闭 + 标签页切换
    $("#side-close")?.addEventListener("click", closeSidePanel);
    $(".side-tabs")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-side-tab]");
      if (b) switchSideTab(b.dataset.sideTab);
    });
    const cTools = $("#comments-tools");
    if (cTools) {
      cTools.addEventListener("click", (e) => {
        const b = e.target.closest("[data-comment-sort]");
        if (!b) return;
        state.comments.sort = b.dataset.commentSort === "new" ? "new" : "hot";
        $$("#comments-tools .comment-sort-btn").forEach((x) => x.classList.toggle("is-active", x === b));
        renderCommentList();
      });
    }
    $("#desc-ai")?.addEventListener("click", () => {
      const v = state.desc.video || state.side.video;
      if (v) openAISummary(v);
    });
    const worksBody = $("#works-body");
    if (worksBody) {
      worksBody.addEventListener("click", (e) => {
        const more = e.target.closest("[data-works-more]");
        if (more) { more.remove(); loadWorks(state.works.gen); return; }
        const item = e.target.closest("[data-work-index]");
        if (item) {
          const i = Number(item.dataset.workIndex);
          const list = state.works.list.slice();
          if (!list.length) return;
          // 记住进入前的视频流，返回时回到这里（而不是掉回精选页）
          const snap = state.worksOrigin || {
            list: currentFeed.slice(),
            index: Math.max(0, activeIndex),
            mode: state.feed.mode,
            returnView: state.feedReturn,
          };
          openFeed(list, i, "discover", state.feedReturn);
          state.worksOrigin = snap;
        }
      });
    }
    $("#comments-body").addEventListener("click", (e) => {
      const mn = e.target.closest(".comment-mention");
      if (mn) { e.stopPropagation(); openMentionTarget(mn); return; }
      const imgBtn = e.target.closest("[data-comment-image]");
      if (imgBtn) {
        const img = $("#lightbox-img");
        if (img) { img.src = imgBtn.dataset.commentImage; openModal("image-lightbox"); }
        return;
      }
      const replyToBtn = e.target.closest("[data-reply-cid]");
      if (replyToBtn) { setCommentReply(replyToBtn); return; }
      const likeBtn = e.target.closest("[data-comment-like]");
      if (likeBtn) { toggleCommentLike(likeBtn); return; }
      const replyBtn = e.target.closest("[data-replies]");
      if (replyBtn) { toggleReplies(replyBtn); return; }
      const moreBtn = e.target.closest("[data-replies-more]");
      if (moreBtn) { loadMoreReplies(moreBtn); return; }
      if (e.target.id === "comments-more") {
        e.target.remove();
        loadComments();
      }
    });
    $("#comment-send").addEventListener("click", submitComment);
    $("#comment-at").addEventListener("click", (e) => {
      e.stopPropagation();
      if (mention.open) hideMentionPicker();
      else openMentionPicker();
    });
    $("#mention-pop").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mention]");
      if (!b) return;
      const u = mention.list[Number(b.dataset.mention)];
      if (u) insertMention(u);
    });
    $("#comment-input").addEventListener("input", onCommentInput);
    document.addEventListener(
      "click",
      (e) => {
        if (!mention.open) return;
        const path = e.composedPath ? e.composedPath() : [];
        if (path.some((n) => n && (n.id === "mention-pop" || n.id === "comment-at"))) return;
        hideMentionPicker();
      },
      true
    );
    $("#comment-reply-cancel").addEventListener("click", () => {
      clearCommentReply();
      $("#comment-input")?.focus();
    });
    $("#comment-input").addEventListener("keydown", (e) => {
      if (e.key === "Escape" && mention.open) { e.preventDefault(); hideMentionPicker(); return; }
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        if (mention.open && mention.list.length) { insertMention(mention.list[mention.active || 0]); return; }
        submitComment();
      }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && mention.open && mention.list.length) {
        e.preventDefault();
        const n = mention.list.length;
        mention.active = (((mention.active || 0) + (e.key === "ArrowDown" ? 1 : -1)) % n + n) % n;
        $$(".mention-item", $("#mention-pop")).forEach((el, i) => el.classList.toggle("is-active", i === mention.active));
      }
    });

    // 弹层关闭
    $$("[data-close]").forEach((b) => b.addEventListener("click", () => {
      closeModal(b.dataset.close);
      if (b.dataset.close === "share-modal") clearShareNative();
    }));
    $$(".modal-layer").forEach((layer) => {
      layer.addEventListener("click", (e) => { if (e.target === layer) { layer.classList.add("is-hidden"); if (layer.id === "share-modal") clearShareNative(); } });
    });

    // 分享面板
    $("#share-copy").addEventListener("click", copyShareUrl);
    const sharePoster = $("#share-poster");
    if (sharePoster) sharePoster.addEventListener("click", generateSharePoster);
    const shareFriendsList = $("#share-friends-list");
    if (shareFriendsList) shareFriendsList.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-share-uid]");
      if (!btn || btn.classList.contains("is-sending") || btn.classList.contains("is-sent")) return;
      sendToShareFriend(btn.dataset.shareUid, btn);
    });

    $("#mini-player").addEventListener("click", (e) => {
      const act = e.target.closest("[data-mini]")?.dataset.mini;
      if (act === "expand") { expandMiniPlayer(); return; }
      if (act === "close") { stopMiniPlayer({ restore: true }); return; }
      if (e.target.closest(".mini-stage")) expandMiniPlayer();
    });
    $("#theme-btn").addEventListener("click", toggleTheme);
    $("#settings-btn").addEventListener("click", () => {
      settingsQuery = "";
      const si = $("#settings-search");
      if (si) si.value = "";
      renderSettingsList();
      applySettingsUI();
      openModal("settings-modal");
    });
    $("#settings-search").addEventListener("input", (e) => {
      settingsQuery = e.target.value || "";
      renderSettingsList();
      applySettingsUI();
    });
    $("#settings-modal").addEventListener("click", (e) => {
      const rb = e.target.closest("[data-reset-setting]");
      if (rb) {
        e.preventDefault();
        e.stopPropagation();
        const f = FEATURES && FEATURES.byId ? FEATURES.byId(rb.dataset.resetSetting) : null;
        if (f) { updateSetting(f.id, f.def); renderSettingsList(); applySettingsUI(); }
        return;
      }
      const tab = e.target.closest("[data-settings-tab]");
      if (tab) {
        settingsTabGroup = tab.dataset.settingsTab;
        renderSettingsList();
        applySettingsUI();
        return;
      }
      const selBtn = e.target.closest("[data-setting-select]");
      if (selBtn) {
        const box = selBtn.closest(".setting-control");
        const willOpen = !box.classList.contains("is-open");
        closeSettingMenus(box);
        box.classList.toggle("is-open", willOpen);
        selBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        return;
      }
      const opt = e.target.closest("[data-setting-value]");
      if (opt) {
        const seg = opt.closest("[data-setting-segmented]");
        if (seg) { updateSetting(seg.dataset.settingSegmented, opt.dataset.settingValue); return; }
        const box = opt.closest("[data-setting-select-root]");
        if (box) updateSetting(box.dataset.settingSelectRoot, opt.dataset.settingValue);
        closeSettingMenus();
        return;
      }
      if (!e.target.closest(".setting-control")) closeSettingMenus();
    });
    $("#settings-modal").addEventListener("change", (e) => {
      const input = e.target.closest("[data-setting]");
      if (!input) return;
      const value = input.type === "checkbox" ? input.checked : input.value;
      updateSetting(input.dataset.setting, value);
    });
    $("#reset-settings-btn").addEventListener("click", resetSettings);
    $("#collect-confirm").addEventListener("click", confirmCollect);

    // 观看数据
    $("#stats-btn").addEventListener("click", openStats);
    $("#stats-recent").addEventListener("click", (e) => {
      const row = e.target.closest("[data-stats-play]");
      if (row) playFromStats(row.dataset.statsPlay);
    });

    // 关注 / 粉丝
    $("#relations-more").addEventListener("click", () => loadRelations());

    // 收藏夹管理
    $("#folder-create-btn").addEventListener("click", createFolder);
    $("#folder-new-name").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); createFolder(); }
    });

    // 弹幕发送 / 屏蔽词
    $("#dm-send").addEventListener("click", sendDanmaku);
    $("#dm-block-save").addEventListener("click", saveDanmakuBlockFromInput);
    $("#dm-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendDanmaku(); }
    });
    $("#restart-kernel-btn").addEventListener("click", () => {
      DG.exit();
    });

    // 键盘（window 捕获阶段，不受焦点位置影响）
    window.addEventListener("keydown", (e) => {
      const shadowActive = DG && DG.shadowRoot && DG.shadowRoot() ? DG.shadowRoot().activeElement : null;
      const activeEl = shadowActive || document.activeElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(activeEl?.tagName || "");
      const slide = slides[activeIndex];
      const video = slide ? slide.querySelector("video") : null;
      wakeChrome();
      if (e.key === "/" && !typing) { e.preventDefault(); $("#search-input").focus(); return; }
      if (e.key === "Escape") {
        if (document.fullscreenElement) return; // 浏览器自行退出全屏
        if (root().classList.contains("is-bare")) { toggleBare(false); return; }
        if ($("#side-panel")?.classList.contains("is-open")) return closeSidePanel();
        const openLayer = $$(".modal-layer").find((l) => !l.classList.contains("is-hidden"));
        if (openLayer) return openLayer.classList.add("is-hidden");
        if (state.view === "profile" && isAuthorProfile()) { closeAuthorProfile(); return; }
        if (state.view === "feed") {
          const entered = slides.find((s) => s.querySelector(".feed-stage.is-entered"));
          const cur = entered || slides[activeIndex] || null;
          // 完整直播间里按 Esc 先收起菜单，再按“返回”规则落点
          if (cur && cur.querySelector(".feed-stage.is-ctl-open")) { closeLiveCtl(cur); return; }
          return backFromFeed();
        }
      }
      if (state.view === "feed" && !typing) {
        const k = e.key.toLowerCase();
        if (k === "h") { e.preventDefault(); toggleBare(); return; }
        if (e.key === " " || k === "k") { e.preventDefault(); togglePlay(video, slide); return; }
        if (k === "f") { e.preventDefault(); toggleFullscreen(slide?.querySelector(".feed-stage")); return; }
        if (e.key === "ArrowLeft" || k === "j") {
          if (video && isFinite(video.duration)) video.currentTime = Math.max(0, video.currentTime - 5);
          return;
        }
        if (e.key === "ArrowRight" || k === "l") {
          if (video && isFinite(video.duration)) video.currentTime = Math.min(video.duration, video.currentTime + 5);
          return;
        }
        if (e.key === "ArrowDown" || e.key === "PageDown") { e.preventDefault(); goRelative(1); return; }
        if (e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); goRelative(-1); return; }
        if (k === "m") { slide?.querySelector("[data-act='mute']")?.click(); return; }
      }
    }, true);

    // 直播间 iframe 的两种消息：
    // - ready：live-frame.js 启动完成，把当前设置（礼物栏等）回给它
    // - wheel：画面上的滚轮转回来，仍按沉浸流习惯切换直播间；聊天 / 观众栏不转发
    window.addEventListener("message", (e) => {
      if (e.origin !== "https://live.douyin.com") return;
      const d = e.data;
      if (!d || d.source !== "dg-live") return;
      if (state.view !== "feed") return;
      const slide = slides[activeIndex];
      const iframe = slide && slide.querySelector(".live-iframe");
      if (!iframe || e.source !== iframe.contentWindow) return;
      if (d.kind === "ready") { pushLivePrefs(e.source); return; }
      if (d.kind === "layout") {
        // 直播间里的视频中心比例（官方聊天栏占位 / 收起时会变），让胶囊对准画面正中
        const cx = Math.max(15, Math.min(85, Number(d.cx) || 50));
        const ctl = slide.querySelector(".live-ctl");
        if (ctl) ctl.style.left = cx.toFixed(2) + "%";
        return;
      }
      if (d.kind === "move") return;
      if (d.kind !== "wheel") return;
      goRelative(d.dir > 0 ? 1 : -1);
    });

    // 窗口尺寸变化：重新吸附到当前视频，避免错位
    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (state.view !== "feed" || !feedScroll) return;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        const idx = Math.max(0, activeIndex);
        feedScroll.scrollTop = idx * feedScroll.clientHeight;
      });
    });

    // 无限滚动
    const sentinel = $("#sentinel");
    new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      if (state.view !== "discover") return;
      if (state.search.active) {
        if (state.search.tab === "user") {
          const s = state.search.users;
          if (s.loaded && s.hasMore && !s.loading) loadUsers();
        } else if (state.search.hasMore && !state.search.loading) {
          loadSearch();
        }
      } else if (state.feed.hasMore && !state.feed.loading) {
        loadFeed();
      }
    }, { rootMargin: "600px" }).observe(sentinel);

    const meSentinel = $("#me-sentinel");
    if (meSentinel) {
      new IntersectionObserver((entries) => {
        if (!entries[0].isIntersecting) return;
        if (state.view !== "profile") return;
        if (isAuthorProfile()) {
          const s = state.userWorks;
          if (s.loaded && s.hasMore && !s.loading) loadAuthorWorks();
          return;
        }
        const s = meStore();
        if (s.loaded && s.hasMore && !s.loading) loadMeContent();
      }, { rootMargin: "500px" }).observe(meSentinel);
    }

    // 指针跟随光：只在指针移动后运行动画，静止时停止整屏重绘，避免滚动闪烁
    const spot = $("#spotlight");
    let tx = 0.5, ty = 0.2, cx = tx, cy = ty;
    let spotRaf = 0;
    const spotTick = () => {
      const dx = tx - cx;
      const dy = ty - cy;
      if (Math.abs(dx) < 0.0006 && Math.abs(dy) < 0.0006) {
        cx = tx;
        cy = ty;
        spotRaf = 0;
        return;
      }
      cx += dx * 0.08;
      cy += dy * 0.08;
      spot.style.setProperty("--spot-x", (cx * 100).toFixed(2) + "%");
      spot.style.setProperty("--spot-y", (cy * 100).toFixed(2) + "%");
      spotRaf = requestAnimationFrame(spotTick);
    };
    window.addEventListener("mousemove", (e) => {
      tx = e.clientX / innerWidth;
      ty = e.clientY / innerHeight;
      if (!spotRaf && !reduceMotion()) spotRaf = requestAnimationFrame(spotTick);
    }, { passive: true });
  }

  /* ---------------- 启动 ---------------- */
  function paintVersion() {
    if (!APP_VERSION) return;
    const tag = $(".brand-text i");
    if (tag) tag.textContent = `v${APP_VERSION}`;
    const foot = $(".modal-foot");
    if (foot) foot.innerHTML = `<b>v${escapeHtml(APP_VERSION)}</b>`;
    document.title = `抖音 · v${APP_VERSION}`;
  }

  function boot() {
    loadSettings();
    applyFeatureSettings();
    try {
      const w = Number(localStorage.getItem("dg-comments-w"));
      if (Number.isFinite(w) && w >= 360 && root()) root().style.setProperty("--dg-comments-w", Math.round(w) + "px");
    } catch {}
    applySettingsUI();
    paintVersion();
    try {
      const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)");
      const onMq = () => { if ((state.settings.theme || "dark") === "auto") applyTheme(); };
      if (mq) {
        if (mq.addEventListener) mq.addEventListener("change", onMq);
        else if (mq.addListener) mq.addListener(onMq);
      }
    } catch {}
    bind();
    renderPills();
    skeletons();
    if (state.settings.homeView === "recommend") {
      openRecommend();
    } else {
      showView("discover");
      loadFeed({ reset: true });
    }
    refreshStatus();
    // 登录态变化很慢：5 分钟一次即可，且页面在后台时跳过，避免无谓请求与风控
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 5 * 60e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshStatus(); });
  }

  if (DG && DG.ready) DG.ready.then(boot);
  else boot();
})();
