// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "bitwiseplus",
  "name": "BitwisePlus",
  "baseUrl": "https://bitwiseplus.cc/",
  "rechargeAuto": false,
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点自述优先：OP（linux.do 3204681）写明「额度换算：¥1 = $1 站内额度」「实际价格 = 模型美元标价 × 分组倍率，没有汇率二次折算」，并给出 sale 组 gpt-6.2-sol 标价 2/10 实付 ¥0.2/1 的复算例子。/api/status 里 price = 7.3、quota_per_unit = 500000、quota_display_type = CNY、usd_exchange_rate = 1，按 New API 默认口径读是 ¥7.3 = 1 美元额度，与自述冲突，故凑不齐三证，取自述并在插件里关掉自动采集（rechargeAuto: false）。没有 bulk_topup_discounts、没有 pay_methods；充值端点匿名全部非 200；只读配置没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价 = billing_expr 求值 × 分组倍率（sale 0.1 / default 0.2；image 组已无模型挂载，2026-11-28 起按次计费下线）；人民币按站内自述 ¥1 = $1 折算。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT as PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"allrouter"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["bitwiseplus.cc"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "BitwisePlus 的 /api/pricing 匿名可读，16 个模型 54 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
