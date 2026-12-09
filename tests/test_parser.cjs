const test = require("node:test");
const assert = require("node:assert/strict");
const parser = require("../parser.js");

test("extracts exact publish time from GMT_CREATE_DATE_KEY and polish time from modifyTime", () => {
  const payload = {
    api: "mtop.taobao.idle.pc.detail",
    ret: ["SUCCESS::调用成功"],
    data: {
      serverTime: "2026-12-09 18:36:28",
      itemDO: {
        itemId: "1106685217171",
        title: "个人自用 RTX 5060 显卡 99新",
        soldPrice: "1899.00",
        GMT_CREATE_DATE_KEY: "2026-12-09 18:35:00",
        modifyTime: Date.parse("2026-12-09T18:36:15+08:00"),
        browseCnt: 42,
        wantCnt: 3,
      },
      sellerDO: {
        nick: "测试卖家",
        publishCity: "杭州",
        userRegDay: 1200,
      },
    },
  };

  const res = parser.parseDetailPayload(payload);
  assert.equal(res.status, "ok");
  assert.equal(res.itemId, "1106685217171");
  assert.equal(parser.formatBeijingDateTime(res.publishMs), "2026-12-09 18:35:00");
  assert.equal(res.isPolished, true);
  assert.equal(res.city, "杭州");

  const age = parser.formatRelativeAge(res.publishMs, res.serverMs);
  assert.equal(age.tier, "fresh-5m");
  assert.equal(age.text, "1分28秒前");
});

test("supports JSONP string and numeric gmtCreate epoch ms", () => {
  const ms = Date.parse("2026-12-08T10:20:30+08:00");
  const jsonp = `mtopjsonp3(${JSON.stringify({
    ret: ["SUCCESS::调用成功"],
    data: { itemDO: { itemId: "1106685217171", gmtCreate: ms } },
  })})`;

  const res = parser.parseDetailPayload(jsonp);
  assert.equal(res.status, "ok");
  assert.equal(parser.formatBeijingDateTime(res.publishMs), "2026-12-08 10:20:30");
});

test("detects session_expired, token_refreshing and risk_blocked cleanly", () => {
  const expired = parser.parseDetailPayload(
    { ret: ["FAIL_SYS_SESSION_EXPIRED::Session过期"], data: {} },
    "1106685217171"
  );
  assert.equal(expired.status, "session_expired");
  assert.equal(expired.itemId, "1106685217171");

  const tokenExpired = parser.parseDetailPayload(
    { ret: ["FAIL_SYS_TOKEN_EXOIRED::令牌过期"], data: {} },
    "1106685217171"
  );
  assert.equal(tokenExpired.status, "token_refreshing");

  const risk = parser.parseDetailPayload(
    {
      ret: ["FAIL_SYS_USER_VALIDATE", "RGV587_ERROR::SM::哎哟喂"],
      data: { url: "https://bixi.alicdn.com/punish/test" },
    },
    "1106685217171"
  );
  assert.equal(risk.status, "risk_blocked");
});
