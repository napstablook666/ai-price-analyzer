// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "metr4ai",
  "name": "Akari AI 中转站",
  "baseUrl": "https://metr4ai.com/pricing",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "price = 1 即「1 元 = 1 美元额度」。quota_display_type = CNY 只决定控制台把额度折成人民币显示，报文里的倍率与表达式系数仍是美元额度，不改成 CNY 计价。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文里的倍率与 billing_expr 系数都是美元额度价，报价 = 官方价 × 分组倍率；price = 1、quota_per_unit = 500000、quota_display_type = CNY、usd_exchange_rate = 1、stripe_unit_price = 8。控制台按站点设置的币种显示额度，不影响这里的价格。",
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
  hosts: ["metr4ai.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "Akari AI 的 /api/pricing 匿名可读，26 个模型 7 个折扣分组、充值口径都取自 /api/status",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
