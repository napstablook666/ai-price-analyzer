// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "corecode",
  "name": "CoreCode",
  "baseUrl": "https://corecode.live/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 6.8,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点 /api/status：quota_display_type = USD、price = 1、usd_exchange_rate = 6.8、custom_currency_exchange_rate = 1。price = 1 与 usd_exchange_rate = 6.8 冲突，与 openlux / 4zapi 同形状（那两家 price=1 是美元口径、usd_exchange_rate 是人民币展示汇率），暂按 1 美元额度 ≈ ¥6.8 记，缺收银台这一证，未核赠送档位。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，暂按 1 美元额度 ≈ ¥6.8（站点自报汇率，收银台未核）。",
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
  hosts: ["corecode.live", "www.corecode.live"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "CoreCode 的 /api/pricing 匿名可读，28 个模型 7 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
