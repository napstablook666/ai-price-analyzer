// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { DEFAULT_PRICING_ENDPOINT, requestPolicy } from "../../core/provider-registry.js";
import { tokenfluxPriceMap } from "../../core/price-maps/tokenflux.js";
const preset = {
  "id": "chongcheapi",
  "name": "崇澈 API",
  "baseUrl": "https://chongcheapi.com/",
  "rechargeAuto": false,
  "rechargeCurrency": "CNY",
  "rechargeRmb": 1,
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "未验证，不推断 1:1。匿名 /api/status 返回 price=1、usd_exchange_rate=1、quota_per_unit=500000、quota_display_type=USD，但这些配置值不能证明实际充值档位、赠送比例或到账额度；/api/user/topup/info 未带用户身份时返回 401。充值档位与支付方案留空，自动充值比率探测关闭。",
  "rechargePlans": [],
  "rechargePlansVerified": false,
  "rechargePaymentsVerified": false,
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "公开模型广场以美元标注文本每百万 token 及生图每张价格。billing_expr 求值后乘 group_ratio；保留长度档、峰谷档与图片质量/分辨率档。人民币折算仍取决于未验证的实际充值比例。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};

const FREE_BILLING_EXPR = 'tier("free", 0)';
const PRICE_MAP = {
  ...tokenfluxPriceMap,
  source: "chongcheapi",
  rules: [
    {
      when: { path: "billing_expr", equals: FREE_BILLING_EXPR },
      kind: "token",
      input: "model_ratio * 0",
      output: "model_ratio * 0",
      tierName: "免费"
    },
    ...tokenfluxPriceMap.rules
  ]
};
const IMAGE_GROUP = "生图模型";


function pricePerImage(expression) {
  const insertions = [];
  let cursor = 0;
  while (cursor < expression.length) {
    const match = /\btier\s*\(/g;
    match.lastIndex = cursor;
    const found = match.exec(expression);
    if (!found) break;

    const open = found.index + found[0].lastIndexOf("(");
    let depth = 1;
    let quote = null;
    let escaped = false;
    let close = open + 1;
    for (; close < expression.length && depth > 0; close += 1) {
      const char = expression[close];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
      } else if (char === "\\\"" || char === "'") {
        quote = char;
      } else if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
      }
    }
    if (depth !== 0) break;

    const after = expression.slice(close);
    if (!/^\s*\*\s*image_count\b/i.test(after)) insertions.push(close);
    cursor = close;
  }

  for (const index of insertions.reverse()) {
    expression = `${expression.slice(0, index)} * image_count${expression.slice(index)}`;
  }
  return expression;
}

function normalizeImageBillingUnits(payload) {
  if (!Array.isArray(payload?.data)) return payload;

  let changed = false;
  const data = payload.data.map(item => {
    if (!item?.enable_groups?.includes(IMAGE_GROUP) || typeof item.billing_expr !== "string") return item;
    const billingExpr = pricePerImage(item.billing_expr);
    if (billingExpr === item.billing_expr) return item;
    changed = true;
    return { ...item, billing_expr: billingExpr };
  });

  return changed ? { ...payload, data } : payload;
}

const pluginSource = {
  ...defineSitePlugin({
    preset,
    hosts: ["chongcheapi.com", "www.chongcheapi.com"],
    paths: ["/", "/pricing", "/dashboard", "/console", "/topup", "/console/topup", "/sign-in"],
    adapter: {
      kind: "declarative",
      endpoint: DEFAULT_PRICING_ENDPOINT,
      method: "GET",
      responseFormat: "price-map",
      priceMap: PRICE_MAP
    },
    endpoint: DEFAULT_PRICING_ENDPOINT,
    matchAnyPath: true,
    rationale: "匿名 /api/pricing 返回 101 个模型、18 个倍率组；公开页面标价为美元，生图表达式按站点说明展开为每张图片计价。充值详情接口需要登录，1:1 未验证。"
  }),
  preserveRechargeRateVerification: true,
  request: requestPolicy(() => DEFAULT_PRICING_ENDPOINT, {
    credentials: "omit",
    decodeResponse: normalizeImageBillingUnits
  })
};

const MODEL_ALIASES = [
  {
    "alias": "gf-gpt-6.1-terra",
    "canonicalId": "gpt-6-1-terra"
  },
  {
    "alias": "gf-gpt-6.1-sol",
    "canonicalId": "gpt-6-1-sol"
  },
  {
    "alias": "gf-gpt-6.2-sol",
    "canonicalId": "gpt-6-2-sol"
  },
  {
    "alias": "gf-gpt-6-astra",
    "canonicalId": "gpt-6-astra"
  },
  {
    "alias": "gf-gpt-6-sol",
    "canonicalId": "gpt-6-sol"
  },
  {
    "alias": "gf-gpt-6-luna",
    "canonicalId": "gpt-6-luna"
  },
  {
    "alias": "nano-banana2-1k",
    "canonicalId": "gemini-nano-banana-2-1"
  },
  {
    "alias": "nano-banana2-2k",
    "canonicalId": "gemini-nano-banana-2-1"
  },
  {
    "alias": "nano-banana2-4k",
    "canonicalId": "gemini-nano-banana-2-1"
  },
  {
    "alias": "nano-banana-pro-1k",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "nano-banana-pro-2k",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "nano-banana-pro-4k",
    "canonicalId": "gemini-3-pro-image"
  },
  {
    "alias": "gpt-image-2.5-flare-1k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-flare-2k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-flare-4k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-sunburst-1k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-sunburst-2k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-sunburst-4k",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "claude-haiku-4-5-20251001",
    "canonicalId": "claude-4-5-haiku"
  },
  {
    "alias": "claude-sonnet-4-5-20250929",
    "canonicalId": "claude-4-5-sonnet"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
