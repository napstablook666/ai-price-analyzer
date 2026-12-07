import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectStation } from "../src/core/collectors.js";
import { resolveStationCollection } from "../src/core/request-strategy.js";
import { cookiePageAuth, localStoragePageAuth, rechargeOfferAux } from "../src/core/provider-registry.js";

const newApi = JSON.parse(readFileSync(new URL("./fixtures/recharge-new-api.json", import.meta.url)));
const sub2 = JSON.parse(readFileSync(new URL("./fixtures/recharge-sub2api.json", import.meta.url)));
const pricing = { success: true, data: [{ model_name: "gpt-4o", model_ratio: 2, completion_ratio: 3, enable_groups: ["default"] }], group_ratio: { default: 1 } };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, body });

function prepared({ mode = "direct", format = "new-api", auth, post = false, pageAuth = null } = {}) {
  const collection = resolveStationCollection({
    id: "recharge-session", name: "充值会话集成", baseUrl: "https://recharge.example", mode,
    auth: auth || { type: "none" },
    adapter: { endpoint: "/pricing", responseFormat: "auto", method: post ? "POST" : "GET", body: post ? '{"scope":"prices"}' : "" }
  });
  collection.request = {
    ...collection.request, pageAuth, pageHeaders: ["Authorization"], credentials: pageAuth ? "include" : "omit",
    aux: [rechargeOfferAux({ endpoint: "/checkout?token=redact-me", format })]
  };
  return collection;
}
async function collectOffer(body, options = {}) {
  const collection = prepared(options);
  return collectStation(collection.station, {
    collection, retries: 1,
    fetchImpl: async url => response(url.includes("/checkout") ? body : pricing)
  });
}

test("authenticated POST prices keep their body while recharge is GET with the same token", async () => {
  const collection = prepared({ auth: { type: "bearer", token: "fixture-access" }, post: true });
  const seen = [];
  const snapshot = await collectStation(collection.station, {
    collection, retries: 1,
    fetchImpl: async (url, request) => { seen.push({ url, ...request }); return response(url.includes("/checkout") ? newApi : pricing); }
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].body, '{"scope":"prices"}');
  assert.equal(seen[1].method, "GET");
  assert.equal(seen[1].body, undefined);
  assert.equal(seen[1].headers.Authorization, "Bearer fixture-access");
  assert.equal(snapshot.normalized.data.length, 1);
  assert.equal(snapshot.rechargeOffer.status, "ok");
  assert.equal(snapshot.rechargeOffer.source.endpoint, "https://recharge.example/checkout");
  assert.equal(snapshot.rechargeOffer.verification, "unverified");
});

test("page requests and successful page capture both collect recharge using the same page auth", async () => {
  for (const capture of [false, true]) {
    const pageAuth = localStoragePageAuth("access_token", "Authorization", "请先登录", "Bearer ");
    const collection = prepared({ mode: "page", pageAuth });
    const seen = [];
    const pageFetch = async request => { seen.push(request); return response(request.url?.includes("/checkout") ? newApi : pricing); };
    pageFetch.supportsCapture = capture;
    const snapshot = await collectStation(collection.station, { collection, pageFetch, fetchImpl: async () => assert.fail("page flow used direct fetch") });
    assert.equal(snapshot.rechargeOffer.status, "ok");
    assert.equal(seen.length, 2);
    assert.equal(Boolean(seen[0].capture), capture);
    assert.equal(seen[1].pageAuth.storageKey, "access_token");
    assert.equal(seen[1].pageAuth.stationId, collection.station.id);
    assert.equal(seen[1].credentials, "include");
    assert.equal(seen[1].method, "GET");
  }
});

test("new-api recharge preserves amount bonuses, unknown currency and the one percent fee", async () => {
  const snapshot = await collectOffer(newApi);
  const offer = snapshot.rechargeOffer;
  assert.deepEqual(offer.amounts.map(item => item.amount), [10, 20, 50, 100, 200, 500]);
  assert.equal(offer.amounts[0].currency, null);
  assert.equal(offer.amounts[0].credits, null);
  assert.deepEqual(offer.bonusTiers[0], { amount: 100, bonusAmount: 2, bonusRate: null, currency: null, creditUnit: null });
  assert.equal(offer.channels[0].feeRate, null);
  assert.equal(offer.channels[1].feeRate, 0.01);
  assert.equal(offer.conditions.minAmount, 10);
  assert.equal(offer.conditions.billingPeriod, null);
  assert.equal(snapshot.normalized.__aux, undefined);
  assert.equal(snapshot.recharge, undefined);
});

test("sub2api recharge preserves channel limits, known zero fees, disabled and ratio bonuses", async () => {
  const body = structuredClone(sub2);
  body.data.recharge_bonus_tiers = [{ 50: 0.1 }, { 200: 0.15 }];
  body.data.methods.stripe.enabled = false;
  body.data.methods.wxpay.fee_rate = null;
  const { rechargeOffer: offer } = await collectOffer(body, { format: "sub2api" });
  assert.equal(offer.channels[0].feeRate, 0);
  assert.equal(offer.channels[1].maxAmount, 5000);
  assert.equal(offer.channels[1].enabled, false);
  assert.equal(offer.channels[2].feeRate, null);
  assert.equal(offer.channels[0].currency, "CNY");
  assert.equal(offer.bonusTiers[0].bonusAmount, null);
  assert.equal(offer.bonusTiers[0].bonusRate, 0.1);
  assert.equal(offer.conditions.bonusMode, "rate");
});

test("allowlisted recharge evidence removes account data, bounds lists/text and preserves zero versus null", async () => {
  const body = structuredClone(newApi);
  body.data.access_token = "private-credential";
  body.data.balance = 12345;
  body.data.orders = [{ id: "private-order" }];
  body.data.uid = "private-account";
  body.data.amount_options = Array.from({ length: 1000 }, (_, index) => index + 1);
  body.data.min_topup = 0;
  body.data.recharge_notice = "a".repeat(1000);
  body.data.pay_methods[0].fee_rate = 0;
  body.data.pay_methods[1].min_topup = null;
  const { rechargeOffer: offer, rawMeta, normalized } = await collectOffer(body);
  assert.equal(offer.amounts.length, 100);
  assert.equal(offer.conditions.notice.length, 400);
  assert.equal(offer.conditions.minAmount, 0);
  assert.equal(offer.channels[0].feeRate, 0);
  assert.equal(offer.channels[1].minAmount, null);
  assert.doesNotMatch(JSON.stringify({ offer, rawMeta, normalized }), /private-credential|private-order|private-account|12345|redact-me/);
});

test("recharge authentication, HTTP, business, HTML and network failures preserve usable prices", async () => {
  const cases = [
    [response({}, 401), "needsLogin"], [response({}, 403), "needsLogin"],
    [response({ success: false, message: "未登录" }), "needsLogin"],
    [response("<!doctype html><title>登录</title>"), "needsLogin"],
    [response({}, 503), "failed"], [response({ success: false, message: "busy" }), "failed"],
    [response({ data: { balance: 5 } }), "unsupported"], [new TypeError("Failed to fetch"), "failed"]
  ];
  for (const [result, expected] of cases) {
    const collection = prepared();
    let calls = 0;
    const snapshot = await collectStation(collection.station, {
      collection, retries: 1,
      fetchImpl: async url => { calls++; if (!url.includes("/checkout")) return response(pricing); if (result instanceof Error) throw result; return result; }
    });
    assert.equal(snapshot.normalized.data.length, 1);
    assert.equal(snapshot.status, "success");
    assert.equal(snapshot.rechargeOffer.status, expected);
    assert.equal(snapshot.rechargeOffer.collectedAt, null);
    assert.equal(calls, 2);
  }
});

test("undeclared and manual JSON stations add no recharge requests", async () => {
  for (const manual of [false, true]) {
    const collection = prepared();
    if (manual) collection.station.adapter.rawJson = JSON.stringify(pricing);
    else collection.request.aux = [];
    let calls = 0;
    const snapshot = await collectStation(collection.station, { collection, fetchImpl: async () => { calls++; return response(pricing); } });
    assert.equal(calls, manual ? 0 : 1);
    assert.equal(snapshot.rechargeOffer, undefined);
  }
});

test("public direct price remains available when the optional page recharge session is absent", async () => {
  const collection = prepared();
  collection.request.aux = [rechargeOfferAux({ endpoint: "/checkout", format: "new-api", context: "page", pageAuth: cookiePageAuth() })];
  const snapshot = await collectStation(collection.station, { collection, fetchImpl: async () => response(pricing) });
  assert.equal(snapshot.normalized.data.length, 1);
  assert.equal(snapshot.rechargeOffer.status, "failed");
  assert.equal(snapshot.rechargeOffer.issue, "page-context-unavailable");
});
