// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "orcax",
  "name": "Orca X 小虎鲸",
  "baseUrl": "https://orcax.net/",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 1、quota_per_unit = 500000、quota_display_type = CUSTOM、custom_currency_symbol = 🔱、custom_currency_exchange_rate = 1、usd_exchange_rate = 1，即 ¥1 = 1 美元额度（站内显示成 1 个 🔱）。没有 bulk_topup_discounts、没有 pay_methods；充值端点匿名全部非 200。只读配置没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价 = model_ratio × ratioBase(2) × Gold 分组倍率 0.6，2 个出图模型按表达式里的张价；1 = $2/百万的基准与 allrouter 相同。",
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
  hosts: ["orcax.net"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "Orca X 小虎鲸 的 /api/pricing 匿名可读，14 个模型 14 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
