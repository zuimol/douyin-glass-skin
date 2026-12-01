/* 页面主世界桥：用站点签名过的 fetch 代取原生接口（注入为 <script>） */
(() => {
  "use strict";
  const TAG = "__dg_bridge__";
  if (window.__DG_BRIDGE__) return;
  window.__DG_BRIDGE__ = true;

  const isNative = () => String(window.fetch).includes("[native code]");

  // 站点脚本装好签名版 fetch 之前不发请求，否则会被风控返回空体
  function waitPatched(timeout) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function tick() {
        if (!isNative() || Date.now() - t0 >= timeout) return resolve(!isNative());
        setTimeout(tick, 100);
      })();
    });
  }

  function reply(msg) {
    try {
      window.postMessage(Object.assign({ tag: TAG }, msg), location.origin);
    } catch {}
  }

  window.addEventListener("message", async (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data;
    if (!msg || msg.tag !== TAG) return;

    if (msg.type === "ping") { reply({ type: "ready" }); return; }
    if (msg.type !== "fetch" || msg.id === undefined) return;

    await waitPatched(Math.max(0, Number(msg.wait) || 6000));
    try {
      const headers = { accept: "application/json, text/plain, */*" };
      const init = { credentials: "include", headers };
      if (msg.method === "POST") {
        init.method = "POST";
        if (msg.ct) headers["content-type"] = msg.ct;
        if (msg.body != null) init.body = msg.body;
      }
      const res = await window.fetch(msg.path, init);
      reply({
        type: "result",
        id: msg.id,
        status: res.status,
        ct: res.headers.get("content-type") || "",
        text: await res.text(),
      });
    } catch (e) {
      reply({ type: "result", id: msg.id, error: String((e && e.message) || e) });
    }
  });

  reply({ type: "ready" });
})();