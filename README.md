# 复试备考系统 · 临床肿瘤学复试备考

> 把《临床肿瘤学》教材精读、英文文献打卡、复试英语口语与模拟面试，收进一个每天能闭环的个人备考工作台。

**当前状态：源码已推送至 GitHub 公共仓库 <https://github.com/LuLu3103/fushi>（`main` 分支）；服务器尚未部署，阿里云 ECS / 轻量应用服务器准备中。** 本地开发、构建与云端 Supabase 联调已按 [docs/QA-RESULT.md](docs/QA-RESULT.md) 的记录完成，但**真实外部 AI 服务尚未验证**（AI 走查使用 mock 或本地 OpenAI 兼容 mock）。本文档不提供、也不虚构任何线上 URL 或账号；部署到新环境时仍需按“本地启动”完成数据库、题库和教材导入。AI 服务配置可写在服务端环境变量，也可以在登录后的“设置”页选择 DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义的 OpenAI 兼容服务商。

## 功能总览

四个模块独立可用，首页只做汇总与入口，不强制统一打卡。

**登录与首页**

- 邮箱密码登录（Supabase Auth）；未登录访问受保护页面会跳转 `/login`，登录后回到原页面或 `/dashboard`。登录页没有公开注册入口。
- 首页：今日任务（教材闪卡待复习数、文献今日是否已打卡、口语今天是否练过、面试今天是否完成过模拟）、今日完成度、连续打卡天数、本周四模块学习热力图、四个模块入口。
- 品牌：站名“复试备考系统”，使用蓝白书本图标（`src/app/icon.svg`、`src/app/favicon.ico`）。
- 侧边导航：总览（今日首页）、教材学习（教材精读、章节笔记、闪卡复习）、每日积累（文献打卡、口语练习、表达积累）、面试准备（刷题训练、错题本、模拟面试）、系统（设置）。

**系统设置 `/settings`**

- 可配置任意 OpenAI 兼容的 AI 服务商：预设含 DeepSeek、OpenAI、通义千问 / 阿里云百炼、智谱 BigModel、Kimi / 月之暗面、硅基流动与“自定义”。预设只填入 Base URL 与常用模型，实际可用模型以服务商为准；也可手动填写 Base URL、模型。
- API Key 密码输入框可显示/隐藏；已保存过 Key 时留空表示只更新 Base URL 与模型，填写新 Key 才会覆盖；页面只展示当前配置来源，不读取或回显已有 Key。
- 校验：Base URL 须为 http/https 地址（允许 localhost，最多 2048 个字符，不支持 query、锚点或内嵌账号密码），模型 1–120 个字符且不能含换行，API Key 8–300 个字符且不能含空格或换行；应用会在 Base URL 后追加 `/chat/completions`。
- 站内配置经服务端 AES-256-GCM 加密，写入 HttpOnly、SameSite=Lax、Path=/ 的 `study_ai_key`（API Key）与 `study_ai_config`（Base URL 与模型，不含 Key）cookie，有效期 30 天；`Secure` 仅在 HTTPS 时设置，兼容本地 HTTP 开发。两类 cookie 的加密密钥与 AAD 按用途分离。
- 生效优先级：`AI_MOCK_RESPONSES=true`（演示模式）→ 服务端 `AI_API_KEY`（兼容旧 `DEEPSEEK_API_KEY`）→ 当前浏览器保存的加密 cookie → 未配置。环境变量优先，正式部署推荐在服务器环境变量（如 `.env.local` 或 systemd `EnvironmentFile`）设置 `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL`。Key 来自 cookie 时，Base URL 与模型只使用同一浏览器保存的 cookie 配置（旧版只有 `study_ai_key` 时回退 DeepSeek 默认值），不会被 `.env.local` 的 `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` 覆盖。
- 若服务商不接受 `response_format: {"type":"json_object"}`：首次请求返回 400/422 或错误明确提示不支持时，自动去掉该字段重试一次，仍使用原有 JSON 提取与校验；其他错误不重试，整体超时 50 秒。
- 清除浏览器数据、更换浏览器或服务端 `SUPABASE_SERVICE_ROLE_KEY` 变更后，已保存的 cookie 会失效，需要重新填写。页面提供“打开口语练习测试”的快捷入口。

**数据备份与恢复（设置页下方）**

- 导出：在设置页“数据备份与恢复”卡片点击“导出全部学习数据”，调用 `GET /api/settings/backup`（需登录）并下载 `fushi-backup-YYYYMMDD-HHmm.json`（上海时间）；单个文件上限 20 MB。JSON 结构为 `{ app: "复试备考系统", version: 1, exportedAt, tables }`，`tables` 包含 11 张表：`chapter_notes`、`flashcards`、`flashcard_reviews`、`textbook_highlights`、`literature_records`、`speaking_attempts`、`expressions`、`interview_questions`（仅 `owner_id = 当前用户` 的自导入题）、`interview_progress`、`mock_sessions`、`mock_session_questions`。查询都带当前登录用户上下文（RLS），按归属列过滤并按稳定排序 `range` 分页直到取完。
- 不包含：API Key、cookie、密码/登录凭据、共享教材（`textbook_parts`、`textbook_chapters`、`textbook_sections`、`textbook_cards`）、口语题库（`speaking_questions`）、内置面试题（`owner_id is null`）以及其他用户的数据。导入不会修改 AI 配置（`study_ai_key`、`study_ai_config` cookie）或登录状态。
- 导入：点击“选择备份文件”（`<input type="file" accept="application/json,.json">`）先在浏览器本地解析并显示导出时间、各表行数与总量；勾选“我已了解……”并二次确认后，才 `POST /api/settings/backup`（请求体即备份 JSON）。服务端校验登录、20 MB 大小、JSON 结构、`app`、`version = 1`、`exportedAt`、数据表白名单（11 张且缺一不可）、各表行数（单表 100,000 / 总计 300,000 上限）、字段白名单与类型/枚举/范围/长度、表内唯一键及备份内部引用；未知表、未知字段、未知版本都会以中文错误拒绝。`user_id` / `owner_id` 一律忽略并改写为当前登录用户。
- 恢复语义：覆盖当前账号的上述 11 张表（保留原 `id` 与关联关系，包括自导入题的外键关系），不触碰内置题库、共享内容、登录账号。服务端先抓取一份与导出相同的当前快照；删除按“子表→父表”、写入按“父表→子表”；写完后逐表核对行数。任何一步失败都会尝试用快照回滚并返回 `rolledBack` 状态；回滚也失败时会明确提示当前数据可能不完整。它是“完整校验 + 快照 + 补偿回滚”，**不是数据库事务**；恢复期间请不要在其它标签页写入数据。
- 数据库支持（使用恢复前请先应用 [202612260004_backup_restore_support.sql](supabase/migrations/202612260004_backup_restore_support.sql)，位于 0001..0003 之后）：`literature_records` 的删除、写入与失败回滚由服务端使用 `SUPABASE_SERVICE_ROLE_KEY` 的 service role 客户端执行，走 `validate_literature_record()` 中仅 `auth.role() = 'service_role'` 可用的专用恢复路径（仍校验 `user_id` 非空、trim `title` / `literature_id`、设置 `updated_at = now()`），因此任意历史日期及备份中原有的 `is_makeup` / `makeup_note` 都能原样恢复；普通登录用户的当天打卡与补卡规则不变。该服务端客户端严格限定 `.eq("user_id", 当前登录用户)`，且只用于这一张表。同一迁移还为 `flashcard_reviews` 补充了“仅本人可删除”的 RLS DELETE policy，恢复时该表与其余表一样使用登录用户客户端（JWT + RLS）清理自己的旧记录。其余表全部走用户上下文 RLS。未配置 `SUPABASE_SERVICE_ROLE_KEY` 时，恢复会在任何改动之前返回 503；导出不需要该 key。
- 已知限制：恢复仍是“完整校验 + 快照 + 补偿回滚”，**不是数据库事务**；如果同一账号在恢复期间通过其它标签页并发写入，这些写入不在快照与回滚保护范围内，请不要在恢复期间写入数据。写入文献记录时触发器会把 `updated_at` 设为恢复（或回滚）时刻的 `now()`，不保留备份中的 `updated_at`；文献记录不再因历史日期或补卡规则被恢复预检阻断。未应用 `202612260004` 的数据库仍会复现历史文献打卡被旧触发器拒绝、`flashcard_reviews` 无法被本人删除的问题。单个备份文件最大 20 MB；超过导出上限时接口返回错误而不是生成无法导入的文件。

**教材学习**

- 四级结构：部/篇 → 章 → 节 → 知识点卡片；可折叠章节树、当前节高亮。章节边界来自 PDF 书签；第一章使用“全章内容”虚拟节承托，不猜节名。
- 知识卡按分组展示，保留组标题、组导语和卡片的原书页码；正文为 Markdown，支持 GFM 表格与 KaTeX 公式。分组标题不单独成卡；没有数字编号的中文一级标题会自适应成卡；MinerU 输出中因换行/分栏产生的异常分段会合并为连续正文（见“内容整理说明”）。
- 文字高亮：在知识卡正文中拖选同一段/块内 2–300 个字符，点击浮出的“高亮选中文字”保存；刷新或重新登录后仍保留。高亮仅属于当前用户，卡片下方“我的高亮”列出本卡高亮并可逐条移除；匹配时忽略空白差异，同一引用多次出现会同步标出，重叠高亮合并，代码块与公式不参与。
- 章节笔记：每章一条 Markdown 笔记。教材精读页的“章节笔记”弹窗可编辑、预览、保存、导出 `.md`，或导入 `.md`/`.markdown` 并确认覆盖；独立页 `/textbook/notes`（侧栏“章节笔记”）按部/篇列出 21 章，支持“全部 / 已写笔记 / 未写笔记”筛选、按章节标题或部/篇名搜索，以及 Modal 编辑、预览、清空、导出/导入（导入先预览再确认覆盖，≤ 400 KB）和“去精读”跳转。
- 全文搜索 `/search`：只检索教材知识点的标题、正文，以及自己的章节笔记；结果标明来源、标题和匹配片段，可回到教材定位。不搜索题库、口语记录或网络。
- 闪卡 `/textbook/review`：正面知识点标题、背面正文；新卡当天入队；标记“会”3 天后复习，“模糊”1 天后复习，“不会”留在当天队尾再出现；显示今日剩余与今日已复习次数。
- 章 PDF 参考：每章可打开“PDF 参考”；登录后由服务端鉴权，用 service role 生成约 1 小时有效的签名链接，指向私有 Storage bucket 中的按章拆分 PDF。

**文献打卡 `/literature`**

- 文献记录字段：日期、文献题目、文献 ID 号（如 DOI、PMID 或自己的编号）；按日期倒序，支持新增、编辑、删除；不保存原文和译文。
- 当天有记录即视为当天打卡。月历显示已打卡、补卡、未打卡，以及今天待记录、未来日期等状态；可切换月份并回到本月。
- 漏卡可在“最近 7 天内（含今天往前第 7 天）”补卡，且必须在当天之前；每月最多补卡 2 次（按漏卡日期所在自然月统计），必须填写一句备注；补卡计入连续打卡天数。页面显示本月补卡已用次数；服务端触发器同时校验这些规则。
- 统计：连续打卡天数、本月已打卡数、本月补卡已用数。今天还没打卡但昨天有记录时，连续天数仍延续；断档后从最近连续段重新计算。

**英语口语与表达积累**

- 口语题库 4 类 × 6 题 = 24 题：自我介绍、科研经历、为什么学肿瘤、读研规划；每题有英文题目、中文题意、提示词与固定参考范文。
- 文字回答（至少 20 个字符）提交给 AI：给出内容完整性与连贯性两方面的评价（各含 1–5 分维度分和评语）、1 个亮点、2 条改进建议（不设总分与排名）。同屏展示该题的固定参考范文。
- 可从参考范文中逐句收藏，或从反馈的亮点、建议中收藏好句和表达；固定标签为开场白、连接词、专业表达、观点表达、总结收尾、好句，也可添加自由标签与备注。
- 表达积累 `/expressions`：可按标签筛选、搜索表达内容、备注或标签，支持手动添加与删除，也可同时使用筛选和搜索。
- 练习记录：保存题目、我的回答、反馈、时间与当时的参考范文快照，可回看历史。

**面试题库与模拟**

- 面试题库 5 类 × 8 题 = 40 题：专业题、科研题、英语题、综合素质题、病例分析题；可分类浏览、搜索题目/关键词/标签，先自己回答再展开参考答案与关键词。
- 刷题时每题可标记“会 / 模糊 / 不会”；可加入或移出错题本，错题本有独立入口 `/interview/mistakes`。
- 面试题支持 JSON 批量导入：粘贴或选择 `.json` 文件，先解析预览（可导入、重复跳过、错误原因），确认后入库；一次最多 200 题；导入的题仅本人可见，不会改动内置题库。
- 模拟设置：题数 3–10 题、默认 5 题；追问模式为温和追问或压力追问；从可用题库随机抽题，同一场不重复。
- 服务器时间戳计时：主答思考建议 60 秒、作答 180 秒；每轮追问思考 30 秒、作答 90 秒。超时只提醒、不强制结束；记录总用时、思考用时与作答用时，刷新或暂离后按已保存的阶段时间继续。
- 每题最多 3 轮追问，每轮均保存追问、我的回答与 AI 反馈；第 3 轮后收束，给出综合反馈和改进点。全部题目完成后进入复盘页 `/interview/mock/[id]/review`。
- 复盘页展示题目、主答、每轮追问与反馈、收束反馈、改进点、参考答案与关键词、本题及本场用时。`/interview/mock` 保留历史和进行中的模拟：已完成的可查看复盘，未完成的可以继续作答。

## 技术栈与目录结构

- Next.js 15 App Router + React 19 + TypeScript 5 + Tailwind CSS v4
- 运行时：本地开发建议 Node.js 20 LTS 或更新版本；阿里云部署步骤统一使用 Node.js 22 LTS
- Supabase：PostgreSQL、Auth、Storage（`@supabase/ssr`、`@supabase/supabase-js`）
- Markdown：`react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`katex`
- OpenAI 兼容 Chat Completions API（仅服务端调用；默认预设 DeepSeek，可切换预置服务商或自定义 Base URL、模型与 Key）
- 工具与测试：Node.js 脚本（ESM）、`pg`、`pdf-lib`、Vitest

```text
src/app/                  页面与 API 路由
  login/                  登录页与登录表单
  (app)/                  登录后页面：dashboard、textbook（含 textbook/notes/page.tsx 章节笔记页、
                          textbook/review）、search、literature、speaking、expressions、
                          interview（含 mistakes、mock、mock/[id]、mock/[id]/review）、settings
  api/                    ai/speaking、mock、mock/question、settings/ai-key、settings/backup、textbook/pdf
src/components/           通用 UI、AppShell、BrandMark、Markdown 渲染、Modal、口语反馈、表达收藏弹窗
src/lib/                  常量、日期/打卡纯函数（study.ts）、AI 提示与解析（ai.ts）、
                          AI 服务商预设/校验/来源解析（ai-config.ts）、
                          AI cookie 加密与解析（ai-key-crypto.ts、ai-key.ts）、
                          教材高亮纯函数与 rehype 插件（textbook-highlights.ts、rehype-textbook-highlights.ts）、
                          学习数据备份格式/校验（backup.ts）与备份服务端实现（backup-server.ts）、Supabase 客户端
content/                  speaking-questions.json、interview-questions.json、textbook-outline.json
supabase/migrations/      数据表、RLS、RPC、约束与触发器（按文件名顺序执行：202612260001_init.sql 初始化、202612260002_fix_review_flashcard.sql 闪卡函数修复、202612260003_textbook_highlights.sql 教材高亮、202612260004_backup_restore_support.sql 备份恢复支持）
scripts/                  apply-schema、seed-questions、build-textbook、import-textbook；scripts/lib/textbook-format.mjs 负责正文分段合并
tests/                    Vitest 单元测试（8 个文件：study、textbook-format、textbook-highlights、AI 返回解析与演示反馈、AI 服务商配置与回退、AI Key 加密、学习数据备份校验、0004 迁移静态约束）
docs/                     教材整理审计、内容复核、人工验收清单、QA 结果（QA-RESULT.md）
教材/                     本地原始 PDF、MinerU JSON、Markdown、派生正文与拆分 PDF（被 .gitignore 排除）
```

## 本地启动

本地开发建议使用 Node.js 20 LTS 或更新版本（部署服务器统一使用 Node.js 22 LTS，见“部署到阿里云”），并在项目根目录执行命令。

1. 安装依赖：

   ```powershell
   npm install
   ```

2. 复制 `.env.example` 为 `.env.local`，只在本机填写真实值。`.env.local` 已被 `.gitignore` 排除，不要提交、截图或发给别人。变量说明：

   | 变量 | 从哪里获取 / 默认值 | 用途与注意 |
   | --- | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API 的 Project URL | 浏览器端使用的 Supabase 地址；会进入前端代码，但地址本身可公开，权限由 RLS 控制。 |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 同上：anon / publishable key | 浏览器端公开 key，不是 service role。 |
   | `SUPABASE_SERVICE_ROLE_KEY` | 同上：service_role / secret key | **仅服务端与本地导入脚本使用**；生成 PDF 签名链接、导入题库/教材，以及派生站内 AI Key / 服务商配置 cookie 的加密密钥（HKDF-SHA256）。变更该值会使已保存的站内 Key 与配置失效。不要加 `NEXT_PUBLIC_` 前缀。 |
   | `SUPABASE_DB_URL` | Supabase → Connect → Postgres 连接串（Session pooler 或直连，含数据库密码，按连接串提示保留 `sslmode=require`） | **只用于本机执行 `npm run db:apply` 迁移**，不是应用运行时变量，也不要配置到阿里云或 Vercel 的应用环境。 |
   | `AI_API_KEY` | 任一所选服务商的 API Key | 可选，仅服务端；配置后优先于“设置”页保存的站内 Key，正式部署推荐使用。不要加 `NEXT_PUBLIC_` 前缀。 |
   | `AI_BASE_URL` | 默认 `https://api.deepseek.com` | 仅服务端；OpenAI 兼容 Base URL，应用会追加 `/chat/completions`，例如 `https://api.openai.com/v1`。只在 Key 来自环境变量时使用。 |
   | `AI_MODEL` | 默认 `deepseek-chat` | 仅服务端；模型名以所选服务商为准。 |
   | `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` | 旧版兼容别名 | 未设置对应的 `AI_*` 时作为回退；仍是仅服务端变量，新部署请改用 `AI_*`。 |
   | `AI_MOCK_RESPONSES` | `false`（默认） | `true` 只用于离线界面走查或自动化测试，会返回确定性的“演示反馈”；正常使用与生产必须为 `false`。 |
   | `SUPABASE_TEXTBOOK_BUCKET` | 可选，默认 `textbook-pdf` | 教材 PDF 的私有 bucket 名；如改名，本地导入和部署环境必须一致。 |

   只有 `NEXT_PUBLIC_SUPABASE_URL` 与 `NEXT_PUBLIC_SUPABASE_ANON_KEY` 使用 `NEXT_PUBLIC_` 前缀。任何 service role、数据库连接串或 AI 服务 API Key 都**不得**写成 `NEXT_PUBLIC_*`——这类变量会被打包进浏览器代码；也不要把真实密钥写进文档或 `.env.example`。

3. 初始化数据库。确保 Supabase 项目已创建、`.env.local` 已填好，然后任选一种：

   ```powershell
   npm run db:apply
   ```

   或在 Supabase SQL Editor **按文件名顺序**执行 `supabase/migrations/` 下全部 SQL（当前 0001 初始化 + 0002 闪卡函数修复 + 0003 教材高亮 + 0004 备份恢复支持），不可只执行 0001；`npm run db:apply` 会自动包含全部迁移。

   `db:apply` 会连接 `SUPABASE_DB_URL`，按文件名顺序执行 `supabase/migrations/` 下的 SQL。它面向首次初始化，**不承诺可重复执行**（未确认幂等）；如果在 SQL Editor 已经执行过或中途报错，请先核对数据库当前状态，不要盲目重跑。

4. 导入内置口语与面试题库：

   ```powershell
   npm run db:seed
   ```

   需要 `NEXT_PUBLIC_SUPABASE_URL` 与 `SUPABASE_SERVICE_ROLE_KEY`。脚本按 `id` upsert，当前题库为 24 道口语题、40 道面试题，并在末尾打印校验数量。

5. 整理并导入教材（会自动先执行 `content:build`）：

   ```powershell
   npm run db:import-textbook
   ```

   该命令由 `node scripts/build-textbook.mjs && node --env-file=.env.local scripts/import-textbook.mjs` 组成：先从本地 `教材/` 的 PDF 书签和 MinerU JSON 生成 `教材/derived/textbook.json` 等派生数据，再写入部/篇、章、节、知识卡，按章拆分 PDF、创建私有 bucket（若不存在）并上传，最后打印各表数量核对。

   `教材/` 被 `.gitignore` 排除，所以新克隆的仓库不会带原始教材。运行前请把原书 PDF、MinerU 输出的 `…（上）.json`、`…（中）.json`、`…（下）.json` 放入项目的 `教材/` 目录（当前本地文件名形如 `临床肿瘤学 第五版（上）.json`）。目录文件 `content/textbook-outline.json` 已随项目提供。

   以上三步也可以按顺序用 `npm run db:setup` 串联执行（`db:apply` → `db:seed` → `db:import-textbook`）。

6. 在 Supabase 控制台创建个人账号：Authentication → Users → 添加/创建用户，使用邮箱和密码；如项目开启了邮箱确认，请先确认该用户。然后关闭公开注册——在 Authentication 设置中关闭 `Allow new users to sign up`（不同版本控制台的位置可能略有差异，通常在 Sign In / Providers 或 User Signups 附近）。应用本身没有公开注册界面。

7. 启动开发服务器：

   ```powershell
   npm run dev
   ```

   打开 <http://localhost:3000>，使用上一步创建的邮箱密码登录。

8. （可选）登录后打开侧边栏“设置” `/settings`，选择服务商预设（DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义），填写 Base URL、模型与 API Key 并保存到当前浏览器；也可以在 `.env.local` 配置 `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL`（旧 `DEEPSEEK_*` 仍兼容）。站内 Key 与配置加密保存在当前浏览器的 HttpOnly cookie 中，有效期 30 天，不写入 Git、数据库或 localStorage；服务端环境变量优先。可在设置页点击“打开口语练习测试”验证反馈。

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
- 自动校验报告显示未发现缺节、空节或正文为空的知识点（`warnings` 为空）。这只说明结构层面的检查结果，不等于医学内容逐字校对；**MinerU OCR 可能仍有个别错字、漏字或符号错误，导入前后请抽查若干章节**，并以原书和导师意见为准。

## 隐私与安全

- **不入库的文件**：`.gitignore` 排除了 `.env.local`、`.env.*.local` 和整个 `教材/` 目录（原始 PDF、MinerU JSON、Markdown、派生正文、拆分 PDF），也排除 `_tools/`、`_cache/` 等本地临时产物。仓库里只应保留占位值的 `.env.example`；不要把真实密钥、教材原文或拆分 PDF 放进 Git、GitHub Desktop 的提交列表或公开网盘。
- **教材与章节 PDF**：原始教材留在本地 `教材/`；章节 PDF 另存于 Supabase Storage 的私有 bucket（默认 `textbook-pdf`，public 为 `false`）。页面的“PDF 参考”请求 `/api/textbook/pdf?chapter=ch-XX`，服务端先校验登录，再用 service role 生成约 1 小时有效的签名链接；未登录访问该 API 返回 401。不要把 bucket 改成公开。
- **RLS 隔离**：16 张应用表均启用 Row Level Security。笔记、闪卡及复习记录、教材高亮、文献记录、口语练习与表达、面试进度、导入的面试题、模拟场次均按 `auth.uid()` 限定为本人读写；教材内容与内置题库/口语题为登录后只读。匿名角色（anon）对应用表的相关权限已被收回。
- **密钥与访问边界**：`SUPABASE_SERVICE_ROLE_KEY`、数据库连接串及服务端 AI 服务 API Key（`AI_API_KEY`，兼容 `DEEPSEEK_API_KEY`）只放在本机或服务器的 `.env.local` / 受保护的进程环境变量（例如 systemd `EnvironmentFile`）；不要加 `NEXT_PUBLIC_` 前缀。AI 仅由 API 路由（`/api/ai/speaking`、`/api/mock/question`）在服务端调用配置的 OpenAI 兼容服务商，浏览器请求体不能指定 Key 或 Base URL。用户也可在登录后的“设置”页配置服务商：API Key 与 Base URL/模型仅通过同源请求提交给服务端，经 AES-256-GCM 加密后写入当前浏览器的 HttpOnly、SameSite=Lax、Path=/ cookie（30 天有效；Key cookie 为 `study_ai_key`，配置 cookie 为 `study_ai_config`），不写入 localStorage、数据库或 Git；接口只返回是否配置、来源、Base URL、模型与是否已保存 Key 的布尔值，不会返回 Key 明文或密文。加密密钥由 `SUPABASE_SERVICE_ROLE_KEY` 经 HKDF-SHA256 派生；该服务端密钥变更后旧 cookie 无法解密。请只填写可信的 Base URL——调用时 Key 会作为 `Authorization` 头发送给该地址。
- **`AI_MOCK_RESPONSES=true` 只用于离线走查**：此时口语反馈和模拟追问是固定的演示内容（页面会标注“演示反馈”），不调用真实模型且无需 Key；正常使用、演示给他人看和部署时都必须设为 `false`。
- **账号**：个人使用，应用不提供注册界面；务必在 Supabase Authentication 关闭公开注册，只使用你在控制台创建并确认过的邮箱密码账号。

## 常用脚本

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器（<http://localhost:3000>）。 |
| `npm run build` | 生产构建（Next.js）。 |
| `npm run start` | 启动已构建的生产服务器（可用 `-- -H 127.0.0.1 -p 3000` 指定监听地址和端口）。 |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`）。 |
| `npm test` | Vitest 单元测试（8 个测试文件：study、教材正文分段合并、教材高亮、AI 返回解析与演示反馈、AI 服务商配置与回退、AI Key 加密、学习数据备份校验、0004 迁移静态约束）。 |
| `npm run content:build` | 从本地 PDF 书签与 MinerU JSON 重新生成派生教材和审计报告。 |
| `npm run db:apply` | 使用 `SUPABASE_DB_URL` 应用 `supabase/migrations/` 中的 SQL。 |
| `npm run db:seed` | 把 `content/` 中内置口语题库与面试题库按 `id` upsert 到 Supabase。 |
| `npm run db:import-textbook` | 自动执行 `content:build`，再导入教材、拆分并上传章节 PDF 到私有 bucket。 |
| `npm run db:setup` | 依次执行 `db:apply`、`db:seed`、`db:import-textbook`。 |

## 验证方式

先在项目根目录执行自动化检查，再按 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 在真实环境逐项手工验收：

```powershell
npm run typecheck
npm test
npm run build
```

- 以上是**验证命令**，结果以当前环境实际输出为准；最近一次自动化与云端验收记录见 [docs/QA-RESULT.md](docs/QA-RESULT.md)。`npm test` 是单元测试，覆盖日期/补卡/连续天数、教材正文分段合并、教材高亮文本校验/匹配/rehype 渲染、AI 返回解析、演示反馈、AI 服务商预设/校验/来源优先级、`response_format` 回退与超时、AI Key 加密往返/篡改/错误密钥、学习数据备份的格式/字段白名单/唯一约束/预览摘要/历史文献恢复不再阻断/恢复顺序，以及 `202612260004` 迁移中 service_role 恢复路径与 `flashcard_reviews` DELETE policy 的静态约束等纯逻辑，不等同于端到端测试或真实外部 AI 联调。
- 真实 Supabase 的建表、Auth 登录、RLS、Storage 签名链接、教材与题库导入、备份恢复等已按 [docs/QA-RESULT.md](docs/QA-RESULT.md) 的记录在云端项目完成联调（2026-12-26）；真实外部 AI 尚未验证，AI 走查使用 mock 或本地 OpenAI 兼容 mock。仍可按 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 在真实环境复验，并完成阿里云部署后的检查。
- 复核参考题目的内容时，请看 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md)；它记录了初始题库尚未经过导师/执业医师审阅。

## 部署到阿里云（尚未执行）

> **状态：源码已推送 GitHub，服务器尚未部署。** 以下以阿里云 ECS / 轻量应用服务器（Ubuntu 22.04/24.04）为例，使用 Nginx 反向代理与 systemd 守护；`<你的域名>` 等占位符请替换为实际值。本文档不虚构服务器 IP、域名、线上账号或已部署结果。

### 1. 准备与数据库

- 服务器建议 2 核 2 GB 内存、20 GB 磁盘起；安全组 / 防火墙入方向放行 TCP 22（SSH）、80、443。中国大陆地域的服务器绑定域名对外提供网站前，需先完成 ICP 备案；把域名解析到服务器公网 IP 后再申请 HTTPS 证书。临时可用 `http://<服务器公网IP>:3000` 直连验证，但不要长期放行 3000 端口。
- 已有 Supabase 项目与个人登录账号，并完成数据库、题库、教材导入。**全新数据库**首次部署时：在 Supabase SQL Editor **按文件名顺序**执行 `supabase/migrations/` 的 0001 初始化 → 0002 闪卡函数修复 → 0003 教材高亮 → 0004 备份恢复支持（不可只执行 0001），或在本机填好 `SUPABASE_DB_URL` 后执行 `npm run db:apply`（面向首次初始化，不承诺幂等，不要盲目重跑）；然后在持有原始教材的机器上执行 `npm run db:seed` 和 `npm run db:import-textbook`。**已有数据库不要重复执行迁移或导入。** `SUPABASE_DB_URL` 只用于迁移，不是运行时必需，不要配置到应用运行环境。教材原始文件不在公开仓库，`教材/` 不要提交。

### 2. 安装 Node.js 22 并拉取 GitHub 代码

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx certbot python3-certbot-nginx
node -v    # 应显示 v22.x

sudo mkdir -p /opt/fushi && sudo chown "$USER":"$USER" /opt/fushi
git clone https://github.com/LuLu3103/fushi.git /opt/fushi
cd /opt/fushi
```

仓库是公开的，不需要把 GitHub token 写入服务器。以后更新：`cd /opt/fushi && git pull --ff-only && npm ci && npm run build`，再重启服务。

### 3. 配置运行环境变量（不提交）

```bash
cd /opt/fushi
cp .env.example .env.local
chmod 600 .env.local
nano .env.local
```

至少填写 `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 和 `AI_MOCK_RESPONSES=false`；各变量含义与获取位置见“本地启动”的变量表。`SUPABASE_SERVICE_ROLE_KEY` 仅服务端使用；它也是站内 AI 配置 cookie 的加密派生材料，变更后已保存的站内配置会失效。`NEXT_PUBLIC_*` 会编入前端构建产物，修改后要重新 `npm run build`。

AI 配置二选一：在 `.env.local` 设置 `AI_API_KEY`（及可选的 `AI_BASE_URL`、`AI_MODEL`，兼容旧 `DEEPSEEK_*`），由服务端统一使用；或留空，登录后到“设置”页选择预置/自定义 OpenAI 兼容服务商，Key 与配置加密保存在当前浏览器的 30 天 HttpOnly cookie 中。不要把任何密钥写成 `NEXT_PUBLIC_*`，不要提交 `.env.local`。`SUPABASE_TEXTBOOK_BUCKET` 可选（默认 `textbook-pdf`），若自定义需与教材导入时一致。`SUPABASE_DB_URL` 只用于迁移、不是运行时必需：服务器上的 `.env.local` 不需要填写，建议删掉从示例复制的该占位行，也不要配置到应用环境。Next.js 会自动读取 `.env.local`；如用 systemd，也可加 `EnvironmentFile=/opt/fushi/.env.local` 显式注入同一份变量。

### 4. 安装依赖、构建并试运行

```bash
cd /opt/fushi
npm ci
npm run build
npm run start -- -H 127.0.0.1 -p 3000
```

`npm run start` 是前台试运行：另开一个 SSH 终端执行 `curl -I http://127.0.0.1:3000/login`，确认有响应后回到原终端按 `Ctrl+C` 停止，再交给守护进程。生产环境必须保持 `AI_MOCK_RESPONSES=false`。

### 5. 用 systemd 守护

创建 `/etc/systemd/system/fushi.service`：

```ini
[Unit]
Description=Fushi Next.js app
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/fushi
Environment=NODE_ENV=production
EnvironmentFile=/opt/fushi/.env.local
ExecStart=/usr/bin/npm run start -- -H 127.0.0.1 -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

然后启用并检查：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now fushi
sudo systemctl status fushi --no-pager
curl -I http://127.0.0.1:3000/login
```

以上示例以 root 身份运行服务，便于首次照做；长期使用建议在 `[Service]` 增加普通部署用户（如 `User=ubuntu`），并确保该用户能读取 `/opt/fushi` 与 `.env.local`。也可用 PM2 代替，启动命令相同（`npm run start -- -H 127.0.0.1 -p 3000`），并设置 `pm2 save`、`pm2 startup` 保证重启后恢复。查看日志：`sudo journalctl -u fushi -f`。

### 6. Nginx 反向代理与 HTTPS

1. 把域名的 DNS A 记录指向服务器公网 IP（有 IPv6 可加 AAAA）。
2. 新建 `/etc/nginx/sites-available/fushi`，写入：

   ```nginx
   server {
       listen 80;
       listen [::]:80;
       server_name <你的域名>;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```

3. 启用站点并申请证书（Certbot 会改写配置、自动跳转 HTTPS 并设置续期）：

   ```bash
   sudo ln -s /etc/nginx/sites-available/fushi /etc/nginx/sites-enabled/fushi
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d <你的域名>
   sudo certbot renew --dry-run
   ```

   如果服务器启用了 ufw，执行 `sudo ufw allow 'Nginx Full'`。阿里云安全组入方向放行 TCP 80/443；HTTPS 验证通过后，关闭临时放行的 3000 端口。也可用 Caddy 等反向代理替代 Nginx，由它自动申请证书；反向代理必须传递 `X-Forwarded-Proto`，站内 AI 配置 cookie 才能正确带 `Secure`。

### 7. Supabase Authentication URL 设置

在 Supabase → Authentication → URL Configuration：Site URL 设为 `https://<你的域名>`；Redirect URLs 加入 `https://<你的域名>/**`，本地开发保留 `http://localhost:3000/**`。再次确认邮箱密码 provider 已启用、公开注册（Allow new users to sign up）已关闭、个人账号已创建并按要求确认。

### 8. 部署后检查

- `https://<你的域名>` 能跳转 `/login`；用 Supabase 中的个人账号登录进入首页；隐身窗口直接访问 `/dashboard` 仍跳转登录页。
- 抽查首页四个任务、教材与正文高亮、`/textbook/notes` 章节笔记、搜索、闪卡三按钮、文献日历/补卡、口语与表达、面试刷题/错题本、模拟三轮追问与复盘；设置页可保存/清除 AI 配置、能看到备份预览（不要随意对真实数据执行覆盖恢复）。
- “PDF 参考”能打开；未登录调用 `/api/textbook/pdf?chapter=ch-01` 返回 401；Storage bucket 保持私有，签名链接约 1 小时过期。
- AI 返回的是真实内容（`AI_MOCK_RESPONSES=false`）且已配置可用服务商；如提示未配置，检查 `.env.local` 的 `AI_API_KEY`（及兼容的 `DEEPSEEK_*`）后 `sudo systemctl restart fushi`，或确认登录用户已在“设置”页保存配置。**真实外部 AI 服务本轮未验证，请以你的服务商实际返回为准；`AI_MOCK_RESPONSES=true` 只用于走查，生产必须为 `false`。**
- 在服务器上确认 `git ls-files .env.local 教材` 输出为空（两者均被 `.gitignore` 排除）；`git status --short` 为空；公开注册保持关闭。

### 可选：Vercel（非当前推荐前提）

如果之后仍想使用 Vercel，可把 GitHub 仓库导入 Vercel：Framework Preset 选 Next.js，根目录为含 `package.json` 的项目根目录，Build Command 为 `npm run build`，Install Command 用 `npm ci` 或默认。在 Project Settings → Environment Variables 配置与上面相同的运行时变量（**不要配置 `SUPABASE_DB_URL`**；`AI_MOCK_RESPONSES=false`；`NEXT_PUBLIC_*` 修改后需重新部署）。然后在 Supabase Authentication 把 Site URL / Redirect URLs 换成实际的 Vercel 域名；Vercel 使用 HTTPS，站内 cookie 会自动带 `Secure`。数据库迁移与题库/教材导入仍需按上文在首次部署前完成；Vercel 只是备选，阿里云方案不需要 Vercel 账号。

## 已知边界

- 医学内容与 AI 输出只用于备考辅助：AI 可能出错、遗漏或滞后于最新指南；教材整理也可能遗留 OCR 错误。请以原书、现行指南、药品说明书与导师/上级医师意见为准，**不替代临床决策**。
- 初始口语与面试题库由 AI 助手自编，尚未经过执业医师或肿瘤学导师人工审阅；使用前请按 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md) 复核。
- 不做综合评分、排名或通过率预测；口语反馈中的“内容完整性”“连贯性”1–5 分只是训练参考，不是考试成绩。
- 口语只支持文字输入：没有录音、语音转写或发音评分；参考范文是固定文本，不要求逐字背诵。
- 文献模块仅记录日期、题目、文献 ID（及补卡备注）；不保存原文/译文，不做 AI 翻译、翻译评分或 PDF 自动解析。
- 不提供站内 PDF 上传、解析或全文检索；插图不进入知识卡正文，表格与公式按整理结果展示，需回看章 PDF 的原书页面辅助学习。
- 面试题支持 JSON 批量导入并在导入前预览；口语题库目前没有站内批量导入界面，更新口语题请修改 `content/speaking-questions.json` 后执行 `npm run db:seed`。`db:seed` 只做 upsert：从 JSON 中删题不会自动删除数据库中旧的同 id 记录。
- 仓库内自动化测试目前只有单元测试；2026-12-26 的真实 Supabase 与浏览器验收记录见 [docs/QA-RESULT.md](docs/QA-RESULT.md)，真实外部 AI 服务与阿里云部署尚未验证。
- 学习数据备份只包含当前账号的 11 张业务表，不含 API Key、cookie、登录凭据与共享教材/题库；恢复是覆盖式、非原子的“快照 + 补偿回滚”，跨标签页并发写入不受保护；历史文献打卡的恢复依赖 `202612260004` 迁移（详见“系统设置”中的“数据备份与恢复”）。
- 站内保存的 AI Key 与 Base URL/模型配置只属于当前浏览器的 30 天 cookie：清除浏览器数据、更换浏览器或服务端 `SUPABASE_SERVICE_ROLE_KEY` 变更后需重新填写；如配置了服务端 `AI_API_KEY`（兼容 `DEEPSEEK_API_KEY`），环境变量始终优先。
- 教材与拆分 PDF 仅供个人学习使用，受版权保护；不要公开传播、再分发，或上传到公开仓库、公开网盘与公开的 Storage bucket。
