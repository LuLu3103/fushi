# 复试备考系统 · 临床肿瘤学复试备考

> 把《临床肿瘤学》教材精读、英文文献打卡、复试英语口语与模拟面试，收进一个每天能闭环的个人备考工作台。

**当前状态（截至 2026-12-27 本文档更新时）**

- 项目已改为**纯静态导出**（GitHub Pages 版）：`next.config.ts` 使用 `output: "export"`，`npm run build` 生成 `out/`，`npm start` 运行零依赖的本地静态预览脚本 `scripts/serve-static.mjs`。仓库里已经没有 API 路由、中间件或服务端会话认证；数据访问由浏览器中的 Supabase 用户 JWT + RLS 完成。
- **已推送到 GitHub `main`，并通过 GitHub Actions 成功部署到 GitHub Pages**：线上地址为 <https://lulu3103.github.io/fushi/>（2026-12-27 首次上线，commit `b4809c6`，workflow run [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 的 `build` 与 `deploy` 均成功）。仓库 Pages 已启用（Source: GitHub Actions），Repository Variables `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` 已配置，仓库 Homepage 已设为线上地址。首页与登录页 HTTP 200、HTML 标题正常；首页与登录页引用的 12 个不重复 `_next` 静态资源（10 个 JS + 2 个 CSS）均 200，路径以 `/fushi/_next/` 开头。部署步骤、验证记录与后续更新说明见 [docs/STATIC-DEPLOY.md](docs/STATIC-DEPLOY.md)。
- 用户已在 Supabase 项目执行 `0001`–`0008` 全部迁移。最新一轮迭代验收（2026-12-27，章节思维导图 / 文献打卡同伴排行 / 口语计时 / 模拟面试终止与删除 / AI 模型检测 / 备份 12 表）见 [docs/QA-RESULT.md](docs/QA-RESULT.md)：E2E A–G 全部通过（真实 Supabase + 系统 Chrome headless）；`npm test` **17 个测试文件 / 263 项**通过；类型检查与静态构建通过（最新 `out/` 146 个文件，Next.js 报告生成 21/21 个静态页面）。此前同日的静态版基线为 76/76 基础流程与 166/166 本地 CORS mock AI / 模拟面试检查（当时为 14 个测试文件 / 202 项）。
- **真实外部 AI 服务商尚未验证**：只验证了本地 OpenAI 兼容 CORS mock；本轮“检测可用模型”也只用本地 mock 的 `/v1/models` 验证了成功、去重排序与 404 分支。真实 Key、真实模型质量、模型列表接口以及各服务商的浏览器 CORS 行为仍需用户用自己的账号确认。GitHub Pages 已上线；本轮新功能已随 commit `83b1cf0` 部署（run `52094051259` 成功），线上已核对 `/textbook/`、`/literature/`、`/speaking/`、`/settings/`、`/interview/mock/session/` 返回 200，且新功能 JS 资源（思维导图、打卡同伴、结束并记录、检测可用模型、终止模拟）已出现在线上；线上登录后的完整业务流程尚未逐项人工复测，本地静态验收 A–G 全部通过。
- **本轮与 GitHub Pages**：本轮功能已写入 `main`（commit `83b1cf0`，`feat: 新增思维导图、打卡排行、口语计时、模拟控制与模型检测`），`.github/workflows/deploy.yml` 已自动构建并部署成功，workflow run [52094051259](https://github.com/LuLu3103/fushi/actions/runs/52094051259) 的 `build` 与 `deploy` 均成功；线上 <https://lulu3103.github.io/fushi/> 的页面与新功能 JS 资源已核对。本轮没有新增或修改 workflow。
- 2026-12-26 的服务端版验收记录只属于历史架构，不代表当前静态版；当前单元测试为 17 个文件 / 263 项（同日早些时候的静态版基线为 14 个文件 / 202 项，属旧版记录）。人工验收请以本文档当前章节和 [docs/QA-RESULT.md](docs/QA-RESULT.md) 为准；[docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 主体是历史清单，已在顶部与若干过时条目加注。

## 功能总览

四个模块独立可用，首页只做汇总与入口，不强制统一打卡。

**登录与首页**

- 邮箱密码登录（Supabase Auth，浏览器端）；登录页没有公开注册入口，个人账号在 Supabase 控制台创建。
- 登录页提供“下载安卓 App”按钮，直接下载独立的更新仓库 <https://lulu3103.github.io/fushi-android/> 中的稳定入口 `latest.apk`。安装包每次发版由 `安卓app/publish-update.ps1` 覆盖为最新版本，网页登录页本身不需要随版本修改；版本说明见该更新页，App 内每次打开会自动检查更新。
- 静态页面的 HTML 与 JS 是预渲染的公开资源，不含任何用户数据。受保护页面的外壳由浏览器端 `AuthGate` 做 UI 守卫：用 Supabase `getUser()` 校验会话，未登录时在客户端跳转到 `/login?next=…`（`basePath` 下由路由自动带前缀），登录后回到原站内路径或 `/dashboard`。**这不是安全边界**，真正的数据访问限制由 Supabase RLS 保证。
- 首页：今日任务（教材闪卡待复习数、文献今日是否已打卡、口语今天是否练过、面试今天是否完成过模拟）、今日完成度、连续打卡天数、本周四模块学习热力图、四个模块入口。
- 品牌：站名“复试备考系统”，使用蓝白书本图标（`src/app/icon.svg`、`src/app/favicon.ico`）。
- 侧边导航（11 项）：总览（今日首页）；教材学习（教材精读、章节笔记、闪卡复习）；每日积累（文献打卡、口语练习、表达积累）；面试准备（刷题训练、错题本、模拟面试）；系统（设置）。

**系统设置 `/settings`**

- **AI 服务配置**：预设 DeepSeek、OpenAI、通义千问 / 阿里云百炼、智谱 BigModel、Kimi / 月之暗面、硅基流动与“自定义”。预设只填入 Base URL 与常用模型，实际可用模型以服务商为准；也可以手动填写 Base URL 与模型。
- **检测可用模型**：AI 区提供“检测可用模型”按钮，浏览器以 `GET {Base URL}/models`（Bearer，默认 15 秒超时）读取 OpenAI 兼容的模型列表，去重、排序、最多展示 300 个；点击模型名即填入模型输入框。优先使用当前输入框中的 Key（留空则使用已保存的 Key）；检测不会自动保存配置，仍可手动填写模型。错误按 API Key 无效或无权限（401/403）、服务商未提供 `/models`（404）、其他 HTTP（含 429 限流）、超时、网络/CORS 分类提示。真实外部服务的模型列表尚未验证。
- API Key 是密码输入框，可显示/隐藏；已保存过 Key 时留空表示只更新 Base URL 与模型，填写新 Key 才会覆盖。页面不回显已有 Key。
- **配置只保存在当前浏览器的 `localStorage`，键名 `fushi_ai_config_v1`**，内容包含 `apiKey`、`baseUrl`、`model`、`provider`。不请求本站服务端、不写入数据库或 Git；清除浏览器数据、使用无痕模式或换浏览器后需要重新填写。详见[“AI 配置、Key 与 CORS”](#ai-配置key-与-cors)。
- 校验：Base URL 须为 http/https 地址（允许 localhost，最多 2048 个字符，不支持 query、锚点或内嵌账号密码），模型 1–120 个字符且不能含换行，API Key 8–300 个字符且不能含空格或换行；应用会在 Base URL 后追加 `/chat/completions`。
- 页面提供“打开口语练习测试”的快捷入口。
- 设置页下方还有**数据备份与恢复**，见[“数据备份与恢复”](#数据备份与恢复)。

**教材学习**

- 四级结构：部/篇 → 章 → 节 → 知识点卡片；可折叠章节树、当前节高亮。章节边界来自 PDF 书签；第一章使用“全章内容”虚拟节承托，不猜节名。
- 知识卡按分组展示，保留组标题、组导语和卡片的原书页码；正文为 Markdown，支持 GFM 表格与 KaTeX 公式。分组标题不单独成卡；没有数字编号的中文一级标题会自适应成卡；MinerU 输出中因换行/分栏产生的异常分段会合并为连续正文（见“内容整理说明”）。
- 文字高亮：在知识卡正文中拖选同一段/块内 2–300 个字符，点击浮出的“高亮选中文字”保存；刷新或重新登录后仍保留。高亮仅属于当前用户，卡片下方“我的高亮”列出本卡高亮并可逐条移除；匹配时忽略空白差异，同一引用多次出现会同步标出，重叠高亮合并，代码块与公式不参与。
- **章节思维导图**：教材精读页阅读栏新增“知识卡 / 思维导图”切换（≤640px 时另起一行）；21 章各一份导图（`content/mindmaps/ch-01.json`…`ch-21.json`，共 704 个要点，每章含 `overview` 与 4–6 个主分支、每支 3–6 条要点），由纯 React/CSS 的层级概念图展示：中心章名与 `overview`、彩色分支、单支展开/折叠（`aria-expanded`）、全部展开/折叠，并按 `selectedChapter` 随章节切换。切回知识卡时保留卡片状态与滚动位置。导图为教材派生内容总结（AI 助手辅助整理），建议对照教材/原书并请导师复核；不新增数据库表。
- 章节笔记：每章一条 Markdown 笔记。教材精读页的“章节笔记”弹窗可编辑、预览、保存、导出 `.md`，或导入 `.md`/`.markdown` 并确认覆盖；独立页 `/textbook/notes`（侧栏“章节笔记”）按部/篇列出 21 章，支持“全部 / 已写笔记 / 未写笔记”筛选、按章节标题或部/篇名搜索，以及 Modal 编辑、预览、清空、导出/导入（导入先预览再确认覆盖，≤ 400 KB）和“去精读”跳转。
- 全文搜索 `/search`：只检索教材知识点的标题、正文，以及自己的章节笔记；结果标明来源、标题和匹配片段，可回到教材定位。不搜索题库、口语记录或网络。
- 闪卡 `/textbook/review`：正面知识点标题、背面正文；新卡当天入队；标记“会”3 天后复习，“模糊”1 天后复习，“不会”留在当天队尾再出现；显示今日剩余与今日已复习次数。
- 章 PDF 参考：每章可打开“PDF 参考”。点击后由**当前已登录的浏览器**调用 Supabase Storage 的 `createSignedUrl`，生成约 1 小时有效的签名链接并打开私有 bucket 中按章拆分的 PDF。该功能依赖迁移 `0005` 的 storage 读取 policy；bucket 仍为私有。没有服务端 PDF 接口。

**文献打卡 `/literature`**

- 文献记录字段：日期、文献题目、文献 ID 号（如 DOI、PMID 或自己的编号）；按日期倒序，支持新增、编辑、删除；不保存原文和译文。
- 当天有记录即视为当天打卡。月历显示已打卡、补卡、未打卡，以及今天待记录、未来日期等状态；可切换月份并回到本月。
- 漏卡可在“最近 7 天内（含今天往前第 7 天）”补卡，且必须在当天之前；每月最多补卡 2 次（按漏卡日期所在自然月统计），必须填写一句备注；补卡计入连续打卡天数。页面显示本月补卡已用次数；数据库触发器同时校验这些规则。
- 统计：连续打卡天数、本月已打卡数、本月补卡已用数。今天还没打卡但昨天有记录时，连续天数仍延续；断档后从最近连续段重新计算。
- **打卡同伴 · 本月排行**：`/literature` 页面新增“打卡同伴 · 本月排行”面板：名次、昵称（自己显示“你”）、今日是否打卡（图标+文字）、本月打卡天数、连续天数，以及“今日已打卡 X/Y”与刷新按钮。可修改本人打卡昵称（1–20 字，保存在 Supabase auth 用户 metadata 的 `display_name`；未设置时显示“学习者xxxx”）。所有账号都会出现在榜单；面板只共享昵称与打卡统计，并提示不要填写敏感信息，不展示邮箱、文献标题/ID、笔记或补卡备注。榜单来自迁移 `0007` 的 `public.get_literature_leaderboard()`：SECURITY DEFINER 只读聚合，数据源为 `auth.users` 与 `literature_records`；`today` 按 `app_today`，本月每天只计 1 天（普通与补卡都计），连续天数沿用 `study.ts` 规则；只返回 `user_id`、`display_name`、`today_checked`、`month_checkins`、`is_self`、`current_streak`，仅授予 `authenticated`（收回 `anon` 与 `public`）。

**英语口语与表达积累**

- 口语题库 4 类 × 6 题 = 24 题：自我介绍、科研经历、为什么学肿瘤、读研规划；每题有英文题目、中文题意、提示词与固定参考范文。
- 文字回答（至少 20 个字符）提交后，由**浏览器直接请求你在设置页配置的 OpenAI 兼容服务商**：给出内容完整性与连贯性两方面的评价（各含 1–5 分维度分和评语）、1 个亮点、2 条改进建议（不设总分与排名）。同屏展示该题的固定参考范文。
- 若还没有在设置页保存 AI 配置，页面会提示先到“设置”页填写；已输入的回答保留，不新增练习记录。调用失败时同样不写入练习记录。
- 可从参考范文中逐句收藏，或从反馈的亮点、建议中收藏好句和表达；固定标签为开场白、连接词、专业表达、观点表达、总结收尾、好句，也可添加自由标签与备注。
- 表达积累 `/expressions`：可按标签筛选、搜索表达内容、备注或标签，支持手动添加与删除，也可同时使用筛选和搜索。
- 练习记录：保存题目、我的回答、反馈、时间与当时的参考范文快照，可回看历史。
- **计时练习**：`/speaking` 新增计时器与历史记录。开始时可选择“跟当前题目”（记录题目 ID 与题目文本快照）或“自由练习”，计时基于浏览器 `Date.now()`；点“结束并记录”后把秒数（1–86400）保存到迁移 `0008` 新增的 `speaking_timed_sessions` 表，点“终止”则丢弃本次、不写库。历史记录显示时长（mm:ss）、上海时间与题目摘要，可删除单条（需确认）。运行中的计时只存在页面状态中，刷新或离开页面会重置；已保存的记录不受影响。该表对本人开放 SELECT/INSERT/DELETE（无 UPDATE），RLS 限定 `user_id = auth.uid()`。

**面试题库与模拟**

- 面试题库 5 类 × 8 题 = 40 题：专业题、科研题、英语题、综合素质题、病例分析题；可分类浏览、搜索题目/关键词/标签，先自己回答再展开参考答案与关键词。
- 刷题时每题可标记“会 / 模糊 / 不会”；可加入或移出错题本，错题本有独立入口 `/interview/mistakes`。
- 面试题支持 JSON 批量导入：粘贴或选择 `.json` 文件，先解析预览（可导入、重复跳过、错误原因），确认后入库；一次最多 200 题；导入的题仅本人可见，不会改动内置题库。
- 模拟设置：题数 3–10 题、默认 5 题；追问模式为温和追问或压力追问；从可用题库随机抽题，同一场不重复。
- **计时使用当前浏览器的本地时间**（`Date.now()`，不再是服务器时间戳）：主答思考建议 60 秒、作答 180 秒；每轮追问思考 30 秒、作答 90 秒。超时只提醒、不强制结束；记录总用时、思考用时与作答用时，刷新或暂离后按已保存的阶段时间继续。
- 每题最多 3 轮追问，每轮均保存追问、我的回答与 AI 反馈；第 3 轮后收束，给出综合反馈和改进点。全部题目完成后进入复盘页 `/interview/mock/session/review/?id=…`；考场地址是 `/interview/mock/session/?id=…`。
- 复盘页展示题目、主答、每轮追问与反馈、收束反馈、改进点、参考答案与关键词、本题及本场用时。`/interview/mock` 保留历史和进行中的模拟：已完成的可查看复盘，未完成的可以继续作答。
- **终止与删除记录**：进行中的模拟可在考场页点“终止模拟”（需确认），场次写入 `status = 'abandoned'`、`completed_at` 与当前 `total_seconds`，不会标记为 `completed`；历史记录显示“已终止”，不提供继续作答或查看复盘。历史行（进行中、已完成、已终止）均可“删除记录”，复盘页也可“删除本场记录”（均需确认），删除 `mock_sessions` 行并由外键级联删除 `mock_session_questions`。本人权限沿用既有 RLS，无需新增 `0009` 迁移。

## 技术栈与静态架构

- **前端**：Next.js 15 App Router（`output: "export"` 纯静态导出）+ React 19 + TypeScript 5 + Tailwind CSS v4。章节思维导图为自研纯 React/CSS 层级概念图，不引入图表库或外部图片。
- **数据与认证**：Supabase（PostgreSQL、Auth、Storage）。浏览器通过 `@supabase/ssr` / `@supabase/supabase-js` 使用登录用户的 JWT 访问数据，全部业务表由 RLS 隔离。
- **AI**：浏览器直接调用用户所填服务商的 OpenAI 兼容 `/chat/completions` 接口；没有本站服务端转发。
- **部署**：GitHub Pages（GitHub Actions，Node.js 22）。
- **Markdown**：`react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`katex`。
- **工具与测试**：Node.js 脚本（ESM）、`pg`、`pdf-lib`、Vitest。
- **运行时**：推荐 Node.js 22 LTS（与部署 workflow 一致；本机较新的 LTS 也可用于开发）。

`next.config.ts` 的要点：

- `output: "export"`、`trailingSlash: true`、`images: { unoptimized: true }`；
- `basePath` 取自构建时的 `NEXT_PUBLIC_BASE_PATH`（GitHub Actions 设为 `/fushi`），本地留空；
- `npm run build` 生成 `out/`（含 `404.html` 与 `.nojekyll`），不存在 `out/api`；
- `npm start` 不是 `next start`，而是 `node scripts/serve-static.mjs`：只读取项目内 `out/`，默认端口 3000，支持 `PORT` 与 `HOST`，不读取 `.env.local`；
- 仓库里没有 `src/app/api`、Next 中间件或服务端会话认证；旧的 API 路由（服务端 AI、AI 配置、备份、PDF 签名）均已删除。

> 历史遗留说明：`src/lib/supabase/server.ts`、`src/lib/ai-key.ts`、`src/lib/ai-key-crypto.ts`、`src/lib/backup-server.ts` 等旧服务端 helper 仍留在仓库中，部分旧单元测试也仍引用它们；它们**不被静态页面引用、不参与静态构建**，不需要为它们配置服务端密钥或 AI 环境变量。运行时不需要 `SUPABASE_SERVICE_ROLE_KEY`；该 key 只用于本地初始化/导入脚本（见下文）。

## 目录结构

```text
src/app/                  页面（纯静态导出，无 api/ 目录）
  login/                  登录页与登录表单
  (app)/                  登录后页面：dashboard、textbook（含 textbook/notes 章节笔记页、
                          textbook/review 闪卡）、search、literature、speaking、expressions、
                          interview（含 mistakes、mock、mock/session、mock/session/review）、settings
src/components/           通用 UI、AuthGate（浏览器登录守卫）、AppShell、BrandMark、
                          Markdown 渲染、Modal、口语反馈、表达收藏弹窗、
                          章节思维导图（ChapterMindMap）、文献排行（LiteratureLeaderboard）、
                          口语计时（SpeakingTimer）
src/lib/                  常量、日期/打卡纯函数（study.ts）、AI 提示与解析（ai.ts）、
                          AI 服务商预设/校验（ai-config.ts）、
                          浏览器 AI 配置、口语请求与可用模型检测（client-ai.ts）、
                          浏览器模拟面试读写（mock-client.ts、mock-flow.ts，含终止与删除记录）、
                          教材高亮纯函数与 rehype 插件、章节笔记校验、
                          章节思维导图静态读取（mindmaps.ts）、
                          备份格式/校验（backup.ts）与浏览器备份实现（backup-client.ts）、
                          浏览器 Supabase 客户端（supabase/client.ts、supabase/env.ts）
                          （supabase/server.ts、ai-key*.ts、backup-server.ts 为历史遗留，不参与静态构建）
content/                  speaking-questions.json、interview-questions.json、textbook-outline.json、
                          mindmaps/ch-01.json…ch-21.json（21 章章节思维导图）
supabase/migrations/      0001 初始化、0002 闪卡函数修复、0003 教材高亮、0004 备份恢复支持、
                          0005 PDF storage 读取 policy、0006 文献恢复 RPC、
                          0007 文献排行榜 RPC、0008 口语计时表（按文件名顺序执行）
scripts/                  serve-static.mjs（静态预览）、apply-schema、seed-questions、build-textbook、
                          import-textbook；scripts/lib/textbook-format.mjs 负责正文分段合并
tests/                    Vitest 单元测试（17 个文件）
docs/                     QA-RESULT.md（最新验收）、ACCEPTANCE.md（人工清单，见顶部历史说明）、
                          CONTENT-REVIEW.md、textbook-audit.md、STATIC-DEPLOY.md（GitHub Pages 指南）
.github/workflows/        deploy.yml（GitHub Pages 构建与部署）
教材/                     本地原始 PDF、MinerU JSON、Markdown、派生正文与拆分 PDF（被 .gitignore 排除）
```

## 本地启动

推荐 Node.js 22 LTS。以下命令在项目根目录执行。

1. 安装依赖：

   ```powershell
   npm ci
   ```

2. 复制 `.env.example` 为 `.env.local`，只在本机填写真实值。`.env.local` 已被 `.gitignore` 排除，不要提交、截图或发给别人。静态构建只需要公开的 `NEXT_PUBLIC_*` 变量：

   | 变量 | 是否必需 | 用途与注意 |
   | --- | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | 必需 | Supabase → Project Settings → API 的 Project URL。会写入静态产物，地址本身可公开。 |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 必需 | 同页的 anon / publishable key（**不是 service role key**）。会写入静态产物，权限由 RLS 控制。 |
   | `NEXT_PUBLIC_BASE_PATH` | 可选，默认空 | 站点部署在子路径时使用（如 GitHub Pages 的 `/fushi`）。**本地预览请留空，不要设为 `/fushi`**；`npm start` 不会做子路径重写，GitHub Actions 会设置 `/fushi`。 |
   | `NEXT_PUBLIC_SUPABASE_TEXTBOOK_BUCKET` | 可选，默认 `textbook-pdf` | 教材 PDF 的私有 bucket 名，需与导入时一致。当前 deploy.yml 只传两个 Supabase 变量，未传此项，即部署使用默认 `textbook-pdf`；若改 bucket，需同时在 workflow 的构建 env 中补上同名变量。 |
   | `SUPABASE_SERVICE_ROLE_KEY` | 静态运行时不需要 | **仅本地维护脚本**（`db:seed`、`db:import-textbook`）使用。不要加 `NEXT_PUBLIC_` 前缀，不要填到 GitHub Actions Variables，不要提交。 |
   | `SUPABASE_DB_URL` | 静态运行时不需要 | **仅本机 `npm run db:apply` 迁移**使用。不是应用运行时变量，不要部署到静态构建。 |
   | `SUPABASE_TEXTBOOK_BUCKET` | 静态运行时不需要 | 可选，仅本地 `import-textbook` 上传 PDF 时使用的 bucket 名，默认 `textbook-pdf`；若自定义，要与 `NEXT_PUBLIC_SUPABASE_TEXTBOOK_BUCKET` 一致。 |

   **AI 配置不需要环境变量。** 登录后到“设置”页填写即可（存当前浏览器）。旧的 `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`、`DEEPSEEK_*` 及 `AI_MOCK_RESPONSES` 只属于历史服务端实现或单元测试，不参与静态站点运行时；不要在 `.env.local` 或 GitHub Variables 里配置它们并期待生效。`.env.example` 只使用占位值，任何真实 Key 都不要写进文档或示例。

3. 初始化 Supabase（**仅全新环境需要**）。已有项目已执行 `0001`–`0008` 的，可以跳过本步，不要重复导入：
   - 在 Supabase SQL Editor **按文件名顺序**执行 `supabase/migrations/` 下全部 8 个迁移（`0001` → `0008`），或在本机填好 `SUPABASE_DB_URL` 后执行 `npm run db:apply`。不要只执行 `0001`。
   - 导入内置口语题与面试题：`npm run db:seed`（需要本机的 `SUPABASE_SERVICE_ROLE_KEY`；当前为 24 道口语题、40 道面试题）。
   - 导入教材：`npm run db:import-textbook`（会先执行 `content:build`，再写入部/篇、章、节、知识卡，按章拆分 PDF 并上传私有 bucket）。需要原始 `教材/` 目录，该目录被 `.gitignore` 排除、不在仓库中；请在放有原书 PDF 与 MinerU JSON 的机器上执行。
   - 以上三步也可用 `npm run db:setup` 串联。`db:apply` 面向首次初始化，不承诺可重复执行；如果已在 SQL Editor 执行过或中途报错，请先核对数据库状态，不要盲目重跑。迁移细节见[“数据库迁移（0001–0008）”](#数据库迁移00010008)。

4. 在 Supabase 控制台创建个人账号：Authentication → Users → 添加/创建用户（邮箱 + 密码）；如项目开启了邮箱确认，请先确认该用户。然后在 Authentication 设置中关闭公开注册（`Allow new users to sign up`，不同版本控制台位置略有差异）。应用本身没有注册界面。

5. 构建静态站点并本地预览：

   ```powershell
   npm run build
   npm start
   ```

   打开 <http://localhost:3000>，使用上一步的邮箱密码登录。`npm start` 只提供 `out/` 里的静态文件；修改代码或 `NEXT_PUBLIC_*` 变量后需要重新 `npm run build`。端口被占用时可指定 `PORT`，例如 PowerShell：

   ```powershell
   $env:PORT = "3001"; npm start
   ```

   （bash 下为 `PORT=3001 npm start`。可选 `HOST=127.0.0.1` 限制监听地址。）

   开发调试可用 `npm run dev`（Next 开发服务器，默认 <http://localhost:3000>）；验收和发布前请以 `npm run build` + `npm start` 的静态产物为准。

6. （可选）登录后打开侧边栏“设置” `/settings`，选择服务商预设或自定义，填写 Base URL、模型与 API Key，保存后配置只存在当前浏览器的 `localStorage`（键 `fushi_ai_config_v1`）。可在设置页点击“打开口语练习测试”验证反馈。没有配置 AI 时，口语与模拟面试会提示先到设置页，不会伪造反馈，也不会写入失败的练习记录。

### 新环境 Auth 建议配置

在 Supabase → Authentication → URL Configuration 中，把 Site URL 设为你的实际访问地址（本地开发为 `http://localhost:3000`，GitHub Pages 线上地址为 `https://lulu3103.github.io/fushi/`），并把对应地址与 `http://localhost:3000/**` 加入 Redirect URLs。邮箱密码登录本身不依赖邮件回跳，但建议保持这里与站点地址一致，避免后续确认/恢复邮件跳错。

## 数据库迁移（0001–0008）

**用户当前项目已执行 `0001`–`0008`。** 全新环境请按文件名顺序全部执行，不可只执行 `0001`；本机可用 `npm run db:apply`（使用仅本机保存的 `SUPABASE_DB_URL`），或在 Supabase SQL Editor 依次整段执行。

| 文件 | 作用 | 静态版是否需要 |
| --- | --- | --- |
| `202612260001_init.sql` | 初始化内容表、用户学习表、RLS、RPC、文献/闪卡约束与触发器；共 15 张表 | 必需（基础） |
| `202612260002_fix_review_flashcard.sql` | 修复 `review_flashcard` 中 `review_count` 列引用歧义（`42702`），只重建该函数 | 必需 |
| `202612260003_textbook_highlights.sql` | 新增 `textbook_highlights` 教材高亮表与本人 RLS | 必需 |
| `202612260004_backup_restore_support.sql` | 为 `flashcard_reviews` 补充本人 DELETE policy；并在 `validate_literature_record()` 中加入仅 `service_role` 可用的历史恢复分支 | 必需（取其中的 `flashcard_reviews` DELETE policy）；其 service_role 分支是历史兼容路径，静态站不使用 |
| `202612270005_textbook_pdf_storage_read.sql` | 仅允许已登录角色 SELECT 私有 bucket `textbook-pdf` 中形如 `ch-XX.pdf` 的对象，供浏览器 `createSignedUrl` 使用；不把 bucket 改为公开 | **静态版必需** |
| `202612270006_literature_restore_rpc.sql` | 新增 `restore_literature_records(p_rows jsonb)`：SECURITY DEFINER、仅 `authenticated` 可执行、函数内按 `auth.uid()` 强制归属；一次调用原子替换当前用户的文献记录，可恢复历史日期与备份中的补卡标记 | **静态版必需** |
| `202612270007_literature_leaderboard.sql` | 新增 `get_literature_leaderboard()`：SECURITY DEFINER 只读聚合，从 `auth.users` 与 `literature_records` 汇总昵称、今日是否打卡、本月打卡天数、连续天数；只返回白名单字段，仅授予 `authenticated` | **静态版必需**（文献排行榜） |
| `202612270008_speaking_timed_sessions.sql` | 新增 `speaking_timed_sessions` 口语计时记录表、索引与本人 SELECT/INSERT/DELETE RLS；不提供 UPDATE 权限 | **静态版必需**（口语计时） |

- 全库共有 17 张应用表（`0001` 的 15 张 + `0003` 的 `textbook_highlights` + `0008` 的 `speaking_timed_sessions`）。应用表均启用 RLS。
- `0005` 与 `0006` 是静态化新增的迁移；`0007` 与 `0008` 是本轮迭代新增。PDF 参考依赖 `0005`；浏览器备份恢复的历史文献部分依赖 `0006`，`flashcard_reviews` 的删除依赖 `0004`；文献排行榜依赖 `0007`，口语计时依赖 `0008`。缺少这些迁移时，相关功能会报错。模拟面试的终止与删除沿用既有本人 RLS，没有 `0009` 迁移。
- 静态版备份恢复不再使用 `service_role` 客户端，也不需要 `SUPABASE_SERVICE_ROLE_KEY`：除文献记录走 `0006` 的受控 RPC 外，其余表都由当前登录用户的 JWT + RLS 读写。`0004` 中保留的 service_role 分支只是历史兼容，不要在浏览器中持有或使用 service role key。
- `npm run db:seed` 与 `npm run db:import-textbook` 仍需要本机的 `SUPABASE_SERVICE_ROLE_KEY`。`db:seed` 按 `id` upsert 内置题库；从 JSON 中删题不会自动删除数据库中旧的同 id 记录。`db:import-textbook` 需要原始 `教材/` 目录（不在仓库中），并会创建/使用私有 Storage bucket。
- 迁移与导入脚本的变量只写在本地 `.env.local`，**绝不进入静态构建产物，也不放到 GitHub Pages / GitHub Actions Variables**。

## AI 配置、Key 与 CORS

- **配置位置**：登录后的 `/settings` 页面。选择预设（DeepSeek、OpenAI、通义千问 / 阿里云百炼、智谱 BigModel、Kimi / 月之暗面、硅基流动、自定义），填写 Base URL、模型和 API Key；保存到当前浏览器的 `localStorage`，键为 `fushi_ai_config_v1`。配置**不会**同步到其他设备或浏览器。
- **没有服务端**：口语反馈与模拟面试的主答/追问请求，全部由浏览器向配置的 Base URL 追加 `/chat/completions` 后直接 POST，请求携带 `Authorization: Bearer <API Key>`。本站不接收、不保存、不转发 API Key；也不存在服务端环境变量配置 AI 的入口。
- **Key 的实际安全边界**：Key 以明文 JSON 存在 `localStorage` 中。它不会出现在页面回显、数据库、备份、Git 或本站请求里，但**同一浏览器、同源下的页面脚本、浏览器扩展或能操作你设备的人可能读到它**。请只在个人设备使用，避免公共/共享电脑；不用时在设置页“清除已保存配置”，或清理该站点的浏览器数据。清除浏览器数据、使用无痕模式或更换浏览器后需要重新填写。请只填写可信的 Base URL——Key 会作为 `Authorization` 头发送给该地址。
- **校验**：Base URL 仅允许 http/https（允许 localhost / 内网地址，最多 2048 字符，不支持 query、锚点、内嵌账号密码）；模型 1–120 字符且不能含换行；Key 8–300 字符且不能含空格或换行。已保存过 Key 时留空保存只更新 Base URL 与模型。
- **请求行为**：首次请求带 `response_format: {"type":"json_object"}`；若服务商返回 400/422 或错误明确表示不支持，则去掉该字段重试一次；两次尝试共用约 50 秒超时。其他错误不重试，错误提示不回显 Key 或上游正文。服务商返回的内容仍需通过原有的 JSON 提取与结构校验。
- **模型检测**：设置页“检测可用模型”由浏览器直接请求 `GET {Base URL}/models`（`Authorization: Bearer`，默认 15 秒超时），解析 OpenAI 兼容的 `data` 列表，去重、排序并最多展示 300 个；点击模型名只填入模型输入框，不自动保存，也不改动已有配置或已保存的 Key。错误区分 401/403、404、429/其他 HTTP、超时与网络/CORS；检测失败不影响手动填写模型。真实外部服务商的模型列表接口尚未验证。
- **CORS 是硬前提**：浏览器直连要求服务商允许来自站点 Origin 的跨域请求（GitHub Pages 上为 `https://lulu3103.github.io`，本地为 `http://localhost:3000`），并允许 `Authorization` 与 `Content-Type` 请求头。**本版没有服务端代理**；如果服务商不允许浏览器跨域，口语/模拟面试的 AI 调用就无法使用，需要换一个允许 CORS 的 OpenAI 兼容服务商或自建网关。
- **验证状态**：2026-12-27 的静态验收只使用了**本地 OpenAI 兼容 CORS mock**（监听 `127.0.0.1:3221`，放行本地 3000 Origin；记录到 13 次 POST + 13 次 OPTIONS，全部 200），未使用真实外部 AI Key。同日迭代验收另用本地 `/v1/models` mock 验证了模型检测成功、去重排序、点击填入与 404 分支；**真实外部服务商的模型列表接口同样未验证**。更早的无 Key 预检显示 DeepSeek、通义千问 DashScope、Kimi / Moonshot、SiliconFlow、OpenRouter 返回了可放行的 CORS 响应头；**OpenAI 未确认，智谱未确认；真实浏览器跨域 POST、Key 有效性、模型质量、限流/超时/错误分支均未验证**。预检通过不等于真实调用通过，请以你实际使用的服务商为准。
- **旧 Mock 模式**：旧的 `AI_MOCK_RESPONSES=true` 演示反馈属于服务端历史实现，**不是静态站点运行时配置**。静态版没有内置 AI 演示模式；未配置或调用失败时显示错误，不伪造反馈。验收中的“mock”指上述本地 OpenAI 兼容 HTTP mock 服务。

## 数据备份与恢复

备份入口在设置页下方“数据备份与恢复”。**导出、预览、校验、恢复全部在浏览器中完成**：使用当前登录用户的 Supabase JWT 与 RLS，没有备份 API，不需要 service role key。

- **导出**：点击“导出全部学习数据”，在浏览器读取当前用户的数据并生成 Blob 下载 `fushi-backup-YYYYMMDD-HHmm.json`（上海时间）。单个备份文件上限 20 MB；单表最多 100,000 行、总计最多 300,000 行，超出时导出会报错而不是生成无法导入的文件。
- **内容**：JSON 顶层为 `{ app: "复试备考系统", version: 1, exportedAt, tables }`（备份版本仍为 1），`tables` 包含 12 张表：`chapter_notes`、`flashcards`、`flashcard_reviews`、`textbook_highlights`、`literature_records`、`speaking_attempts`、`speaking_timed_sessions`（口语计时记录）、`expressions`、`interview_questions`（仅 `owner_id = 当前用户` 的自导入题）、`interview_progress`、`mock_sessions`、`mock_session_questions`。查询带当前用户上下文（RLS），按归属列过滤并按稳定顺序分页取完。
- **不包含**：API Key、AI 配置（`localStorage` 的 `fushi_ai_config_v1`）、密码/登录凭据、共享教材（`textbook_parts`、`textbook_chapters`、`textbook_sections`、`textbook_cards`）、口语题库（`speaking_questions`）、内置面试题（`owner_id is null`）以及其他用户的数据。导入不会修改或清除 AI 配置，也不会改变登录状态。
- **导入**：点击“选择备份文件”先在浏览器本地解析并显示导出时间、各表行数与总量；勾选“我已了解……”并二次确认后，才执行覆盖恢复。会校验 20 MB 大小、JSON 结构、`app`、`version = 1`、`exportedAt`、12 张表白名单、行数上限、字段白名单与类型/枚举/范围/长度、表内唯一键及备份内部引用；未知表、未知字段、未知版本都会以中文错误拒绝。新导出的备份必须包含全部 12 张表；**旧版 v1 备份缺少本轮新增的 `speaking_timed_sessions` 时按空表兼容**，其余 11 张仍缺一不可。`user_id` / `owner_id` 一律忽略并改写为当前登录用户。
- **恢复语义**：覆盖当前账号的上述 12 张表（保留原 `id` 与关联关系，包括自导入题的外键关系），不触碰内置题库、共享内容和登录账号。先抓取一份与导出相同的当前快照，并做数据库引用预检；随后对 11 张核心表按删除/写入顺序用用户 JWT + RLS 替换并逐表核对行数，最后通过 `restore_literature_records` RPC **原子**替换 `literature_records`。任何一步失败都会尝试用快照把已触碰的表写回，并返回是否已回滚；回滚也失败时会明确提示当前数据可能不完整。
- **数据库依赖**：`flashcard_reviews` 的本人 DELETE 依赖 `0004`；历史文献恢复依赖 `0006` 的 RPC（函数内校验 `auth.uid()`，只操作当前用户自己的记录）。其余表走 RLS。`0006` 允许恢复任意历史日期与备份中原有的 `is_makeup` / `makeup_note`，同时不放松普通用户当天打卡与补卡规则。写入文献时触发器仍会把 `updated_at` 设为恢复时刻的 `now()`，不保留备份中的 `updated_at`。
- **已知限制**：11 张核心表通过多次 PostgREST 请求完成，**不是跨表数据库事务**；“完整校验 + 快照 + 补偿回滚”不能防止恢复期间同一账号在其它标签页的并发写入（这些写入不在快照与回滚保护范围内）。恢复期间请不要在其他标签页写入数据。`literature_records` 的单表替换是原子的（RPC 内一条语句/事务）。

## 内容整理说明

教材派生流程把 **PDF 书签**用于章节边界，把 **MinerU JSON** 用于正文、表格与公式的初始内容。`content:build` 只依据本地文件生成派生数据；站内不解析 PDF。`docs/textbook-audit.md` 与 `教材/derived/textbook.report.json` 记录的最终整理结果（报告生成于 2026-12-25T17:23:17.432Z）为：

| 项目 | 数量 |
| --- | ---: |
| 部 | 2 |
| 章 | 21 |
| 节（含 1 个虚拟节） | 89 |
| 知识点卡片 | 1560 |
| 分组 | 302 |
| Markdown 表格 | 130 |

- **第一章没有节级书签**：系统只增加一个“全章内容”虚拟节来承托本章卡片，不推测、不补写节名。
- **分组标题不成卡**：`一、…`、`（一）…` 这类分组标题只作为卡片分组与导语展示；若某中文编号下没有阿拉伯数字子目，则该标题自适应为一张知识卡（报告中有 1,147 张卡归入分组、413 张为无分组独立卡）。
- **正文异常分段合并**：`scripts/lib/textbook-format.mjs` 把 MinerU 输出中因换行/分栏被切开的碎片按续接规则合并为同一段，句末标点、独立标题、列表/表格等边界保持不合并；旧版本已导入的环境需重新执行 `npm run db:import-textbook` 才会更新站内正文，不会改动 `教材/` 中的原始 PDF / MinerU JSON。
- **参考文献列表排除**，不进入知识卡。
- **插图不进入站内正文**；遇到以图表或图片为主的卡，页面会提示通过“PDF 参考”回看原书页码。
- **表格转 Markdown**，**公式用 KaTeX** 渲染；公式的上下标、符号仍可能受 OCR 或解析质量影响。
- **章节思维导图**：`content/mindmaps/ch-01.json`…`ch-21.json` 覆盖 21 章、共 704 个要点（每章含 `overview`、4–6 个主分支、每支 3–6 条要点），由教材派生内容总结生成，不是原书逐字摘录；请对照教材/原书并请导师复核。导图为静态 JSON，不新增数据库表。
- 自动校验报告显示未发现缺节、空节或正文为空的知识点（`warnings` 为空）。这只说明结构层面的检查结果，不等于医学内容逐字校对；**MinerU OCR 可能仍有个别错字、漏字或符号错误，导入前后请抽查若干章节**，并以原书和导师意见为准。

## 隐私与安全

- **不入库的文件**：`.gitignore` 排除了 `.env.local`、`.env.*.local` 和整个 `教材/` 目录（原始 PDF、MinerU JSON、Markdown、派生正文、拆分 PDF），也排除 `_tools/`、`_cache/` 等本地临时产物。仓库里只应保留占位值的 `.env.example`；不要把真实密钥、教材原文或拆分 PDF 放进 Git、GitHub Desktop 的提交列表或公开网盘。
- **静态站点没有秘密服务端**：所有 `NEXT_PUBLIC_*` 变量都会进入公开的前端产物，只允许放 `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` 这类公开值（以及可选的 base path / bucket 名）。`SUPABASE_SERVICE_ROLE_KEY`、`SUPABASE_DB_URL` 只留在本机维护环境，不要加 `NEXT_PUBLIC_` 前缀，不要填入 GitHub Pages 构建变量或任何前端代码。**AI API Key 不是构建期变量**，由每个用户在设置页填写在自己的浏览器 `localStorage` 中。
- **RLS 是数据安全边界**：17 张应用表均启用 Row Level Security。笔记、闪卡及复习记录、教材高亮、文献记录、口语练习、计时记录与表达、面试进度、导入的面试题、模拟场次等均按 `auth.uid()` 限定为本人读写；教材内容与内置题库/口语题为登录后只读；匿名角色（anon）对用户数据的访问被拒绝。公开静态 HTML 中的登录守卫只是体验层，**不要把它当作权限控制，也不要为了“方便”关闭 RLS**。
- **文献排行榜的隐私边界**：榜单只聚合所有账号的昵称与打卡统计（今日是否打卡、本月打卡天数、连续天数），不包含邮箱、文献标题/ID、笔记或补卡备注；本人昵称存在 Supabase auth 用户 metadata 的 `display_name`。所有账号都会上榜，请在昵称中避免填写真实姓名、邮箱等敏感信息。
- **教材与章节 PDF**：原始教材留在本地 `教材/`；章节 PDF 另存于 Supabase Storage 的私有 bucket（默认 `textbook-pdf`，`public=false`）。`0005` 仅允许已登录角色读取该 bucket 中匹配 `ch-XX.pdf` 的对象；页面的“PDF 参考”由浏览器调用 `createSignedUrl` 得到约 1 小时有效的签名链接。不要把 bucket 改成公开；签名 URL 在有效期内可被拿到链接的人访问，请不要转发。
- **AI 配置的边界**：Key 存在当前浏览器的 `localStorage`（明文），可被同源脚本/扩展读取；仅建议个人设备使用，只填可信的 Base URL，不用时清除配置。备份不包含它，清除浏览器数据或换浏览器后需要重新填写。旧服务端 cookie 配置方式已不再是当前实现。
- **`SUPABASE_SERVICE_ROLE_KEY` 仅限本机维护**：只供 `npm run db:seed`、`npm run db:import-textbook` 等本地脚本使用；静态站点运行与浏览器备份恢复都不需要它。`0004` 中保留的 service_role 恢复分支也不由浏览器调用。
- **账号**：个人使用，应用不提供注册界面；务必在 Supabase Authentication 关闭公开注册，只使用你在控制台创建并确认过的邮箱密码账号。

## 常用脚本

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器（Next 开发模式，<http://localhost:3000>）用于开发调试。 |
| `npm run build` | 静态导出构建，生成 `out/`（Next.js `output: "export"`）。 |
| `npm start` | 用 `scripts/serve-static.mjs` 预览 `out/`（默认端口 3000；支持 `PORT`、`HOST`）。不是 `next start`。 |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`）。 |
| `npm test` | Vitest 单元测试（当前 17 个文件 / 263 项）。 |
| `npm run content:build` | 从本地 PDF 书签与 MinerU JSON 重新生成派生教材和审计报告。 |
| `npm run db:apply` | 使用仅本机的 `SUPABASE_DB_URL` 按文件名顺序应用 `supabase/migrations/` 中的 SQL。 |
| `npm run db:seed` | 把 `content/` 中内置口语题库与面试题库按 `id` upsert 到 Supabase（需要本机的 service role key）。 |
| `npm run db:import-textbook` | 自动执行 `content:build`，再导入教材、拆分并上传章节 PDF 到私有 bucket（需要本机的 service role key 与 `教材/`）。 |
| `npm run db:setup` | 依次执行 `db:apply`、`db:seed`、`db:import-textbook`。 |

## 测试与验收

先在项目根目录执行自动化检查：

```powershell
npm run typecheck
npm test
npm run build
npm start   # 另开终端访问 http://localhost:3000
```

- **2026-12-27 最新迭代验收**（思维导图 / 文献打卡同伴排行 / 口语计时 / 模拟面试终止与删除 / AI 模型检测 / 备份 12 表；详见 [docs/QA-RESULT.md](docs/QA-RESULT.md) 的“2026-12-27 迭代验收”一节）：
  - `npx tsc --noEmit` 退出 0；`npm test` **17 个测试文件 / 263 项全部通过**；`npm run build` 成功（Next.js 报告 `Generating static pages 21/21`）；最新 `out/` 共 146 个文件，含 17 个 `index.html`、`404.html`、`.nojekyll`，无 `out/api`。
  - 本轮 E2E A–G 全部通过（真实 Supabase + 系统 Chrome headless）：账号与隔离；思维导图（知识卡/导图切换、折叠、章节联动、390px 无横向溢出）；文献排行榜（RPC 字段白名单、跨账号隐私、今日 X/Y、昵称修改）；口语计时（记录/终止/删除/刷新后保留）；模拟面试终止与删除（历史、复盘、级联）；AI 模型检测（本地 mock 成功与 404、点击填入、不自动保存）；备份 12 表（含 `speaking_timed_sessions`）导出与覆盖恢复。
  - **未使用真实外部 AI Key**；模型检测只验证本地 mock 的 `GET /v1/models`。本轮未改业务源码，QA 脚本自身的选择器与列映射问题不计产品缺陷。
- **2026-12-27 GitHub Pages 首次部署**：已推送到 `main` 并通过 GitHub Actions 上线（run 52064048910 success，commit `b4809c6`）；线上首页与登录页 200、HTML 标题正常，12 个关键静态资源 200。详见 [docs/QA-RESULT.md](docs/QA-RESULT.md) 末尾。本轮新功能随后续 commit `83b1cf0` / run `52094051259` 部署上线，该次首次上线结果保留为历史记录。
- **此前的静态版基线（2026-12-27 早些时候，旧版记录）**：`npm test` 当时为 **14 个测试文件 / 202 项**；`out/` 含 17 个 `index.html`、143 个文件；基础流程 E2E **76/76** 通过（登录守卫与回跳、侧栏 11 项 active、搜索、正文高亮、章节笔记、文献打卡、0005 PDF 签名链接、备份、0006 历史文献 RPC）；浏览器直连本地 CORS mock 的 AI / 模拟面试 E2E **166/166** 通过（13 次 POST + 13 次 OPTIONS 全部 200）；`/fushi` 构建通过并在本地临时挂载下完成 19 项 HTTP 检查与 9 项登录/导航冒烟。以上数字仅代表当次旧版验收。
- **历史上服务端版的验收**（2026-12-26 数据层、浏览器 E2E、服务端 mock AI 等）记录在同一文档的前半部分，只作为旧架构的历史记录，不代表当前静态版，也不能当作真实外部 AI 联调结果。
- **未验证 / 限制**：真实外部 AI 服务商（含 `/models` 模型检测）、多浏览器/移动端、线上（真实 HTTPS 子路径）登录后的完整业务流程与 basePath 下的完整口语/模拟面试流程尚未验证；线上首次上线及本轮部署已做公开页面/静态资源 HTTP 冒烟并核对本轮新功能 JS 资源标签，但未在线上逐项走完登录后的 A–G 流程；A–G 功能验收在本地根路径静态预览（同一构建）完成。验收使用系统 Chrome headless，390×844 为视口模拟而非真机。
- 人工复验可参考本文档与 [docs/QA-RESULT.md](docs/QA-RESULT.md)；[docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 主体仍是服务端版历史清单，顶部已加醒目说明并标注明显过时的条目，静态版请勿直接按旧 API/服务端 cookie 步骤验收。
- 复核参考题目内容时，请看 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md)；它记录了初始题库尚未经过导师/执业医师审阅。本轮 21 章思维导图由教材派生内容总结生成，也请对照教材/原书并请导师复核。

## 部署到 GitHub Pages（已上线）

> **状态：已上线（2026-12-27）。** 静态版已推送到 [LuLu3103/fushi](https://github.com/LuLu3103/fushi) 的 `main`（首次上线 commit `b4809c6`），并通过 GitHub Actions 成功部署到 GitHub Pages：<https://lulu3103.github.io/fushi/>。首次部署 [workflow run 52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 结论为 `success`（`build`、`deploy` 两个 job 均成功）；Pages 已启用（Source: **GitHub Actions**），Repository Variables `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` 已配置，仓库主页（Homepage）已设为线上地址。完整记录、上线后检查表与后续更新/回滚说明见 [docs/STATIC-DEPLOY.md](docs/STATIC-DEPLOY.md)。

> **本轮版本说明**：首次上线对应静态版 `b4809c6`（run `52064048910`）。本轮新功能与文档已部署，commit `83b1cf0`（`feat: 新增思维导图、打卡排行、口语计时、模拟控制与模型检测`），workflow run [52094051259](https://github.com/LuLu3103/fushi/actions/runs/52094051259) 的 `build` 与 `deploy` 均成功；线上首页、登录页与新功能页面均返回 200，新功能 JS 资源标签已核对。线上登录后的 A–G 完整业务流程仍建议按 [docs/QA-RESULT.md](docs/QA-RESULT.md) 复核。

仓库中的 `.github/workflows/deploy.yml`：

- 触发：推送到 `main` 或手动 `workflow_dispatch`；
- 权限：`contents: read`、`pages: write`、`id-token: write`，使用 `github-pages` environment；
- 构建：Node.js 22 → `npm ci` → 检查公开构建变量 → `npm run build`（环境变量：`NEXT_PUBLIC_BASE_PATH=/fushi`、`NEXT_PUBLIC_SUPABASE_URL=${{ vars.NEXT_PUBLIC_SUPABASE_URL }}`、`NEXT_PUBLIC_SUPABASE_ANON_KEY=${{ vars.NEXT_PUBLIC_SUPABASE_ANON_KEY }}`）→ 校验 `out/index.html`、`out/login/index.html`、`out/.nojekyll` → 上传 `out` 为 Pages artifact；
- 部署：`actions/deploy-pages` 发布到 GitHub Pages。

首次上线已完成的事项（2026-12-27）：

1. **推送 `main`**：静态版已推送到 `https://github.com/LuLu3103/fushi` 的 `main`，推送触发工作流。
2. **Settings → Pages → Build and deployment → Source**：已选择 **GitHub Actions**（不是 “Deploy from a branch”）。
3. **Settings → Secrets and variables → Actions → Variables**（Repository Variables，不是 Secrets）：已配置 `NEXT_PUBLIC_SUPABASE_URL` 与 `NEXT_PUBLIC_SUPABASE_ANON_KEY`，值来自 Supabase 的 Project URL 与 anon / publishable key。它们会进入公开静态构建产物，**不要填 service role key、数据库连接串或任何 AI Key**。
4. （建议核对）在 Supabase → Authentication → URL Configuration 中把 Site URL / Redirect URLs 同步为 `https://lulu3103.github.io/fushi/` 与 `https://lulu3103.github.io/fushi/**`；保留本地开发地址。该项未包含在本次静态 HTTP 冒烟中，如尚未配置请自行确认。
5. **工作流结果**：推送后自动运行的 run [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 中 `build` 与 `deploy` 两个 job 均成功。

**basePath 说明**：仓库名 `fushi` 决定 GitHub Pages 项目页的子路径为 `/fushi`，workflow 已把 `NEXT_PUBLIC_BASE_PATH` 设为 `/fushi`。`next.config.ts` 读取它作为 `basePath`，配合 `trailingSlash: true`，页面内链接与 `_next` 资源会带 `/fushi/` 前缀。本地构建不设置该变量（保持根路径，便于 `npm start` 预览）；不要把它写死进 `.env.example` 的默认值。

首次上线已验证（2026-12-27）：

- <https://lulu3103.github.io/fushi/>（首页）与 <https://lulu3103.github.io/fushi/login/>（登录页）均返回 HTTP **200**，HTML `<title>` 分别为“复试备考系统”与“登录 · 复试备考系统”。
- 首页与登录页引用的 **12 个不重复 `_next` 静态资源**（10 个 JS + 2 个 CSS）全部返回 HTTP 200，资源 URL 均以 `/fushi/_next/` 开头。
- 首次部署工作流 run [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910) 的 `build`、`deploy` job 均为 `success`，commit 为 `b4809c6`。

上线后仍建议按需人工确认（本次未全部复测）：

- 用 Supabase 个人账号在线上登录成功；未登录访问 `/fushi/dashboard/` 时由 `AuthGate` 跳到 `/fushi/login/`，登录后回到原站内路径；刷新深层页面（如 `/fushi/textbook/notes/`）仍正常。
- 抽查侧栏 11 项与 active、首页今日任务、教材精读/搜索/高亮/章节笔记/闪卡、章节思维导图（知识卡/导图切换、折叠、全部展开/折叠、≤640px 布局）、PDF 参考签名链接、文献打卡与“打卡同伴 · 本月排行”（修改本人昵称、跨账号只显示昵称与统计）、口语练习与计时记录（结束并记录/终止/删除/刷新重置）、表达积累、面试刷题/错题本、模拟 3 轮追问与复盘/终止与删除记录（AI 仅使用你自己允许 CORS 的真实服务商）。
- 设置页可以保存 AI 配置到当前浏览器的 `localStorage`，也可用“检测可用模型”核对 `/models`（真实外部服务未验证）；备份可导出并预览，核对 12 张表（含 `speaking_timed_sessions`），不要随意对真实数据执行覆盖恢复；PDF、历史文献恢复、文献排行榜、口语计时分别确认 `0005` / `0006` / `0007` / `0008` 已应用。
- 如页面 404、资源路径缺少 `/fushi`、登录后跳错前缀，先核对 workflow 的 `NEXT_PUBLIC_BASE_PATH` 与 Pages Source；如 AI 报网络/CORS 错误，是服务商不允许从 `https://lulu3103.github.io` 直连，不是本站 API 故障（本版没有 API）。

## 已知边界

- 医学内容与 AI 输出只用于备考辅助：AI 可能出错、遗漏或滞后于最新指南；教材整理也可能遗留 OCR 错误，章节思维导图同样是教材派生总结而非原书逐字内容。请以原书、现行指南、药品说明书与导师/上级医师意见为准，**不替代临床决策**。
- 初始口语与面试题库由 AI 助手自编，尚未经过执业医师或肿瘤学导师人工审阅；使用前请按 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md) 复核。
- 不做综合评分、排名或通过率预测；口语反馈中的“内容完整性”“连贯性”1–5 分只是训练参考，不是考试成绩。
- 口语只支持文字输入：没有录音、语音转写或发音评分；计时器只记录秒数与题目快照，不是录音。参考范文是固定文本，不要求逐字背诵。
- 文献模块仅记录日期、题目、文献 ID（及补卡备注）；不保存原文/译文，不做 AI 翻译、翻译评分或 PDF 自动解析。文献排行榜向所有登录账号显示昵称与打卡统计（不含文献内容）；不想展示的敏感信息不要写进昵称。
- 不提供站内 PDF 上传、解析或全文检索；插图不进入知识卡正文，表格与公式按整理结果展示，需回看章 PDF 的原书页面辅助学习。
- 面试题支持 JSON 批量导入并在导入前预览；口语题库目前没有站内批量导入界面，更新口语题请修改 `content/speaking-questions.json` 后执行 `npm run db:seed`。`db:seed` 只做 upsert：从 JSON 中删题不会自动删除数据库中旧的同 id 记录。
- **纯静态架构的边界**：没有 API 路由、服务端会话、服务端 AI 代理或服务端备份；登录守卫是浏览器端 UI 层，安全由 Supabase RLS 保证；页面 HTML/JS 是公开静态资源。
- **AI 边界**：Key 以明文存在当前浏览器的 `localStorage`，仅适合个人设备；只填可信 Base URL；清除浏览器数据/换浏览器即丢失配置；备份不含 AI 配置；浏览器直连依赖服务商的 CORS，部分服务商可能不支持；真实外部 AI 与真实 `/models` 检测尚未验证，已验证的只有本地 CORS mock 与单元测试。旧的 `AI_MOCK_RESPONSES` 演示模式不是静态站点运行时配置。
- **部署边界**：静态版已推送并部署到 GitHub Pages（2026-12-27 首次上线），线上首页/登录页与关键静态资源已通过 HTTP 冒烟；真实 HTTPS 子路径下的登录后完整业务流程、真实数据读写与真实外部 AI 调用尚未逐项复测；basePath 的 19 项 HTTP 检查与 9 项登录/导航冒烟仅在本地挂载 `/fushi` 时执行。仅系统 Chrome headless 经过 E2E，其他浏览器与移动端未测。本轮新功能仅在本地根路径静态预览验收，远程 `main` 可能尚未包含，推送部署后需线上复测。
- **备份边界**：只包含当前账号的 12 张业务表（含口语计时记录 `speaking_timed_sessions`），不含 AI 配置/Key、登录凭据与共享教材/题库；旧 v1 备份缺少该表时按空表兼容；恢复是覆盖式、非跨表原子的“快照 + 补偿回滚”，跨标签页并发写入不受保护；历史文献恢复依赖 `0006`，PDF 依赖 `0005`，`flashcard_reviews` 删除依赖 `0004`，文献排行榜与口语计时分别依赖 `0007` / `0008`。
- **历史遗留**：`src/lib/supabase/server.ts`、`src/lib/ai-key*.ts`、`src/lib/backup-server.ts` 等旧服务端 helper 及其测试仍存在，但不参与静态构建；`.env.example` 不再列出 AI 服务端变量，旧的 AI/服务端 cookie 配置方式不再有效。
- 教材与拆分 PDF 仅供个人学习使用，受版权保护；不要公开传播、再分发，或上传到公开仓库、公开网盘与公开的 Storage bucket。
