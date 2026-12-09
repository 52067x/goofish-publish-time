/**
 * 纯函数解析器：从闲鱼详情接口 (mtop.taobao.idle.pc.detail 等) 响应中提取首次发布时间、擦亮/修改时间及状态。
 * 同时兼容浏览器 MAIN/ISOLATED 环境与 Node 离线单元测试。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.GoofishTimeParser = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DETAIL_API_PATTERNS = [
    "mtop.taobao.idle.pc.detail",
    "mtop.taobao.idle.awesome.detail",
    "mtop.taobao.idle.item.info",
  ];

  function isDetailApiUrl(url) {
    if (!url || typeof url !== "string") return false;
    return DETAIL_API_PATTERNS.some((pat) => url.indexOf(pat) !== -1);
  }

  function asObj(val) {
    return val && typeof val === "object" && !Array.isArray(val) ? val : {};
  }

  function parseKvAttributes(raw) {
    const out = {};
    if (!raw) return out;
    if (typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (typeof raw !== "string") return out;
    for (const seg of raw.split(";")) {
      const idx = seg.indexOf(":");
      if (idx > 0) {
        const k = seg.slice(0, idx).trim();
        const v = seg.slice(idx + 1).trim();
        if (k && v) out[k] = v;
      }
    }
    return out;
  }

  /**
   * 将毫秒/秒时间戳、东八区无时区日期串 ("YYYY-MM-DD HH:mm:ss" / "YYYY/MM/DD HH:mm:ss") 或 ISO 串统一转为毫秒时间戳。
   */
  function parseTimestampMs(raw) {
    if (raw === null || raw === undefined || raw === "") return null;
    if (typeof raw === "number") {
      if (!Number.isFinite(raw) || raw <= 0) return null;
      const ms = raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
      return ms >= 946684800000 && ms <= 4102444800000 ? ms : null;
    }
    const str = String(raw).trim();
    if (!str) return null;

    if (/^\d{10,13}$/.test(str)) {
      const num = Number(str);
      const ms = str.length === 10 ? num * 1000 : num;
      return ms >= 946684800000 && ms <= 4102444800000 ? ms : null;
    }

    // 形如 "2026-12-09 16:42:18" 或 "2026/12/09 16:42"（无时区后缀默认按北京时间 +08:00 解析）
    const cnMatch = str.match(
      /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
    );
    if (cnMatch) {
      const y = cnMatch[1];
      const mo = cnMatch[2].padStart(2, "0");
      const d = cnMatch[3].padStart(2, "0");
      const h = (cnMatch[4] || "00").padStart(2, "0");
      const mi = (cnMatch[5] || "00").padStart(2, "0");
      const s = (cnMatch[6] || "00").padStart(2, "0");
      const parsed = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}+08:00`);
      return Number.isNaN(parsed) ? null : parsed;
    }

    const iso = Date.parse(str);
    if (!Number.isNaN(iso) && iso >= 946684800000 && iso <= 4102444800000) {
      return iso;
    }
    return null;
  }

  function firstValidTimestamp(candidates) {
    for (const [source, val] of candidates) {
      const ms = parseTimestampMs(val);
      if (ms !== null) {
        return { ms, source, raw: String(val) };
      }
    }
    return null;
  }

  function stripJsonp(text) {
    if (typeof text !== "string") return text;
    const trimmed = text.trim();
    if (trimmed.startsWith("{")) return trimmed;
    const m = trimmed.match(/^[a-zA-Z0-9_$]+\(([\s\S]*)\)\s*;?$/);
    return m ? m[1] : trimmed;
  }

  function extractItemIdFromUrl(href) {
    if (!href) return null;
    try {
      const u = new URL(href, "https://www.goofish.com");
      return u.searchParams.get("id") || u.searchParams.get("itemId") || null;
    } catch (_) {
      const m = String(href).match(/[?&](?:id|itemId)=(\d+)/);
      return m ? m[1] : null;
    }
  }

  function classifyRetStatus(retList, dataObj) {
    const joined = Array.isArray(retList) ? retList.join(" | ") : String(retList || "");
    if (/SUCCESS/i.test(joined)) return { code: "ok", retText: joined };
    if (/SESSION_EXPIRED/i.test(joined)) {
      return { code: "session_expired", retText: joined };
    }
    if (/RGV587|USER_VALIDATE|punish/i.test(joined) || (dataObj && dataObj.url && String(dataObj.url).includes("punish"))) {
      return { code: "risk_blocked", retText: joined };
    }
    if (/TOKEN_EXOIRED|TOKEN_EXPIRED|TOKEN_EMPTY/i.test(joined)) {
      return { code: "token_refreshing", retText: joined };
    }
    return { code: "api_error", retText: joined || "UNKNOWN_RESPONSE" };
  }

  /**
   * 解析详情响应 JSON，返回结构化商品发布时间摘要。
   */
  function parseDetailPayload(payload, fallbackItemId) {
    let body = payload;
    if (typeof body === "string") {
      try {
        body = JSON.parse(stripJsonp(body));
      } catch (_) {
        return null;
      }
    }
    if (!body || typeof body !== "object") return null;

    const data = asObj(body.data);
    const retStatus = classifyRetStatus(body.ret, data);
    const item = Object.keys(asObj(data.itemDO)).length > 0 ? asObj(data.itemDO) : data;
    const seller = asObj(data.sellerDO);
    const track = asObj(data.trackParams);

    const itemId = String(
      item.itemId || item.id || data.itemId || track.itemId || track.item_id || fallbackItemId || ""
    ).trim();

    if (retStatus.code !== "ok") {
      return {
        status: retStatus.code,
        retText: retStatus.retText,
        itemId: itemId || null,
        serverMs: parseTimestampMs(data.serverTime) || Date.now(),
      };
    }

    // 查找 sellerDO.sellerItems 中当前商品的补充时间戳
    let matchedSellerItem = {};
    if (Array.isArray(seller.sellerItems) && itemId) {
      const hit = seller.sellerItems.find((cand) => {
        const c = asObj(cand);
        const ci = asObj(c.itemDO);
        return String(c.itemId || c.itemID || c.id || ci.itemId || "") === itemId;
      });
      if (hit) matchedSellerItem = asObj(hit);
    }
    const itemAttrs = Object.assign(
      {},
      parseKvAttributes(item.attributes),
      asObj(item.attributeMap),
      parseKvAttributes(matchedSellerItem.attributes),
      asObj(matchedSellerItem.attributeMap)
    );
    const matchedInner = asObj(matchedSellerItem.itemDO);

    const publishHit = firstValidTimestamp([
      ["itemDO.GMT_CREATE_DATE_KEY", item.GMT_CREATE_DATE_KEY],
      ["itemDO.gmtCreate", item.gmtCreate],
      ["itemDO.createTime", item.createTime],
      ["itemDO.createdAt", item.createdAt],
      ["itemDO.publishTime", item.publishTime],
      ["itemDO.gmtCreateTime", item.gmtCreateTime],
      ["data.GMT_CREATE_DATE_KEY", data.GMT_CREATE_DATE_KEY],
      ["data.gmtCreate", data.gmtCreate],
      ["sellerItems.gmtCreate", matchedInner.gmtCreate || matchedSellerItem.gmtCreate],
      ["attributes.gmtCreate", itemAttrs.gmtCreate],
      ["trackParams.publishTime", track.publishTime],
      ["attributes.gmtShelf", itemAttrs.gmtShelf],
    ]);

    const updateHit = firstValidTimestamp([
      ["itemDO.GMT_UPDATE_DATE_KEY", item.GMT_UPDATE_DATE_KEY],
      ["itemDO.modifyTime", item.modifyTime],
      ["itemDO.gmtModified", item.gmtModified],
      ["itemDO.updateTime", item.updateTime],
      ["itemDO.updatedAt", item.updatedAt],
      ["itemDO.firstModified", item.firstModified],
      ["attributes.proPolishTime", itemAttrs.proPolishTime],
      ["attributes.gmtShelf", itemAttrs.gmtShelf],
      ["sellerItems.gmtShelf", matchedSellerItem.gmtShelf],
    ]);

    const serverMs = parseTimestampMs(data.serverTime) || parseTimestampMs(body.serverTime) || Date.now();
    const publishMs = publishHit ? publishHit.ms : null;
    const updateMs = updateHit ? updateHit.ms : null;
    const isPolished =
      publishMs !== null && updateMs !== null && updateMs - publishMs >= 60 * 1000;

    const toInt = (v) => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(String(v).replace(/,/g, ""));
      return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
    };

    return {
      status: publishMs !== null ? "ok" : "no_time_field",
      retText: retStatus.retText,
      itemId: itemId || null,
      title: String(item.title || "").trim() || null,
      price: String(item.soldPrice || item.price || "").trim() || null,
      publishMs,
      publishSource: publishHit ? publishHit.source : null,
      publishRaw: publishHit ? publishHit.raw : null,
      updateMs,
      updateSource: updateHit ? updateHit.source : null,
      isPolished,
      serverMs,
      city: String(seller.publishCity || seller.city || item.city || "").trim() || null,
      sellerNick: String(seller.nick || seller.uniqueName || "").trim() || null,
      userRegDay: toInt(seller.userRegDay),
      browseCnt: toInt(item.browseCnt),
      wantCnt: toInt(item.wantCnt),
    };
  }

  /**
   * 格式化为北京时间 "YYYY-MM-DD HH:mm:ss"
   */
  function formatBeijingDateTime(ms) {
    if (!Number.isFinite(ms)) return "--";
    const bj = new Date(ms + 8 * 3600 * 1000);
    const y = bj.getUTCFullYear();
    const mo = String(bj.getUTCMonth() + 1).padStart(2, "0");
    const d = String(bj.getUTCDate()).padStart(2, "0");
    const h = String(bj.getUTCHours()).padStart(2, "0");
    const mi = String(bj.getUTCMinutes()).padStart(2, "0");
    const s = String(bj.getUTCSeconds()).padStart(2, "0");
    return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
  }

  /**
   * 计算相对时长与新鲜度等级
   */
  function formatRelativeAge(publishMs, refMs) {
    if (!Number.isFinite(publishMs)) {
      return { text: "未知", tier: "unknown", diffSec: null };
    }
    const now = Number.isFinite(refMs) ? refMs : Date.now();
    const diffSec = Math.max(0, Math.floor((now - publishMs) / 1000));

    let text;
    if (diffSec < 15) {
      text = "刚刚发布";
    } else if (diffSec < 60) {
      text = `${diffSec}秒前`;
    } else if (diffSec < 3600) {
      const m = Math.floor(diffSec / 60);
      const s = diffSec % 60;
      text = m < 10 && s > 0 ? `${m}分${s}秒前` : `${m}分钟前`;
    } else if (diffSec < 86400) {
      const h = Math.floor(diffSec / 3600);
      const m = Math.floor((diffSec % 3600) / 60);
      text = m > 0 ? `${h}小时${m}分前` : `${h}小时前`;
    } else if (diffSec < 86400 * 30) {
      const days = Math.floor(diffSec / 86400);
      const h = Math.floor((diffSec % 86400) / 3600);
      text = days < 3 && h > 0 ? `${days}天${h}小时前` : `${days}天前`;
    } else if (diffSec < 86400 * 365) {
      text = `${Math.floor(diffSec / (86400 * 30))}个月前`;
    } else {
      text = `${(diffSec / (86400 * 365)).toFixed(1)}年前`;
    }

    let tier = "normal";
    if (diffSec <= 300) tier = "fresh-5m";
    else if (diffSec <= 3600) tier = "fresh-1h";
    else if (diffSec >= 86400 * 30) tier = "stale";

    return { text, tier, diffSec };
  }

  return {
    isDetailApiUrl,
    parseTimestampMs,
    extractItemIdFromUrl,
    parseDetailPayload,
    formatBeijingDateTime,
    formatRelativeAge,
  };
});
