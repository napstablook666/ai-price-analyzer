// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { localStoragePageAuth } from "../../core/provider-registry.js";
const preset = {
  "id": "fun123",
  "name": "fun123.ai",
  "baseUrl": "https://fun123.ai",
  "rechargeRmb": 1,
  "rechargeCurrency": "CNY",
  "rechargeCredits": 1,
  "rechargeRateVerified": false,
  "rechargeRateNote": "模型广场报 usd_to_cny_rate=1；FAQ 自述「账户余额统一以美元计，充值时页面会显示人民币支付金额和到账美元金额，以充值页显示为准」；充值档位接口需登录（401），未核验实际到账比例，不推断 1:1。",
  "priceCurrency": "USD",
  "priceCurrencyVerified": true,
  "priceCurrencyNote": "广场按美元 / 百万 token 标价，实付 = 官方价 × 分组倍率（0.07–1）；长上下文档 ≤272K / >272K 两档；图片与视频模型按 token 计价。",
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};

// 站点画像（2026-11-30 匿名实测 + 前端 bundle 逆向）：
//   /api/v1/model-plaza 匿名 200，报文是 sub2api 模型广场同款：data.vendors /
//   data.model_groups / data.prices，prices 行带 model_ratio / completion_ratio /
//   cache_ratio / cache_creation_ratio_5m / cache_creation_ratio_1h / billing_mode /
//   price / official_price / audio_ratio / tier_key / enable_groups。
//   19 个分组倍率 0.01 到 1，倍率口径：实付 = 官方价（USD/百万 token）× 倍率，
//   页面「实付价格(折后) $ / 1M token」列证实；音频 token 价 = 文本输入价 × audio_ratio。
// 登录态（bundle 逆向，2026-11-30）：localStorage 存 auth_token（access）、refresh_token、
//   token_expires_at（epoch 秒）；登录 POST /api/v1/auth/login，刷新 POST /api/v1/auth/refresh
//   （匿名 401，端点存在）。access 走 Authorization: Bearer <token>，价格接口匿名即可，
//   登录态主要为凭据仓与充值率核验（/api/v1/payment/plans 需 Authorization）服务。
//   报文字段名按 bundle 推导，真机未验证 → 标「待实测」。
const pageAuth = localStoragePageAuth(
  "auth_token",
  "Authorization",
  "未找到 Fun123 登录凭据，请先在当前 Chrome 配置文件登录后重试",
  "Bearer",
  [401, 403],
  {
    endpoint: "/api/v1/auth/refresh",
    requestTokenKey: "refresh_token",
    responsePath: "data",
    accessTokenKey: "access_token",
    refreshTokenKey: "refresh_token",
    expiresInKey: "expires_in",
    refreshTokenStorageKey: "refresh_token",
    expiresAtStorageKey: "token_expires_at",
    includeAccessToken: true,
    credentials: { usernamePath: "data.user", userIdPath: "data.user.id" },
    statuses: [400, 401, 403]
  }
);

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["fun123.ai"],
  adapter: {
    kind: "sub2api-model-plaza",
    responseFormat: "sub2api-model-plaza",
    collectPricing: async context => {
      const response = await context.fetchJson({
        url: "https://fun123.ai/api/v1/model-plaza",
        method: "GET"
      });
      const groups = new Map();
      for (const group of response.data?.model_groups || []) {
        groups.set(String(group.id), {
          name: group.name,
          rateMultiplier: group.rate_multiplier
        });
      }
      const prices = [];
      let unpriced = [];
      for (const price of response.data?.prices || []) {
        const group = groups.get(String(price.enable_groups?.[0]));
        if (!group) continue;
        const multiplier = group.rateMultiplier ?? 1;
        const input = Number(price.model_ratio) * 2 * multiplier;
        const output = input * (price.completion_ratio ?? 1);
        const entry = {
          model_name: price.model_name,
          model_display_name: price.model_display_name || price.model_name,
          model_ratio: price.model_ratio,
          completion_ratio: price.completion_ratio,
          input_price: input,
          output_price: output,
          cache_read_price: price.cache_ratio != null ? input * price.cache_ratio : null,
          cache_write_price: price.cache_creation_ratio_5m != null ? input * price.cache_creation_ratio_5m : null,
          cache_write_1h_price: price.cache_creation_ratio_1h != null ? input * price.cache_creation_ratio_1h : null,
          request_price: price.price == null ? null : Number(price.price) * multiplier,
          price_currency: "USD",
          enable_groups: price.enable_groups,
          proxy_group_name: group.name,
          group_ratio: multiplier,
          tier_name: price.tier_key || "default",
          evidence: "exact",
          billing_mode: price.billing_mode
        };
        if (entry.input_price == null || entry.output_price == null || !Number.isFinite(entry.input_price) || !Number.isFinite(entry.output_price)) {
          unpriced.push(`${group.name}:${price.model_name}:${entry.tier_name}`);
          continue;
        }
        prices.push(entry);
      }
      return { sourceFormat: "sub2api-model-plaza", group_ratio: Object.fromEntries([...groups].map(([id, group]) => [group.name, group.rateMultiplier])), data: prices, unpricedModels: unpriced };
    }
  },
  requestOptions: { pageAuth }
});

const MODEL_ALIASES = [
  {
    "alias": "gpt-image-2.5-flare",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.5-sunburst",
    "canonicalId": "gpt-image-2-5"
  },
  {
    "alias": "gpt-image-2.6-flare",
    "canonicalId": "gpt-image-2-6"
  },
  {
    "alias": "gpt-image-2.6-sunburst",
    "canonicalId": "gpt-image-2-6"
  },
  {
    "alias": "claude-haiku-4-5",
    "canonicalId": "claude-4-5-haiku"
  },
  {
    "alias": "muse-spark-1.2-contributor",
    "canonicalId": "muse-spark-1-2-contributor"
  },
  {
    "alias": "muse-spark-1.3-contributor",
    "canonicalId": "muse-spark-1-3-contributor"
  },
  {
    "alias": "muse-wonder-1.0",
    "canonicalId": "muse-wonder"
  },
  {
    "alias": "muse-wonder-1.0-contributor",
    "canonicalId": "muse-wonder"
  },
  {
    "alias": "kimi-k2.7-code",
    "canonicalId": "kimi-k2-7-code"
  }
];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
