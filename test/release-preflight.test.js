// 发版预检里「哪些未提交改动可以放行」的回归测试。
//
// 为什么单独测这个字符串解析：写发版说明这一步本来就会让树变脏，
// 预检如果认不出来就变成「必须跳过预检才能发版」，等于没有预检。
// 第一版按 slice(3) 切，但 git() 的返回值被 trim 过，首行状态码前的空格丢了，
// 于是 RELEASE_NOTES.md 被切成 LEASE_NOTES.md，放行逻辑从未生效——
// 是在临时克隆里演练时才撞出来的。所以这里把「脏在哪」的几种形状都钉住。

import assert from "node:assert/strict";
import { test } from "node:test";

import { onlyProseChanged } from "../scripts/release.mjs";

test("只有发版说明改动时放行", () => {
  assert.equal(onlyProseChanged(" M RELEASE_NOTES.md"), true);
});

test("多处文案一起改也放行", () => {
  assert.equal(onlyProseChanged(" M RELEASE_NOTES.md\n M README.md\n M docs/guide/install.md"), true);
});

test("混着代码改动就不放行", () => {
  assert.equal(onlyProseChanged(" M RELEASE_NOTES.md\n M scripts/release.mjs"), false);
});

test("新增的未跟踪文件不算文案", () => {
  assert.equal(onlyProseChanged("?? scripts/tmp.mjs"), false);
});

test("暂存区的文案改动同样放行", () => {
  assert.equal(onlyProseChanged("M  README.md"), true);
});

test("空输出表示干净", () => {
  assert.equal(onlyProseChanged(""), true);
});
