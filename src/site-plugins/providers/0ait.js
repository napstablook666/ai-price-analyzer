// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "0ait",
  "name": "0AIT 中转站",
  "baseUrl": "https://0ait.com/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status 与 pqh.ai 完全同值：price = 7.3、usd_exchange_rate = 7.3、quota_display_type = USD、quota_per_unit = 500000，判定 1 美元额度 = ¥7.3。公告为空，收银台档位要登录，档位表留空。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 美元额度 = ¥7.3；报价 = 官方价 × 分组倍率（0.15 起，25 档）。",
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
  hosts: ["0ait.com", "www.0ait.com"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "0AIT 中转站 的 /api/pricing 匿名可读，72 个模型 37 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
