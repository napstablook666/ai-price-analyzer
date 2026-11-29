// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "deadlion",
  "name": "New AI",
  "baseUrl": "https://ai.deadlion.cn/",
  "rechargeRmb": 7.3,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 7.3、usd_exchange_rate = 7.3、quota_per_unit = 1000000、quota_display_type = TOKENS、display_in_currency = false、custom_currency_symbol = 积分，即 ¥7.3 = 1 美元额度（等于把汇率原样当价，没有折扣）。没有 bulk_topup_discounts、没有 pay_methods；/api/user/topup/info 等 6 个充值端点匿名全部非 200，档位与赠送读不到。只读配置没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价由 /api/pricing 的 model_ratio × 分组倍率 × ratioBase(1) 折算成美元每百万 token；本站两个分组 default / vip 倍率都是 1；没有 billing_expr，也没有按次与图片端点。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT as PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"allrouter","ratioBase":1};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["ai.deadlion.cn"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "New AI 的 /api/pricing 匿名可读，17 个模型 26 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
