// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "allrouter",
  "name": "AllRouter",
  "baseUrl": "https://allrouter.cc/console/topup",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：price = 1、quota_per_unit = 500000，1 元 = 1 美元额度；界面按 custom_currency_exchange_rate = 10 显示成 credits，10 credits = $1。大额充值的赠送档位要看 /api/user/topup/info，需要登录，本次没有核实，所以不列档位。",
  "rechargePlansVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "报价是美元/百万 token，和站内 billing_expr 的美元系数一致；界面把额度折算成 credits 显示（10 credits = $1），不影响这里的价格。分组倍率取自公开的 /api/pricing：default 0.75、deepseek 0.4、gpt 0.053 等，按站点的「官方价 × 分组倍率」口径折算。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { ALLROUTER_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"allrouter"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["allrouter.cc", "www.allrouter.cc"],
  paths: ["/", "/console", "/console/topup"],
  baseUrlPath: "/console/topup",
  adapter: { kind: "declarative", endpoint: ALLROUTER_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: ALLROUTER_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "AllRouter 的 /api/pricing 匿名可读，在售模型、分组倍率、充值口径都不需要登录",
});

const MODEL_ALIASES = [
  {
    "alias": "claude-opus-5-5[1m]",
    "canonicalId": "claude-opus-5-5"
  },
  {
    "alias": "gpt-5.6-luna-openai-compact",
    "canonicalId": "gpt-5-6-luna"
  },
  {
    "alias": "gpt-5.6-sol-openai-compact",
    "canonicalId": "gpt-5-6-sol"
  },
  {
    "alias": "gpt-5.6-terra-openai-compact",
    "canonicalId": "gpt-5-6-terra"
  },
  {
    "alias": "gpt-6-astra-openai-compact",
    "canonicalId": "gpt-6-astra"
  },
  {
    "alias": "gpt-6-luna-openai-compact",
    "canonicalId": "gpt-6-luna"
  },
  {
    "alias": "gpt-6-sol-openai-compact",
    "canonicalId": "gpt-6-sol"
  },
  {
    "alias": "gpt-6.1-sol-openai-compact",
    "canonicalId": "gpt-6-1-sol"
  },
  {
    "alias": "gpt-6.1-terra-openai-compact",
    "canonicalId": "gpt-6-1-terra"
  },
  {
    "alias": "kimi-k3.1-pro-highspeed",
    "canonicalId": "kimi-k3-1-pro"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
