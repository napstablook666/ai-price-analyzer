// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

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
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { SUB2API_MODEL_PLAZA_ENDPOINT } from "../../core/provider-registry.js";

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["fun123.ai"],
  paths: ["/", "/pricing", "/model-plaza"],
  adapter: { kind: "sub2api-model-plaza", endpoint: SUB2API_MODEL_PLAZA_ENDPOINT, method: "GET", responseFormat: "sub2api-model-plaza" },
  endpoint: SUB2API_MODEL_PLAZA_ENDPOINT,
  matchAnyPath: true,
  rationale: "fun123.ai 的模型广场接口匿名可读，分组倍率 0.07–1，含长上下文档与图片/视频模型",
  extras: {"preserveRechargeRateVerification":true,"preservePriceCurrency":true}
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
