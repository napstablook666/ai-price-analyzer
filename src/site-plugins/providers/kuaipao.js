// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "kuaipao",
  "name": "快跑AI",
  "baseUrl": "https://kuaipao.ai/pricing",
  "rechargeAuto": false,
  "rechargeRmb": 0.4,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "站点公告 /api/notice 原文写「汇率参考：¥0.4 ≈ $1」，与 /api/status 的 price = 0.4、custom_currency_exchange_rate = 0.4 以及分组说明里的「× 0.4 充值」三处一致，判定 0.4 元 = 1 美元额度。充值入口在 /console/topup，档位未逐档核（要登录），所以只记汇率不记赠送。",
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "额度计价，报文里的倍率价是美元额度；报价 = 官方价 × 分组倍率（0.2–15.3）。",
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
  hosts: ["kuaipao.ai", "kuaipao.pro", "www.kuaipao.ai", "www.kuaipao.pro"],
  paths: ["/", "/pricing", "/console/topup"],
  baseUrlPath: "/pricing",
  adapter: { kind: "declarative", endpoint: DEFAULT_PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: DEFAULT_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "快跑AI 的 /api/pricing 匿名可读，123 个模型 19 个分组，充值口径按站点自报字段核过",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
