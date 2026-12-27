# 静态版部署到 GitHub Pages（已上线）

> **状态：已上线（2026-12-27）。** 静态版已推送到 GitHub `main`，并通过 GitHub Actions 成功部署到 GitHub Pages。本文记录首次上线结果，同时保留上线检查表与后续更新、回滚、排查指南。
>
> - 仓库：<https://github.com/LuLu3103/fushi>（`main` 分支，公开仓库）
> - 线上地址：<https://lulu3103.github.io/fushi/>（仓库 Homepage 已设为该地址）
> - 首次上线：2026-12-27；上线 commit `b4809c6`（`docs: 更新静态版说明与 GitHub Pages 部署指南`）
> - 首次部署工作流：[Deploy to GitHub Pages #52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910)，结论 **success**（`build`、`deploy` 两个 job 均成功）
> - 部署配置：Pages Source 为 **GitHub Actions**；Repository Variables `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` 已配置
> - 部署工作流：`.github/workflows/deploy.yml`
> - 本轮更新（已部署）：思维导图、文献排行榜、口语计时、模拟面试终止/删除、AI 模型检测与备份 12 表已写入 `main`（commit `83b1cf0`），并由同一 workflow 自动部署成功：[workflow run 52094051259](https://github.com/LuLu3103/fushi/actions/runs/52094051259)（`build`、`deploy` 均成功）。线上页面与新功能静态资源已核对，登录后的 A–G 流程按第 7 节复核。本轮自动化状态为 `npm test` 17 个文件 / 263 项通过、本地 E2E A–G 通过（详见 [QA-RESULT.md](QA-RESULT.md)）。
> - 相关说明：[README](../README.md)、[QA-RESULT.md](QA-RESULT.md)

## 1. 这套静态版是什么

- Next.js 15 App Router，`next.config.ts` 使用 `output: "export"`、`trailingSlash: true`，`basePath` 取自构建时的 `NEXT_PUBLIC_BASE_PATH`；`images.unoptimized` 为 `true`。
- `npm run build` 只生成 `out/` 静态文件（含 `404.html` 与 `.nojekyll`），没有 Node 服务端、API 路由或中间件。
- 运行时的数据与认证由浏览器直接访问 Supabase（Auth + PostgREST + Storage），由用户 JWT + RLS 保护；AI 由浏览器直接请求用户在设置页配置的 OpenAI 兼容服务商。
- `npm start` 只用于本机预览 `out/`（`scripts/serve-static.mjs`，默认 3000 端口，支持 `PORT` / `HOST`），不参与 GitHub Pages 部署。
- GitHub Actions 使用 **Node.js 22**、`npm ci` 与 `npm run build`，并把 `out/` 上传为 Pages artifact。

## 2. 上线前检查（首次上线已完成；后续更新可复用）

由维护者在本地仓库执行，确认要发布的内容与仓库状态：

```powershell
git status --short
git log --oneline origin/main..main
git diff --stat origin/main..main
```

应当：

- `git status --short` 为空；
- 本地 `main` 包含待发布的提交，并明确与 `origin/main` 的差异（首次上线后本地 `main` 与 `origin/main` 已同步）；
- 本地 `main` 包含静态化提交（`output: "export"`、`scripts/serve-static.mjs`、0005–0008 迁移、浏览器 AI/备份实现、README、部署 workflow 等），以及本轮新功能（章节思维导图 `content/mindmaps/`、文献排行榜、口语计时、模拟面试终止/删除、AI 模型检测、备份 12 表）；
- 没有 `.env.local`、`教材/`、真实 Key、导出产物 `out/` 等被误加入 Git。

Supabase 侧需满足：

- 用户已执行 `0001`–`0008` 全部迁移（用户当前项目已完成）；`0005` 支撑 PDF 签名链接，`0006` 支撑浏览器备份恢复历史文献，`0007` 支撑文献打卡同伴排行榜，`0008` 提供口语计时记录表；`0004` 提供 `flashcard_reviews` 的本人 DELETE policy。模拟面试的终止/删除沿用既有本人 RLS，没有 `0009` 迁移。
- 教材、内置口语题库、内置面试题库已导入；教材章节 PDF 已上传到私有 bucket（默认 `textbook-pdf`，`public=false`）。
- 浏览器备份/恢复覆盖 12 张用户表（含本轮新增的 `speaking_timed_sessions`；备份 version 仍为 1，旧 v1 备份缺少该表时按空表兼容）；AI 配置仍在浏览器 `localStorage`，不随备份。
- 个人邮箱密码账号已在 Supabase Authentication 创建；公开注册已关闭。
- 建议在 Supabase → Authentication → URL Configuration 中配置生产地址（首次部署的静态 HTTP 冒烟未覆盖此项，请自行确认是否已配置）：
  - Site URL：`https://lulu3103.github.io/fushi/`
  - Redirect URLs：`https://lulu3103.github.io/fushi/**`（本地开发保留 `http://localhost:3000/**`）

## 3. 推送 main 与触发部署（首次上线已完成；后续更新同样适用）

2026-12-27 首次上线时，本地 `main`（`b4809c6`）已推送到 `origin/main`，Actions run [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 自动运行并成功完成 build 与 deploy。

后续更新使用同样的推送方式：

```powershell
git push origin main
```

推送到 `main` 会触发 `.github/workflows/deploy.yml` 的 `push` 事件。也可以在 GitHub 的 Actions 页面手动 `Run workflow`（workflow 支持 `workflow_dispatch`）。**不要使用强制推送**，也不要推送到其它分支来期待自动部署（工作流只监听 `main`）。

## 4. GitHub Pages Source（已配置）

**已完成（2026-12-27）：** 仓库 **Settings → Pages → Build and deployment → Source** 已设为 **GitHub Actions**（不是 “Deploy from a branch”）；Pages 已启用，项目页地址为 `https://lulu3103.github.io/fushi/`（仓库名 `fushi` 即子路径 `/fushi`）。GitHub API 的 Pages 配置显示 `build_type: "workflow"`。

- 工作流内的 `actions/configure-pages@v5` 会读取 Pages 配置；`deploy` job 使用 `github-pages` environment（由 Pages 启用时自动创建）。
- 如需在新仓库 / 新 fork 复现，再按上述路径把 Source 设为 GitHub Actions。

## 5. Repository Variables（已配置；公开构建变量）

**已完成（2026-12-27）：** 已在 **Settings → Secrets and variables → Actions → Variables** 配置以下两个 Repository Variables（不是 Secrets）：`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`。其值仅来自 Supabase 的公开 Project URL 与 anon / publishable key，本文档不记录值。

配置位置（如需在新仓库复现）：

**Settings → Secrets and variables → Actions → Variables → New repository variable**

| Name | Value（从 Supabase 获取） | 说明 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL | 构建期注入，会进入静态 JS。 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 同页的 anon / publishable key | 公开 key；**不是 service role / secret key**。 |

注意：

- 是 **Variables**（Repository variables），不是 Secrets；工作流用 `${{ vars.NEXT_PUBLIC_SUPABASE_URL }}` 与 `${{ vars.NEXT_PUBLIC_SUPABASE_ANON_KEY }}` 读取。
- 工作流的 `Check public build variables` 步骤会在任一变量为空时失败，并提示去配置这两个变量后重跑。
- **不要**把 `SUPABASE_SERVICE_ROLE_KEY`、`SUPABASE_DB_URL`、`AI_API_KEY`、`DEEPSEEK_*` 等加入这里或工作流环境：静态站点运行时不需要它们；service role / 数据库连接串绝不能被注入 Pages 构建或前端产物。
- `NEXT_PUBLIC_BASE_PATH` 已由 workflow 固定写为 `/fushi`，不需要也不应该另配。
- 工作流还固定 Node 22、`npm ci`、`npm run build`、`actions/upload-pages-artifact@v3`（`path: out`）、`actions/deploy-pages@v4`；构建后会检查 `out/index.html`、`out/login/index.html`、`out/.nojekyll`。
- 若使用自定义教材 Storage bucket，当前 workflow 没有传 `NEXT_PUBLIC_SUPABASE_TEXTBOOK_BUCKET`，部署会按默认 `textbook-pdf` 使用。需要自定义时，须在 workflow 的 `Build static site` 环境变量中补上同名公开变量，并确保与导入脚本使用的 bucket 一致（这属于后续代码/工作流改动）。

## 6. 首次部署运行记录

2026-12-27 首次上线的工作流运行：

| 项目 | 值 |
| --- | --- |
| Run | [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910)（`push`，`main`） |
| Commit | `b4809c6`（`b4809c67b839d73d1c12eb2dcfc7dc1763712cf5`） |
| 结论 | **success**（`build`、`deploy` 两个 job 均成功） |
| Job `build` | success：Checkout → Setup Node 22 → `npm ci` → 检查公开构建变量 → Configure Pages → `npm run build`（环境变量 `NEXT_PUBLIC_BASE_PATH=/fushi` 与两个 Repository Variables）→ 检查 `out/` → 上传 Pages artifact |
| Job `deploy` | success：`actions/deploy-pages@v4` 发布到 GitHub Pages，输出 `page_url` |
| 时间（Asia/Shanghai） | 创建 13:40:13，build 完成 13:41:07，deploy 完成 13:41:38（2026-12-27） |

后续更新：

1. 推送 `main` 后打开 **Actions → Deploy to GitHub Pages**，查看最新运行。
2. 两个 job 都应成功：`build` 完成构建并上传 artifact；`deploy` 由 `actions/deploy-pages@v4` 发布，输出 `page_url`。
3. 若失败：先看失败步骤与日志；变量为空会停在 “Check public build variables”，Pages Source 未设为 GitHub Actions 可能在 deploy 阶段失败。修正后在该运行页面点 **Re-run failed jobs**（或重新推送/手动触发）。

## 7. 上线后验证清单

以下清单用于上线后验证与后续更新抽查。2026-12-27 首次上线已执行公开静态页面与资源的 HTTP 冒烟（见 7.0）；涉及登录、数据写入与真实 AI 服务商的条目本次未逐项复测，仍按需人工确认。

### 7.0 首次上线已完成的验证（2026-12-27）

- [x] `https://lulu3103.github.io/fushi/`（首页）返回 HTTP **200**，HTML `<title>` 为“复试备考系统”。
- [x] `https://lulu3103.github.io/fushi/login/`（登录页）返回 HTTP **200**，HTML `<title>` 为“登录 · 复试备考系统”。
- [x] 首页与登录页引用的 **12 个不重复 `_next` 静态资源**（10 个 JS + 2 个 CSS）全部返回 HTTP 200；资源 URL 均以 `/fushi/_next/` 开头，首页 HTML 中不存在根路径 `/_next/` 引用。
- [x] Actions run 52064048910 的 `build` 与 `deploy` job 均为成功，commit 为 `b4809c6`。

本次 HTTP 冒烟未覆盖：浏览器端未登录跳转、登录后的完整学习流程、Supabase 真实数据读写、AI 真实服务商调用等。

### 7.1 页面与资源

- [ ] 打开 `https://lulu3103.github.io/fushi/`：应能到达登录页（未登录时客户端跳转到 `/fushi/login/…`），不是 GitHub 404。
- [ ] 查看页面源代码：CSS/JS 资源路径以 `/fushi/_next/` 开头（不是根路径 `/_next/`），样式与交互正常。
- [ ] 直接访问 `https://lulu3103.github.io/fushi/login/`、`/fushi/dashboard/`、`/fushi/textbook/notes/` 等深层地址并刷新，服务器返回对应页面（trailing slash 产物）。
- [ ] 任意不存在的路径显示 404 页面。

### 7.2 登录与数据

- [ ] 未登录（隐身窗口）访问 `/fushi/dashboard/`：静态 HTML 可能是 200，但页面不显示“今日任务”等受保护内容，并在浏览器端跳到 `/fushi/login/`；登录后回到原站内路径。
- [ ] 使用 Supabase 创建的个人邮箱密码账号登录成功；退出后再次访问受保护页仍需登录。
- [ ] 侧栏 11 项均可点击，active 正确；刷新后登录态仍在。
- [ ] 抽查教材精读、搜索、正文高亮、章节笔记、闪卡复习、章节思维导图、文献打卡、口语、表达积累、面试刷题/错题本、模拟面试 3 题三轮追问与复盘。
- [ ] 章节思维导图：21 章均有导图（`content/mindmaps`，共 704 个要点）；阅读栏“知识卡 / 思维导图”可切换，单支与全部展开/折叠可用，切换章节后导图随章节更新，切回知识卡后卡片状态与滚动位置保持；≤640px 布局另起一行且无横向溢出。
- [ ] 文献打卡“打卡同伴 · 本月排行”：显示“今日已打卡 X/Y”、名次、今日是否打卡、本月天数与连续天数，自己标记“你”；修改昵称（1–20 字）后刷新仍保留且对其他账号生效；RPC 与界面不含邮箱、文献标题/ID、笔记或补卡备注。若失败，确认 `0007` 已应用。
- [ ] 口语计时：可选“跟当前题目 / 自由练习”；“结束并记录”写入 `speaking_timed_sessions` 并显示在历史记录中，“终止”不写库；历史记录可删除（需确认）；刷新或离开 `/speaking` 页面会重置运行中计时。若失败，确认 `0008` 已应用。
- [ ] 模拟面试：进行中可“终止模拟”（需确认，状态变为 `abandoned`，历史显示“已终止”，无继续作答/复盘入口）；历史行与复盘页可删除记录（需确认），`mock_sessions` 与 `mock_session_questions` 一并删除；无需 `0009` 迁移。
- [ ] 教材“PDF 参考”能打开约 1 小时有效的签名 PDF；bucket 仍为私有（`public=false`），直接去掉 `token` 访问对象失败。若失败，确认 `0005` 已应用且章节 PDF 已导入。
- [ ] 设置页“导出全部学习数据”可生成下载；备份 JSON 含 12 张用户表（含 `speaking_timed_sessions`），不含 AI Key/配置、密码或 service role 信息；不要随意对真实数据执行覆盖恢复。若历史文献恢复失败，确认 `0006` 已应用。

### 7.3 AI（真实服务商）

- [ ] 设置页保存你实际使用的 OpenAI 兼容服务商配置（Base URL、模型、Key），刷新后状态保持；Key 不回显。配置只存在当前浏览器。
- [ ] 设置页“检测可用模型”可请求 `GET {Base URL}/models`（Bearer）；成功时去重排序展示、点击填入模型输入框、不自动保存且不修改已保存配置；401/403、404、其他 HTTP、超时、网络/CORS 有分类提示；失败后仍可手动填写模型。真实外部服务的模型列表接口尚未验证。
- [ ] 提交口语回答，浏览器 Network 中应看到直接发往你的服务商域名的 `POST …/chat/completions`（不是 `lulu3103.github.io` 的 `/api/…`）。
- [ ] 若出现 CORS/网络错误：检查服务商是否允许来自 `https://lulu3103.github.io` 的跨域请求和 `Authorization`、`Content-Type` 头。**本版没有服务端代理**；不允许 CORS 的服务商无法在浏览器直连。真实外部 AI 尚未验证，只有本地 CORS mock 通过；OpenAI、智谱的 CORS 支持此前未确认。
- [ ] 未配置 AI 时显示明确提示，不伪造反馈、不写入失败记录。

### 7.4 安全与配置

- [ ] 浏览器 Network 中无本站 `/api/` 请求；不应存在服务端 AI/备份/PDF 接口。
- [ ] 构建产物与请求中没有 service role key、数据库密码或真实 AI Key；GitHub Variables 只有两个公开变量。
- [ ] Supabase Authentication 的公开注册保持关闭；必要时把生产地址加入 Authentication URL Configuration。
- [ ] 可用第二个测试账号（测后删除）验证 RLS：不能看到另一个账号的笔记、高亮、文献、口语、模拟等数据。
- [ ] 文献排行榜只显示昵称与打卡统计，不出现邮箱、文献标题/ID、笔记或补卡备注；两个账号均可看到对方昵称与统计。

## 8. 后续更新与回滚

- **更新**：把新提交推到 `main` 会自动重新 build + deploy；也可在 Actions 页面手动运行。不要在 GitHub 上直接编辑生成物 `out/`（它不入库）。
- **回滚**：用 `git revert <commit>` 生成反向提交并 push，触发工作流重新发布；或在仓库历史中恢复上一版并推送。不要用未经确认的强制推送改写 `main` 历史。
- **变量变更**：修改 Repository Variables 后需要重新运行工作流才会进入新的构建产物（`NEXT_PUBLIC_*` 在构建时内联）。本机 `.env.local` 的改动不会影响 GitHub Pages。
- **清理**：不要在仓库或 Actions 日志里打印 Key；`.env.local`、`教材/` 和 `out/` 均被 `.gitignore` 排除，不要用 `git add -f` 加入。

## 9. 常见问题

| 现象 | 处理 |
| --- | --- |
| Actions 在 “Check public build variables” 失败 | 在 Settings → Secrets and variables → Actions → Variables 配置 `NEXT_PUBLIC_SUPABASE_URL` 与 `NEXT_PUBLIC_SUPABASE_ANON_KEY`，然后重跑。 |
| 页面能打开但样式/JS 404 | 确认 workflow 的 `NEXT_PUBLIC_BASE_PATH=/fushi` 生效，且资源 URL 带 `/fushi/_next/`；本地预览不要设置该变量。 |
| 登录后跳到 `/login/`（缺 `/fushi`）或 404 | 检查是否用了旧构建产物；重新运行 workflow；确认通过 `https://lulu3103.github.io/fushi/login/` 访问而不是根域名。 |
| 登录提示 Supabase 未配置 | 两个 Repository Variables 未在构建时提供，或修改后未重新运行 workflow。 |
| AI 保存成功但请求失败 | 打开浏览器 Network 看请求是否直连服务商、是否有 CORS 错误；检查 Base URL 是否应带 `/v1` 等路径、模型名与 Key 是否有效（真实服务商未在本仓库验证）。 |
| 设置页“检测可用模型”失败 | 检查 Base URL 与 Key、服务商是否提供 `/models` 以及是否允许浏览器 CORS；401/403、404、超时与网络错误会分别提示，仍可手动填写模型。真实外部服务尚未验证。 |
| PDF 参考报需要迁移 0005 | 在 Supabase SQL Editor 执行 `202612270005_textbook_pdf_storage_read.sql`（用户当前环境已执行 0001–0008）。 |
| 恢复备份时历史文献失败 | 确认 `202612270006_literature_restore_rpc.sql` 已执行，且使用的是登录用户（不是匿名/错误项目）。 |
| 文献排行榜报需要迁移 0007 | 在 Supabase SQL Editor 执行 `202612270007_literature_leaderboard.sql`（用户当前环境已执行 0001–0008）。 |
| 口语计时读取/保存/删除报需要迁移 0008 | 在 Supabase SQL Editor 执行 `202612270008_speaking_timed_sessions.sql`（用户当前环境已执行 0001–0008）。 |
| 如何确认线上版本 / 是否已上线 | 已上线（2026-12-27）：查看 [run 52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 的 commit 与 `main` 是否一致，以及 build/deploy 是否成功；再访问 <https://lulu3103.github.io/fushi/> 核对标题与关键资源 200。后续发布同理，以最近一次成功的 Deploy to GitHub Pages run 为准。 |
