# 发布流程 📦

发布靠打 tag 触发，`.github/workflows/release.yml` 负责校验、打包、发 Release。

## 触发条件

```yaml
on:
  push:
    tags:
      - 'v*.*.*'
```

推一个 `v1.13.0` 这样的 tag 就开始跑。

## 版本号必须三处一致

发布脚本会对比三样，任何一处不一致直接失败：

| 位置 | 字段 |
| --- | --- |
| `package.json` | `version` |
| `manifest.json` | `version` |
| tag 名 | 去掉前缀 `v` 后的部分 |

也就是 tag `v1.13.0` 要求两处都是 `1.13.0`。先改文件、再打 tag，顺序反了会白跑一次。

## 发布前校验

| 步骤 | 内容 |
| --- | --- |
| 生成物 | `node scripts/plugin-build.mjs --check` |
| 版本一致 | 上面那三处 |
| 语法 | `node --check` 六个入口文件 |
| 单测 | `npm test` |

任何一步失败，Release 不会产出。

## 产物

| 文件 | 内容 |
| --- | --- |
| `ai-relay-price-extension-vX.Y.Z.zip` | 浏览器加载包，包含 `manifest.json`、仪表盘、设置页、运行时代码和 Windows 更新脚本 |
| `ai-price-analyzer-vX.Y.Z-source.zip` | 扩展源码、测试、文档以及独立仓库的 `plugins/` 源码 |
| `SHA256SUMS.txt` | 两个 ZIP 包的 SHA256 校验值 |
| `update.json` | 带签名的自动更新清单 |
| `update.ps1` | Windows 外部更新脚本 |

Release 正文取 `RELEASE_NOTES.md`，并自动生成变更列表。

## 本地发布入口

功能与修复按主题提交，集成并推送双仓 `main` 后，写好新版本的 `RELEASE_NOTES.md`，先预演：

```bash
node scripts/release.mjs minor
```

预检确认两仓 HEAD 分别与实时远端 `main` 相同、两仓本地和远端标签未占用、版本字段一致、发版说明首行对应新版本。代码与插件源码须已提交；扩展仅放行发版文案改动。

以下入口二选一；第一条执行完后要推送现有标签，不再运行第二条升版本：

```bash
node scripts/release.mjs minor --apply          # 只做本地准备
node scripts/release.mjs minor --apply --push   # 本地准备完成后直接推送
```

脚本按顺序同步版本、重算插件产物，按明确发布路径提交插件索引与扩展候选，然后把最终两个 commit 传给 `verify-clean.mjs`。验收在两个隔离签出上运行完整 `npm run verify`，不会混用活插件目录。通过后才给两个已验 commit 打同名标签；带 `--push` 时先原子推插件仓的 `main` 与标签，再推扩展仓的 `main` 与标签。

正式发布没有 `--skip-verify` 入口。验收失败保留本地候选提交，停止创建标签与推送。日常 `npm run verify:clean -- --dirty-ok` 只验提交，不能用它验收未提交内容；输出会列出排除的改动与两个被验 commit。

仅做本地准备时，复核本地候选和远端状态后，按脚本提示推送：

```bash
git -C ../plugins push --atomic origin main refs/tags/vX.Y.Z
git push --atomic origin main refs/tags/vX.Y.Z
```

普通 CI 读取插件仓 `main`，Release 读取同名标签。确认 Release 工作流成功后，实际下载五个附件，用 `scripts/verify-artifact.mjs` 复验包内版本、必需文件、摘要和签名；同时检查文档工作流与实际部署页面。

## 用户侧升级

扩展是手动加载的，没有商店自动更新：

1. 下载新的 `ai-relay-price-extension-vX.Y.Z.zip`。
2. 解压覆盖原目录。
3. `chrome://extensions` 里点该扩展的刷新。
4. 打开面板确认站点还在、数据能采。

站点配置和设置存在浏览器本地，覆盖文件不影响。

## 回滚

打一个更低版本的 tag 不行，版本必须单调前进。回滚的做法：

1. 修代码。
2. 直接发一个更高的版本号（补丁修正），在 `RELEASE_NOTES.md` 里写明回滚了什么。

## 相关

- [测试与验收](./testing)
- [开发总览](./index)
- [插件协议](../plugin-development)