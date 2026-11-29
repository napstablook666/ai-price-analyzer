// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "yuedian",
  "name": "跃点 API",
  "baseUrl": "https://mxwq.net/",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 1、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 7.3，按 New API 口径是 ¥1 = 1 美元额度，usd_exchange_rate 只用于把额度折成人民币显示。没有 bulk_topup_discounts、没有 pay_methods；充值端点匿名全部非 200，档位表读不到。只读配置没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价 = billing_expr 求值结果 × 分组倍率（0.2–1），表达式口径是美元/百万；其余 2 个是 quota_type 1 的按张模型（gpt-image-2.5-flare 0.03 / gpt-image-2 0.05，各占两组共 4 行）。",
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
  hosts: ["mxwq.net", "www.mxwq.net"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "跃点 API 的 /api/pricing 匿名可读，22 个模型 95 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
