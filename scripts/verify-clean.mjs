#!/usr/bin/env node
// 隔离签出扩展与插件的指定提交，验证的组合不受任一活工作树影响。
// --dirty-ok 只验提交、不含本地改动；正式 release 必须先提交最终候选再调用。
// 用法：node scripts/verify-clean.mjs [--keep] [--dirty-ok] [--extension-ref=<ref>] [--plugins-ref=<ref>]
import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function verifyClean({ root = ROOT, pluginsDir = resolve(root, "..", "plugins"), extensionRef = "HEAD", pluginsRef = "HEAD", allowDirty = false, keep = false } = {}) {
  const repos = [
    { label: "扩展仓", cwd: root, ref: extensionRef, name: "extension" },
    { label: "插件仓", cwd: pluginsDir, ref: pluginsRef, name: "plugins" }
  ];
  for (const repo of repos) {
    if (!existsSync(join(repo.cwd, ".git"))) throw new Error(`找不到${repo.label}：${repo.cwd}`);
    const dirty = git(["status", "--porcelain", "--untracked-files=all"], repo.cwd);
    if (dirty && !allowDirty) throw new Error(`${repo.label}有未提交改动，请先提交。--dirty-ok 只验证提交，不包含以下改动：\n${dirty}`);
    if (dirty) console.warn(`${repo.label}以下改动不在验证范围内，验的是 ${repo.ref}：\n${dirty}\n`);
    repo.commit = git(["rev-parse", "--verify", `${repo.ref}^{commit}`], repo.cwd);
  }
  const [extension, plugins] = repos;
  console.log(`验证双仓提交：\n  extension ${extension.commit}\n  plugins   ${plugins.commit}\n`);
  const workspace = mkdtempSync(join(tmpdir(), "ai-price-verify-"));
  const created = [];
  let passed = false;
  try {
    // guard-coverage 读取工作区层的命令约定；产品代码仍只来自两个固定提交。
    copyFileSync(join(dirname(resolve(root)), "AGENTS.md"), join(workspace, "AGENTS.md"));
    for (const repo of repos) {
      repo.checkout = join(workspace, repo.name);
      git(["worktree", "add", "--detach", repo.checkout, repo.commit], repo.cwd);
      created.push(repo);
    }
    execSync("npm run verify", {
      cwd: extension.checkout, stdio: "inherit",
      env: { ...process.env, PLUGIN_DIR: plugins.checkout }
    });
    for (const repo of repos) {
      if (git(["status", "--porcelain", "--untracked-files=all"], repo.checkout)) throw new Error(`${repo.label}验收改动了签出内容：${repo.checkout}`);
    }
    passed = true;
    console.log(`\n✓ 双仓干净签出全套验收通过：extension ${extension.commit} / plugins ${plugins.commit}`);
    return { extensionCommit: extension.commit, pluginsCommit: plugins.commit };
  } finally {
    if (keep && passed) console.log(`保留验证目录：${workspace}`);
    else {
      for (const repo of created.reverse()) git(["worktree", "remove", "--force", repo.checkout], repo.cwd);
      rmSync(workspace, { recursive: true, force: true });
    }
  }
}

function main() {
  const options = {};
  for (const arg of process.argv.slice(2)) {
    if (arg === "--dirty-ok") options.allowDirty = true;
    else if (arg === "--keep") options.keep = true;
    else if (arg.startsWith("--extension-ref=")) options.extensionRef = arg.slice("--extension-ref=".length);
    else if (arg.startsWith("--plugins-ref=")) options.pluginsRef = arg.slice("--plugins-ref=".length);
    else throw new Error(`未知参数：${arg}`);
  }
  verifyClean(options);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(`\n✗ 双仓干净签出验收失败：${error.message}`); process.exitCode = 1; }
}
