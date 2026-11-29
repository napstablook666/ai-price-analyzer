// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "4zapi",
  "name": "4Z API",
  "baseUrl": "https://4zapi.com/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 6.68752,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：currency_type = USD、payment_currency_symbol = $、price = 1、original_price = 1、custom_currency_exchange_rate = 1（1 美元额度就是 1 美元），usd_exchange_rate = 6.68752 是站内把美元额度折成人民币展示用的值。bulk_topup_discounts 14 档：$10 面值 0.99 折、$10 万面值 0.925 折，min_topup = 1。收银台是美元实付，人民币过钱包汇率，真实账单未取。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文与页面都是美元额度；报价 = 官方价 × 分组倍率（0.04–1.1，41 档）。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"relayrouter"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["4zapi.com", "www.4zapi.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "4Z API 的 /api/pricing 匿名可读，323 个模型 80 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
