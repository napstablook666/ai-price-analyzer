// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "undying",
  "name": "Undy API",
  "baseUrl": "https://undyapi.com/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 1、usd_exchange_rate = 7.3、custom_currency_exchange_rate = 1、quota_display_type = USD、quota_per_unit = 500000，另有 stripe_unit_price = 8。price 与 usd_exchange_rate 不同值，按 usd_exchange_rate 记 1 美元额度 = ¥7.3，标未核（与 4zapi、corecode 同一类冲突，缺收银台这一证）。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 美元额度 ≈ ¥7.3；报价 = 官方价 × 分组倍率（0.37–11）。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"tokenflux"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["undyapi.com", "www.undyapi.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "Undy API 的 /api/pricing 匿名可读，88 个模型 75 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
