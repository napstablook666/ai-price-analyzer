// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "coderelay",
  "name": "CodeRelay",
  "baseUrl": "https://coderelay.cn/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：quota_display_type = USD、price = 1、usd_exchange_rate = 1、custom_currency_exchange_rate = 1，判定 ¥1 = 1 美元额度。公告写「支持无理由退款 · 按量充值」并带 AFF 邀请返利，收银台档位与赠送比例要登录，档位表留空。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，1 元 = 1 美元额度；报价 = 官方价 × 分组倍率（0.06–1.5）。",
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
  hosts: ["coderelay.cn", "www.coderelay.cn"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "CodeRelay 的 /api/pricing 匿名可读，54 个模型 16 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
