// 一条命令走完发版：升版本、重算产物、跑闸门、两仓提交、按顺序推送、打标签。
//
// 为什么要有：发版的顺序依赖全是隐性知识，漏一步就多一个补丁版。
//   - v0.27.1~v0.27.3：包造出来了但没验，连发三个补丁。
//   - v0.30.0：tag 打在了功能提交之前，那两个提交只能跟 0.31.0 一起发。
//   - 两仓推送有先后：扩展先推时 CI 会看到「扩展新版本 + plugins.json 旧版本」判漂移失败，只能重跑。
// 这套顺序写进脚本，人只需要写 RELEASE_NOTES 和按下 --apply。
//
// 用法：
//   node scripts/release.mjs minor                 # 只做预检并打印计划，不动任何东西
//   node scripts/release.mjs minor --apply        # 本地执行：提交、打标签，不推
//   node scripts/release.mjs minor --apply --push  # 连推送一起，推标签才真正发布
//   node scripts/release.mjs patch --apply --skip-verify
// 预检不过就什么都别做：先修干净再回来。

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PLUGIN_DIR = join(ROOT, "..", "plugins");

function parseArgs(argv) {
  const args = { part: "minor", apply: false, push: false, skipVerify: false };
  for (const token of argv) {
    if (["major", "minor", "patch"].includes(token)) args.part = token;
    else if (token === "--apply") args.apply = true;
    else if (token === "--push") args.push = true;
    else if (token === "--skip-verify") args.skipVerify = true;
    else if (token === "--help" || token === "-h") {
      console.log("用法：node scripts/release.mjs [major|minor|patch] [--apply [--push]] [--skip-verify]");
      process.exit(0);
    } else throw new Error(`未知参数：${token}`);
  }
  return args;
}

// 所有外部命令都从这里过：失败就带着命令和输出一起退出，不留半截状态给人猜。
function run(command, args, { cwd = ROOT, quiet = false } = {}) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    console.error(`\n失败：${command} ${args.join(" ")}（cwd ${cwd}）`);
    if (result.error) console.error(String(result.error.message || result.error));
    if (result.stdout) console.error(result.stdout.trim());
    if (result.stderr) console.error(result.stderr.trim());
    process.exit(1);
  }
  const output = (result.stdout || "").trim();
  if (!quiet && output) console.log(output);
  return output;
}

function git(args, options = {}) {
  return run("git", args, { quiet: true, ...options });
}

function bumpVersion(version, part) {
  const [major, minor, patch] = version.split(".").map(Number);
  if (part === "major") return `${major + 1}.0.0`;
  if (part === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// 发版前人可以动的只有文案：发版说明本身，加上三处最容易过期的版本描述。
// 这些改动由 release 提交一起带走，不该算「脏树」。
const RELEASE_PROSE = ["RELEASE_NOTES.md", "README.md", "README.en.md", "docs/guide/install.md"];

export function onlyProseChanged(porcelain) {
  return porcelain
    .split("\n")
    .filter((line) => line.trim())
    .every((line) => {
      // porcelain 是「两列状态码 + 空格 + 路径」，按固定列宽取路径最稳。
      const path = line.slice(3).trim().replace(/^"|"$/g, "");
      return RELEASE_PROSE.includes(path);
    });
}

function preflight(version, tag) {
  const problems = [];
  const report = (label, detail) => console.log(`  ${label}：${detail}`);

  for (const [label, cwd] of [["扩展仓", ROOT], ["插件仓", PLUGIN_DIR]]) {
    // worktree 的 .git 是文件不是目录，存在就算通过。
    if (!existsSync(join(cwd, ".git"))) problems.push(`${label} 找不到 .git：${cwd}`);
    // 取原始输出：run() 会 trim 掉首行状态码前的空格，一 trim 列宽就错位。
    const dirty = (spawnSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).stdout || "").trimEnd();
    // 文案改动放行，由 release 提交一起带走；插件仓没有这个例外。
    if (dirty && !(cwd === ROOT && onlyProseChanged(dirty))) {
      problems.push(`${label} 有未提交改动，先提交或还原：\n${dirty}`);
    }
    const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd });
    if (branch !== "main") problems.push(`${label} 不在 main 上（当前 ${branch}）`);
    const ahead = git(["rev-list", "--count", `origin/main..HEAD`], { cwd });
    if (ahead !== "0") problems.push(`${label} 有 ${ahead} 个提交没推，先推或先合`);
    const proseOnly = dirty && cwd === ROOT && onlyProseChanged(dirty);
    report(label, dirty ? (proseOnly ? "只有发版文案改动，随 release 提交带走" : "有改动") : `干净，main 与 origin/main 同步`);
  }

  if (git(["tag", "-l", tag], { quiet: true })) problems.push(`标签 ${tag} 已存在`);

  // 版本三处必须一致：版本号散落会造成「包内自报版本和标签不一致」这类只能靠运气发现的问题。
  const manifestVersion = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8")).version;
  const packageVersion = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
  if (manifestVersion !== packageVersion) problems.push(`manifest.json 是 ${manifestVersion}，package.json 是 ${packageVersion}`);
  // 版本号散落在 manifest / package / 文档三处，漏一处只会在发布页上露出来。交给现成的检查。
  const syncCheck = spawnSync("node", ["scripts/sync-version.mjs", "--check"], { cwd: ROOT, encoding: "utf8" });
  if (syncCheck.status !== 0) {
    const detail = `${syncCheck.stdout || ""}${syncCheck.stderr || ""}`.trim();
    problems.push(`版本号不一致（manifest / package / 文档）：\n${detail}`);
  }

  // 发版说明要先写好：工作流直接拿它当 release 正文，空的或旧版本会挂在发布页上。
  const notesPath = join(ROOT, "RELEASE_NOTES.md");
  if (!existsSync(notesPath)) problems.push("缺少 RELEASE_NOTES.md");
  else {
    const firstLine = readFileSync(notesPath, "utf8").split(/\r?\n/, 1)[0];
    if (!firstLine.includes(`v${version}`)) problems.push(`RELEASE_NOTES.md 首行没写 v${version}，当前是「${firstLine}」`);
    report("发版说明", firstLine);
  }
  return problems;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const currentVersion = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8")).version;
  const version = bumpVersion(currentVersion, args.part);
  const tag = `v${version}`;

  console.log(`发版计划：${currentVersion} → ${version}（${args.apply ? "执行" : "预演，不动仓库"}）\n`);
  const problems = preflight(version, tag);
  if (problems.length > 0) {
    console.error("预检没过，先修这些：");
    for (const line of problems) console.error(`  - ${line}`);
    process.exit(1);
  }
  console.log("预检通过。\n");

  const steps = [
    ["升版本", () => run("node", ["scripts/sync-version.mjs", args.part])],
    [
      "跑闸门（干净签出）",
      () => {
        if (args.skipVerify) {
          console.log("  跳过：--skip-verify。这一版没有经过干净签出验证。");
          return;
        }
        // 升版本已经弄脏工作区，这里的脏文件正是发版自己的改动（第 4 步提交）。
        // 干净签出验的是 HEAD，升版本只动版本号与产物索引，不影响测试结论。
        run("node", ["scripts/verify-clean.mjs", "--dirty-ok"]);
      }
    ],
    ["重算插件产物", () => run("node", ["scripts/plugin-build.mjs"])],
    ["提交扩展仓", () => {
      git(["add", "-A"]);
      run("git", ["commit", "-m", `release: ${tag}`]);
    }],
    ["提交插件仓索引", () => {
      const changed = git(["status", "--porcelain"], { cwd: PLUGIN_DIR });
      if (!changed) {
        console.log("  插件索引没有变化，跳过提交");
        return;
      }
      git(["add", "-A"], { cwd: PLUGIN_DIR });
      run("git", ["commit", "-m", `chore(store): plugins.json 同步扩展 ${version}`], { cwd: PLUGIN_DIR });
    }],
    // Release 工作流要在插件仓签同一个标签（Check out plugin sources），两边都得打。
    ["打插件仓标签", () => run("git", ["tag", "-a", tag, "-m", tag], { cwd: PLUGIN_DIR })],
    ["打标签", () => run("git", ["tag", "-a", tag, "-m", tag])]
    // 推送单独一组：本地提交和打标签都可回退，推上去就对外了，两件事不该一个开关。
  ];
  if (args.push) {
    steps.push(
      // 插件仓先推：扩展先到时 CI 会看到扩展新版本配旧索引，判漂移失败。
      ["推插件仓", () => run("git", ["push", "origin", "main"], { cwd: PLUGIN_DIR })],
      ["推插件仓标签", () => run("git", ["push", "origin", tag], { cwd: PLUGIN_DIR })],
      ["推扩展仓", () => run("git", ["push", "origin", "main"])],
      ["推标签（触发 Release 工作流）", () => run("git", ["push", "origin", tag])]
    );
  }

  if (!args.apply) {
    console.log("将按这个顺序执行：");
    for (const [label] of steps) console.log(`  ${label}`);
    console.log("\n确认发版说明已经写好、预检结论认账，再跑：node scripts/release.mjs " + args.part + " --apply");
    return;
  }

  for (const [label, action] of steps) {
    console.log(`\n▶ ${label}`);
    action();
  }

  if (args.push) {
    console.log(`\n完成。接下来看发布流水线：`);
    console.log(`  gh run watch --repo napstablook666/ai-price-analyzer`);
    console.log(`  gh release view ${tag}`);
  } else {
    console.log(`\n本地已备好 ${tag}，还没推。核对无误后：`);
    console.log(`  git -C ../plugins push origin main && git push origin main ${tag}`);
  }
}

// 被测试 import 时不要直接跑发版。
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
