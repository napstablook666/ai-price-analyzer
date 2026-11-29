// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "rechargePayments": [
    {
      "channel": "other",
      "faceAmount": 10,
      "payAmount": 10.3,
      "currency": "CNY",
      "paidRmb": 10.3,
      "at": "2026-11-17",
      "note": "登录态后台页面实付：10 额度 → 10.3 元；渠道未记录"
    },
    {
      "channel": "wechat",
      "faceAmount": 300,
      "payAmount": 309,
      "currency": "CNY",
      "paidRmb": 309,
      "at": "2026-11-20",
      "note": "钱包自定义充值 300，微信；第三方易支付待支付页显示 ¥309.00，未支付"
    },
    {
      "channel": "alipay",
      "faceAmount": 300,
      "payAmount": 309,
      "currency": "CNY",
      "paidRmb": 309,
      "at": "2026-11-20",
      "note": "钱包自定义充值 300，支付宝；支付宝收银台显示 ¥309.00，未支付"
    }
  ],
  "rechargePaymentsVerified": true,
  "id": "maolaoapi",
  "name": "maolaoapi.com",
  "baseUrl": "https://maolaoapi.com/pricing",
  "rechargeRmb": 1.03,
  "rechargeCredits": 1,
  "rechargeRateVerified": true,
  "rechargeRateNote": "2026-11-17 实测：10 额度实付 10.3 元；200/500/1000 档 9.8/9.5/9.0 折已并入档位表。订阅包价更低（98 元 120 额度 = 0.817 元/额度，188 元 240 = 0.783，358 元 480 = 0.746），按周刷新、不累计。",
  "rechargeTiers": [
    {
      "amount": 10,
      "discount": 1
    },
    {
      "amount": 20,
      "discount": 1
    },
    {
      "amount": 50,
      "discount": 1
    },
    {
      "amount": 100,
      "discount": 1
    },
    {
      "amount": 200,
      "discount": 0.98
    },
    {
      "amount": 500,
      "discount": 0.95
    },
    {
      "amount": 1000,
      "discount": 0.9
    }
  ],
  "rechargePlansVerified": true,
  "rechargePlans": [
    {
      "kind": "subscription",
      "amount": 98,
      "credits": 120,
      "currency": "CNY",
      "availability": "self_service",
      "period": "week",
      "accumulates": false,
      "verified": true,
      "note": "按周刷新，不累计"
    },
    {
      "kind": "subscription",
      "amount": 188,
      "credits": 240,
      "currency": "CNY",
      "availability": "self_service",
      "period": "week",
      "accumulates": false,
      "verified": true,
      "note": "按周刷新，不累计"
    },
    {
      "kind": "subscription",
      "amount": 358,
      "credits": 480,
      "currency": "CNY",
      "availability": "self_service",
      "period": "week",
      "accumulates": false,
      "verified": true,
      "note": "按周刷新，不累计"
    }
  ],
  "priceCurrency": "CREDITS",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { MAOLAO_PRICING_ENDPOINT } from "../../core/provider-registry.js";

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["maolaoapi.com"],
  paths: ["/pricing", "/", "/console/topup"],
  adapter: { kind: "tokenflux", endpoint: MAOLAO_PRICING_ENDPOINT, method: "GET", responseFormat: "tokenflux" },
  endpoint: MAOLAO_PRICING_ENDPOINT,
  matchAnyPath: true,
  rationale: "maolaoapi.com 通过公开定价 API 直连采集，充值档位已核验",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
