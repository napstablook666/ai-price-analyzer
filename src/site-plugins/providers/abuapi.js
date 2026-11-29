// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "abuapi",
  "name": "AbuAPI",
  "baseUrl": "https://www.abuai.chat/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：price = 1、recharge_rate = 1、usd_exchange_rate = 7.3、quota_per_unit = 500000，判定 1 元 = 1 美元额度。充值赠送档位随时间调整，不并入按量比例。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 美元额度 = ¥1；报价 = 官方价 × 分组倍率（24 个分组，0.1–4.5）。",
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
  hosts: ["www.abuai.chat"],
  paths: ["/pricing", "/console/topup"],
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "AbuAPI 的 /api/pricing 匿名可读，245 个模型 24 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
