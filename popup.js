(function () {
  "use strict";

  const parser = window.GoofishTimeParser;
  const elTag = document.getElementById("statusTag");
  const elId = document.getElementById("itemId");
  const elPub = document.getElementById("pubTime");
  const elAge = document.getElementById("relAge");
  const elUpd = document.getElementById("updTime");
  const elCity = document.getElementById("city");
  const elHint = document.getElementById("hintBox");
  const elBtn = document.getElementById("copyBtn");

  function renderRecord(rec, fallbackId) {
    if (!rec) {
      elTag.textContent = "等待打开商品";
      elId.textContent = fallbackId || "非商品详情页";
      return;
    }
    elId.textContent = rec.itemId || fallbackId || "--";
    if (rec.status !== "ok" || !Number.isFinite(rec.publishMs)) {
      elTag.textContent = rec.status === "session_expired" ? "需登录" : "未获取";
      elPub.textContent = rec.status === "session_expired" ? "请先登录闲鱼网页" : "待刷新";
      return;
    }
    const pubStr = parser.formatBeijingDateTime(rec.publishMs);
    const age = parser.formatRelativeAge(rec.publishMs, Date.now());
    elTag.textContent = age.text;
    elPub.textContent = pubStr;
    elAge.textContent = age.text;
    elUpd.textContent =
      rec.isPolished && Number.isFinite(rec.updateMs)
        ? parser.formatBeijingDateTime(rec.updateMs)
        : "无二次擦亮";
    elCity.textContent = rec.city || "--";
    if (rec.title) {
      elHint.textContent = `商品：${rec.title.slice(0, 48)}`;
    }

    const copyText = `商品ID: ${rec.itemId || fallbackId} | 发布时间: ${pubStr} (${age.text})`;
    elBtn.style.display = "block";
    elBtn.onclick = function () {
      navigator.clipboard.writeText(copyText).then(function () {
        elBtn.textContent = "已复制到剪贴板";
        setTimeout(function () {
          elBtn.textContent = "一键复制发布时间与商品 ID";
        }, 1400);
      });
    };
  }

  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) return;
    const urlId = parser.extractItemIdFromUrl(tab.url || "");
    chrome.tabs.sendMessage(tab.id, { type: "GET_CURRENT_ITEM_TIME" }, function (resp) {
      if (chrome.runtime.lastError || !resp) {
        chrome.storage.local.get(["item_latest"], function (res) {
          renderRecord(res && res.item_latest, urlId);
        });
        return;
      }
      renderRecord(resp.record, resp.itemId || urlId);
    });
  });
})();
