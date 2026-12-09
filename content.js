/**
 * ISOLATED World 内容脚本：打开 https://www.goofish.com/item?id=... 即自动在价格/想要栏下方内嵌展示精确发布时间，
 * 并在页面未渲染出详情容器（如未登录或加载中）时自动回退为右上角悬浮胶囊。
 */
(function () {
  "use strict";

  const MSG_SOURCE = "GOOFISH_ITEM_TIME_EXT";
  const INLINE_ID = "gf-publish-time-inline-bar";
  const FLOAT_ID = "gf-publish-time-floating-pill";
  const parser = window.GoofishTimeParser;
  if (!parser) return;

  // 按 itemId 缓存当前标签页抓到的详情时间数据
  const cacheByItem = new Map();
  let latestRecord = null;
  let floatCollapsed = false;
  let clockDriftMs = 0; // serverMs - localNow

  function isItemPage(href) {
    try {
      const u = new URL(href || window.location.href);
      return u.pathname.startsWith("/item") || (u.searchParams.has("id") && u.pathname.includes("item"));
    } catch (_) {
      return String(href || "").includes("/item");
    }
  }

  function currentItemId() {
    return parser.extractItemIdFromUrl(window.location.href);
  }

  function activeRecord() {
    const id = currentItemId();
    if (id && cacheByItem.has(id)) return cacheByItem.get(id);
    if (latestRecord && (!id || !latestRecord.itemId || latestRecord.itemId === id)) {
      return latestRecord;
    }
    return null;
  }

  function persistForPopup(record) {
    try {
      if (!chrome || !chrome.storage || !chrome.storage.local || !record) return;
      const key = record.itemId ? `item_${record.itemId}` : "item_latest";
      chrome.storage.local.set({
        [key]: record,
        item_latest: Object.assign({ url: window.location.href, savedAt: Date.now() }, record),
      });
    } catch (_) {}
  }

  /**
   * 定位闲鱼 PC 详情页的价格/想要统计栏（严格排除 <a data-spm="want">「聊一聊」按钮！）
   */
  function findInlineAnchor() {
    // 1. 优先匹配价格下方的 "N人想要 · M浏览" 统计 DIV（p_item-index.js: div.want--ecByv3Sr）
    const wantDivs = document.querySelectorAll('div[class*="want--"]');
    for (const el of wantDivs) {
      if (el.tagName === "DIV" && !el.closest('[data-spm="want"]') && !el.closest('[class*="buttons--"]')) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 || el.offsetParent !== null) {
          return { target: el, position: "afterend" };
        }
      }
    }

    // 2. 次选价格主容器（p_item-index.js: div.price--OEWLbcxC）
    const priceDivs = document.querySelectorAll('div[class*="price--"]');
    for (const el of priceDivs) {
      if (el.tagName === "DIV" && !el.closest('a[href*="/item"]')) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 40 || el.offsetParent !== null) {
          return { target: el, position: "afterend" };
        }
      }
    }

    // 3. 备选卖家头部栏下方（data-spm="itemHeader"）
    const header = document.querySelector('[data-spm="itemHeader"]');
    if (header) {
      return { target: header, position: "afterend" };
    }

    return null;
  }

  function buildStatusModel(rec) {
    const id = currentItemId();
    if (!rec) {
      return {
        state: "loading",
        badge: "读取中",
        tierClass: "gf-tier-loading",
        primaryText: "正在从闲鱼详情流读取商品发布时间…",
        secondaryText: id ? `商品 ID: ${id}` : "",
        copyText: "",
      };
    }

    if (rec.status === "session_expired") {
      return {
        state: "warn",
        badge: "需登录闲鱼",
        tierClass: "gf-tier-warn",
        primaryText: "当前网页未登录或登录已过期，登录闲鱼后刷新即可自动显示发布时间",
        secondaryText: id ? `商品 ID: ${id}` : "",
        copyText: "",
      };
    }

    if (rec.status === "risk_blocked") {
      return {
        state: "warn",
        badge: "触发验证",
        tierClass: "gf-tier-warn",
        primaryText: "详情接口触发闲鱼安全验证，完成页面验证或刷新后即可显示发布时间",
        secondaryText: id ? `商品 ID: ${id}` : "",
        copyText: "",
      };
    }

    if (rec.status !== "ok" || !Number.isFinite(rec.publishMs)) {
      return {
        state: "warn",
        badge: "无时间字段",
        tierClass: "gf-tier-warn",
        primaryText: "该商品类型未返回发布时间戳",
        secondaryText: rec.itemId ? `商品 ID: ${rec.itemId}` : "",
        copyText: "",
      };
    }

    const nowRef = Date.now() + clockDriftMs;
    const exactPublish = parser.formatBeijingDateTime(rec.publishMs);
    const age = parser.formatRelativeAge(rec.publishMs, nowRef);

    let tierClass = "gf-tier-normal";
    let badge = age.text;
    if (age.tier === "fresh-5m") {
      tierClass = "gf-tier-fresh5m";
      badge = `新上架 · ${age.text}`;
    } else if (age.tier === "fresh-1h") {
      tierClass = "gf-tier-fresh1h";
    } else if (age.tier === "stale") {
      tierClass = "gf-tier-stale";
    }

    const extraParts = [];
    if (rec.isPolished && Number.isFinite(rec.updateMs)) {
      const exactUpdate = parser.formatBeijingDateTime(rec.updateMs);
      const updAge = parser.formatRelativeAge(rec.updateMs, nowRef);
      extraParts.push(`最近擦亮/编辑：${exactUpdate}（${updAge.text}）`);
      if (age.diffSec > 86400) {
        tierClass = "gf-tier-polished";
      }
    }
    if (rec.city) {
      extraParts.push(`发布地：${rec.city}`);
    }

    const copyLines = [`商品ID: ${rec.itemId || id || "-"}`, `发布时间: ${exactPublish} (${age.text})`];
    if (rec.isPolished && Number.isFinite(rec.updateMs)) {
      copyLines.push(`最近修改: ${parser.formatBeijingDateTime(rec.updateMs)}`);
    }

    return {
      state: "ok",
      badge,
      tierClass,
      exactPublish,
      primaryText: `发布于 ${exactPublish}`,
      secondaryText: extraParts.join("  ·  "),
      copyText: copyLines.join(" | "),
    };
  }

  function copyToClipboard(text, btnEl) {
    if (!text) return;
    const done = () => {
      if (!btnEl) return;
      const old = btnEl.textContent;
      btnEl.textContent = "已复制";
      btnEl.classList.add("gf-copied");
      setTimeout(() => {
        btnEl.textContent = old;
        btnEl.classList.remove("gf-copied");
      }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      cb();
    } catch (_) {}
    ta.remove();
  }

  function populateNode(container, model, isFloating) {
    container.className = `${isFloating ? "gf-time-float" : "gf-time-inline"} ${model.tierClass}`;
    container.setAttribute("data-gf-state", model.state);

    container.textContent = "";

    const row1 = document.createElement("div");
    row1.className = "gf-time-main-row";

    const dot = document.createElement("span");
    dot.className = "gf-time-dot";
    row1.appendChild(dot);

    const badge = document.createElement("span");
    badge.className = "gf-time-badge";
    badge.textContent = model.badge;
    row1.appendChild(badge);

    const primary = document.createElement("span");
    primary.className = "gf-time-exact";
    primary.textContent = model.primaryText;
    row1.appendChild(primary);

    if (model.copyText) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "gf-time-copy-btn";
      copyBtn.textContent = "复制";
      copyBtn.title = "复制精确发布时间与商品 ID";
      copyBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        copyToClipboard(model.copyText, copyBtn);
      });
      row1.appendChild(copyBtn);
    }

    if (isFloating) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "gf-time-min-btn";
      closeBtn.textContent = "×";
      closeBtn.title = "收起悬浮提示";
      closeBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        floatCollapsed = true;
        container.style.display = "none";
      });
      row1.appendChild(closeBtn);
    }

    container.appendChild(row1);

    if (model.secondaryText) {
      const row2 = document.createElement("div");
      row2.className = "gf-time-sub-row";
      row2.textContent = model.secondaryText;
      container.appendChild(row2);
    }
  }

  function render() {
    if (!document.body) return;

    const existingInline = document.getElementById(INLINE_ID);
    const existingFloat = document.getElementById(FLOAT_ID);

    if (!isItemPage(window.location.href)) {
      if (existingInline) existingInline.remove();
      if (existingFloat) existingFloat.remove();
      return;
    }

    const model = buildStatusModel(activeRecord());
    const anchor = findInlineAnchor();

    if (anchor && anchor.target) {
      let inlineEl = existingInline;
      if (!inlineEl) {
        inlineEl = document.createElement("div");
        inlineEl.id = INLINE_ID;
      }
      if (inlineEl.previousElementSibling !== anchor.target) {
        anchor.target.insertAdjacentElement(anchor.position, inlineEl);
      }
      populateNode(inlineEl, model, false);
      // 内嵌成功时隐藏右上角兜底浮窗，保持页面清爽不重复
      if (existingFloat) existingFloat.style.display = "none";
    } else if (!floatCollapsed) {
      // 未找到价格栏（例如未登录拦截页、加载中或改版）时展示右上角悬浮胶囊
      let floatEl = existingFloat;
      if (!floatEl) {
        floatEl = document.createElement("div");
        floatEl.id = FLOAT_ID;
        document.body.appendChild(floatEl);
      }
      floatEl.style.display = "block";
      populateNode(floatEl, model, true);
    }
  }

  // 接收 MAIN world 转发的原始详情接口响应或路由变化
  window.addEventListener("message", function (event) {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== MSG_SOURCE) return;

    if (msg.type === "DETAIL_RAW_RESPONSE" && msg.payload) {
      const { apiUrl, rawBody, reqBody } = msg.payload;
      if (!parser.isDetailApiUrl(apiUrl)) return;
      let reqItemId = currentItemId();
      if (typeof reqBody === "string" && reqBody.includes("itemId")) {
        try {
          const decoded = decodeURIComponent(reqBody);
          const m = decoded.match(/"itemId"\s*:\s*"?(\d+)"?/);
          if (m) reqItemId = m[1];
        } catch (_) {}
      }
      const rec = parser.parseDetailPayload(rawBody, reqItemId);
      if (!rec || rec.status === "token_refreshing") return;

      latestRecord = rec;
      if (rec.itemId) {
        cacheByItem.set(String(rec.itemId), rec);
      }
      if (Number.isFinite(rec.serverMs)) {
        clockDriftMs = rec.serverMs - Date.now();
      }
      persistForPopup(rec);
      floatCollapsed = false;
      render();
    } else if (msg.type === "ROUTE_CHANGED") {
      floatCollapsed = false;
      render();
    }
  });

  // 响应 Popup 弹窗主动查询当前页商品时间状态
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (req, _sender, sendResponse) {
      if (req && req.type === "GET_CURRENT_ITEM_TIME") {
        const rec = activeRecord();
        sendResponse({
          isItemPage: isItemPage(window.location.href),
          itemId: currentItemId(),
          url: window.location.href,
          record: rec,
          model: buildStatusModel(rec),
        });
        return true;
      }
    });
  }

  // DOM 就绪与 React 重渲染守护（使用 setTimeout 而非 rAF，保证后台标签页打开也能即时挂载）
  let timerScheduled = false;
  function scheduleRender() {
    if (timerScheduled) return;
    timerScheduled = true;
    setTimeout(function () {
      timerScheduled = false;
      render();
    }, 30);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleRender, { once: true });
  } else {
    scheduleRender();
  }

  const observer = new MutationObserver(function (mutations) {
    if (!isItemPage(window.location.href)) return;
    for (const m of mutations) {
      if (m.target && (m.target.id === INLINE_ID || m.target.id === FLOAT_ID)) continue;
      if (m.target && m.target.closest && (m.target.closest("#" + INLINE_ID) || m.target.closest("#" + FLOAT_ID))) {
        continue;
      }
      if (!document.getElementById(INLINE_ID)) {
        scheduleRender();
        break;
      }
    }
  });

  const startObserver = function () {
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  };
  startObserver();

  // 每 15 秒刷新一次相对时长（如 "刚刚发布" -> "1分钟前"）
  setInterval(function () {
    if (isItemPage(window.location.href) && activeRecord()) {
      render();
    }
  }, 15000);
})();
