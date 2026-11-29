// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "pqh",
  "name": "PQH 中转站",
  "baseUrl": "https://pqh.ai/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：price = 7.3、usd_exchange_rate = 7.3、quota_display_type = USD、quota_per_unit = 500000，两个汇率字段同值，判定 1 美元额度 = ¥7.3。公告只写「充值优先联系 QQ：2037390570 / VX：NEXVIA003」走人工充值，收银台档位与赠送比例要登录才看得到，所以 rechargeAuto 锁手填，档位表留空。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 美元额度 = ¥7.3；报价 = 官方价 × 分组倍率（0.12–2.6）。",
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
  hosts: ["pqh.ai", "www.pqh.ai"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "PQH 中转站 的 /api/pricing 匿名可读，108 个模型 53 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
