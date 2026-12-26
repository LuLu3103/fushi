# 复试备考系统 · 临床肿瘤学复试备考

> 把《临床肿瘤学》教材精读、英文文献打卡、复试英语口语与模拟面试，收进一个每天能闭环的个人备考工作台。

**当前状态：本地开发完成；尚未推送到 GitHub，也尚未部署。** 推送与部署会在你确认后再执行。云端建表、题库与教材导入、AI 真实反馈联调，需要你先在本机 `.env.local` 中填好自己的 Supabase 凭据，并完成下方“本地启动”；AI 服务配置可写在服务端环境变量，也可以在登录后的“设置”页选择 DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义的 OpenAI 兼容服务商。本文档不提供、也不虚构任何线上 URL 或账号；测试、构建与云端联调是否通过，请以你实际运行的结果为准。

## 功能总览

四个模块独立可用，首页只做汇总与入口，不强制统一打卡。

**登录与首页**

- 邮箱密码登录（Supabase Auth）；未登录访问受保护页面会跳转 `/login`，登录后回到原页面或 `/dashboard`。登录页没有公开注册入口。
- 首页：今日任务（教材闪卡待复习数、文献今日是否已打卡、口语今天是否练过、面试今天是否完成过模拟）、今日完成度、连续打卡天数、本周四模块学习热力图、四个模块入口。
- 侧边导航：今日首页、教材精读、闪卡复习、文献打卡、口语练习、表达积累、刷题训练、错题本、模拟面试、设置。

**系统设置 `/settings`**

- 可配置任意 OpenAI 兼容的 AI 服务商：预设含 DeepSeek、OpenAI、通义千问 / 阿里云百炼、智谱 BigModel、Kimi / 月之暗面、硅基流动与“自定义”。预设只填入 Base URL 与常用模型，实际可用模型以服务商为准；也可手动填写 Base URL、模型。
- API Key 密码输入框可显示/隐藏；已保存过 Key 时留空表示只更新 Base URL 与模型，填写新 Key 才会覆盖；页面只展示当前配置来源，不读取或回显已有 Key。
- 校验：Base URL 须为 http/https 地址（允许 localhost，最多 2048 个字符，不支持 query、锚点或内嵌账号密码），模型 1–120 个字符且不能含换行，API Key 8–300 个字符且不能含空格或换行；应用会在 Base URL 后追加 `/chat/completions`。
- 站内配置经服务端 AES-256-GCM 加密，写入 HttpOnly、SameSite=Lax、Path=/ 的 `study_ai_key`（API Key）与 `study_ai_config`（Base URL 与模型，不含 Key）cookie，有效期 30 天；`Secure` 仅在 HTTPS 时设置，兼容本地 HTTP 开发。两类 cookie 的加密密钥与 AAD 按用途分离。
- 生效优先级：`AI_MOCK_RESPONSES=true`（演示模式）→ 服务端 `AI_API_KEY`（兼容旧 `DEEPSEEK_API_KEY`）→ 当前浏览器保存的加密 cookie → 未配置。环境变量优先，正式部署推荐在 Vercel 环境变量设置 `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL`。Key 来自 cookie 时，Base URL 与模型只使用同一浏览器保存的 cookie 配置（旧版只有 `study_ai_key` 时回退 DeepSeek 默认值），不会被 `.env.local` 的 `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` 覆盖。
- 若服务商不接受 `response_format: {"type":"json_object"}`：首次请求返回 400/422 或错误明确提示不支持时，自动去掉该字段重试一次，仍使用原有 JSON 提取与校验；其他错误不重试，整体超时 50 秒。
- 清除浏览器数据、更换浏览器或服务端 `SUPABASE_SERVICE_ROLE_KEY` 变更后，已保存的 cookie 会失效，需要重新填写。页面提供“打开口语练习测试”的快捷入口。

**数据备份与恢复（设置页下方）**

- 导出：在设置页“数据备份与恢复”卡片点击“导出全部学习数据”，调用 `GET /api/settings/backup`（需登录）并下载 `fushi-backup-YYYYMMDD-HHmm.json`（上海时间）；单个文件上限 20 MB。JSON 结构为 `{ app: "复试备考系统", version: 1, exportedAt, tables }`，`tables` 包含 11 张表：`chapter_notes`、`flashcards`、`flashcard_reviews`、`textbook_highlights`、`literature_records`、`speaking_attempts`、`expressions`、`interview_questions`（仅 `owner_id = 当前用户` 的自导入题）、`interview_progress`、`mock_sessions`、`mock_session_questions`。查询都带当前登录用户上下文（RLS），按归属列过滤并按稳定排序 `range` 分页直到取完。
- 不包含：API Key、cookie、密码/登录凭据、共享教材（`textbook_*`）、口语题库（`speaking_questions`）、内置面试题（`owner_id is null`）以及其他用户的数据。导入不会修改 AI 配置（`study_ai_key`、`study_ai_config` cookie）或登录状态。
- 导入：点击“选择备份文件”（`<input type="file" accept="application/json,.json">`）先在浏览器本地解析并显示导出时间、各表行数与总量；勾选“我已了解……”并二次确认后，才 `POST /api/settings/backup`（请求体即备份 JSON）。服务端校验登录、20 MB 大小、JSON 结构、`app`、`version = 1`、`exportedAt`、数据表白名单（11 张且缺一不可）、各表行数（单表 100,000 / 总计 300,000 上限）、字段白名单与类型/枚举/范围/长度、表内唯一键及备份内部引用；未知表、未知字段、未知版本都会以中文错误拒绝。`user_id` / `owner_id` 一律忽略并改写为当前登录用户。
- 恢复语义：覆盖当前账号的上述 11 张表（保留原 `id` 与关联关系，包括自导入题的外键关系），不触碰内置题库、共享内容、登录账号。服务端先抓取一份与导出相同的当前快照；删除按“子表→父表”、写入按“父表→子表”；写完后逐表核对行数。任何一步失败都会尝试用快照回滚并返回 `rolledBack` 状态；回滚也失败时会明确提示当前数据可能不完整。它是“完整校验 + 快照 + 补偿回滚”，**不是数据库事务**；恢复期间请不要在其它标签页写入数据。
- 数据库支持（使用恢复前请先应用 [202612260004_backup_restore_support.sql](supabase/migrations/202612260004_backup_restore_support.sql)，位于 0001..0003 之后）：`literature_records` 的删除、写入与失败回滚由服务端使用 `SUPABASE_SERVICE_ROLE_KEY` 的 service role 客户端执行，走 `validate_literature_record()` 中仅 `auth.role() = 'service_role'` 可用的专用恢复路径（仍校验 `user_id` 非空、trim `title` / `literature_id`、设置 `updated_at = now()`），因此任意历史日期及备份中原有的 `is_makeup` / `makeup_note` 都能原样恢复；普通登录用户的当天打卡与补卡规则不变。该服务端客户端严格限定 `.eq("user_id", 当前登录用户)`，且只用于这一张表。同一迁移还为 `flashcard_reviews` 补充了“仅本人可删除”的 RLS DELETE policy，恢复时该表与其余表一样使用登录用户客户端（JWT + RLS）清理自己的旧记录。其余表全部走用户上下文 RLS。未配置 `SUPABASE_SERVICE_ROLE_KEY` 时，恢复会在任何改动之前返回 503；导出不需要该 key。
- 已知限制：恢复仍是“完整校验 + 快照 + 补偿回滚”，**不是数据库事务**；如果同一账号在恢复期间通过其它标签页并发写入，这些写入不在快照与回滚保护范围内，请不要在恢复期间写入数据。写入文献记录时触发器会把 `updated_at` 设为恢复（或回滚）时刻的 `now()`，不保留备份中的 `updated_at`；文献记录不再因历史日期或补卡规则被恢复预检阻断。未应用 `202612260004` 的数据库仍会复现历史文献打卡被旧触发器拒绝、`flashcard_reviews` 无法被本人删除的问题。单个备份文件最大 20 MB；超过导出上限时接口返回错误而不是生成无法导入的文件。

**教材学习**

- 四级结构：部/篇 → 章 → 节 → 知识点卡片；可折叠章节树、当前节高亮。章节边界来自 PDF 书签；第一章使用“全章内容”虚拟节承托，不猜节名。
- 知识卡按分组展示，保留组标题、组导语和卡片的原书页码；正文为 Markdown，支持 GFM 表格与 KaTeX 公式。分组标题不单独成卡；没有数字编号的中文一级标题会自适应成卡。
- 章节笔记：一章一条，Markdown 编辑与预览；可保存、导出 `.md`、选择 `.md` 导入并确认覆盖当前章节的已保存笔记。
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
- Supabase：PostgreSQL、Auth、Storage（`@supabase/ssr`、`@supabase/supabase-js`）
- Markdown：`react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`katex`
- OpenAI 兼容 Chat Completions API（仅服务端调用；默认 DeepSeek，可切换其他服务商）
- 工具与测试：Node.js 脚本（ESM）、`pg`、`pdf-lib`、Vitest

```text
src/app/                  页面与 API 路由
  login/                  登录页与登录表单
  (app)/                  登录后页面：dashboard、textbook、textbook/review、search、
                          literature、speaking、expressions、interview、interview/mistakes、
                          interview/mock、interview/mock/[id]、review、settings
  api/                    ai/speaking、mock、mock/question、settings/ai-key、settings/backup、textbook/pdf
src/components/           通用 UI、AppShell、Markdown 渲染、口语反馈、表达收藏弹窗
src/lib/                  常量、日期/打卡纯函数（study.ts）、AI 提示与解析（ai.ts）、
                          AI 服务商预设/校验/来源解析（ai-config.ts）、
                          AI cookie 加密与解析（ai-key-crypto.ts、ai-key.ts）、
                          学习数据备份格式/校验（backup.ts）与备份服务端实现（backup-server.ts）、Supabase 客户端
content/                  speaking-questions.json、interview-questions.json、textbook-outline.json
supabase/migrations/      数据表、RLS、RPC、约束与触发器（按文件名顺序执行：202612260001_init.sql 初始化、202612260002_fix_review_flashcard.sql 闪卡函数修复、202612260003_textbook_highlights.sql 教材高亮、202612260004_backup_restore_support.sql 备份恢复支持）
scripts/                  apply-schema、seed-questions、build-textbook、import-textbook 及 scripts/lib
tests/                    Vitest 单元测试（study.ts、AI 返回解析与演示反馈、AI 服务商配置与回退、AI Key 加密、学习数据备份校验）
docs/                     教材整理审计、内容复核、人工验收清单
教材/                     本地原始 PDF、MinerU JSON、Markdown、派生正文与拆分 PDF（被 .gitignore 排除）
```

## 本地启动

建议使用 Node.js 20 LTS 或更新版本，并在项目根目录执行命令。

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
   | `SUPABASE_DB_URL` | Supabase → Connect → Postgres 连接串（Session pooler 或直连，含数据库密码，按连接串提示保留 `sslmode=require`） | **只用于本地 `npm run db:apply`**，不要放到 Vercel，也不是运行时变量。 |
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
- **参考文献列表排除**，不进入知识卡。
- **插图不进入站内正文**；遇到以图表或图片为主的卡，页面会提示通过“PDF 参考”回看原书页码。
- **表格转 Markdown**，**公式用 KaTeX** 渲染；公式的上下标、符号仍可能受 OCR 或解析质量影响。
- 自动校验报告显示未发现缺节、空节或正文为空的知识点（`warnings` 为空）。这只说明结构层面的检查结果，不等于医学内容逐字校对；**MinerU OCR 可能仍有个别错字、漏字或符号错误，导入前后请抽查若干章节**，并以原书和导师意见为准。

## 隐私与安全

- **不入库的文件**：`.gitignore` 排除了 `.env.local`、`.env.*.local` 和整个 `教材/` 目录（原始 PDF、MinerU JSON、Markdown、派生正文、拆分 PDF），也排除 `_tools/`、`_cache/` 等本地临时产物。仓库里只应保留占位值的 `.env.example`；不要把真实密钥、教材原文或拆分 PDF 放进 Git、GitHub Desktop 的提交列表或公开网盘。
- **教材与章节 PDF**：原始教材留在本地 `教材/`；章节 PDF 另存于 Supabase Storage 的私有 bucket（默认 `textbook-pdf`，public 为 `false`）。页面的“PDF 参考”请求 `/api/textbook/pdf?chapter=ch-XX`，服务端先校验登录，再用 service role 生成约 1 小时有效的签名链接；未登录访问该 API 返回 401。不要把 bucket 改成公开。
- **RLS 隔离**：15 张应用表均启用 Row Level Security。笔记、闪卡及复习记录、文献记录、口语练习与表达、面试进度、导入的面试题、模拟场次均按 `auth.uid()` 限定为本人读写；教材内容与内置题库/口语题为登录后只读。匿名角色（anon）对应用表的相关权限已被收回。
- **密钥与访问边界**：`SUPABASE_SERVICE_ROLE_KEY`、数据库连接串及服务端 AI 服务 API Key（`AI_API_KEY`，兼容 `DEEPSEEK_API_KEY`）只放在本机 `.env.local` 或 Vercel 服务端环境变量；不要加 `NEXT_PUBLIC_` 前缀。AI 仅由 API 路由（`/api/ai/speaking`、`/api/mock/question`）在服务端调用配置的 OpenAI 兼容服务商，浏览器请求体不能指定 Key 或 Base URL。用户也可在登录后的“设置”页配置服务商：API Key 与 Base URL/模型仅通过同源请求提交给服务端，经 AES-256-GCM 加密后写入当前浏览器的 HttpOnly、SameSite=Lax、Path=/ cookie（30 天有效；Key cookie 为 `study_ai_key`，配置 cookie 为 `study_ai_config`），不写入 localStorage、数据库或 Git；接口只返回是否配置、来源、Base URL、模型与是否已保存 Key 的布尔值，不会返回 Key 明文或密文。加密密钥由 `SUPABASE_SERVICE_ROLE_KEY` 经 HKDF-SHA256 派生；该服务端密钥变更后旧 cookie 无法解密。请只填写可信的 Base URL——调用时 Key 会作为 `Authorization` 头发送给该地址。
- **`AI_MOCK_RESPONSES=true` 只用于离线走查**：此时口语反馈和模拟追问是固定的演示内容（页面会标注“演示反馈”），不调用真实模型且无需 Key；正常使用、演示给他人看和部署时都必须设为 `false`。
- **账号**：个人使用，应用不提供注册界面；务必在 Supabase Authentication 关闭公开注册，只使用你在控制台创建并确认过的邮箱密码账号。

## 常用脚本

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器（<http://localhost:3000>）。 |
| `npm run build` | 生产构建（Next.js）。 |
| `npm run start` | 启动已构建的生产服务器。 |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`）。 |
| `npm test` | Vitest 单元测试（study.ts、AI 返回解析、演示反馈、AI 服务商配置与回退、AI Key 加密、学习数据备份校验等）。 |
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

- 以上是**验证命令**，不是“已通过”的结论；结果以你本地实际输出为准。`npm test` 是单元测试，覆盖日期/补卡/连续天数、AI 返回解析、演示反馈、AI 服务商预设/校验/来源优先级、`response_format` 回退与超时、AI Key 加密往返/篡改/错误密钥、学习数据备份的格式/字段白名单/唯一约束/预览摘要/历史文献恢复不再阻断/恢复顺序，以及 `202612260004` 迁移中 service_role 恢复路径与 `flashcard_reviews` DELETE policy 的静态约束等纯逻辑，不等同于端到端测试或云端联调。
- 真正验证 Supabase 建表、Auth 登录、RLS、Storage 签名链接、教材与题库导入以及 AI 真实反馈，必须在 `.env.local` 填好凭据后按“本地启动”导入数据，并完成 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 中的清单（尤其是“待填环境后云端联调”一节）。
- 复核参考题目的内容时，请看 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md)；它记录了初始题库尚未经过导师/执业医师审阅。

## 部署（待确认后执行）

> **以下步骤现在尚未执行，只在用户确认后才进行。** 没有实际部署地址、线上账号或已勾选的部署结果；请不要在文档或仓库中编造它们。

### 1. 推送到 GitHub

1. 提交前确认待提交内容中不包含 `.env.local`、`教材/`、构建缓存或任何密钥；`.env.example` 只有占位符。可用 `git status --ignored` 或 GitHub Desktop 的 Changes 列表核对。
2. 若项目还没有 Git 仓库，可按以下顺序执行（在项目根目录）：

   ```powershell
   git init
   git add .
   git status
   git commit -m "Initial commit: 复试备考系统 · 临床肿瘤学复试备考"
   ```

   在 GitHub 创建空仓库（建议 Private），按 GitHub 给出的地址添加 remote 后推送，例如 `git remote add origin <你的仓库地址>`、`git push -u origin main`。分支名以你的本地仓库和 GitHub 默认分支为准。
3. 也可用 GitHub Desktop：添加本地仓库、检查 Changes 列表、写提交说明并 Publish repository。**同样必须先确认 `.env.local` 与 `教材/` 不在提交列表中。**

### 2. 导入 Vercel

1. 在 Vercel 中 Import Git Repository，选择刚推送的仓库；Framework Preset 选 Next.js；Build Command 填 `npm run build`；Install Command 使用默认的 `npm install`；根目录保持含 `package.json` 的项目根目录。
2. 在 Project Settings → Environment Variables 中配置（Production；如需 Preview 部署可同样配置）：
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `AI_API_KEY`
   - `AI_BASE_URL`
   - `AI_MODEL`
   - `AI_MOCK_RESPONSES=false`
   - `SUPABASE_TEXTBOOK_BUCKET`（可选；默认 `textbook-pdf`，若自定义必须和已导入的 bucket 一致）

   `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` 在服务端环境变量中配置后优先于站内配置，正式部署推荐设置；旧部署仍可使用兼容别名 `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL`，建议逐步改名。`SUPABASE_SERVICE_ROLE_KEY` 同时也是站内 cookie 加密密钥的派生材料，变更它会让已保存的站内 Key 与配置失效。未配置 `AI_API_KEY`（及兼容的 `DEEPSEEK_API_KEY`）时，已登录用户仍可在“设置”页选择任意 OpenAI 兼容服务商并在各自浏览器加密保存；Vercel 需使用 HTTPS 访问，cookie 会自动带 `Secure`。

3. **不要把 `SUPABASE_DB_URL` 放进 Vercel**（除非你明确要在 CI 中执行数据库迁移；默认不需要）。数据库迁移是本地或一次性的控制台操作：在本地执行 `npm run db:apply`，或在 Supabase SQL Editor **按文件名顺序**执行 `supabase/migrations/` 下全部迁移（当前 0001 初始化 + 0002 闪卡函数修复 + 0003 教材高亮 + 0004 备份恢复支持），不可只执行 0001。
4. `NEXT_PUBLIC_*` 的值会进入前端构建产物；若之后修改，需要重新部署让其生效。不要为了“让它能用”而把服务端密钥改成 `NEXT_PUBLIC_` 变量或写到客户端代码里。

### 3. Supabase Authentication URL 设置

在 Supabase → Authentication → URL Configuration：

- Site URL 设为你的 Vercel 生产站点地址（使用控制台实际给出的域名）；
- Redirect URLs 添加生产域名下的地址，例如 `https://<你的生产域名>/**`；本地开发保留 `http://localhost:3000/**` 或按控制台要求填写；
- 再次确认邮箱密码 provider 已启用、公开注册（Allow new users to sign up）已关闭、个人账号已创建并可按要求确认邮箱。

### 4. 部署后检查

- 能打开你的 Vercel 站点并跳转 `/login`；用 Supabase 中创建的个人账号登录后进入首页；隐身窗口直接访问 `/dashboard` 仍会跳转登录页。
- 抽查首页四个任务、教材目录与知识卡、搜索、章节笔记、闪卡三按钮、文献日历/补卡、口语真实反馈与历史、面试刷题/错题本、模拟设置与三轮追问、复盘与历史记录。
- 章 PDF 能通过“PDF 参考”打开；未登录调用 `/api/textbook/pdf?chapter=ch-01` 返回 401；Storage bucket 保持私有，签名链接仍在 1 小时左右过期。
- 口语与面试追问返回的是真实 AI 内容（`AI_MOCK_RESPONSES=false`）；如提示 AI 服务未配置，检查 Vercel 的 `AI_API_KEY`（或兼容的 `DEEPSEEK_API_KEY`）环境变量后重新部署，或确认登录用户已在“设置”页保存了 Key 与 Base URL/模型。
- 再次确认 `教材/` 与 `.env.local` 没有出现在 GitHub 仓库或 Vercel 构建产物中；公开注册保持关闭。
- 完成部署侧的 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 待云端联调项。若尚未完成，请把状态视为“尚未部署”，不要对外宣称已上线。

## 已知边界

- 医学内容与 AI 输出只用于备考辅助：AI 可能出错、遗漏或滞后于最新指南；教材整理也可能遗留 OCR 错误。请以原书、现行指南、药品说明书与导师/上级医师意见为准，**不替代临床决策**。
- 初始口语与面试题库由 AI 助手自编，尚未经过执业医师或肿瘤学导师人工审阅；使用前请按 [docs/CONTENT-REVIEW.md](docs/CONTENT-REVIEW.md) 复核。
- 不做综合评分、排名或通过率预测；口语反馈中的“内容完整性”“连贯性”1–5 分只是训练参考，不是考试成绩。
- 口语只支持文字输入：没有录音、语音转写或发音评分；参考范文是固定文本，不要求逐字背诵。
- 文献模块仅记录日期、题目、文献 ID（及补卡备注）；不保存原文/译文，不做 AI 翻译、翻译评分或 PDF 自动解析。
- 不提供站内 PDF 上传、解析或全文检索；插图不进入知识卡正文，表格与公式按整理结果展示，需回看章 PDF 的原书页面辅助学习。
- 面试题支持 JSON 批量导入并在导入前预览；口语题库目前没有站内批量导入界面，更新口语题请修改 `content/speaking-questions.json` 后执行 `npm run db:seed`。`db:seed` 只做 upsert：从 JSON 中删题不会自动删除数据库中旧的同 id 记录。
- 自动测试目前是单元测试，不含浏览器端到端测试；真实 Supabase、AI 服务商与部署环境需要按上文步骤完成联调。
- 学习数据备份只包含当前账号的 11 张业务表，不含 API Key、cookie、登录凭据与共享教材/题库；恢复是覆盖式、非原子的“快照 + 补偿回滚”，跨标签页并发写入不受保护；历史文献打卡的恢复依赖 `202612260004` 迁移（详见“系统设置”中的“数据备份与恢复”）。
- 站内保存的 AI Key 与 Base URL/模型配置只属于当前浏览器的 30 天 cookie：清除浏览器数据、更换浏览器或服务端 `SUPABASE_SERVICE_ROLE_KEY` 变更后需重新填写；如配置了服务端 `AI_API_KEY`（兼容 `DEEPSEEK_API_KEY`），环境变量始终优先。
- 教材与拆分 PDF 仅供个人学习使用，受版权保护；不要公开传播、再分发，或上传到公开仓库、公开网盘与公开的 Storage bucket。
