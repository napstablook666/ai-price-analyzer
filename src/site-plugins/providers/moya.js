// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "moya",
  "name": "MoyaAI",
  "baseUrl": "https://moyaspace.com/",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 1、quota_per_unit = 500000、quota_display_type = CNY、usd_exchange_rate = 1，即 ¥1 = 1 美元额度。没有 bulk_topup_discounts、没有 pay_methods；充值端点匿名全部非 200。只读配置没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价 = model_ratio × ratioBase(2) × 分组倍率，只有 group_ratio 里给了倍率的两个分组（0.1 / 0.15）会落行；CCMAX 0.8 这档当前没有模型挂。",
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
  hosts: ["moyaspace.com"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "MoyaAI 的 /api/pricing 匿名可读，5 个模型 5 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
