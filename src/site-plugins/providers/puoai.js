// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "puoai",
  "name": "PuoAI",
  "baseUrl": "https://puoai.com/pricing",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "price = 1 即「1 元 = 1 美元额度」。usd_exchange_rate = 7.3 是站内把额度折成美元参考价用的显示值，不是充值比例，不用它当汇率。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文里的倍率与 billing_expr 系数都是美元额度价，报价 = 官方价 × 分组倍率；price = 1、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 7.3、stripe_unit_price = 1。控制台按站点设置的币种显示额度，不影响这里的价格。",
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
  hosts: ["puoai.com", "www.puoai.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "PuoAI 的 /api/pricing 匿名可读，28 个模型单分组、全部走表达式，充值口径取自 /api/status",
});

const MODEL_ALIASES = [
  {
    "alias": "nano-banana-2",
    "canonicalId": "gemini-3-1-flash-image"
  },
  {
    "alias": "nano-banana-2-cl",
    "canonicalId": "gemini-3-1-flash-image"
  },
  {
    "alias": "nano-banana-2-2k-cl",
    "canonicalId": "gemini-3-1-flash-image"
  },
  {
    "alias": "nano-banana-2-4k-cl",
    "canonicalId": "gemini-3-1-flash-image"
  },
  {
    "alias": "nano-banana-2-lite",
    "canonicalId": "gemini-3-1-flash-lite-image"
  },
  {
    "alias": "nano-banana-pro",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "nano-banana-pro-cl",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "nano-banana-pro-vip",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "nano-banana-pro-4k-vip",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "gemini-3.1-pro",
    "canonicalId": "gemini-3-1-pro-preview"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
