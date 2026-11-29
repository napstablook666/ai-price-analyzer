// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "shenlong",
  "name": "深龙 AI",
  "baseUrl": "https://shenlongapi.com/",
  "rechargeRmb": 6.8,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 6.8、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 1、payment_currency = CNY、price_packages_enabled = true，即 ¥6.8 = 1 美元额度。OP 写了活动档位：$10 面额实付 ¥68 到账 $15、$20 实付 ¥136 到账 $30、$50 实付 ¥340 到账 $75、$100 实付 ¥680 到账 $150（6.7 折），首充另有 9/8.5/8 折且与加赠同享（$100 档实付 ¥544 到账 $150）；活动截止 11-11 已过期，档位不写进插件。充值端点匿名全部非 200，当期档位读不到。没付款，rechargeRateVerified 为 false。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价 = billing_expr 求值 × 分组倍率（0.08–1.5）；4 个没有表达式的模型走 model_ratio × ratioBase(2) 再乘分组倍率；分时那个模型按抓取时刻求值（工作日非节假日 9–12 与 14–18 点抓到的是高峰价）。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT as PRICING_ENDPOINT } from "../../core/provider-registry.js";

const PRICE_MAP = {"base":"allrouter"};

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["shenlongapi.com", "www.shenlongapi.com"],
  paths: ["/", "/pricing", "/console", "/console/topup", "/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "深龙 AI 的 /api/pricing 匿名可读，18 个模型 74 条价目与分组倍率都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
