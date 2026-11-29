// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "tokvi",
  "name": "tokvi",
  "baseUrl": "https://tokvi.net/pricing",
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "price = 7.3、usd_exchange_rate = 7.3，判定 1 美元额度 = ¥7.3。quota_display_type = CNY 只影响控制台的额度显示。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文里的倍率与 billing_expr 系数都是美元额度价，报价 = 官方价 × 分组倍率；price = 7.3、quota_per_unit = 500000、quota_display_type = CNY、usd_exchange_rate = 7.3、stripe_unit_price = 8。控制台按站点设置的币种显示额度，不影响这里的价格。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"allrouter"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["tokvi.net"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "tokvi 的 /api/pricing 匿名可读，25 个模型 32 个渠道分组、按秒与按张报价都能直采",
});

const MODEL_ALIASES = [
  {
    "alias": "kimi-k3.1-pro-highspeed",
    "canonicalId": "kimi-k3-1-pro"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
