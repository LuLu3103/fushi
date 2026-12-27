# 静态版部署到 GitHub Pages（待用户确认）

> **状态（截至 2026-12-27 本文档新增时）：静态版尚未 push，也尚未部署。** 本文是用户确认后的操作指南，不是已完成的部署记录。当前没有线上地址。
>
> - 仓库：<https://github.com/LuLu3103/fushi>（`main` 分支）
> - 目标地址（预期，尚未上线）：<https://lulu3103.github.io/fushi/>
> - 部署工作流：`.github/workflows/deploy.yml`（文件已存在于本地，随静态版一起推送后生效）
> - 相关说明：[README](../README.md)、[QA-RESULT.md](QA-RESULT.md)

## 1. 这套静态版是什么

- Next.js 15 App Router，`next.config.ts` 使用 `output: "export"`、`trailingSlash: true`，`basePath` 取自构建时的 `NEXT_PUBLIC_BASE_PATH`；`images.unoptimized` 为 `true`。
- `npm run build` 只生成 `out/` 静态文件（含 `404.html` 与 `.nojekyll`），没有 Node 服务端、API 路由或中间件。
- 运行时的数据与认证由浏览器直接访问 Supabase（Auth + PostgREST + Storage），由用户 JWT + RLS 保护；AI 由浏览器直接请求用户在设置页配置的 OpenAI 兼容服务商。
- `npm start` 只用于本机预览 `out/`（`scripts/serve-static.mjs`，默认 3000 端口，支持 `PORT` / `HOST`），不参与 GitHub Pages 部署。
- GitHub Actions 使用 **Node.js 22**、`npm ci` 与 `npm run build`，并把 `out/` 上传为 Pages artifact。

## 2. 上线前检查（确认后、push 前）

由维护者在本地仓库执行，确认要发布的内容与仓库状态（下面的命令只是检查，本次文档任务没有执行 push）：

```powershell
git status --short
git log --oneline origin/main..main
git diff --stat origin/main..main
```

应当：

- `git status --short` 为空；
- 本地 `main` 包含静态化提交（`output: "export"`、`scripts/serve-static.mjs`、0005/0006 迁移、浏览器 AI/备份实现、README、部署 workflow 等）；
- 没有 `.env.local`、`教材/`、真实 Key、导出产物 `out/` 等被误加入 Git；
- 不把本指南当作“已发布”的凭证——推送是用户确认后才执行的独立步骤。

Supabase 侧需满足：

- 用户已执行 `0001`–`0006` 全部迁移（用户当前项目已完成）；`0005` 支撑 PDF 签名链接，`0006` 支撑浏览器备份恢复历史文献，`0004` 提供 `flashcard_reviews` 的本人 DELETE policy。
- 教材、内置口语题库、内置面试题库已导入；教材章节 PDF 已上传到私有 bucket（默认 `textbook-pdf`，`public=false`）。
- 个人邮箱密码账号已在 Supabase Authentication 创建；公开注册已关闭。
- 建议在 Supabase → Authentication → URL Configuration 中配置生产地址：
  - Site URL：`https://lulu3103.github.io/fushi/`
  - Redirect URLs：`https://lulu3103.github.io/fushi/**`（本地开发保留 `http://localhost:3000/**`）

## 3. 推送本地 main（用户确认后执行）

```powershell
git push origin main
```

推送到 `main` 会触发 `.github/workflows/deploy.yml` 的 `push` 事件。也可以在 GitHub 的 Actions 页面手动 `Run workflow`（workflow 支持 `workflow_dispatch`）。**不要使用强制推送**，也不要推送到其它分支来期待自动部署（工作流只监听 `main`）。

> 如果用户希望先只验证构建、不发布，可先看下方的“手动触发”与 Actions 日志；在 Pages Source 未设置时 deploy job 可能失败，但 build job 仍能验证 `out/` 产物。

## 4. 配置 GitHub Pages Source

在 GitHub 仓库页面：

**Settings → Pages → Build and deployment → Source → GitHub Actions**

- 选择的是 “GitHub Actions”，不是 “Deploy from a branch”。
- 仓库是公开仓库，Pages 可启用；项目页地址为 `https://lulu3103.github.io/fushi/`（仓库名 `fushi` 即子路径 `/fushi`）。
- 工作流内的 `actions/configure-pages@v5` 会读取 Pages 配置；`deploy` job 使用 `github-pages` environment（通常由 Pages 启用时自动创建）。

## 5. 配置 Repository Variables（公开构建变量）

在 GitHub 仓库页面：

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

## 6. 运行工作流

1. 推送 `main` 后打开 **Actions → Deploy to GitHub Pages**，查看最新运行。
2. 两个 job 都应成功：
   - `build`：Checkout → Setup Node 22 → `npm ci` → 检查公开构建变量 → Configure Pages → `npm run build`（环境变量 `NEXT_PUBLIC_BASE_PATH=/fushi` 与两个 Repository Variables）→ 检查 `out/` → 上传 Pages artifact。
   - `deploy`：`actions/deploy-pages@v4` 发布，输出 `page_url`。
3. 若失败：先看失败步骤与日志；变量为空会停在 “Check public build variables”，Pages Source 未设为 GitHub Actions 可能在 deploy 阶段失败。修正后在该运行页面点 **Re-run failed jobs**（或重新推送/手动触发）。

## 7. 上线后验证清单

以下步骤在第一次成功部署后执行，不能仅凭本地验收就宣称已通过。

### 7.1 页面与资源

- [ ] 打开 `https://lulu3103.github.io/fushi/`：应能到达登录页（未登录时客户端跳转到 `/fushi/login/…`），不是 GitHub 404。
- [ ] 查看页面源代码：CSS/JS 资源路径以 `/fushi/_next/` 开头（不是根路径 `/_next/`），样式与交互正常。
- [ ] 直接访问 `https://lulu3103.github.io/fushi/login/`、`/fushi/dashboard/`、`/fushi/textbook/notes/` 等深层地址并刷新，服务器返回对应页面（trailing slash 产物）。
- [ ] 任意不存在的路径显示 404 页面。

### 7.2 登录与数据

- [ ] 未登录（隐身窗口）访问 `/fushi/dashboard/`：静态 HTML 可能是 200，但页面不显示“今日任务”等受保护内容，并在浏览器端跳到 `/fushi/login/`；登录后回到原站内路径。
- [ ] 使用 Supabase 创建的个人邮箱密码账号登录成功；退出后再次访问受保护页仍需登录。
- [ ] 侧栏 11 项均可点击，active 正确；刷新后登录态仍在。
- [ ] 抽查教材精读、搜索、正文高亮、章节笔记、闪卡复习、文献打卡、口语、表达积累、面试刷题/错题本、模拟面试 3 题三轮追问与复盘。
- [ ] 教材“PDF 参考”能打开约 1 小时有效的签名 PDF；bucket 仍为私有（`public=false`），直接去掉 `token` 访问对象失败。若失败，确认 `0005` 已应用且章节 PDF 已导入。
- [ ] 设置页“导出全部学习数据”可生成下载；备份 JSON 不含 AI Key/配置、密码或 service role 信息；不要随意对真实数据执行覆盖恢复。若历史文献恢复失败，确认 `0006` 已应用。

### 7.3 AI（真实服务商）

- [ ] 设置页保存你实际使用的 OpenAI 兼容服务商配置（Base URL、模型、Key），刷新后状态保持；Key 不回显。配置只存在当前浏览器。
- [ ] 提交口语回答，浏览器 Network 中应看到直接发往你的服务商域名的 `POST …/chat/completions`（不是 `lulu3103.github.io` 的 `/api/…`）。
- [ ] 若出现 CORS/网络错误：检查服务商是否允许来自 `https://lulu3103.github.io` 的跨域请求和 `Authorization`、`Content-Type` 头。**本版没有服务端代理**；不允许 CORS 的服务商无法在浏览器直连。真实外部 AI 尚未验证，只有本地 CORS mock 通过；OpenAI、智谱的 CORS 支持此前未确认。
- [ ] 未配置 AI 时显示明确提示，不伪造反馈、不写入失败记录。

### 7.4 安全与配置

- [ ] 浏览器 Network 中无本站 `/api/` 请求；不应存在服务端 AI/备份/PDF 接口。
- [ ] 构建产物与请求中没有 service role key、数据库密码或真实 AI Key；GitHub Variables 只有两个公开变量。
- [ ] Supabase Authentication 的公开注册保持关闭；必要时把生产地址加入 Authentication URL Configuration。
- [ ] 可用第二个测试账号（测后删除）验证 RLS：不能看到另一个账号的笔记、高亮、文献、口语、模拟等数据。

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
| PDF 参考报需要迁移 0005 | 在 Supabase SQL Editor 执行 `202612270005_textbook_pdf_storage_read.sql`（用户当前环境已执行 0001–0006）。 |
| 恢复备份时历史文献失败 | 确认 `202612270006_literature_restore_rpc.sql` 已执行，且使用的是登录用户（不是匿名/错误项目）。 |
| 需要确认是否真正上线 | 只有 push 成功、workflow 的 build 与 deploy 均成功、且上面的上线后清单已实际验证，才能说已上线；此前 README 的“尚未推送/部署”状态仍然有效。 |
