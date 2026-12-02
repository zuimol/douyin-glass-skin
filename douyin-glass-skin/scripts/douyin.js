/* 抖音 Web 原生接口封装（内容脚本世界，同源 fetch） */
(() => {
  "use strict";

  const BASE = [
    "device_platform=webapp",
    "aid=6383",
    "channel=channel_pc_web",
    "pc_client_type=1",
    "version_code=170400",
    "version_name=17.4.0",
    "cookie_enabled=true",
    "screen_width=1920",
    "screen_height=1080",
    "browser_language=zh-CN",
    "browser_platform=Win32",
    "browser_name=Chrome",
    "browser_version=157.0.0.0",
    "browser_online=true",
    "engine_name=Blink",
    "engine_version=157.0.0.0",
    "os_name=Windows",
    "os_version=10",
    "cpu_core_num=12",
    "device_memory=32",
    "platform=PC",
    "downlink=1.35",
    "effective_type=3g",
    "round_trip_time=500",
  ].join("&");

  const PATHS = {
    recommend: (page) => `/aweme/v1/web/tab/feed/?count=18&refresh_index=${page}&tag_id=0&${BASE}`,
    discover: (page) => `/aweme/v1/web/channel/feed/?count=20&tag_id=0&refresh_index=${page}&${BASE}`,
    detail: (id) => `/aweme/v1/web/aweme/detail/?aweme_id=${encodeURIComponent(id)}&${BASE}`,
    // 评论区顶部「大家都在搜」：原站专用接口，business_id=30069，返回 data[].words[].word
    suggestWords: (id) =>
      `/aweme/v1/web/api/suggest_words/?business_id=30069&rsp_source=inbox&from_group_id=${encodeURIComponent(id)}` +
      `&penetrate_params=${encodeURIComponent('{"pre_query_ids":""}')}&${BASE}`,
    // 视频「AI 总结」：抖音花火 AI 助手 SSE 接口（POST，token 固定为 search），返回 text/event-stream
    flowerStream: `/aweme/v1/flower/stream/?count=5&cursor=0&token=search`,
    comments: (id, cursor) =>
      `/aweme/v1/web/comment/list/?aweme_id=${encodeURIComponent(id)}&cursor=${cursor}&count=20&item_type=0&${BASE}`,
    replies: (id, cid, cursor) =>
      `/aweme/v1/web/comment/list/reply/?item_id=${encodeURIComponent(id)}&comment_id=${encodeURIComponent(cid)}` +
      `&cut_version=1&cursor=${cursor || 0}&count=20&item_type=0&${BASE}`,
    // 发布评论 / 回复（表单编码，reply_id 为根评论，reply_to_reply_id 为被回复的子评论）
    commentPublish: () => `/aweme/v1/web/comment/publish?app_name=aweme&${BASE}`,
    // 评论点赞 / 取消（digg_type: 1 点赞，0 取消）
    commentDigg: (cid, awemeId, diggType) =>
      `/aweme/v1/web/comment/digg/?cid=${encodeURIComponent(cid)}&aweme_id=${encodeURIComponent(awemeId)}` +
      `&digg_type=${diggType === 0 ? 0 : 1}&channel_id=0&app_name=aweme&item_type=0&${BASE}`,
    search: (kw, offset, sortType, publishTime) =>
      `/aweme/v1/web/general/search/single/?keyword=${encodeURIComponent(kw)}&search_channel=aweme_general` +
      `&sort_type=${Number(sortType) || 0}&publish_time=${Number(publishTime) || 0}` +
      `&count=20&offset=${offset}&${BASE}`,
    // 搜索建议：匿名可用，返回 sug_list[]（每项含 content）
    searchSug: (kw) =>
      `/aweme/v1/web/search/sug/?keyword=${encodeURIComponent(kw)}&count=10&${BASE}`,
    // 用户搜索（“用户”标签）：/discover/search，search_channel=aweme_user_web，返回 user_list[].user_info
    searchUsers: (kw, offset) =>
      `/aweme/v1/web/discover/search/?keyword=${encodeURIComponent(kw)}&search_channel=aweme_user_web` +
      `&search_source=normal_search&query_correct_type=1&is_filter_search=0&sort_type=0&publish_time=0` +
      `&count=20&offset=${offset || 0}&${BASE}`,
    // 视频搜索（“视频”标签）：原站用 search/item，只返回视频，比综合搜索轻很多
    searchVideo: (kw, offset, searchId, sortType, publishTime) =>
      `/aweme/v1/web/search/item/?keyword=${encodeURIComponent(kw)}&search_channel=aweme_video_web` +
      `&search_source=normal_search&query_correct_type=1&is_filter_search=0&sort_type=${Number(sortType) || 0}&publish_time=${Number(publishTime) || 0}` +
      `&count=20&offset=${offset || 0}&search_id=${encodeURIComponent(searchId || "")}&${BASE}`,
    // 评论 @ 好友列表：scene=2 为评论输入框，返回 user_list[]（需登录）
    atList: (cursor, count) =>
      `/aweme/v1/web/familiar/atlist/?need_page=true&cursor=${cursor || 0}&count=${count || 30}&scene=2&${BASE}`,
    // 用户是否正在直播（跨域请求 live.douyin.com，已实测可从页面上下文带凭证访问；返回 user_live[].live_status/room_id_str）
    liveStatus: (uids) =>
      `https://live.douyin.com/webcast/distribution/check_user_live_status/?user_ids=${encodeURIComponent(uids)}` +
      `&aid=6383&distribution_scenes=2&channel=channel_pc_web&device_platform=webapp`,
    userPosts: (secUid, cursor) =>
      `/aweme/v1/web/aweme/post/?sec_user_id=${encodeURIComponent(secUid)}&max_cursor=${cursor}&count=20&${BASE}`,
    selfProfile: () => `/aweme/v1/web/user/profile/self/?${BASE}`,
    // 任意公开用户主页资料（头像点击进入）
    userProfile: (secUid) =>
      `/aweme/v1/web/user/profile/other/?sec_user_id=${encodeURIComponent(secUid)}&${BASE}`,
    // 关注流：每条为 { aweme, ... }，游标是时间戳
    followFeed: (cursor) =>
      `/aweme/v1/web/follow/feed/?cursor=${cursor || 0}&level=1&count=20&pull_type=0&aweme_ids=&room_ids=` +
      `&pc_libra_divert=Windows&support_h265=1&support_dash=1&webcast_sdk_version=170400&webcast_version_code=170400&${BASE}`,
    // 当前账号「喜欢」的视频（原站调用必须带自己的 sec_user_id）
    liked: (cursor, secUid) =>
      `/aweme/v1/web/aweme/favorite/?sec_user_id=${encodeURIComponent(secUid || "")}&max_cursor=${cursor || 0}&min_cursor=0&${BASE}`,
    // 我的收藏：站点用 POST + 表单/JSON，游标在 body 里
    collection: (cursor) =>
      `/aweme/v1/web/aweme/listcollection/?cursor=${cursor || 0}&count=20&${BASE}`,
    // 收藏夹（文件夹）列表与文件夹内视频
    collects: (cursor) =>
      `/aweme/v1/web/collects/list/?cursor=${cursor || 0}&count=20&${BASE}`,
    collectVideos: (folderId, cursor) =>
      `/aweme/v1/web/collects/video/list/?collects_id=${encodeURIComponent(folderId)}&cursor=${cursor || 0}&count=20&${BASE}`,
    // 观看历史：返回 aweme_list + aweme_date（每个视频的观看时间）
    history: (cursor) =>
      `/aweme/v1/web/history/read/?max_cursor=${cursor || 0}&count=20&status=0&category=0&directory=0&${BASE}`,
    // 播放上报：官方网页端每播放一条就 POST 一次，历史和推荐据此去重
    awemeStats: () => `/aweme/v2/web/aweme/stats/?${BASE}`,
    // 写入观看历史（官方在播放时调用；body: aweme_id/author_id/pre_item_seen/pre_item_id）
    historyWrite: () => `/aweme/v1/web/history/write/?${BASE}`,
    // 弹幕列表：offset_time 为毫秒时间点；部分视频没有弹幕，返回 danmaku_list = null
    danmakuList: (id, offset, count) =>
      `/aweme/v1/web/danmaku/list/?app_name=aweme&format=json` +
      `&group_id=${encodeURIComponent(id)}&item_id=${encodeURIComponent(id)}` +
      `&offset=${offset || 0}&count=${count || 50}&${BASE}`,
    // 不感兴趣 / 撤销（原站 833165 模块，POST 查询参数 + JSON body）
    dislike: (id) =>
      `/aweme/v1/web/commit/dislike/item/?aweme_id=${encodeURIComponent(id)}&${BASE}`,
    undoDislike: (id) =>
      `/aweme/v1/web/dislike/dimension/update/?aweme_id=${encodeURIComponent(id)}&block_type=2&${BASE}`,
    // 点赞 / 取消点赞（type: 1 点赞，0 取消；item_type=0 视频）。与原站一致走 JSON body
    digg: () => `/aweme/v1/web/commit/item/digg/?${BASE}`,
    // 关注 / 取关（body: user_id 数字 uid，type: 1 关注 / 0 取关）
    followUser: () => `/aweme/v1/web/commit/follow/user/?${BASE}`,
    // 关注 / 粉丝列表（offset 分页；source_type 2 为网页端）
    followingList: (userId, secUserId, offset = 0, count = 20) =>
      `/aweme/v1/web/user/following/list/?user_id=${encodeURIComponent(userId || "")}&sec_user_id=${encodeURIComponent(secUserId || "")}` +
      `&offset=${offset || 0}&min_time=0&max_time=0&count=${count}&source_type=2&gps_access=0&address_book_access=0&is_top=1&${BASE}`,
    followerList: (userId, secUserId, offset = 0, count = 20) =>
      `/aweme/v1/web/user/follower/list/?user_id=${encodeURIComponent(userId || "")}&sec_user_id=${encodeURIComponent(secUserId || "")}` +
      `&offset=${offset || 0}&min_time=0&max_time=0&count=${count}&source_type=2&gps_access=0&address_book_access=0&${BASE}`,
    // 收藏夹维护：action 1 新建 / 0 重命名 / 2 删除
    collectsMaintain: ({ collectsId = "", action, name = "", secret = "" } = {}) => {
      const p = new URLSearchParams();
      if (collectsId) p.append("collects_id", collectsId);
      p.append("action", String(action));
      if (name) p.append("collects_name", name);
      if (secret !== "") p.append("secret", String(secret));
      return `/aweme/v1/web/collects/maintain/?${p.toString()}&${BASE}`;
    },
    // 发送弹幕（表单：item_id/offset_time/text/user_id + 通用 BASE）
    danmakuPost: (awemeId, offsetTime, text, userId) =>
      `/aweme/v1/web/danmaku/post_v2/?item_id=${encodeURIComponent(awemeId)}&offset_time=${Math.max(0, Math.round(offsetTime || 0))}` +
      `&text=${encodeURIComponent(text || "")}&user_id=${encodeURIComponent(userId || "")}&enter_from=feed&previous_page=recommend&${BASE}`,
    // 收藏 / 取消收藏，以及把已收藏视频移动到指定收藏夹
    collect: () => `/aweme/v1/web/aweme/collect/?${BASE}`,
    collectMove: (id, folderId, folderName, fromFolderId) => {
      const p = new URLSearchParams();
      p.append("item_ids", id);
      p.append("item_type", "2");
      p.append("to_collects_id", folderId);
      p.append("collects_name", folderName || "");
      p.append("update_collects_sort", "true");
      p.append("move_collects_list", fromFolderId != null ? String(fromFolderId) : "0");
      return `/aweme/v1/web/collects/video/move/?${p.toString()}&${BASE}`;
    },
  };

  function firstUrl(list) {
    if (!Array.isArray(list)) return null;
    return list.find(Boolean) || null;
  }

  function pickPlayUrl(video) {
    const list = video && video.play_addr ? video.play_addr.url_list || [] : [];
    return list.find((u) => /\/\/www\.douyin\.com\/aweme\/v1\/play\//.test(u)) || list[0] || null;
  }

  function pickCover(a) {
    const v = a.video || {};
    return (
      firstUrl(v.cover && v.cover.url_list) ||
      firstUrl(v.origin_cover && v.origin_cover.url_list) ||
      firstUrl(v.dynamic_cover && v.dynamic_cover.url_list) ||
      firstUrl(a.images && a.images[0] && a.images[0].url_list) ||
      null
    );
  }

  function isPromo(a) {
    if (a.ad_candidates && Object.keys(a.ad_candidates).length) return true;
    if (Array.isArray(a.promotions) && a.promotions.length) return true;
    if (a.raw_ad_data) return true;
    const labels = a.label_top_text ? JSON.stringify(a.label_top_text) : "";
    return /广告|推广|赞助/.test(labels);
  }

  function isLive(a) {
    return (
      a.is_live === true ||
      a.aweme_type === 101 ||
      a.aweme_type === 102 ||
      !!a.live_info ||
      !!a.cell_room ||
      !!a.lives ||
      // 搜索 / 直播卡片：房间行数据以 JSON 字符串挂在 rawdata 上
      !!(a.rawdata && typeof a.rawdata === "string")
    );
  }

  /* 直播房间行数据在不同接口里可能是对象、也可能是 JSON 字符串；
     关注流的 cell_room.rawdata、搜索/信息流的 aweme.rawdata、lives.rawdata 都要兼容 */
  function parseMaybe(v) {
    if (v && typeof v === "object") return v;
    if (typeof v !== "string") return null;
    const s = v.trim();
    if (!s || (s[0] !== "{" && s[0] !== "[")) return null;
    try {
      const out = JSON.parse(s);
      return out && typeof out === "object" ? out : null;
    } catch {
      return null;
    }
  }

  function liveRoomOf(a) {
    const cr = a.cell_room || a.cellRoom || {};
    const roots = [];
    const push = (v) => { const o = parseMaybe(v); if (o) roots.push(o); };
    push(cr.rawdata);
    push(cr.room_data);
    push(cr.room);
    push(a.rawdata);
    if (a.live_info) { push(a.live_info.rawdata); push(a.live_info.room); push(a.live_info); }
    if (a.lives) { push(a.lives.rawdata); push(a.lives.room); push(a.lives); }
    if (a.live) push(a.live.rawdata || a.live.room);

    // 依次合并，先出现的字段优先；若某一层是 { room: {...} } 则展开内层
    const data = {};
    for (const o of roots) {
      const inner = parseMaybe(o.room);
      const src = inner && (inner.web_rid || inner.id_str || inner.owner) ? inner : o;
      for (const k of Object.keys(src)) if (data[k] === undefined) data[k] = src[k];
    }

    const owner = parseMaybe(data.owner) || parseMaybe(cr.owner) || a.author || {};
    const cover = parseMaybe(data.cover) || parseMaybe(data.room_cover) || parseMaybe(cr.cover) || {};
    const stats = parseMaybe(data.room_view_stats) || parseMaybe(data.stats) || {};
    const count =
      stats.display_short ||
      stats.display_value ||
      (typeof data.user_count === "number" && data.user_count > 0 ? String(data.user_count) : "") ||
      (typeof stats.user_count === "number" && stats.user_count > 0 ? String(stats.user_count) : "");
    const liveInfo = a.live_info || {};
    return {
      webRid: String(
        data.web_rid || owner.web_rid || cr.web_rid || a.web_rid || liveInfo.web_rid || (liveInfo.owner && liveInfo.owner.web_rid) || ""
      ),
      roomId: String(
        data.id_str || data.room_id_str || data.room_id || cr.room_id_str || cr.room_id || liveInfo.room_id || ""
      ),
      title: data.title || data.short_title || cr.title || "",
      cover:
        firstUrl(cover.url_list) ||
        firstUrl(data.vertical_cover && data.vertical_cover.url_list) ||
        firstUrl(data.dynamic_cover && data.dynamic_cover.url_list) ||
        null,
      anchor: owner.nickname || owner.nick_name || data.anchor_name || "",
      anchorId: String(owner.id_str || data.owner_user_id || ""),
      anchorSecUid: owner.sec_uid || "",
      avatar:
        firstUrl(owner.avatar_thumb && owner.avatar_thumb.url_list) ||
        firstUrl(owner.avatar && owner.avatar.url_list) ||
        null,
      viewers: String(count || ""),
      status: data.status !== undefined ? data.status : cr.status,
    };
  }

  function qualityLabel(height) {
    if (!height) return "默认";
    if (height >= 2000) return "4K";
    if (height >= 1400) return "2K";
    if (height >= 1000) return "1080P";
    if (height >= 700) return "720P";
    if (height >= 500) return "540P";
    return height + "P";
  }

  // 清晰度按短边判断：竖屏 1080×1920 是 1080P，而不是 2K
  function shortSide(width, height) {
    if (width && height) return Math.min(width, height);
    return height || 0;
  }

  // 从 bit_rate 提取可选清晰度，按分辨率从高到低
  function buildQualities(video) {
    const list = Array.isArray(video && video.bit_rate) ? video.bit_rate : [];
    const byHeight = new Map();
    for (const b of list) {
      const addr = b.play_addr || {};
      const urls = addr.url_list || [];
      const play = urls.find((u) => /\/\/www\.douyin\.com\/aweme\/v1\/play\//.test(u)) || urls.find(Boolean);
      const height = addr.height || video.height || 0;
      if (!play || !height) continue;
      const item = {
        height,
        width: addr.width || video.width || 0,
        codec: b.is_h265 ? "H.265" : "H.264",
        bitrate: b.bit_rate || 0,
        url: play,
        label: qualityLabel(shortSide(addr.width || video.width, height)),
      };
      const cur = byHeight.get(height);
      if (!cur || item.bitrate > cur.bitrate) byHeight.set(height, item);
    }
    const arr = [...byHeight.values()].sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
    if (!arr.length) {
      const play = pickPlayUrl(video);
      if (play) {
        arr.push({
          height: video.height || 0,
          width: video.width || 0,
          codec: "H.264",
          bitrate: 0,
          url: play,
          label: qualityLabel(shortSide(video.width, video.height)),
        });
      }
    }
    return arr;
  }

  function toVideo(a) {
    const v = a.video || {};
    const stat = a.statistics || {};
    const author = a.author || {};
    const images = Array.isArray(a.images) ? a.images : [];
    const live = isLive(a);
    const room = live ? liveRoomOf(a) : null;
    const qualities = images.length || live ? [] : buildQualities(v);
    // AI 生成标识：来自 risk_infos（type 44「内容由 AI 生成」/ type 47「疑似使用了 AI 生成技术」）；
    // type 336 是「个人观点」等非 AI 声明，需排除，避免误标。
    const ri = Array.isArray(a.risk_infos) ? a.risk_infos[0] : a.risk_infos;
    let aiGenerated = false;
    let aiLabel = "";
    if (ri && (ri.warn === true || ri.type === 44 || ri.type === 47)) {
      const c = String(ri.content || "");
      const looksAI = ri.type === 44 || ri.type === 47 || /AI|人工智能|AIGC/i.test(c);
      if (looksAI) {
        aiGenerated = true;
        aiLabel = c.trim() || "疑似使用了 AI 生成技术";
      }
    }
    return {
      id: a.aweme_id || (room && (room.roomId || room.webRid)) || "",
      aiGenerated,
      aiLabel,
      kind: images.length ? "images" : "video",
      awemeType: a.aweme_type || 0,
      desc: a.desc || a.item_title || (room && room.title) || "",
      createTime: a.create_time || 0,
      durationMs: v.duration || a.duration || 0,
      width: v.width || 0,
      height: v.height || 0,
      cover: pickCover(a) || (room && room.cover) || null,
      images: images.map((img) => firstUrl(img.url_list)).filter(Boolean),
      play: qualities.length ? qualities[0].url : pickPlayUrl(v),
      quality: qualities,
      liveRoom: room,
      author: {
        name: author.nickname || (room && room.anchor) || "未知作者",
        secUid: author.sec_uid || (room && room.anchorSecUid) || "",
        uid: author.uid ? String(author.uid) : "",
        uniqueId: author.unique_id || "",
        avatar: firstUrl(author.avatar_thumb && author.avatar_thumb.url_list) || (room && room.avatar) || null,
        signature: author.signature || "",
        // 0 未关注 / 1 已关注 / 2 互关；推荐流里用于显示关注按钮状态
        followStatus: Number(author.follow_status != null ? author.follow_status : (a.follow_status != null ? a.follow_status : 0)) || 0,
      },
      stats: {
        digg: stat.digg_count || 0,
        comment: stat.comment_count || 0,
        share: stat.share_count || 0,
        collect: stat.collect_count || 0,
        play: stat.play_count || 0,
      },
      // 当前登录用户是否已点赞这条（原站字段 user_digged）
      liked: a.user_digged === 1 || a.user_digged === true,
      tags: (a.text_extra || []).map((t) => t.hashtag_name).filter(Boolean),
      music: a.music
        ? {
            title: a.music.title || "",
            author: a.music.author || "",
            url: firstUrl(a.music.play_url && a.music.play_url.url_list) || "",
          }
        : null,
      mix: a.mix_info ? { name: a.mix_info.mix_name || "", desc: a.mix_info.desc || "" } : null,
      live: isLive(a),
      promo: isPromo(a),
      shareUrl: a.share_url || (a.share_info ? a.share_info.share_url : null),
    };
  }

  function toComment(c) {
    const pickUrl = (o) => (o && Array.isArray(o.url_list) && o.url_list.find(Boolean)) || "";
    const images = (Array.isArray(c.image_list) ? c.image_list : [])
      .map((im) => ({
        url: pickUrl(im.origin_url) || pickUrl(im.medium_url) || pickUrl(im.crop_url) || pickUrl(im.thumb_url),
        thumb: pickUrl(im.thumb_url) || pickUrl(im.crop_url) || pickUrl(im.medium_url) || pickUrl(im.origin_url),
        width: im.width || 0,
        height: im.height || 0,
      }))
      .filter((im) => im.url || im.thumb);
    // 评论区 @ 提及：text_extra 里带 start/end 与 user_id，切出昵称做成可点跳转
    const text = c.text || "";
    const mentions = [];
    for (const it of (Array.isArray(c.text_extra) ? c.text_extra : [])) {
      if (!it) continue;
      const uid = it.user_id != null ? it.user_id : it.uid;
      const start = Number(it.start);
      const end = Number(it.end);
      if (uid == null || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end > text.length) continue;
      const name = text.slice(start, end).replace(/^@/, "");
      if (!name) continue;
      mentions.push({ start, end, name, uid: String(uid), secUid: String(it.sec_uid || it.secUid || "") });
    }
    return {
      id: c.cid,
      text,
      digg: c.digg_count || 0,
      userDigg: c.user_digged === 1 || c.user_digged === true,
      createTime: c.create_time || 0,
      replies: c.reply_comment_total || 0,
      replyId: c.reply_id || "",
      replyToReplyId: c.reply_to_reply_id || "",
      // 楼中楼回复的目标昵称（回复某条子评论时用于「昵称 ▸ 被回复人」展示）
      replyToName: String((c.reply_to_user && (c.reply_to_user.nickname || c.reply_to_user.name)) || c.reply_to_username || ""),
      replyToUid: String(c.reply_to_userid || (c.reply_to_user && c.reply_to_user.uid) || ""),
      mentions,
      // IP 属地：不同接口字段名不一，统一取一个可读字符串
      ipLabel: String(
        c.ip_label || c.ipLabel || c.label_text ||
        (c.user && (c.user.ip_location || c.user.ip_label || c.user.ipLabel)) || ""
      ),
      images,
      author: {
        name: (c.user && c.user.nickname) || "用户",
        avatar: firstUrl(c.user && c.user.avatar_thumb && c.user.avatar_thumb.url_list) || null,
        secUid: (c.user && c.user.sec_uid) || "",
      },
    };
  }

  /* 用户搜索结果：user_list[] 每项形如 { user_info: {...}, ... }，也兼容直接给用户对象 */
  function toUser(item) {
    const u = (item && (item.user_info || item.user)) || item || {};
    const avatar =
      firstUrl(u.avatar_thumb && u.avatar_thumb.url_list) ||
      firstUrl(u.avatar_medium && u.avatar_medium.url_list) ||
      firstUrl(u.avatar && u.avatar.url_list) ||
      null;
    return {
      id: String(u.uid || u.sec_uid || ""),
      uid: String(u.uid || ""),
      secUid: u.sec_uid || "",
      name: u.nickname || u.nick_name || "抖音用户",
      uniqueId: u.unique_id || "",
      avatar,
      signature: u.signature || "",
      followers: u.follower_count || 0,
      following: u.following_count || 0,
      works: u.aweme_count || 0,
      likes: u.total_favorited || 0,
      verified: u.custom_verify || u.enterprise_verify_reason || "",
      live: !!(u.is_live || (u.live_info && (u.live_info.room_id_str || u.live_info.room_id)) || u.room_id),
      roomRef: String(
        u.room_id_str || u.room_id || u.web_rid || u.webRid ||
        (u.live_info && (u.live_info.room_id_str || u.live_info.room_id || u.live_info.web_rid)) ||
        (u.owner && (u.owner.room_id_str || u.owner.room_id || u.owner.web_rid)) || ""
      ),
      reason: (item && (item.recommend_reason || (item.user_info && item.user_info.recommend_reason))) || "",
      followStatus: u.follow_status,
    };
  }

  function extractList(payload, kind) {    if (kind === "search") {
      const out = [];
      for (const item of payload.data || []) {
        if (item.aweme_info) out.push(item.aweme_info);
        // 搜索结果里的直播卡片：房间行数据在 lives.rawdata（JSON 字符串）
        else if (item.lives) {
          const a = Object.assign({}, item.lives);
          a.aweme_type = 101;
          a.is_live = true;
          out.push(a);
        }
      }
      return out;
    }
    if (kind === "follow") {
      return (payload.data || []).map((item) => {
        if (!item) return null;
        // feed_type 3 = 直播卡片：服务端只给 cell_room，没有 aweme 字段
        if (item.feed_type === 3 || (!item.aweme && item.cell_room)) {
          const a = Object.assign({}, item.aweme || {});
          a.cell_room = item.cell_room || a.cell_room || {};
          a.aweme_type = 101;
          a.is_live = true;
          return a;
        }
        return item.aweme;
      }).filter(Boolean);
    }
    return payload.aweme_list || [];
  }

  function statusError(payload) {
    const code = payload ? payload.status_code : 0;
    if (code === 0 || code === undefined) return null;
    const msg = (payload && payload.status_msg) || "";
    if (code === 2483) {
      return {
        code: "NEED_LOGIN",
        message: "该功能需要登录",
        hint: "请先在抖音原站完成登录，然后刷新页面。",
      };
    }
    if (code === 8) {
      return { code: "NEED_LOGIN", message: msg || "用户未登录", hint: "请先在抖音原站登录。" };
    }
    return { code: String(code), message: msg || "接口返回 status_code=" + code, hint: "" };
  }

  /* ---------- 页面主世界桥（扩展隔离世界的取数通道） ---------- */
  const BRIDGE_TAG = "__dg_bridge__";
  let bridgeEnabled = false;
  let bridgeSeq = 0;
  let bridgeReadyAt = 0;
  const bridgePending = new Map();
  const bridgeWaiters = [];

  function onBridgeMessage(ev) {
    if (ev.source !== window) return;
    const m = ev.data;
    if (!m || m.tag !== BRIDGE_TAG) return;
    if (m.type === "ready") {
      bridgeReadyAt = Date.now();
      bridgeWaiters.splice(0).forEach((fn) => fn());
      return;
    }
    if (m.type === "result") {
      const p = bridgePending.get(m.id);
      if (!p) return;
      bridgePending.delete(m.id);
      clearTimeout(p.timer);
      p.resolve(m);
    }
  }

  function enableBridge() {
    if (bridgeEnabled) return;
    bridgeEnabled = true;
    window.addEventListener("message", onBridgeMessage);
    try { window.postMessage({ tag: BRIDGE_TAG, type: "ping" }, location.origin); } catch {}
  }

  function waitBridge(ms) {
    if (bridgeReadyAt) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
      bridgeWaiters.push(() => finish(true));
      setTimeout(() => finish(false), ms);
    });
  }

  function bridgeFetch(path, init = {}) {
    return new Promise((resolve, reject) => {
      const id = ++bridgeSeq;
      const timer = setTimeout(() => {
        bridgePending.delete(id);
        reject(Object.assign(new Error("接口超时"), { code: "TIMEOUT" }));
      }, 25000);
      bridgePending.set(id, { resolve, timer });
      let origin = "https://www.douyin.com";
      try { origin = location.origin; } catch {}
      const msg = { tag: BRIDGE_TAG, type: "fetch", id, path, wait: 6000 };
      if (init.method === "POST") {
        msg.method = "POST";
        msg.body = init.body != null ? String(init.body) : "";
        msg.ct = init.contentType || "application/json";
      }
      window.postMessage(msg, origin);
    });
  }

  async function bridgeJson(path, init) {
    await waitBridge(5000);
    const m = await bridgeFetch(path, init);
    if (m.error) {
      const e = new Error("接口请求失败：" + m.error);
      e.code = "BRIDGE";
      throw e;
    }
    if (m.status && m.status !== 200) {
      const e = new Error("接口 HTTP " + m.status);
      e.code = m.status;
      throw e;
    }
    const text = m.text || "";
    if (!text) {
      const e = new Error("接口返回为空");
      e.code = "EMPTY";
      throw e;
    }
    try {
      return JSON.parse(text);
    } catch {
      const e = new Error("接口返回的不是 JSON");
      e.code = "BAD_JSON";
      e.status = m.status;
      e.contentType = m.ct || "";
      e.sample = text.slice(0, 200);
      console.warn("[DG] non-JSON response", e.status, e.contentType, e.sample);
      throw e;
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function directJson(path, init) {
    const res = await fetch(path, {
      method: init && init.method === "POST" ? "POST" : "GET",
      credentials: "include",
      headers: Object.assign(
        { accept: "application/json, text/plain, */*" },
        init && init.method === "POST" ? { "content-type": (init && init.contentType) || "application/json" } : {}
      ),
      body: init && init.method === "POST" ? init.body : undefined,
    });
    if (!res.ok) {
      const err = new Error("接口 HTTP " + res.status);
      err.code = res.status;
      throw err;
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      const err = new Error("接口返回的不是 JSON");
      err.code = "BAD_JSON";
      err.status = res.status;
      err.contentType = res.headers.get("content-type") || "";
      err.sample = text.slice(0, 200);
      console.warn("[DG] non-JSON response", err.status, err.contentType, err.sample);
      throw err;
    }
  }

  async function getJson(path, init) {
    let lastErr = null;
    // 签名脚本尚未就绪或风控页会短暂返回空体 / HTML；退避重试两次再报错
    for (let i = 0; i < 3; i++) {
      try {
        return await (bridgeEnabled ? bridgeJson(path, init) : directJson(path, init));
      } catch (e) {
        lastErr = e;
        if (e.code !== "EMPTY" && e.code !== "BAD_JSON") throw e;
        if (i < 2) await sleep(i === 0 ? 900 : 2400);
      }
    }
    throw lastErr;
  }

  // 取原始文本（用于 SSE / 非 JSON 响应）
  async function getText(path, init) {
    await waitBridge(5000);
    const m = await bridgeFetch(path, init);
    if (m.error) { const e = new Error("接口请求失败：" + m.error); e.code = "BRIDGE"; throw e; }
    if (m.status && m.status !== 200) { const e = new Error("接口 HTTP " + m.status); e.code = m.status; throw e; }
    return m.text || "";
  }

  // 视频 AI 总结：POST 到花火 AI 助手，解析 SSE 得到结构化摘要
  function buildFlowerBody(id) {
    const q = "总结当前视频内容";
    const gid = String(id);
    return {
      count: 5, cursor: 0, token: "search", ai_page_type: "ai_chat",
      ai_search_enter_from_group_id: gid, search_channel: "aweme_ai_chat",
      enable_ai_tab_new_framework: 1, need_integration_card: 1, ai_chat_message_use_lynx: 1,
      version_code: "32.1.0", enter_method: "video_summary", enter_from: "comment_ai_analysis",
      search_type: "ai_chat_search", aid: "6383", keyword: q,
      search_source: "comment_ai_analysis_first_default", use_container_protocol: 1,
      query: q, use_a2ui_protocol: 1,
      extra: {
        appId: "6383", itemId: gid, duration: "0", query: q,
        client_server_extra: '{"ask_ai_client_config":"{\\"need_personal_summary\\":\\"\\"}"}',
        yumme_scene: "video_summary",
      },
      page_name: "comment_ai_analysis", related_gid: gid, conversation_rank: 1,
      pre_search_id: "", is_user_triggered: 0, scene: "comment_2tab", need_personal_recommend: 1,
      device_platform: "web", search_unique_id: String(Date.now()),
    };
  }

  async function videoSummary(id) {
    const text = await getText(PATHS.flowerStream, {
      method: "POST",
      body: JSON.stringify(buildFlowerBody(id)),
      contentType: "application/json",
    });
    return parseFlowerSse(text);
  }

  // 从 SSE 文本中找最长的一段 updateDataModel.value（即累计后的摘要正文），再结构化为 {intro, chapters[], outro, text}
  function parseFlowerSse(text) {
    let best = "";
    const collect = (o) => {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) { o.forEach(collect); return; }
      if (o.updateDataModel && typeof o.updateDataModel.value === "string" && o.updateDataModel.value.length > best.length) best = o.updateDataModel.value;
      for (const k in o) collect(o[k]);
    };
    for (const ev of String(text || "").split("\n\n")) {
      const dl = ev.split("\n").find((l) => l.startsWith("data:"));
      if (!dl) continue;
      try { collect(JSON.parse(dl.slice(5))); } catch (e) {}
    }
    return parseSummaryValue(best);
  }

  function parseSummaryValue(raw) {
    raw = String(raw || "");
    const clean = (s) => String(s || "")
      .replace(/<mark>/g, "").replace(/<\/mark>/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!raw) return { text: "", intro: "", chapters: [], outro: "" };
    // 章节标记：<timestamp-title timestamp="00:00" title="..."></timestamp-title>
    const segs = raw.split(/<timestamp-title\b[^>]*><\/timestamp-title>/g);
    const tags = [];
    const re = /<timestamp-title\b([^>]*)><\/timestamp-title>/g;
    let m;
    while ((m = re.exec(raw))) {
      const attrs = m[1] || "";
      tags.push({
        ts: (attrs.match(/timestamp="([^"]*)"/) || [])[1] || "",
        title: (attrs.match(/title="([^"]*)"/) || [])[1] || "",
      });
    }
    const intro = clean(segs[0]);
    const chapters = [];
    for (let i = 0; i < tags.length; i++) {
      const body = clean(segs[i + 1] || "");
      if (body) chapters.push({ ts: tags[i].ts, title: tags[i].title, text: body });
    }
    let outro = "";
    if (chapters.length) {
      const last = chapters[chapters.length - 1];
      const paras = last.text.split(/\n{2,}/);
      const tail = paras[paras.length - 1] || "";
      if (paras.length > 1 && /[？?]$/.test(tail.trim()) && tail.trim().length < 100) {
        outro = paras.pop().trim();
        last.text = paras.join("\n\n");
      }
    }
    return { text: clean(raw), intro, chapters, outro };
  }

  let loginCache = { at: 0, value: null, user: null };
  async function checkLogin(force) {
    const now = Date.now();
    if (!force && loginCache.value !== null && now - loginCache.at < 15000) return loginCache.value;
    try {
      const payload = await getJson(PATHS.selfProfile());
      const c = payload.status_code;
      const user = payload.user || null;
      loginCache = { at: now, value: c === 0 && !!user, user };
      return loginCache.value;
    } catch {
      loginCache = { at: now, value: false, user: null };
      return false;
    }
  }

  globalThis.DG_API = {
    BASE,
    PATHS,
    toVideo,
    toComment,
    toUser,
    extractList,
    statusError,
    getJson,
    getText,
    videoSummary,
    checkLogin,
    enableBridge,
  };
})();