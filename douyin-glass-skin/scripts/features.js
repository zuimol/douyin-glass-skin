/* DG · 功能开关与设置存储
 *
 * 单一事实来源：设置页的每一行、默认值、持久化字段都来自这里。
 * app.js 只负责按 registry 渲染和响应变化，不再散落硬编码的开关。
 */
(() => {
  "use strict";

  const KEY = "dg-settings";

  const FEATURES = [
    {
      id: "skipPromo",
      group: "播放",
      type: "toggle",
      label: "跳过推广视频",
      desc: "带广告标记的内容自动下一条",
      def: true,
      hidden: true,
    },
    {
      id: "skipLive",
      group: "播放",
      type: "toggle",
      label: "跳过直播 / 直播预告",
      desc: "信息流中的直播内容自动跳过",
      def: true,
    },
    {
      id: "skipAI",
      group: "播放",
      type: "toggle",
      label: "过滤 AI 生成视频",
      desc: "带「内容由 AI 生成 / 疑似 AI 生成」声明的视频自动跳过",
      def: false,
    },
    {
      id: "skipWatched",
      group: "播放",
      type: "toggle",
      label: "过滤看过的视频",
      desc: "推荐 / 关注 / 精选里不再出现看过的视频",
      def: true,
      hidden: true,
    },
    {
      id: "reportPlays",
      group: "播放",
      type: "toggle",
      label: "同步播放记录",
      desc: "播放时同步到抖音观看历史，各端一致",
      def: true,
      hidden: true,
    },
    {
      id: "endMode",
      group: "播放",
      type: "select",
      label: "播放结束行为",
      desc: "一条视频播完只做一件事",
      def: "loop",
      options: [
        { value: "loop", label: "循环播放" },
        { value: "next", label: "播完下一条" },
      ],
    },
    {
      id: "videoFit",
      group: "播放",
      type: "select",
      label: "视频缩放",
      desc: "画面在竖屏舞台里如何适配，完整显示不裁切",
      def: "smart",
      hidden: true,
      options: [
        { value: "contain", label: "完整显示" },
        { value: "cover", label: "铺满裁切" },
        { value: "smart", label: "自动" },
      ],
    },
    {
      id: "autoplay",
      group: "播放",
      type: "toggle",
      label: "自动播放",
      desc: "进入沉浸流时自动播放当前视频",
      def: true,
    },
    {
      id: "muted",
      group: "播放",
      type: "toggle",
      label: "默认静音",
      desc: "进入视频时保持静音，可随时开启",
      def: true,
    },
    {
      id: "feedGlow",
      group: "播放",
      type: "toggle",
      label: "宽屏环境光",
      desc: "视频两侧用封面主色做柔和光晕，宽屏更沉浸",
      def: true,
    },
    {
      id: "autoBestQuality",
      group: "播放",
      type: "toggle",
      label: "自动最高画质",
      desc: "关闭后优先 720P，节省流量与解码占用",
      def: true,
      hidden: true,
    },
    {
      id: "commentsFollow",
      group: "互动",
      type: "toggle",
      label: "评论跟随视频",
      desc: "切换视频时自动刷新右侧评论区",
      def: true,
      hidden: true,
    },
    {
      id: "danmaku",
      group: "互动",
      type: "toggle",
      label: "弹幕",
      desc: "在视频画面上滚动显示弹幕",
      def: true,
    },
    {
      id: "danmakuInput",
      group: "互动",
      type: "toggle",
      label: "发弹幕输入框",
      desc: "视频底部中央的弹幕输入；关闭后不显示，画面更干净",
      def: true,
    },
    {
      id: "danmakuSpeed",
      group: "互动",
      type: "select",
      label: "弹幕速度",
      desc: "弹幕从右向左滚动的快慢",
      def: "normal",
      options: [
        { value: "slow", label: "慢" },
        { value: "normal", label: "正常" },
        { value: "fast", label: "快" },
      ],
    },
    {
      id: "danmakuOpacity",
      group: "互动",
      type: "select",
      label: "弹幕不透明度",
      desc: "弹幕文字的浓淡",
      def: "0.9",
      options: [
        { value: "0.55", label: "淡" },
        { value: "0.75", label: "适中" },
        { value: "0.9", label: "清晰" },
        { value: "1", label: "不透明" },
      ],
    },
    {
      id: "danmakuFont",
      group: "互动",
      type: "select",
      label: "弹幕字号",
      desc: "弹幕文字大小，小屏可调小减少遮挡",
      def: "md",
      options: [
        { value: "sm", label: "小" },
        { value: "md", label: "中" },
        { value: "lg", label: "大" },
      ],
    },
    {
      id: "danmakuArea",
      group: "互动",
      type: "select",
      label: "弹幕显示区域",
      desc: "弹幕占据画面的高度比例",
      def: "half",
      options: [
        { value: "quarter", label: "1/4" },
        { value: "half", label: "1/2" },
        { value: "full", label: "全屏" },
      ],
    },
    {
      id: "danmakuSmart",
      group: "互动",
      type: "toggle",
      label: "智能防挡",
      desc: "弹幕集中在上部区域，尽量不挡住画面主体",
      def: false,
    },
    {
      id: "hideLiveGift",
      group: "直播",
      type: "toggle",
      label: "隐藏直播礼物栏",
      desc: "进入直播间后收起底部礼物排，画面更大、少加载礼物特效",
      def: true,
    },
    {
      id: "theme",
      group: "界面",
      type: "select",
      label: "外观",
      desc: "深色 / 浅色两套配色，只影响重构界面，可随时切换",
      def: "dark",
      options: [
        { value: "dark", label: "深色" },
        { value: "light", label: "浅色" },
        { value: "auto", label: "跟随系统" },
      ],
    },
    {
      id: "homeView",
      group: "界面",
      type: "select",
      label: "打开时显示",
      desc: "启动或刷新页面后默认进入的页面",
      def: "discover",
      options: [
        { value: "discover", label: "精选" },
        { value: "recommend", label: "推荐" },
      ],
    },
    {
      id: "liteMode",
      group: "界面",
      type: "toggle",
      label: "性能模式",
      desc: "减少模糊与动画，面板改用实色，低配设备更流畅",
      def: false,
    },
  ];

  const BY_ID = new Map(FEATURES.map((f) => [f.id, f]));

  function defaults() {
    const out = { volume: 0.7, rate: 1, _fitMigrated: false };
    for (const f of FEATURES) out[f.id] = f.def;
    return out;
  }

  function merge(raw) {
    const out = defaults();
    if (!raw || typeof raw !== "object") return out;
    for (const key of Object.keys(out)) {
      if (raw[key] !== undefined) out[key] = raw[key];
    }
    // 隐藏的内部优化项没有 UI 入口，一律按默认常开，避免旧配置把它们静默关掉
    for (const f of FEATURES) {
      if (f.hidden && f.type === "toggle" && f.def === true) out[f.id] = true;
    }
    const volume = Number(out.volume);
    out.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.7;
    const rate = Number(out.rate);
    out.rate = Number.isFinite(rate) && rate > 0 ? rate : 1;
    return out;
  }

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      // 一次性迁移：旧版本默认「完整显示」会让很多竖屏/带黑边的视频大黑边；
      // 新行为改为「自动」，仅在首次升级时生效，之后用户仍可手动切回「完整」。
      if (raw && typeof raw === "object" && raw._fitMigrated !== true && raw.videoFit === "contain") {
        raw.videoFit = "smart";
      }
      const out = merge(raw);
      out._fitMigrated = true;
      return out;
    } catch {
      return defaults();
    }
  }

  function save(settings) {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {}
  }

  globalThis.DG_FEATURES = {
    KEY,
    list: FEATURES,
    byId: (id) => BY_ID.get(id) || null,
    defaults,
    load,
    save,
  };
})();