# 持续集成

持续集成工作流位于 `.github/workflows/ci.yml`。它在 GitHub 托管的 Linux 运行器上使用 Node.js 24，仅申请 `contents: read` 权限，不使用仓库密钥、真实数据库或 `pull_request_target`，并在 20 分钟后超时。

## 触发与检查名

| 事件 | 条件 | 检查名 | 受测提交 |
| --- | --- | --- | --- |
| `pull_request` | 新建、更新或重开，且 base 为 `main`，无路径过滤 | `ci` | 事件中的 `pull_request.head.sha` |
| `push` | 推送到 `main` | `ci-main` | 事件中的 `after`，且必须等于 `GITHUB_SHA` |
| `workflow_dispatch` | 手动选择 `refs/heads/` 下的分支，并填写完整 40 位 `expected_sha` | `ci-manual` | 所选分支的 `GITHUB_SHA`，且必须等于输入的 `expected_sha` |

PR 运行按工作流与 PR 号分组并取消过期运行；main 和手动运行各自独立分组。`pull_request` 事件的默认 `GITHUB_SHA` 可能是临时合并提交，因此工作流显式检出 `pull_request.head.sha`，安装依赖前输出仓库、事件、PR 号及 base 或 ref、`GITHUB_SHA`、期望 SHA、实际 `git rev-parse HEAD`、`run_id` 和 `run_attempt`；必要字段缺失，或实际提交与期望 SHA 不一致时立即失败。日志不打印完整事件上下文。

## 执行步骤

依次执行以下命令，任一步非零即失败：

1. `npm ci`（依据 `package-lock.json` 干净安装；Actions 缓存仅按该锁文件缓存 npm 包）
2. `./node_modules/.bin/prettier --check app lib tests db scripts`（排除 `.next`、`node_modules` 等生成物）
3. `./node_modules/.bin/tsc --noEmit`
4. `npm test`（隔离内存数据库与合成数据；要求摘要存在、用例数非零，且失败、跳过或取消均为非零退出）
5. `npm run build`

## 放行判据

队长从当前 PR 与送验记录取得送验 SHA `H`，按仓库、PR 号、base `main`、事件、工作流路径锁定当前更新对应的最新运行及最新尝试，并将该次 jobs 的 `check_run_url` 对应到 PR Checks 中 GitHub Actions 的 `ci`。必须同时满足：

```text
送验 SHA = 当前 PR head = 事件 head = 实际 HEAD = run.head_sha = ci.head_sha
```

运行、job 与检查均须 `completed/success`，五个步骤逐项成功且测试非空。合并前重新读取 PR 和最新尝试，合并操作绑定预期 `H`。旧运行成功而新运行待定、重跑旧版本、同名但来源不同、仅临时合并提交成功、缺失、跳过、中立、取消、超时或关联不明确时均停止放行。手动运行、main 运行和本地成功都不能替代 PR 检查。`H` 变化后需重新审查、验收与终审。

## 分支保护与管理设置

- 当前仓库 `main` 未启用分支保护。在真实 `ci` 检查首次出现后，管理员需在仓库 Settings → Rules → Rulesets 对 `main` 要求经 PR 合并，并要求 GitHub Actions 来源的 `ci` 检查，不设置绕行。
- 工作流依赖 Actions 启用。若管理员读取 `actions/permissions` 无权限或 Actions 未启用，由管理员在 Settings → Actions → General 核实允许所需 Actions；权限不足时暂停该环节并保留证据。
- 仓库内不能代替管理员修改上述设置，也不直接改动其他 PR 的提交或状态。

## 故障与回退

故障时先停止放行并保留运行链接与日志，按同一审查验收流程修复或回退工作流及配套说明。撤销首版工作流会导致 PR 缺少必需检查，仍应继续阻断，不能借撤销保护放行。工作流不涉及业务数据或数据库迁移。

## 本地验证说明

在干净隔离目录按锁文件安装依赖后，依次执行上述五个命令并分别记录退出码。反向对照应仅在本地临时副本中分别制造锁文件不一致、格式错误、类型错误、失败断言和构建错误，确认对应步骤非零后还原，不提交或推送故障样例。
