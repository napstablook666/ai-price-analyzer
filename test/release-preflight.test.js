// 发版预检里「哪些未提交改动可以放行」的回归测试。
//
// 为什么单独测这个字符串解析：写发版说明这一步本来就会让树变脏，
// 预检如果认不出来就变成「必须跳过预检才能发版」，等于没有预检。
// 第一版按 slice(3) 切，但 git() 的返回值被 trim 过，首行状态码前的空格丢了，
// 于是 RELEASE_NOTES.md 被切成 LEASE_NOTES.md，放行逻辑从未生效——
// 是在临时克隆里演练时才撞出来的。所以这里把「脏在哪」的几种形状都钉住。

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { onlyProseChanged } from "../scripts/release.mjs";

const CURRENT_VERSION = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).version;
const [major, minor] = CURRENT_VERSION.split(".").map(Number);
const TARGET_VERSION = `${major}.${minor + 1}.0`;
const TARGET_TAG = `v${TARGET_VERSION}`;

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

// 真正运行发布 CLI 和双仓隔离签出，只用一次性本地仓库，不接触产品远端。
function command(command, args, cwd, env = {}) {
  return spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 8 * 1024 * 1024 });
}
function git(cwd, ...args) {
  const result = command("git", args, cwd);
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stdout}${result.stderr}`);
  return result.stdout.trim();
}
function fixture(t, { failCandidate = false, unexpected = "" } = {}) {
  const workspace = mkdtempSync(join(tmpdir(), "release-contract-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const extension = join(workspace, "extension");
  const plugins = join(workspace, "plugins");
  mkdirSync(join(extension, "scripts"), { recursive: true });
  mkdirSync(join(extension, "docs", "guide"), { recursive: true });
  mkdirSync(join(extension, "src", "site-plugins"), { recursive: true });
  mkdirSync(plugins);
  writeFileSync(join(workspace, "AGENTS.md"), "# Fixture workspace\n");
  for (const name of ["release.mjs", "verify-clean.mjs", "sync-version.mjs"]) copyFileSync(new URL(`../scripts/${name}`, import.meta.url), join(extension, "scripts", name));
  writeFileSync(join(extension, "manifest.json"), JSON.stringify({ version: CURRENT_VERSION }, null, 2));
  writeFileSync(join(extension, "package.json"), JSON.stringify({ name: "release-contract", version: CURRENT_VERSION, type: "module", scripts: { verify: "node scripts/assert-candidate.mjs" } }, null, 2));
  writeFileSync(join(extension, "docs", "guide", "install.md"), `| 扩展版本 | \`${CURRENT_VERSION}\`（见 \`manifest.json\`） |\n`);
  writeFileSync(join(extension, "RELEASE_NOTES.md"), `# AI Price Analyzer v${CURRENT_VERSION}\n`);
  writeFileSync(join(extension, "src", "site-plugins", "registry-snapshot.js"), CURRENT_VERSION);
  writeFileSync(join(plugins, "plugins.json"), JSON.stringify({ extensionVersion: CURRENT_VERSION }));
  writeFileSync(join(plugins, "plugin.txt"), "committed-plugin");
  writeFileSync(join(extension, "scripts", "plugin-build.mjs"), `
import { writeFileSync, readFileSync } from "node:fs";
const version = JSON.parse(readFileSync("manifest.json")).version;
writeFileSync("src/site-plugins/registry-snapshot.js", version);
writeFileSync("../plugins/plugins.json", JSON.stringify({ extensionVersion: version }));
${unexpected ? `writeFileSync(${JSON.stringify(unexpected)}, "unrelated-change");` : ""}
`);
  writeFileSync(join(extension, "scripts", "assert-candidate.mjs"), `
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
const version = JSON.parse(readFileSync("manifest.json")).version;
const pluginDir = process.env.PLUGIN_DIR;
assert.equal(JSON.parse(readFileSync(join(pluginDir, "plugins.json"))).extensionVersion, version);
assert.equal(readFileSync("src/site-plugins/registry-snapshot.js", "utf8"), version);
assert.equal(readFileSync(join(pluginDir, "plugin.txt"), "utf8"), "committed-plugin");
assert.equal(existsSync(join(pluginDir, "local-only.txt")), false);
assert.match(readFileSync("RELEASE_NOTES.md", "utf8"), new RegExp(version.replaceAll(".", "\\\\.")));
if (${failCandidate} && version !== ${JSON.stringify(CURRENT_VERSION)}) throw new Error("final-candidate-rejected");
console.log("candidate-check-ok:" + version);
`);
  for (const cwd of [extension, plugins]) {
    git(cwd, "init", "--initial-branch=main");
    git(cwd, "config", "user.name", "Release contract fixture");
    git(cwd, "config", "user.email", "release-fixture@example.invalid");
    git(cwd, "config", "commit.gpgsign", "false");
    git(cwd, "config", "core.autocrlf", "false");
    git(cwd, "add", "--", ...(cwd === extension ? ["scripts", "docs", "src", "manifest.json", "package.json", "RELEASE_NOTES.md"] : ["plugins.json", "plugin.txt"]));
    git(cwd, "commit", "-m", "fixture: initial candidate");
    const remote = `${cwd}-remote.git`;
    git(workspace, "init", "--bare", "--initial-branch=main", remote);
    git(cwd, "remote", "add", "origin", remote);
    git(cwd, "push", "-u", "origin", "main");
  }
  return {
    workspace, extension, plugins,
    notes() { writeFileSync(join(extension, "RELEASE_NOTES.md"), `# AI Price Analyzer ${TARGET_TAG}\nFinal candidate notes\n`); },
    release(...args) { return command(process.execPath, ["scripts/release.mjs", ...args], extension); },
    verify(...args) { return command(process.execPath, ["scripts/verify-clean.mjs", ...args], extension); }
  };
}
function output(result) { return `${result.stdout || ""}${result.stderr || ""}`; }

for (const push of [false, true]) {
  test(`发布${push ? "并推送" : "仅本地"}先重算并提交，再验最终双仓版本，最后创建同名标签`, t => {
    const f = fixture(t);
    f.notes();
    const result = f.release("minor", "--apply", ...(push ? ["--push"] : []));
    assert.equal(result.status, 0, output(result));
    const extensionHead = git(f.extension, "rev-parse", "HEAD");
    const pluginHead = git(f.plugins, "rev-parse", "HEAD");
    assert.match(output(result), new RegExp(`extension ${extensionHead}`));
    assert.match(output(result), new RegExp(`plugins\\s+${pluginHead}`));
    assert.ok(output(result).includes(`candidate-check-ok:${TARGET_VERSION}`));
    for (const cwd of [f.extension, f.plugins]) {
      assert.equal(git(cwd, "rev-parse", `${TARGET_TAG}^{commit}`), git(cwd, "rev-parse", "HEAD"));
      assert.equal(git(cwd, "status", "--porcelain"), "");
      const remoteTag = git(cwd, "ls-remote", "--tags", "origin", `refs/tags/${TARGET_TAG}`);
      assert.equal(Boolean(remoteTag), push);
      const remoteMain = git(cwd, "ls-remote", "origin", "refs/heads/main").split(/\s+/)[0];
      assert.equal(remoteMain === git(cwd, "rev-parse", "HEAD"), push);
    }
    if (!push) {
      assert.ok(output(result).includes(`git -C ../plugins push --atomic origin main refs/tags/${TARGET_TAG}`));
      assert.ok(output(result).includes(`\n  git push --atomic origin main refs/tags/${TARGET_TAG}`));
    } else assert.ok(output(result).indexOf("▶ 推插件仓及标签") < output(result).indexOf("▶ 推扩展仓及标签"));
  });
}

test("旧 HEAD 能过但最终候选失败时，停止打标签和推送并保留本地候选", t => {
  const f = fixture(t, { failCandidate: true });
  const before = f.verify();
  assert.equal(before.status, 0, output(before));
  f.notes();
  const result = f.release("minor", "--apply", "--push");
  assert.notEqual(result.status, 0, output(result));
  assert.match(output(result), /final-candidate-rejected/);
  for (const cwd of [f.extension, f.plugins]) {
    assert.equal(git(cwd, "tag", "--list", TARGET_TAG), "");
    assert.equal(git(cwd, "ls-remote", "--tags", "origin", `refs/tags/${TARGET_TAG}`), "");
    assert.notEqual(git(cwd, "rev-parse", "HEAD"), git(cwd, "rev-parse", "origin/main"));
  }
  assert.equal(JSON.parse(readFileSync(join(f.extension, "manifest.json"))).version, TARGET_VERSION);
});

test("干净验收拒绝任一脏仓，dirty-ok 也只读隔离的插件提交而非活目录", t => {
  const f = fixture(t);
  writeFileSync(join(f.plugins, "plugin.txt"), "live-dirty-plugin");
  writeFileSync(join(f.plugins, "local-only.txt"), "must-not-enter-checkout");
  const blocked = f.verify();
  assert.notEqual(blocked.status, 0);
  assert.match(output(blocked), /插件仓有未提交改动/);
  const passed = f.verify("--dirty-ok");
  assert.equal(passed.status, 0, output(passed));
  assert.ok(output(passed).includes(`candidate-check-ok:${CURRENT_VERSION}`));
  assert.equal(readFileSync(join(f.plugins, "plugin.txt"), "utf8"), "live-dirty-plugin");
  assert.equal(git(f.plugins, "worktree", "list", "--porcelain").match(/^worktree /gm).length, 1);
  assert.equal(git(f.extension, "worktree", "list", "--porcelain").match(/^worktree /gm).length, 1);
  writeFileSync(join(f.extension, "untracked-local.txt"), "also-dirty");
  assert.match(output(f.verify()), /扩展仓有未提交改动/);
});

for (const unexpected of ["unrelated.txt", "../plugins/plugin.txt"]) {
  test(`构建产生预期外路径 ${unexpected} 时，两仓都不提交或暂存`, t => {
    const f = fixture(t, { unexpected });
    f.notes();
    const heads = [f.extension, f.plugins].map(cwd => git(cwd, "rev-parse", "HEAD"));
    const result = f.release("minor", "--apply");
    assert.notEqual(result.status, 0);
    assert.match(output(result), /发版生成了预期外改动/);
    for (const [i, cwd] of [f.extension, f.plugins].entries()) {
      assert.equal(git(cwd, "rev-parse", "HEAD"), heads[i]);
      assert.equal(git(cwd, "diff", "--cached", "--name-only"), "");
    }
  });
}

for (const remote of [false, true]) {
  test(`插件仓${remote ? "远端" : "本地"}已有标签时不执行升版`, t => {
    const f = fixture(t);
    f.notes();
    git(f.plugins, "tag", TARGET_TAG);
    if (remote) {
      git(f.plugins, "push", "origin", TARGET_TAG);
      git(f.plugins, "tag", "-d", TARGET_TAG);
    }
    const result = f.release("minor", "--apply");
    assert.notEqual(result.status, 0);
    assert.ok(output(result).includes(`插件仓标签 ${TARGET_TAG} 已存在`));
    assert.equal(JSON.parse(readFileSync(join(f.extension, "manifest.json"))).version, CURRENT_VERSION);
  });
}

test("远端 main 新增提交而 origin/main 仍旧时，预检按实时远端阻止发版", t => {
  const f = fixture(t);
  const second = join(f.workspace, "second-writer");
  git(f.workspace, "clone", `${f.plugins}-remote.git`, second);
  git(second, "config", "user.name", "Other fixture writer");
  git(second, "config", "user.email", "other-fixture@example.invalid");
  git(second, "config", "commit.gpgsign", "false");
  writeFileSync(join(second, "remote-new.txt"), "new-main-commit");
  git(second, "add", "--", "remote-new.txt");
  git(second, "commit", "-m", "fixture: advance remote main");
  git(second, "push", "origin", "main");
  assert.equal(git(f.plugins, "rev-parse", "HEAD"), git(f.plugins, "rev-parse", "origin/main"));
  f.notes();
  const result = f.release("minor", "--apply");
  assert.notEqual(result.status, 0);
  assert.match(output(result), /插件仓 HEAD .*与远端 main .*不同步/);
  assert.equal(JSON.parse(readFileSync(join(f.extension, "manifest.json"))).version, CURRENT_VERSION);
});

test("正式发布没有 skip-verify 入口，push 也不能隐式执行本地步骤", t => {
  const f = fixture(t);
  for (const args of [["--apply", "--skip-verify"], ["--apply", "--push", "--skip-verify"], ["--push"]]) {
    assert.notEqual(f.release("minor", ...args).status, 0);
  }
  assert.equal(JSON.parse(readFileSync(join(f.extension, "manifest.json"))).version, CURRENT_VERSION);
});
