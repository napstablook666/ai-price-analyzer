// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "hhapi",
  "name": "HHapi",
  "baseUrl": "https://hhapi.xyz/pricing",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "price = 1 即「1 元 = 1 美元额度」。FAQ 里的充值是发卡站 catfk.com/shop/YHWND9V7/i9kfnx 买兑换码，并注明「10 元起充」，没有写兑换码的赠送档位。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文里的倍率与 billing_expr 系数都是美元额度价，报价 = 官方价 × 分组倍率；price = 1、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 1、stripe_unit_price = 8。控制台按站点设置的币种显示额度，不影响这里的价格。",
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
  hosts: ["hhapi.xyz", "www.hhapi.xyz"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "HHapi 的 /api/pricing 匿名可读，59 个模型 27 个分组、表达式与充值口径都不需要登录",
});

const MODEL_ALIASES = [
  {
    "alias": "gpt-image-2.5-flare-all",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-sunburst-all",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.6-flare-all",
    "canonicalId": "gpt-image-2-6"
  },
  {
    "alias": "gpt-image-2.6-sunburst-all",
    "canonicalId": "gpt-image-2-6"
  },
  {
    "alias": "gemini-4-hydrogen-request",
    "canonicalId": "gemini-4-hydrogen"
  },
  {
    "alias": "gemini-4-argon-request",
    "canonicalId": "gemini-4-argon"
  },
  {
    "alias": "gemini-4-carbon-request",
    "canonicalId": "gemini-4-carbon"
  },
  {
    "alias": "gemini-3.8-flash-request",
    "canonicalId": "gemini-3-8-flash"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
