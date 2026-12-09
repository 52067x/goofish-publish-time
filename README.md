# Goofish Publish Time · 闲鱼网页版商品发布时间、上架延迟时间与擦亮识别扩展

> **打开闲鱼 PC 商品详情页，零延迟时间原位透出精确到秒的「首次发布时间」、「发现延迟时间（上架时长）」与「最近擦亮/编辑时间」。**  
> 基于 Chromium Manifest V3 `MAIN` + `ISOLATED` 双世界隔离架构实现 —— **零额外网络请求、零附加延迟时间损耗、零第三方运行时依赖、零风控（`RGV587`）触发风险**。

![实机页面渲染效果](assets/showcase-clean.png)

---

## 为什么需要它？（直击闲鱼搜索曝光的「延迟时间」盲区）

在闲鱼 PC 网页端（`https://www.goofish.com/item?id=...`）浏览或验证监控推送的商品时，页面前端包（`p_item-index.js`）虽然已经向网关请求了 `mtop.taobao.idle.pc.detail`（`v1.0`），但视图层仅渲染了售价、`wantCnt`（想要人数）与 `browseCnt`（浏览量），**将响应体 `data.itemDO` 中现成下发的创建与修改时间戳直接丢弃**。

这让买家与实时监控场景陷入三个核心**延迟时间**盲区：
1. **无法度量「发布 → 发现」的真实延迟时间**：点开一条商品时，看不出从卖家按下发布键到你打开页面的**延迟时间**究竟是「30 秒内的秒级新货」，还是已经经历了「10 分钟以上的搜索索引延迟时间」，甚至是「挂了两个月没人要的滞销品」；
2. **监控通道延迟时间无从核验**：做实时上新提醒或关键词检索对比时，缺少详情页权威 `gmtCreate` 秒级基准，无法一眼核算出推送链路与网页搜索之间的真实**延迟时间**差；
3. **老货擦亮伪装零延迟时间假象**：部分老库存每天定时擦亮或微调文案，在列表中伪装成低**延迟时间**的刚上架新品，实则首次发布早已过去数日。

本扩展在不增加任何额外接口请求与网络**延迟时间**的前提下，把闲鱼详情流里原本下发的时间证据直接还原到商品价格下方，让每一件商品的真实发布时刻与发现**延迟时间**一目了然。

---

## 核心工程特性

### 1. 被动流旁路监听：零额外请求 · 零附加延迟时间 · 零风控暴露
市面上常见的增强脚本往往等页面加载完后再自行拼接 `_m_h5_tk` 签名重发一次 MTOP 请求——既凭空增加数百毫秒的二次往返**延迟时间**，又极易破坏单账号频控水位或因缺少 `cbc` / `x5sec` 令牌触发阿里系 Baxia `RGV587` 滑块判罚。  
本扩展采用**纯被动旁路观察（Passive Wire Tap）**：
- 只读监听宿主页面自身发出的 `mtop.taobao.idle.pc.detail`（同时兼容 `awesome.detail` / `item.info`）响应副本，**插件侧网络延迟时间为 0 ms**；
- 全覆盖 `XMLHttpRequest`、`window.fetch` 以及 `lib-mtop` 动态 `<script>` `mtopjsonp*` 回调三类传输通道；
- 自动忽略 `_____tmd_____` 验证上报请求与 `_m_h5_tk` 令牌自动续期（`FAIL_SYS_TOKEN_EXOIRED`）中间态，等待正式重试报文到达后零**延迟时间**同步渲染。

### 2. Manifest V3 `MAIN` + `ISOLATED` 双世界物理隔离
- **`MAIN` 世界（`page_hook.js`，`document_start`）**：在文档首字节阶段抢先注入约 170 行无依赖只读钩子，杜绝因注入过晚漏抓首屏详情包导致的显示**延迟时间**；通过 `Object.defineProperty` 固化幂等守卫，规避 Chromium `ScriptInjectionManager` 跨世界同名脚本去重陷阱。
- **`ISOLATED` 世界（`parser.js` + `content.js`）**：在浏览器扩展隔离沙箱内完成 JSON/JSONP 解析、多源时间戳归一、延迟时间换算、DOM 挂载及 `chrome.storage.local` 同步，与宿主 React 状态树彻底解耦。

### 3. 首次发布 vs. 最近擦亮双时间轴（精准剥离擦亮延迟时间差）
同时提取并比对两类时间证据：
- **首次发布时间**：按优先级归一 `itemDO.GMT_CREATE_DATE_KEY`、`itemDO.gmtCreate`、`createTime`、`publishTime`、`sellerItems[].gmtCreate` 等字段（兼容 13 位毫秒、10 位秒、东八区日期串与 ISO-8601）；
- **最近修改/擦亮时间**：提取 `itemDO.GMT_UPDATE_DATE_KEY`、`modifyTime`、`gmtModified`、`attributes.proPolishTime`、`gmtShelf`；
- 当最近修改与首次发布之间的**延迟时间**差 **≥ 60 秒** 时，自动在副栏追加 **「最近擦亮/编辑：YYYY-MM-DD HH:mm:ss（X前）」**，挂牌超过 24 小时的擦亮老货自动切换为琥珀金提醒样式。

### 4. 服务端时钟漂移补偿（消除本机时钟误差对延迟时间计算的干扰）
优先读取响应中的网关权威时间 `data.serverTime`，实时计算与本机系统时钟的偏移量（`clockDriftMs = serverMs - Date.now()`）。即便本机系统时间快慢数分钟，也能精确算出商品从发布到当前时刻的真实**延迟时间**，绝不出现负数时长或秒级新品误判。

### 5. 原位内嵌 + 悬浮胶囊双模态自适应（后台标签页零挂载延迟时间）
- **原位内嵌模式**：精准挂载于详情页价格与 `div[class*="want--"]`（「N人想要 · M浏览」）正下方，同时通过语义过滤显式排除同名样式前缀的 `<a data-spm="want">`「聊一聊」按钮；
- **后台标签页零延迟时间直出**：渲染调度采用 `setTimeout` + `MutationObserver` 而非 `requestAnimationFrame`，规避 Chromium 对后台/遮挡标签页冻结帧回调造成的挂载**延迟时间**——中键批量在后台打开十几个商品页，切过去时发布时间与**延迟时间**均已就绪；
- **优雅降级胶囊**：当处于未登录态（`FAIL_SYS_SESSION_EXPIRED`）、安全验证页或页面改版找不到内嵌锚点时，自动回退为右上角毛玻璃悬浮胶囊即时提示当前状态；在页面内点击推荐商品触发 `pushState` / `replaceState` 无刷新切页时零**延迟时间**跟随更新。

---

## 上架延迟时间与新鲜度视觉分级

| 等级 | 距首次发布的延迟时间 | 视觉样式 | 典型判断场景 |
| --- | --- | --- | --- |
| **新上架（秒级低延迟时间）** | 延迟时间 `≤ 5 分钟` | 鲜绿底色 + 脉冲绿点 (`新上架 · X分Y秒前`) | 刚发出的极低延迟时间实时好价，优先决策抢购 |
| **近期上架** | 延迟时间 `5 分钟 ~ 1 小时` | 青蓝底色徽标 (`X分钟前`) | 常规网页搜索索引延迟时间窗口内的新鲜货源 |
| **常规在售** | 延迟时间 `1 小时 ~ 30 天` 且无擦亮 | 浅灰原生卡片 | 常规在售商品比价对比 |
| **老货二次擦亮** | 首次发布 `> 24 小时` 且擦亮延迟时间差 `≥ 60 秒` | 琥珀金边框与徽标 + 擦亮时刻副标 | 识破利用每日擦亮伪装低延迟时间新品的老库存 |
| **久远库存 / 状态提醒** | 延迟时间 `≥ 30 天` / 未登录 / 触发验证 | 中性灰 / 暖橙状态胶囊 | 提示登录闲鱼或核实长期滞销库存状态 |

---

## 30 秒安装指南（Chrome / Edge / Brave / Arc 通用）

1. 克隆本仓库，或点击右上角 **Code → Download ZIP** 解压到本地固定目录（扩展运行时直接引用该目录，加载后请勿删除）：
   ```bash
   git clone https://github.com/52067x/goofish-publish-time.git
   ```
2. 打开浏览器扩展管理页：
   - **Google Chrome**：地址栏输入 `chrome://extensions/`
   - **Microsoft Edge**：地址栏输入 `edge://extensions/`
3. 打开页面上的 **「开发者模式」**（Developer mode）开关。
4. 点击 **「加载已解压的扩展程序」**（Load unpacked），直接选择本项目根目录 `goofish-publish-time`。
5. 打开任意已登录的闲鱼商品详情页（`https://www.goofish.com/item?id=...`），价格下方即刻零**延迟时间**显示精确到秒的发布时间与上架时长（也可点击浏览器右上角扩展图标打开摘要面板一键复制）。

---

## 目录结构与离线测试

本项目**零外部 npm 依赖**，解析内核采用 UMD 模块封装，可直接在 Node.js 18+ 下运行内置契约单元测试：

```text
goofish-publish-time/
├── manifest.json          # Manifest V3 扩展声明（MAIN + ISOLATED 双世界 document_start 零延迟时间注入）
├── page_hook.js           # MAIN World 极简只读网络与 SPA 路由钩子
├── parser.js              # UMD 纯函数时间解析、服务端时钟校准、延迟时间换算与状态分类内核
├── content.js             # ISOLATED World 双模态 DOM 挂载与后台标签页零延迟时间刷新控制器
├── styles.css             # 原生贴合卡片与新鲜度/擦亮分级视觉样式
├── popup.html / popup.js  # 工具栏弹窗摘要与一键复制面板
├── icons/                 # 16 / 48 / 128 扩展图标
├── assets/                # 实机加载渲染验证截图
└── tests/
    └── test_parser.cjs    # Node.js 离线单元测试（覆盖多格式时间戳、JSONP、擦亮时间差与异常分类）
```

运行离线测试：

```bash
npm test
# 或直接执行：
node --test tests/test_parser.cjs
```

---

## 隐私与安全声明

- **零数据外发**：本扩展不连接任何第三方服务器，所有时间解析与延迟时间计算均在本地浏览器内存与本地 `chrome.storage.local` 中完成。
- **最小权限原则**：仅声明 `https://www.goofish.com/*` 与 `https://h5.m.goofish.com/*` 域名注入权限以及本地 `storage` / `activeTab`，不读取 Cookie，不修改页面任何请求参数。

## License

[MIT](./LICENSE)
