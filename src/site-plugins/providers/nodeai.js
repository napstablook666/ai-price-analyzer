// 由 scripts/plugin-build.mjs 从 plugins/ 生成，不要手改。重新生成：node scripts/plugin-build.mjs

const preset = {
  "rechargePayments": [
    {
      "channel": "alipay",
      "faceAmount": 10,
      "payAmount": 10,
      "currency": "CNY",
      "at": "2026-11-19",
      "note": "订单 pay_amount 10、fee_rate 0、status EXPIRED，金额即收银台待支付额"
    }
  ],
  "rechargePaymentsVerified": true,
  "id": "nodeai",
  "preserveRechargeRateVerification": true,
  "name": "NodeAI",
  "baseUrl": "https://nodeai.cc/model-plaza",
  "rechargeRateVerified": false,
  "rechargeRateNote": "站点充值折算尚未核验，当前仅保留站点原始报价，不用于已验证人民币成本比价。",
  "rechargeRmb": 1,
  "rechargeCurrency": "CNY",
  "rechargeCredits": 1,
  "enabled": true,
  "mode": "direct",
  "auth": {
    "type": "none"
  }
};
import { defineSitePlugin } from "../../core/site-plugin-factory.js";
import { NODEAI_MODEL_PLAZA_ENDPOINT } from "../../core/provider-registry.js";

const pluginSource = defineSitePlugin({
  preset,
  hosts: ["nodeai.cc"],
  paths: ["/model-plaza"],
  adapter: { kind: "nodeai-model-plaza", endpoint: NODEAI_MODEL_PLAZA_ENDPOINT, method: "GET", responseFormat: "nodeai-model-plaza" },
  endpoint: NODEAI_MODEL_PLAZA_ENDPOINT,
  rationale: "NodeAI 通过公开模型广场 API 直连采集",
});

const MODEL_ALIASES = [];

export const sitePlugin = { ...pluginSource, modelAliases: MODEL_ALIASES };
