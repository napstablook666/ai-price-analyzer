// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "packycode",
  "name": "packycode",
  "baseUrl": "https://packycode.com/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 7,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：price = 1、usd_exchange_rate = 7、custom_currency_exchange_rate = 7，判定 ¥7 = 1 美元额度。公告为空，收银台档位要登录，档位表留空。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 美元额度 = ¥7；报价 = 官方价 × 分组倍率（0.3–7）。",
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
  hosts: ["packycode.com", "packyapi.com", "www.packycode.com", "www.packyapi.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "packycode 的 /api/pricing 匿名可读，78 个模型 25 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
