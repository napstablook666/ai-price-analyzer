// 一条命令走完发版：升版本 → 重算 → 两仓提交 → 验最终双仓提交 → 双仓标签 → 按序推送。
// 用法：node scripts/release.mjs minor [--apply [--push]]
// --apply 只执行本地操作；--push 才对外发布。验收失败保留候选提交，不创建正式标签。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const RELEASE_PROSE = ["RELEASE_NOTES.md", "README.md", "README.en.md", "docs/guide/install.md"];
const RELEASE_FILES = [...RELEASE_PROSE, "manifest.json", "package.json", "src/site-plugins/catalog.js", "src/site-plugins/registry-snapshot.js", "src/shared/plugin-order.js", "src/shared/site-logos.js"];

function parseArgs(argv) {
  const args = { part: "minor", apply: false, push: false };
  for (const token of argv) {
    if (["major", "minor", "patch"].includes(token)) args.part = token;
    else if (token === "--apply") args.apply = true;
    else if (token === "--push") args.push = true;
    else throw new Error(`未知参数：${token}。用法：node scripts/release.mjs [major|minor|patch] [--apply [--push]]`);
  }
  if (args.push && !args.apply) throw new Error("--push 必须与 --apply 一起使用");
  return args;
}

function run(command, args, { cwd, quiet = false, raw = false } = {}) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}（cwd ${cwd}）失败\n${result.error?.message || ""}\n${result.stdout || ""}${result.stderr || ""}`.trim());
  const output = result.stdout || "";
  if (!quiet && output.trim()) console.log(output.trim());
  return raw ? output : output.trim();
}

function bumpVersion(version, part) {
  const values = version.split(".").map(Number);
  const index = { major: 0, minor: 1, patch: 2 }[part];
  values[index] += 1;
  for (let i = index + 1; i < values.length; i += 1) values[i] = 0;
  return values.join(".");
}

export function onlyProseChanged(porcelain) {
  return porcelain.split("\n").filter(line => line.trim()).every(line => RELEASE_PROSE.includes(line.slice(3).trim().replace(/^"|"$/g, "")));
}

function release(argv, { root = ROOT, pluginsDir = resolve(root, "..", "plugins") } = {}) {
  const args = parseArgs(argv);
  const git = (values, cwd = root, raw = false) => run("git", values, { cwd, quiet: true, raw });
  const node = values => run(process.execPath, values, { cwd: root });
  const status = cwd => git(["status", "--porcelain", "--untracked-files=all"], cwd, true).trimEnd();
  const currentVersion = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")).version;
  const version = bumpVersion(currentVersion, args.part);
  const tag = `v${version}`;
  const repos = [["扩展仓", root], ["插件仓", pluginsDir]];
  const problems = [];
  console.log(`发版计划：${currentVersion} → ${version}（${args.apply ? "执行" : "预演"}）\n`);
  for (const [label, cwd] of repos) {
    if (!existsSync(join(cwd, ".git"))) throw new Error(`${label}找不到 .git：${cwd}`);
    const dirty = status(cwd);
    if (dirty && !(cwd === root && onlyProseChanged(dirty))) problems.push(`${label}有未提交改动，请先按主题提交：\n${dirty}`);
    const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
    if (branch !== "main") problems.push(`${label}不在 main 上（当前 ${branch}）`);
    // 直接询问远端，不用可能已过期的 origin/main 冒充同步证据。
    const remoteMain = git(["ls-remote", "--exit-code", "origin", "refs/heads/main"], cwd).split(/\s+/)[0];
    const head = git(["rev-parse", "HEAD"], cwd);
    if (head !== remoteMain) problems.push(`${label} HEAD ${head} 与远端 main ${remoteMain} 不同步，请先集成并推送功能提交`);
    if (git(["tag", "--list", tag], cwd) || git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`], cwd)) problems.push(`${label}标签 ${tag} 已存在（本地或远端）`);
    console.log(`  ${label}：${head}；远端 main ${remoteMain}`);
  }
  const check = spawnSync(process.execPath, ["scripts/sync-version.mjs", "--check"], { cwd: root, encoding: "utf8" });
  if (check.status !== 0) problems.push(`版本号不一致（manifest / package / 文档）：\n${check.stdout || ""}${check.stderr || ""}`);
  const notesPath = join(root, "RELEASE_NOTES.md");
  const firstLine = existsSync(notesPath) ? readFileSync(notesPath, "utf8").split(/\r?\n/, 1)[0] : "";
  if (!new RegExp(`^# AI Price Analyzer v${version.replaceAll(".", "\\.")}(?:\\s|$)`).test(firstLine)) problems.push(`RELEASE_NOTES.md 首行应为 # AI Price Analyzer ${tag}，当前是「${firstLine}」`);
  if (problems.length) throw new Error(`预检没过：\n${problems.map(line => `  - ${line}`).join("\n")}`);

  function changedPaths(cwd) {
    const tracked = git(["diff", "HEAD", "--name-only", "-z"], cwd, true);
    const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], cwd, true);
    return [...new Set((tracked + untracked).split("\0").filter(Boolean))];
  }
  function releasePaths(cwd) {
    const paths = changedPaths(cwd);
    const unexpected = paths.filter(path => cwd === pluginsDir ? path !== "plugins.json" : !RELEASE_FILES.includes(path) && !path.startsWith("src/site-plugins/providers/") && !path.startsWith("icons/sites/"));
    if (unexpected.length) throw new Error(`发版生成了预期外改动，停止暂存：${cwd}\n${unexpected.join("\n")}`);
    return paths;
  }
  let extensionCommit;
  let pluginsCommit;
  function assertCandidate() {
    for (const [label, cwd, expected] of [["扩展仓", root, extensionCommit], ["插件仓", pluginsDir, pluginsCommit]]) {
      if (status(cwd) || git(["rev-parse", "HEAD"], cwd) !== expected) throw new Error(`${label}在验收后发生变化，请重新验证候选再打标签`);
    }
  }
  const steps = [
    ["升版本", () => node(["scripts/sync-version.mjs", args.part])],
    ["重算插件产物", () => node(["scripts/plugin-build.mjs"])],
    ["提交最终双仓候选", () => {
      // 两边都先检查，再按明确路径暂存；绝不把意外改动卷进 release 提交。
      const extensionPaths = releasePaths(root);
      const pluginPaths = releasePaths(pluginsDir);
      for (const [cwd, paths, message] of [[pluginsDir, pluginPaths, `chore(store): plugins.json 同步扩展 ${version}`], [root, extensionPaths, `release: ${tag}`]]) {
        if (!paths.length) continue;
        git(["add", "--", ...paths], cwd);
        run("git", ["commit", "-m", message], { cwd });
      }
      extensionCommit = git(["rev-parse", "HEAD"]);
      pluginsCommit = git(["rev-parse", "HEAD"], pluginsDir);
    }],
    ["验最终双仓提交（干净签出）", () => {
      node(["scripts/verify-clean.mjs", `--extension-ref=${extensionCommit}`, `--plugins-ref=${pluginsCommit}`]);
      assertCandidate();
    }],
    ["打双仓同名标签", () => {
      assertCandidate();
      // 再查一次标签，避免长时间验收期间远端已使用同一版本。
      for (const [label, cwd] of repos) if (git(["tag", "--list", tag], cwd) || git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`], cwd)) throw new Error(`${label}标签 ${tag} 已存在，请使用后续版本`);
      run("git", ["tag", "-a", tag, pluginsCommit, "-m", tag], { cwd: pluginsDir });
      run("git", ["tag", "-a", tag, extensionCommit, "-m", tag], { cwd: root });
    }]
  ];
  if (args.push) steps.push(
    ["推插件仓及标签", () => run("git", ["push", "--atomic", "origin", `${pluginsCommit}:refs/heads/main`, `refs/tags/${tag}`], { cwd: pluginsDir })],
    ["推扩展仓及标签", () => run("git", ["push", "--atomic", "origin", `${extensionCommit}:refs/heads/main`, `refs/tags/${tag}`], { cwd: root })]
  );
  if (!args.apply) {
    console.log(`\n预检通过，将按顺序执行：\n${steps.map(([label]) => `  ${label}`).join("\n")}\n\n本地执行：node scripts/release.mjs ${args.part} --apply`);
    return;
  }
  for (const [label, action] of steps) {
    console.log(`\n▶ ${label}`);
    action();
  }
  if (args.push) console.log(`\n${tag} 已推送，接续核对 Release 工作流、下载产物与文档部署。`);
  else console.log(`\n本地已备好 ${tag}，核对后按序推送：\n  git -C ../plugins push --atomic origin main refs/tags/${tag}\n  git push --atomic origin main refs/tags/${tag}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { release(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
