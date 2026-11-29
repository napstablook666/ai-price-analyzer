// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "id": "xycai",
  "name": "星云中转",
  "baseUrl": "https://xycai.cn/",
  "rechargeRmb": 6.9,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点 /api/status：price = 6.9、quota_per_unit = 500000、quota_display_type = USD、usd_exchange_rate = 6.9。按 New API 口径 price 是「1 美元额度的人民币价」，即 6.9 元 = 1 美元额度；只读了配置，没有真实付款，所以 rechargeRateVerified 为 false，也不列赠送档位。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": false,
  "priceCurrencyNote": "报价由 /api/pricing 的 model_ratio × 分组倍率折算成美元每百万 token（倍率 1 = $2/M），带 billing_expr 的模型以表达式为准；站内按 USD 显示额度，不影响这里的价格。",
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
  hosts: ["xycai.cn", "www.xycai.cn", "xyc.ai", "www.xyc.ai"],
  paths: ["/", "/pricing", "/console", "/console/topup"],
  adapter: { kind: "declarative", endpoint: PRICING_ENDPOINT, method: "GET", responseFormat: "price-map", priceMap: PRICE_MAP },
  endpoint: PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "星云中转 的 /api/pricing 匿名可读，在售模型、分组倍率、表达式都不需要登录",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
