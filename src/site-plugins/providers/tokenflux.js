// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "tokenflux",
  "name": "TokenFlux",
  "baseUrl": "https://tokenflux.cloud/pricing",
  "rechargeRateVerified": false,
  "rechargeRateNote": "TokenFlux 未公开充值折算，当前不参与已验证比价推荐。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { TOKENFLUX_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["tokenflux.cloud"],
  paths: ["/", "/pricing"],
  baseUrlPath: "/pricing",
  adapter: { kind: "tokenflux", endpoint: TOKENFLUX_PRICING_ENDPOINT, method: "GET", responseFormat: "tokenflux" },
  endpoint: TOKENFLUX_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "TokenFlux 通过公开定价 API 直连采集",
  extras: { preserveRechargeRateVerification: true },
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
