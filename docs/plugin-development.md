# 插件开发与维护规范

本项目的每个中转站适配都是一个独立插件。插件是唯一需要按站点维护的东西，比价核心、规范模型表、UI 都不该因为加站点而改动。

## 目录分工

```
plugins/<id>/                  ← 唯一手写源，加站点只改这里
  manifest.json                站点元数据（出现在首页站点列表里）
  plugin.js                    站点适配实现，export const sitePlugin
  models.json                  站内模型写法 → 规范模型 id 的别名表
  preset.json                  可选：站点数据（名称、币种、充值口径、说明），见「数据化插件」
  icon.svg | icon.png          站点图标，首页站点列和筛选列表都用它
src/site-plugins/
  providers/<id>.js            ← 生成物，勿手改
  catalog.js                   ← 生成物，勿手改
src/shared/plugin-order.js  ← 生成物，勿手改
src/shared/site-logos.js    ← 生成物，勿手改
icons/sites/<id>.<ext>      ← 生成物，勿手改
```

站点图标放在插件目录里，文件名固定为 `icon.svg` 或 `icon.png`（≤ 64px，≤ 24KB），构建时复制到 `icons/sites/` 并生成 id → 路径映射。图标缺失时界面退回首字母色块，`npm test` 会报缺图标。抓一次站点图标：

```bash
npm run plugins:icons                       # 抓全部插件
npm run plugins:icons -- --only=sevenai     # 只抓一个
npm run plugins:icons -- --dry              # 只看选中了哪个图标，不落盘
```

生成物是签进仓库的，所以加载扩展不需要先跑构建；但改完 `plugins/` 必须重新生成，否则运行的是旧代码。`npm test` 里有一条 `插件产物与 plugins/ 源保持同步`，漏跑会直接报红。

`plugins/` 是 [独立插件仓库](https://github.com/napstablook666/ai-price-analyzer-plugins) 在扩展仓库旁边的并排签出目录，扩展仓库不跟踪它；构建器默认读上一级的 `../plugins`，插件仓签出到别处时用 `PLUGIN_DIR` 指过去（`PLUGIN_DIR=/path/to/plugins node scripts/plugin-build.mjs --check`）。
Windows PowerShell 里设环境变量：

```powershell
$env:PLUGIN_DIR = 'C:\path\to\plugins'
node scripts/plugin-build.mjs --check
```

## 命令

```bash
node scripts/plugin-build.mjs            # 生成 providers/*.js、catalog.js、plugin-order.js
node scripts/plugin-build.mjs --check     # 只校验有没有漂移，CI/提交前用
node scripts/model-lookup.mjs glm-5.3     # 查规范模型 id（写 models.json 时用）
node canonical/build.mjs --offline        # 重算规范模型表（一般不用动）
npm test                  # 全部测试
```

## manifest.json

```json
{
  "id": "sevenai",
  "name": "SevenAI",
  "host": "sevenai.moe",
  "mode": "direct",
  "order": 1,
  "paths": ["/model-plaza"],
  "description": "公开模型广场，直连采集"
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 必须等于目录名，只能用 `a-z0-9-` |
| `name` | 是 | 首页显示的名字 |
| `host` | 是 | 主域名，决定站点地址匹配 |
| `mode` | 是 | `direct`（直连公开接口）或 `page`（用浏览器登录态抓页面） |
| `order` | 是 | 首页排序，新增插件排到现有最大值之后 |
| `hosts` | 否 | 一个插件覆盖多个域名时写全量列表 |
| `paths` | 否 | 允许的路径，用来和同域的其他插件区分 |
| `category` | 否 | `paid`（默认）/ `public`（公益） |
| `addable` | 否 | `false` 表示不显示「添加」，只能按具体地址添加 |
| `kind` | 否 | `price`（默认，目前只有这一种取值） |
| `description` | 否 | 首页的一行说明 |
| `status` | 否 | `active`（默认）或 `obsolete`（站点已停用） |
| `obsoleteReason` | 停用时必填 | 8 到 240 字说明为什么停，会显示在插件商店的详情里 |
| `obsoleteSince` | 停用时必填 | `YYYY-MM-DD`，停用生效日期 |


### 停用一个站点

站点关停后不要直接删目录，先标 `status: "obsolete"`：

```json
{
  "status": "obsolete",
  "obsoleteReason": "站点 2026-03 起公开接口全部 404，域名已停止解析",
  "obsoleteSince": "2026-03-20"
}
```

停用只影响展示与安装入口：插件商店默认列表不再出现它，已添加的老用户照常采集（站点复活时把 `status` 去掉即可，不用重写适配器）。停用满三个月仍无恢复迹象，再删目录。

谁该停用不用人盯：`npm run health:check` 连续三期判失败会把站点记成「疑似停用」，`out/health/retire-proposal.json` 给出提案，核对后 `npm run health:retire -- --write` 落库，再跑 `npm run plugins:build` 提交 `plugins/`。

同域放两个插件时，两边都必须写 `paths`，否则构建直接报错。

## 仓库数据补丁

站点调价、换充值档位、补模型别名这类变化只是数据，不值得为它发一次版。仓库 `plugins.json` 里可以给内置插件挂一条补丁，扩展刷新仓库后当场生效，不用重新装。

```json
{
  "id": "example",
  "needsCode": true,
  "version": "0.30.1",
  "patch": {
    "preset": { "rechargeRmb": 7.5 },
    "modelAliases": [{ "alias": "gpt-4o", "canonicalId": "openai/gpt-4o" }],
    "priceMap": "base-a"
  }
}
```

三条硬规矩，任何一条不满足整条拒绝，并在选项页「插件仓库」下方写明原因：

- 只认 `patch` 里的 `preset`、`modelAliases`、`priceMap` 三个字段。出现 `request`、`responseFormat`、`mode`、`auth`、`adapter`、`kind`、`paths` 任何一个，说明它想改采集行为，直接拒。远端 JSON 不该决定请求打到哪、报文怎么解。
- `version` 必须高于内置版本，否则不生效。补丁按版本重放，版本不涨就等于没改，也分不清到底生效过没有。
- 单条补丁不超过 8000 字节。补丁是一次微调，超过这个量级说明该发版了。

应用方式是浅合并：`preset` 与内置值合并，同名字段取补丁值；`modelAliases` 和 `priceMap` 整体替换，不做拼接。补丁不改插件原对象，运行时会重新构建一个 provider。

声明式插件（`needsCode: false`）不走这条路，它由仓库索引整体注册，写 `patch` 无效。

## plugin.js

只导出一个对象，其他一切由构建器补：

```js
import { requestPolicy, CENTOS_PRICING_ENDPOINT } from "@app/core/provider-registry.js";

export const sitePlugin = {
  id: "centos",
  host: "ai.centos.hk",
  matches: ({ hostname, path }) => hostname === "ai.centos.hk" && path === "/pricing",
  prepare: (stationInput, { url }) => ({ ...stationInput, baseUrl: url.origin, /* … */ }),
  mode: "direct",
  responseFormat: "tokenflux",
  authType: "none",
  rationale: "公开定价 API 直连采集",
  preset: { id: "centos", name: "ai.centos.hk", /* … */ },
  request: requestPolicy(() => CENTOS_PRICING_ENDPOINT, { credentials: "omit" })
};
```

契约要点：

- `id` 必须和目录名、manifest 的 `id` 一致；`matches` 必须是函数，否则注册时报错。
- `matches(context, station)` 拿到 `{ url, hostname, path, hashPath }`，返回布尔。
- `prepare(stationInput, context)` 在添加站点时改写站点记录（baseUrl、adapter、auth），可以省略。
- `responseFormat` 必须是 `src/core/response-formats.js` 里 `RESPONSE_FORMAT_DEFINITIONS` 的键，写错的值会被打回 `auto`。站点只是字段名不同就写 `"price-map"` 加 `adapter.priceMap`，不要为一家站点加枚举值。
- `request` 决定采集请求怎么发：`requestPolicy(urlOrFn, { credentials })`。`page` 模式通常用 `localStoragePageAuth` / `cookiePageAuth`；登录态只在 HttpOnly cookie 里的站点用 `cookieRefreshAuth({ cookieName, refreshPath, accessTokenPath, expiresAtPath })`，由 service worker 借 DNR 换出 access token。
- `decodeResponse(payload)` 是同步纯函数：采集器读取主响应并把普通 `request.aux` 挂到 `payload.__aux` 后、价格校验与归一前调用。可解析 HTML 内嵌 JSON，也可合并多份报价；无钩子时保持原响应。失败向上报错，不回退旧目录，不执行站点脚本。示例见 SpiderAI（HTML）与 Leaflow（目录 + 计费 API）。
- Leaflow 的目录、充值和计费边界见 [Leaflow 插件取证](./leaflow-research.md)。
- OpenRouter 的目录口径、长度档形状和充值费率见 [OpenRouter 插件取证](./openrouter-research.md)。
- `preset` 是插件自带的默认站点模板，首页「添加」用的就是它。
- `modelAliases` 不要手写，构建器会从 `models.json` 注入。

硬约束：

- 只能 `import … from "@app/core/…"` 或 `"@app/shared/…"`，构建时改写成扩展内的相对路径。写 `../../` 会被测试拦下。
- 禁止动态 `import()`，MV3 的 service worker 只认静态导入。
- 插件代码跑在 service worker 里，没有 DOM；要读页面数据就走 `mode: "page"` 的采集请求，不要在插件里操作 DOM。

## 数据化的插件：preset.json + defineSitePlugin

模板站、以及「只是换了个域名」的站，不该各写一份 `plugin.js`。这类站把数据放进 `preset.json`，`plugin.js` 只剩一次工厂调用：

```js
import preset from "./preset.json" with { type: "json" };
import { defineSitePlugin } from "@app/core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT } from "@app/core/provider-registry.js";

export const sitePlugin = defineSitePlugin({
  preset,
  hosts: ["0ait.com", "www.0ait.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: { base: "tokenflux" } },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "…"
});
```

工厂负责补齐 `matches` / `prepare` / `mode` / `authType`，规则写死在这里，站点不再各写一遍：

- `matches`：域名在 `hosts` 里（小写比较）、路径在 `paths` 里才算命中；`matchAnyPath: true` 时只看域名。
- `prepare`：`baseUrl` 用「插件声明的域名」+ `baseUrlPath`。用户从 `www.` 进来、插件声明的是裸域时，落到裸域上，采集结果不会因为多一个 www 被当成两个站。
- `preset.json` 里出现的键整体并进 `preset`；`preset.json` 不许写 `adapter`，采集行为归 `plugin.js`，数据归 `preset.json`，构建器直接拦。
- 需要额外顶层字段（`decodeResponse`、`localStoragePageAuth` 之类）时用 `extras` 传，工厂会原样搬到插件对象上。
- `preset.json` 的导入只允许 `./preset.json` 这一种写法，构建时内联成常量，不改扩展的加载方式。

改数据（价格档位、充值口径、说明）只动 `preset.json`；改采集行为才动 `plugin.js`。两者分开以后，报价变更的 diff 是纯数据，评审不用读代码。

## models.json

站内写法和规范模型对不上时，插件自己声明别名：

```json
{
  "aliases": {
    "claude-4.5-sonnet": "claude-sonnet-4-5",
    "限时-gpt-5.5": "gpt-5-5"
  }
}
```

匹配优先级（`src/core/matching.js`）：
1. 人工确认的覆盖（`modelMatchOverrides`）
2. 插件别名（本文件）
3. 已接受的 AI 匹配缓存（`llmMatchCache`；独立于人工覆盖）
4. 规范模型层：`claude-4.6-sonnet`、`anthropic/claude-sonnet-4.6:batch`、`Anthropic: Claude Sonnet 4.6` 自动归到一起
5. 精确 / 后缀 / 忽略版本 / 模糊等内置规则

绝大多数拼写差（大小写、`_`/`.`/空格、`provider/` 前缀、`:free` `:thinking` 后缀、`-[日期]` 尾巴）系统已经能自己收敛，不用写别名。写之前先查：

```bash
node scripts/model-lookup.mjs claude sonnet
```

查到就填规范 id；查不到说明它确实是个新模型，别名表也解决不了，先确认规范表是否需要重算。

## 登录后的充值方案

先确认部署的真实充值配置接口及字段单位，再在插件 `request.aux` 中添加 `rechargeOfferAux`。公共逻辑集中在 `src/core/recharge-offers.js`，站点只声明已经取证的差异；不要因为后端模板相同就向全部站点加同一路径。

当前接入飓星 `/api/user/topup/info`（`new-api`）和吉吉 `/api/v1/payment/checkout-info`（`sub2api`）。前者只为充值借用页面 Cookie 与 `uid`，模型价格继续匿名直连；后者继承已有 pageAuth 与 refresh 配置。

```js
import { rechargeOfferAux, requestPolicy } from "@app/core/provider-registry.js";

request: requestPolicy(PRICING_ENDPOINT, {
  credentials: "omit",
  aux: [rechargeOfferAux({
    endpoint: "/api/user/topup/info",
    format: "new-api",
    context: "page",
    credentials: "include",
    pageAuth: { source: "localStorage", storageKey: "uid", header: "New-Api-User" },
    pageHeaders: ["New-Api-User"],
    sessionReuse: "充值使用当前浏览器的登录会话和 uid；模型价格公开读取。"
  })]
})
```

`context` 默认为 `inherit`，沿用主请求的 direct/page 通道；`page` 为该请求按需复用已有页面或创建临时页。充值项固定为同源 GET、无 body，不继承主价格 POST 的请求体。认证头、Cookie、refresh 和令牌回写使用现有认证链路。该项由采集器单独解析，不进入普通 `__aux` 或模型价格归一化。未声明充值项的站点没有额外请求；手动 JSON 导入也不发请求。

### 记录字段与单位

每次采集在快照 `rechargeOffer` 保存版本 1 的允许字段：

| 字段 | 内容 |
| --- | --- |
| `status`、`checkedAt`、`collectedAt` | `ok` / `needsLogin` / `failed` / `unsupported`，尝试时间与成功采集时间 |
| `source` | 去掉查询、片段和凭据的 endpoint，以及 `new-api` / `sub2api` 格式 |
| `verification` | 固定 `unverified`，本轮没有自动核验入口 |
| `amounts` | 充值面额、币种、到账额度、到账单位；缺少依据的值为 null |
| `bonusTiers` | `amount` 阈值、`bonusAmount` 金额或 `bonusRate` 比例、币种与单位 |
| `channels` | 渠道名称、币种、`feeRate`、上下限、启用状态 |
| `conditions` | `minAmount`、`maxAmount`、`notice`、`bonusMode`、`billingPeriod`、`recurring` |
| `issue` | 有界的失败分类；不保存原响应、订单、余额或令牌 |

New API `amount_bonus` 是赠送金额，Sub2API `recharge_bonus_tiers` 是赠送比例。`fee_rate: 1` 存成 `feeRate: 0.01`；已知的 0 和 false 保留，未知值保持 null，不推定币种或 1:1 到账。配置列表最多 100 项，说明最多 400 字符。共享的 `readNewApiTopupInfo` / `readSub2Checkout` 继续保持开发探测脚本旧输出，新记录通过独立 mapper 生成。

IndexedDB 的 `recharge-offer:<stationId>` 保存 `{ lastAttempt, lastSuccess }`。带新记录的快照与此 key 同事务更新，按尝试时间防止旧任务覆盖；失败只更新 lastAttempt，保留上次成功方案及原时间。删除站点和清空数据会清理记录。旧快照没有此字段时沿用原存储路径。

站点配置中的“充值方案（待核验）”展示这些记录。充值失败只说明优惠未更新，模型报价仍按自身采集结果处理。新记录不覆盖 `rechargeRate`、`rechargeTiers`、`rechargePayments` 或验证标志，不进入价格排序；核实币种、单位和实际支付证据后，按既有报价取证流程更新插件数据。

## 登录态与续期

采集模式和登录态续期是两件事。`mode: "page"` 表示请求经页面执行，`mode: "direct"` 表示请求直接发出；是否能后台续期取决于认证接口和插件声明。公开价格也可能因浏览器校验而使用页面模式，不能只按 `mode` 或 `credentials: "include"` 判断它需要登录。

已有页面令牌可进入凭据仓；支持换取凭据的站点随后由 service worker 续期。只有 Cookie 会话、没有经核实的换取或探活接口时，扩展在采集时复用当前浏览器的会话。服务端撤销会话、refresh token 失效或要求验证码时，仍需用户重新登录。

插件在 `requestPolicy` 中声明已经验证的机制：

```js
// 老写法：站点有换 token 的接口。service worker 借 DNR 改写 Origin 与 Cookie，
// 换出 access token 并落仓，全程不开页面。
request: requestPolicy(ENDPOINT, {
  cookieAuth: cookieRefreshAuth({
    cookieName: "new_api_has_session",
    refreshPath: "/api/user/auth/refresh",
    accessTokenPath: "data.access_token",
    expiresAtPath: "data.access_expires_at"
  })
})

// 新写法：显式声明 renewal，kind 取下面四种之一。
request: requestPolicy(ENDPOINT, {
  renewal: sessionProbeAuth({
    probePath: "/api/user/self",
    probeHeaders: { "New-Api-User": "{{identity}}" }
  })
})
```

`request.cookieAuth` 存在时按 `kind: "cookie"` 处理，`request.renewal` 优先。两者都未声明时，再从 `pageAuth.refresh` 推导 refresh-token；三者都没有才不排后台任务。映射在 `src/core/renewal.js` 的 `renewalFromProvider`，service worker 和测试用的是同一个函数。

两类声明的路径规则不一样，写错字段取不到值，会静默落到兜底 TTL：

- `cookieRefreshAuth` 的 `accessTokenPath` / `expiresAtPath` 相对响应体写完整路径（`data.access_token`），原样用。
- 页面续期声明（`pageAuth.refresh`）的 `accessTokenKey` / `refreshTokenKey` / `expiresInKey` 写的是响应体里的片段，映射时会自动拼上 `responsePath`（默认 `data`）。所以插件里写 `access_token`，不是 `data.access_token`。

`expiresInKey` 读的是「多少秒后过期」，落仓时换成绝对毫秒。只有响应未提供有效到期时间时才使用兜底值：Cookie 换令牌为 11 分钟，refresh-token 为 30 分钟，会话探活的检查有效期为 6 小时。真实短寿命凭据不会被延长为兜底 TTL；写入时只预留最多 60 秒且不超过剩余寿命十分之一的余量。

四种 `kind`：

| kind | 干什么 | 谁能用 |
| --- | --- | --- |
| `cookie` | 拿 cookie 换 access token，带 `expiresAt` 落仓 | 站点有换 token 接口，且该接口认 cookie（New-API 系常见） |
| `refresh-token` | 用仓里的 refresh 令牌换新 access token | 站点有标准 OAuth 式 refresh，且页面能读到 refresh 令牌 |
| `session-probe` | 往一个要登录的地址探一次，200 算活着，401/403 算失效。**只判存亡，不换 token** | 换 token 接口不存在，但有一个稳定要登录的地址 |
| `manual-token` | 不排后台续期任务，用户在面板保存令牌；`expiresAt: null` 表示没有已知到期时间，服务端仍可能撤销 | 前面三条都走不通 |

**kind 判定顺序**，从上往下试，第一个成立的就是它：

1. 站点有换 token 的接口，且这个接口只认 cookie → `cookie`（`cookieRefreshAuth`）。
2. 接口认 refresh 令牌，页面里能读到 refresh 令牌 → `refresh-token`。
3. 有稳定的要登录地址，但换不出 token → `session-probe`。
4. 连探活都判不了（例如探活地址本身也被风控，或者站点要求人机验证）时，只有已证实可读取或由用户填写的令牌才选 `manual-token`；只有浏览器 Cookie 的站声明 `sessionReuse` 并说明页面复用原因。

**OAuth 站（GitHub / LinuxDO 之类第三方授权登录）怎么选**：登录方式不影响扩展侧做法，只看登录之后留下什么。留 session cookie 且站有换 token 接口就是 `cookie`；只剩一个长效令牌就是 `manual-token`。不要按「用户是用密码还是 OAuth 登的」区分。

`session-probe` 的三个坑：

- `probeHeaders` 里的 `{{identity}}` / `{{token}}` 由凭据仓替换。New-API 系站点不带 `New-Api-User` 头一律 401，拼不出这个头就会把「已登录」误报成 `needsLogin`。
- 探活不是续期。`kind` 是 `session-probe` 的站，会话到期后只能靠用户在面板点「打开站点」重登一次，扩展替它续不了。
- 探活站只能判存亡，判完之后既没有 `expiresAt` 也换不出 token，排期会退到 6 小时慢档；用户想在两次检查之间提前确认，只能在面板点「立即检查」。

### 能力清单与完整性检查

运行 `node scripts/list-auth-stations.mjs` 获取当前插件清单。分类入口是 `src/core/auth-capabilities.js`：面板、脚本和测试共同使用它，不另存一份按站点名称维护的分类表。

| capability | 判断依据 | 面板操作 |
| --- | --- | --- |
| `auto-renew` | `cookie` 或 `refresh-token` | 立即检查、打开站点；refresh-token 需从登录页面取得完整刷新凭据，不提供仅粘 access token 的入口 |
| `probe-only` | `session-probe` | 立即检查、打开站点；检查不会延长会话 |
| `page-session` | `pageAuth` 且没有续期机制，或显式 `sessionReuse` | 打开站点，采集时复用；没有后台检查 |
| `manual-token` | `manual-token` | 保存令牌、打开站点；没有后台续期 |
| `public` | 无认证声明 | 公开采集，不出现在登录态面板 |

AIAPI、Leaflow 和 Nexavlinks 声明 `sessionReuse` 解释页面复用原因，没有添加未经核实的探活或 refresh 路径。飓星的模型价格为 `public`，充值方案单独为 `page-session`；吉吉两种用途都继承原有 refresh 配置。仅使用 `credentials: "include"` 的公开页面不因此归入认证站。

```js
request: requestPolicy(ENDPOINT, {
  credentials: "include",
  pageAuth: cookiePageAuth(),
  sessionReuse: "复用当前浏览器登录 Cookie；尚无经核实的后台探活或续期接口。"
})
```

`test/auth-capabilities.test.js` 已接入 `npm test`。新增页面认证而缺少复用说明时，`authCapabilityDeclarationIssues` 会报告插件及用途；已有 renewal 或 `pageAuth.refresh` 继续由原入口推导。声明代表代码具备该机制，线上可用性仍要通过站点请求验证。取得可靠端点与响应样本后再补充对应续期声明。

### 验证状态与凭据更新

插件中心和比价页共用 `src/shared/auth-view.js`。界面从能力、凭据是否存在、检查时间和到期时间派生状态；不把凭据原文传到 UI。`price` 与 `recharge` 分开呈现，最近采集成功时间分别取已有价格快照和充值记录。

- 手动保存或页面交回凭据只表示「已保存」。只有真实 refresh / probe 成功才产生后台验证记录；`manual-token` 不排任务，`page-session` 不出现立即检查。
- `updateStationAuth` 在同一笔本地存储更新中写入 access token、轮换后的 refresh token 和续期状态。共享凭据 key 的读改写串行；写入时比对发请求前的凭据及其生命周期。删除、换源、换认证或卸载使在途响应失效，即使首次 Cookie 续期开始时还没有 token，也不会被迟到响应重建凭据；新的合法首次续期仍可从空记录写入。生命周期只保留在当前 worker 内，不进入存储或消息。
- 保存站点时，请求认证为 `none` 只表示报价可匿名读取，不删除插件管理的账号与续期凭据；更改站点地址、认证类型或删除站点时，仍清除对应旧凭据。
- 对声明 refresh 的 localStorage 登录，`core/page-auth-sync.js` 在已有同源页面加载或 SPA 跳转时读入插件指定的存储键，再执行后台验证；续期前后同步页面，不主动创建标签页。`pageRefreshToken` 仅在凭据仓内标记上一次页面版本，不进入状态消息；关页期间连续轮换后重开旧页，先将仓里的新凭据写回，而不是用旧页回滚仓。写回前再次比对页面凭据，期间重新登录的会话优先保留。
- alarm、手动检查与采集复用同一续期执行器，并按站点合并并发请求。401/403 或明确缺少可执行凭据时提供重新连接入口；网络错误、5xx 等先记未知，按 15 分钟起、上限 6 小时退避，第三次连续失败才进入需重连状态。
- 失败保留旧凭据；不记录异常正文、完整私有响应或认证字段。短寿命站按真实到期时间排期，无已知到期时间的探活站按最近检查时间进入 6 小时慢档。
- `request.renewalEvidence` 记录声明的验证范围。`fun123` 已于 2026-12-22 实测响应字段、access / refresh 轮换和凭据仓保存；`all-in-one` 仍保留登录态实测限制。该证据不代表其他账号或所有同模板站点已经验证。

## 新增一个站点

1. `mkdir plugins/<id>`，写 `manifest.json`、`plugin.js`、`models.json`（可以是 `{"aliases":{}}`）。
2. `node scripts/plugin-build.mjs`。
3. `npm test`，确认 `site-plugins.test.js` 与 `plugin-build.test.js` 都过。
4. 手动验收：加载扩展 → 首页能看到插件 → 添加站点 → 采集一次 → 比价表里模型能对上。
5. 采集不到时先看请求：`page` 模式要先在浏览器里打开该站登录，`direct` 模式要确认接口不需要 token 或 cookie。

6. 站点要登录的话，按 [登录态与续期](#登录态与续期) 选择有证据的认证机制；只有页面会话时写明 `sessionReuse`。运行 `node scripts/list-auth-stations.mjs` 与认证完整性测试，核对价格、充值两种用途；没有真实端点时不猜测续期。

## 常见坑

- 改了 `plugins/` 忘了 `plugin-build`：扩展跑的是 `providers/` 里的旧代码，行为看起来"没生效"。
- 在 `plugin.js` 里写 `../../`：构建后路径错位，测试直接失败。
- 给能自动归一的名字硬加别名：多一层维护成本，还可能挡住后续规范表更新。
- 一个插件塞多个域名但不写 `hosts`：站点地址匹配会落到别的插件上。
- `preset.id` 和插件 `id` 不一致：添加站点后保存的 `pluginId` 指不到插件。
- 需要登录却没有能力声明：有已验证续期或探活接口就声明它；只有页面会话就补 `sessionReuse` 说明。不要用猜测端点补齐清单。
- 把站点专属的解析逻辑写进 `src/page-bridge.js` 或别的共享文件：下一个站形状不同就得改 `extension/`，插件就不再是唯一手写源。站点专属逻辑该留在 `plugins/<id>/plugin.js` 里。