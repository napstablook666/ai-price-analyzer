// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "fastmodel",
  "name": "Fast Model",
  "baseUrl": "https://fastmodel.top/pricing",
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "price = 7.3、usd_exchange_rate = 7.3，判定 1 美元额度 = ¥7.3；站点没有自述档位，收银台要登录，档位留空。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报文里的倍率与 billing_expr 系数都是美元额度价，报价 = 官方价 × 分组倍率；price = 7.3、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 7.3、stripe_unit_price = 8。控制台按站点设置的币种显示额度，不影响这里的价格。",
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
  hosts: ["fastmodel.top"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "Fast Model 的 /api/pricing 匿名可读，46 个模型单分组、表达式与按次报价都不需要登录",
});

const MODEL_ALIASES = [
  {
    "alias": "gemini-3.8-flash-high",
    "canonicalId": "gemini-3-8-flash"
  },
  {
    "alias": "gemini-4-argon-high",
    "canonicalId": "gemini-4-argon"
  },
  {
    "alias": "gemini-4-hydrogen-xhigh",
    "canonicalId": "gemini-4-hydrogen"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
