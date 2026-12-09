/**
 * MAIN World 极简无侵入网络观察钩子（run_at: document_start）。
 * 只读监听页面自身发出的 mtop.taobao.idle.pc.detail 等详情响应（XHR / Fetch / JSONP）与 SPA 路由切换，
 * 原样转发至 ISOLATED World 解析渲染；不主动发请求、不污染页面全局变量，零风控风险。
 */
(function () {
  "use strict";

  if (window.__GOOFISH_ITEM_TIME_HOOKED__) return;
  Object.defineProperty(window, "__GOOFISH_ITEM_TIME_HOOKED__", {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });

  const MSG_SOURCE = "GOOFISH_ITEM_TIME_EXT";
  const DETAIL_PATTERNS = [
    "mtop.taobao.idle.pc.detail",
    "mtop.taobao.idle.awesome.detail",
    "mtop.taobao.idle.item.info",
  ];

  function isDetailUrl(url) {
    if (!url || typeof url !== "string") return false;
    // 忽略 baxia punishTextFetch / report 辅助上报链接
    if (url.indexOf("_____tmd_____") !== -1) return false;
    return DETAIL_PATTERNS.some((p) => url.indexOf(p) !== -1);
  }

  function emit(type, payload) {
    try {
      window.postMessage(
        {
          source: MSG_SOURCE,
          type,
          href: window.location.href,
          payload,
        },
        window.location.origin
      );
    } catch (_) {}
  }

  // 1. Hook XMLHttpRequest
  const OrigXHR = window.XMLHttpRequest;
  if (OrigXHR && OrigXHR.prototype) {
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;

    OrigXHR.prototype.open = function (_method, url) {
      try {
        this.__gfTimeUrl = typeof url === "string" ? url : String(url || "");
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    OrigXHR.prototype.send = function (body) {
      try {
        const url = this.__gfTimeUrl || "";
        if (isDetailUrl(url)) {
          const reqBody = typeof body === "string" ? body : "";
          this.addEventListener("load", function () {
            try {
              const rawBody =
                this.responseType === "" || this.responseType === "text"
                  ? this.responseText
                  : this.responseType === "json"
                  ? this.response
                  : null;
              if (rawBody) {
                emit("DETAIL_RAW_RESPONSE", { apiUrl: url, rawBody, reqBody });
              }
            } catch (_) {}
          });
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }

  // 2. Hook window.fetch
  if (typeof window.fetch === "function") {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      let url = "";
      let reqBody = "";
      try {
        url = typeof input === "string" ? input : (input && input.url) || "";
        reqBody = init && typeof init.body === "string" ? init.body : "";
      } catch (_) {}

      const p = origFetch.apply(this, arguments);
      if (isDetailUrl(url)) {
        p.then(function (resp) {
          try {
            resp
              .clone()
              .text()
              .then(function (txt) {
                if (txt) {
                  emit("DETAIL_RAW_RESPONSE", { apiUrl: url, rawBody: txt, reqBody });
                }
              })
              .catch(function () {});
          } catch (_) {}
        }).catch(function () {});
      }
      return p;
    };
  }

  // 3. Hook JSONP (<script src="...mtop.taobao.idle.pc.detail...&callback=mtopjsonpX">)
  if (document && document.createElement) {
    const origCreateElement = document.createElement;
    document.createElement = function (tagName) {
      const el = origCreateElement.apply(this, arguments);
      if (typeof tagName === "string" && tagName.toLowerCase() === "script") {
        const wrapJsonp = function (srcUrl) {
          if (!isDetailUrl(srcUrl)) return;
          const m = String(srcUrl).match(/[?&]callback=([a-zA-Z0-9_$]+)/);
          if (!m) return;
          const cbName = m[1];
          const origCb = window[cbName];
          if (typeof origCb === "function" && !origCb.__gfWrapped) {
            const wrapped = function (jsonArg) {
              try {
                emit("DETAIL_RAW_RESPONSE", { apiUrl: srcUrl, rawBody: jsonArg, reqBody: srcUrl });
              } catch (_) {}
              return origCb.apply(this, arguments);
            };
            wrapped.__gfWrapped = true;
            window[cbName] = wrapped;
          }
        };

        const origSetAttr = el.setAttribute;
        el.setAttribute = function (name, value) {
          if (String(name).toLowerCase() === "src") wrapJsonp(value);
          return origSetAttr.apply(this, arguments);
        };

        const desc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, "src");
        if (desc && desc.set) {
          Object.defineProperty(el, "src", {
            configurable: true,
            enumerable: true,
            get: function () {
              return desc.get.call(this);
            },
            set: function (val) {
              wrapJsonp(val);
              return desc.set.call(this, val);
            },
          });
        }
      }
      return el;
    };
  }

  // 4. Hook SPA 路由变化
  for (const method of ["pushState", "replaceState"]) {
    const orig = history[method];
    if (typeof orig === "function") {
      history[method] = function () {
        const ret = orig.apply(this, arguments);
        emit("ROUTE_CHANGED", { href: window.location.href });
        return ret;
      };
    }
  }
  window.addEventListener("popstate", function () {
    emit("ROUTE_CHANGED", { href: window.location.href });
  });
})();
