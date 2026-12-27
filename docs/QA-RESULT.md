# 真实 Supabase + 前端验收报告

- 验收日期：2026-12-26（Asia/Shanghai）
- 结论：数据层与 8 项关键前端流程均通过；验收中发现并修复 1 个云端 `review_flashcard` 函数 bug，用户已将其应用到云端并复测通过。真实 DeepSeek 未验证（本次使用 AI mock）。
- 未执行 push、部署，未使用 DB URL 或 service key 执行 DDL。

## 验收环境

- 本地：Windows，Node v26.15.1，Next.js 15.5.31；`npm run build` 后用两个 `next start` 进程分别监听 `127.0.0.1:3137`（子进程环境 `AI_MOCK_RESPONSES=true`）与 `127.0.0.1:3138`（`AI_MOCK_RESPONSES=false`，仅用于设置页验收），未改 `.env.local`。
- 云端：真实 Supabase study-project；服务端使用 `.env.local` 的 URL、publishable key、service role key。RLS 验证用 publishable key 的匿名/登录客户端；临时用户创建、计数核对和删除用 service key。
- 浏览器：系统 Chrome 159.0.8154.108（headless），`playwright-core` 仅临时安装在 `_qa_tmp`，验收后已删除。
- 验收数据：`202612260001_init.sql` 与 `202612260002_fix_review_flashcard.sql` 均已应用到云端；教材、题库和私有 PDF 使用既有导入数据。

## B. 数据层验收（真实 Supabase）

最终一轮：**91 项断言通过、0 失败**。首轮 83 通过 / 8 失败，8 个失败全部由下述 `review_flashcard` bug 引起；修复并应用云端迁移后复测 91/91 通过。

- **登录与内容计数**：用 service key 创建 `qa-…@example.org` 临时用户（随机密码、`email_confirm:true`，密码不落盘、不输出），再用 publishable key 的匿名客户端 `signInWithPassword` 登录成功。登录用户读取：`textbook_parts=2`、`textbook_chapters=21`、`textbook_sections=89`、`textbook_cards=1560`、`speaking_questions=24`、`interview_questions=40`；`search_textbook_cards('肿瘤标志物')` 返回 36 条。
- **RLS（匿名）**：匿名客户端对 4 张内容表与 9 张用户表均被拒绝（`42501 permission denied`）；匿名插入/更新文献记录、调用 `search_textbook_cards` 与 `review_flashcard` 均失败。
- **RLS（跨用户）**：第二个临时用户读取 9 张用户表均 0 行；无法更新/删除用户 A 的 `expressions` 行（影响 0 行，原文未变）；对用户 A 的闪卡调用 `review_flashcard` 被拒绝（“这张闪卡不存在或尚未加入”）。
- **文献触发器**：
  - 今天普通记录（无 `is_makeup`、无备注）插入成功；
  - 过去日期无 `is_makeup` 被拒绝：`补记过去日期请使用补卡，并填写一句备注`；
  - `is_makeup=true` 但无备注 / 仅空白备注被拒绝：`补卡必须填写一句备注`；
  - 昨天 `is_makeup=true` + 备注成功（备注被 trim）；
  - 同月第 2 次补卡成功；第 3 次被拒绝：`每月最多补卡 2 次，该月次数已用完`；
  - 未来日期被拒绝：`不能给未来日期打卡`；
  - 删除 3 条测试记录后用户文献记录为 0。
- **闪卡 RPC**（用户客户端给真实卡 `card-00001` 建 `flashcards` 行；验收当天 2026-12-26）：
  - `known` → `next_review_date=2026-12-29`（今天+3）、`last_result=known`、`review_count=1`；
  - `fuzzy` → `next_review_date=2026-12-27`（今天+1）、`last_result=fuzzy`、`review_count=2`；
  - `unknown` → `next_review_date=2026-12-26`（今天）、`last_result=unknown`、`review_count=3`；
  - 每次返回的值与 `flashcards` 行一致；`flashcard_reviews` 写入 3 条，顺序 `known→fuzzy→unknown`，`review_date` 均为今天。
- **其它用户表**：`interview_progress` upsert `familiarity=null`（`in_mistakes=true`）再 upsert 为 `known`，均成功；`speaking_attempts` 插入（含 jsonb feedback）成功；`expressions` 插入含 tags/source_type/source_attempt_id 的行并按标签+文本查询到；`chapter_notes` upsert、更新成功；`mock_sessions`、`mock_session_questions` 插入成功。
- **清理**：`admin.auth.admin.deleteUser` 删除临时用户后不可再查询；9 张用户表（`chapter_notes`、`flashcards`、`flashcard_reviews`、`literature_records`、`speaking_attempts`、`expressions`、`interview_progress`、`mock_sessions`、`mock_session_questions`）计数全部为 0；内容表计数不变（2 / 21 / 89 / 1560 / 24 / 40），私有 bucket `textbook-pdf` 仍为 `public=false`，包含 21 个 `ch-01.pdf…ch-21.pdf`。

### 发现并修复的 bug

- **现象**：首轮调用 `review_flashcard` 报 PostgreSQL `42702 column reference "review_count" is ambiguous`；整个事务回滚，闪卡仍停留在初始值、`flashcard_reviews` 无记录，前端提示“复习结果没有保存：…”。
- **原因**：函数 `RETURNS TABLE (... review_count integer)` 的 OUT 参数 `review_count` 与 UPDATE 语句右侧未限定的列 `review_count = review_count + 1` 重名。
- **修复**：在 [202612260001_init.sql](../supabase/migrations/202612260001_init.sql) 中给 `public.flashcards` 起别名 `f`，改为 `review_count = f.review_count + 1`；并新增 [202612260002_fix_review_flashcard.sql](../supabase/migrations/202612260002_fix_review_flashcard.sql)，用 `CREATE OR REPLACE FUNCTION` 重建同一函数（签名、返回列、`SECURITY INVOKER`、`search_path`、授权不变）。
- **应用**：按分工未通过 service key / DB URL 改云端 schema；用户已在 Supabase SQL Editor 应用迁移 0002，随后数据层 91/91 与前端复习流程复测通过。未应用 0002 的环境仍会复现该报错。
- **代码修复校验**：`npx tsc --noEmit` 退出 0；`npm test` 2 个测试文件 / 56 个测试全部通过；`npm run build` 退出 0。

## C. 前端 E2E（真实登录页 + 真实 Supabase + AI mock）

最终一轮：**56 项断言全部通过，0 失败**。首轮为 55 通过 / 1 失败，唯一失败是测试脚本在弹窗 `textarea` 的 `useEffect` 填入前就读取了旧值；改为等待预填值后重跑通过，非产品缺陷。

1. **登录 → 首页**：`/login` 可打开；真实登录页输入临时用户邮箱和随机密码后进入 `/dashboard`，`今日任务` 下出现 4 个任务：教材闪卡、文献打卡、英语口语、模拟面试；新用户进度 `今日完成 0 / 4 项`。**通过**。
2. **教材与搜索**：`/textbook` 默认出现知识卡（首卡 `card-00612`，“1. 遗传因素”）；点第一张“加入闪卡”后出现“已加入”。`/search?q=肿瘤标志物` 有结果（36 条，首条“一、肿瘤标志物的概念”）；点击首条回到 `/textbook?section=…&card=card-00264`，对应卡带 `is-highlighted` 且标题一致。**通过**。
3. **闪卡复习**：`/textbook/review` 正面标题可见；点“翻面查看正文”后背面正文可见。点“会”后今日剩余从 1 → 0，出现“今天的闪卡队列清空了”；DB 核对 `next_review_date=2026-12-29`、`last_result=known`、`review_count=1`，`flashcard_reviews` 新增 1 条 `known`。**通过（云端修复后复测）**。
4. **文献打卡**：`/literature` 点“记录今日文献”，填题目与文献 ID 并保存；记录出现且带“今天”“已打卡”，顶部按钮变为“编辑今日文献”，日历今日格子为已打卡；刷新后记录与已打卡状态仍在。**通过**。
5. **口语 → 表达积累**：`/speaking` 加载 24 题，选第 3 题，填写 175 字符英文回答并提交；`POST /api/ai/speaking` 返回 200 且 `mock:true`，页面出现“演示反馈（未调用真实 AI）”与“固定参考范文”。点第一句参考句书签，弹窗预填同一句（149 字符），选固定标签“好句”并保存；`/expressions` 出现该条，按“好句”筛选仍命中 1 条，再搜索英文关键词 `believe` 仍命中 1 条。**通过**。
6. **刷题 → 错题本**：`/interview` 首题（“简述肿瘤三级预防的含义，并分别举出肿瘤学中的具体例子。”）可展开参考答案；点“加入错题本”后按钮变为“已加入错题本 · 点击移除”；`/interview/mistakes` 能看到该题。**通过**。
7. **模拟面试（3 题全程）**：`/interview/mock` 选“3 题”、温和追问模式并开始；3 题全部完成（每题均点“开始作答”写主答、点“开始回答追问”完成 3 轮追问并提交）。每题完成后可见 3 张追问记录卡、4 段反馈（主答 + 3 轮追问）、3 个改进点和“本题收束”，再进入下一题。最终点“完成本场，查看复盘”进入 `/interview/mock/<id>/review`：3 道题、3 条主答、9 轮追问与回答、12 段 AI 反馈（含“（演示反馈）”，出现 15 次）、9 个改进点条目与“下次可以改进的地方”，总览“完成追问 9”。DB：`mock_sessions.status=completed`，3 条 `mock_session_questions.phase=completed`，每题 `followups` 恰 3 条且均有 prompt/answer/feedback，`closing_feedback` 与 `improvement_points` 非空。**通过**。
8. **设置页**（`127.0.0.1:3138`，`AI_MOCK_RESPONSES=false` 服务）：初始状态“未配置”；输入一个假测试 Key 点“保存到当前浏览器”，状态/标签变为“站内已保存”（`source=cookie`）；输入框被清空，可见文本、页面源码、保存 API 响应和 cookie 中均无明文假 Key（仅写入加密 HttpOnly cookie `study_ai_key`）。点“清除已保存 Key”后状态回到“未配置”，该 cookie 被清除，刷新后仍为“未配置”。假 Key 未用于任何真实调用。**通过**。

### 失败 / 跳过

- 首轮数据层 8 个失败：同一个 `review_flashcard` 云端函数 bug，已修复并在云端应用后复测 91/91 通过（见上）。
- 首轮 E2E 1 个失败：测试脚本读取弹窗预填值的时机问题，修正等待后重跑 56/56 通过，非产品缺陷。
- **跳过**：真实 DeepSeek API 调用（`.env.local` 的 DeepSeek Key 为空；本次主流程 `AI_MOCK_RESPONSES=true`，仅验证 mock 分支与设置页的保存/清除）；未做移动端/多浏览器兼容性验收。
- 浏览器控制台各有 1 条 `Failed to load resource: 404` 静态资源日志（推测为站点未提供 favicon）；未影响任何流程，未进一步定位。

## 清理与临时数据

- 只停止了自己启动的 Next 进程（PID 31316 / 28036），确认 3137/3138 端口不再监听。
- 所有临时 QA 用户均已删除：数据层 2 轮 × 2 个、E2E 2 轮 × 1 个；最终核对云端 `qa-*@example.org` 用户数为 0（剩余 1 个非 QA 用户），9 张用户表均为 0 行。
- 教材与题库计数未被破坏（2 / 21 / 89 / 1560 / 24 / 40），21 个私有章节 PDF 仍在私有 bucket。
- 已删除 `_qa_tmp`（临时脚本、`playwright-core`、npm cache、日志、截图、结果 JSON）、`tsconfig.tsbuildinfo` 与 `.next` 构建产物；未删除 `node_modules`、`教材/derived`、`.env.local`、`.git`。
- **最终 git 状态**：分支 `main`，`git status --short` 为空。本轮提交：`7fc77a0`（教材审计文档更新）、`e6a1d1e`（闪卡 RPC 修复 SQL），以及本报告的 docs 提交；未 push、未部署。

## 后续反馈修复（主题与 PDF）

日期：2026-12-26（Asia/Shanghai）

### PDF 中文字体

- **根因**：源 PDF 的 Type0 字体使用小写十六进制转义 `/Encoding /Identity#2dH`；pdf-lib 1.17.1 解析 `PDFName` 时只认大写 `#2D`，加载后再 `copyPages` / `save` 会把它二次转义成 `/Identity#232dH`，导致 PDF.js 类阅读器找不到 Identity-H CMap，整章中文不显示，只剩数字与英文。
- **修复**：[scripts/import-textbook.mjs](../scripts/import-textbook.mjs) 在加载前把 `PDFName` 的 `#xx` 转义还原为实际字符，并增加生成器版本标记；标记不匹配时强制重新生成全部 21 章 PDF 并重新上传。脚本修复后已重生成并重新上传 21 章，未回退已有改动。
- **复测**：21 章逐章按页数、汉字数核对，并用 PDF.js 渲染检查，中文显示正常。

### 新主题与收尾

- 全站切到近白底、亮蓝/靛紫主色、多彩模块点缀的现代无衬线主题，并移除旧装饰；1440 宽 7 个页面截图逐页目检通过，`npm run build` 通过。
- 新增 [src/app/icon.svg](../src/app/icon.svg)（64×64、蓝→紫渐变圆角方块 + 白色书本符号，Next App Router 自动识别）并兼容默认 `/favicon.ico`；`viewport.themeColor` 改为 `#2563eb`。`/login` 与两个图标地址均返回 200，浏览器加载 `/login` 的全部资源无 404。
- 登录页 `.login-copy h1` 桌面临界字号收敛为 `clamp(45px, 5vw, 74px)`，移动端最小字号由 36px 调为 34px，未改文案与结构。Chrome 实测 1440×1000 下两行为“把知识，”“读成自己的底气。”；921 / 1024 / 1280 和 920 / 768 / 480 / 390 / 360 / 320 宽均为两行、无孤字行。
- **最终校验**：清理 `.next` 后重新构建；`npx tsc --noEmit` 退出 0，`npm test` 2 个文件 / 56 项全部通过，`npm run build` 退出 0。生产服务以 `next start -p 3000` 保持运行，`/login` HTTP 200 且 `<meta name="theme-color" content="#2563eb">`。
- **仍待用户验证**：真实 DeepSeek 调用还需用户配置自己的 API Key 后联调；本次未验证真实模型返回，AI mock 结果不代表真实调用通过。

## 备份恢复数据库支持更正（202612260004）

日期：2026-12-26（Asia/Shanghai）

- 旧限制“备份跨天后再恢复时历史日期的正常文献打卡会被触发器拒绝、恢复前预检会阻断”已解决：[202612260004_backup_restore_support.sql](../supabase/migrations/202612260004_backup_restore_support.sql) 为 `validate_literature_record()` 增加仅 `auth.role() = 'service_role'` 可用的恢复路径（普通用户当天打卡与补卡规则不变），并给 `flashcard_reviews` 补充本人 DELETE policy（0001 的 grant 已包含 delete，无需额外授权）。服务端 `literature_records` 的删除/写入/回滚改用 service role 客户端且始终限定当前登录用户，`flashcard_reviews` 恢复改回登录用户客户端；缺少 `SUPABASE_SERVICE_ROLE_KEY` 时在任何改动前返回 503。
- 本次**未应用 0004 到云端**，未使用 service key / DB URL 执行 DDL；需要用户在 Supabase SQL Editor 按文件名顺序应用 0004 后，云端才能原样恢复历史文献记录并由本人删除旧的闪卡复习记录。
- 本次校验：`npx tsc --noEmit` 退出 0；`npm test` 8 个测试文件 / 139 项全部通过（含 0004 迁移静态约束与历史文献不再被预检阻断的测试）。按分工未执行 build、未重启 3000 服务、未 push。

## 2026-12-26 迭代验收：分段/高亮/章节笔记/自定义 AI 服务商

日期：2026-12-26（Asia/Shanghai）。范围：教材异常分段修复后的连续文本、教材文字高亮、章节笔记页、自定义 AI 服务商（本轮第 1 部分）。
环境：本地生产构建 `next start -p 3000`（Node PID 37772）、云端 Supabase（用户已应用 0001–0004）、系统 Chrome headless + 临时安装的 `playwright-core`；通过真实 `/login` 表单登录临时 QA 用户。未改动 `.env.local`，未 push、未部署。

### 文案与 UI 收尾

- [src/app/(app)/settings/page.tsx](../src/app/(app)/settings/page.tsx)：备份区删除“受现有文献补卡触发器限制…”旧提示；删除恒为空的 `getBackupRestoreBlockers` 预检及阻断展示（`src/lib/backup.ts` 中该兼容导出保留，但设置页不再使用）。新提示说明：恢复为“快照 + 补偿回滚”，失败自动用快照回滚、回滚也失败会明确提示；并非数据库事务，恢复期间应避免并发写入；历史文献打卡（含原有补卡标记）可以原样恢复；`SUPABASE_SERVICE_ROLE_KEY` 未配置时会在改动任何数据前停止。
- [src/app/login/LoginForm.tsx](../src/app/login/LoginForm.tsx)：环境配置卡片中的 `DEEPSEEK_API_KEY` 改为 `AI_API_KEY（可选）`，并说明登录后也可在“设置”页配置 AI 服务商。其余源码中的 `DEEPSEEK_*` 仅作向后兼容说明；README 与旧验收记录未改。
- 设置页 AI 配置、备份导出/预览/恢复逻辑未改；本轮未对备份逻辑做功能改动。

### 构建与单元测试

- 清理 `.next` 后：`npx tsc --noEmit` 退出 0；`npm test` 8 个测试文件 / 139 项全部通过；`npm run build` 退出 0。
- 以 `.next` 启动 `next start -p 3000`（Node PID 37772），`GET http://127.0.0.1:3000/login` 返回 200，验收后保持运行。
- 本轮源码 diff：2 个文件（+13 / −24）；未新增单元测试（E2E 未发现需要修复的新功能产品 bug）。

### 浏览器 E2E（67/67 断言通过，控制台/页面错误 0）

1. **教材分段**：`/search?q=肿瘤标志物` 返回 36 条；进入 `card-00264` 后确认“特征性存在于恶性肿瘤细胞”“当肿瘤发生、发展时”等文本在同一段连续显示；本节 104 个段落全部非空、段落内无换行；抽查旧问题 `card-00007`（“其正常功能是控制细胞生长、分化和凋亡…”）与 `card-00006`（“20 世纪 70 年代调查资料显示…”）均连续显示。**通过**。
2. **文字高亮**：在 `card-00264` 正文用 DOM Range 选中同一段内的中文句子“这些物质存在于肿瘤细胞和组织中，也可进入血液和其他体液。”，出现“高亮选中文字”按钮；点击后出现 `<mark class="textbook-highlight">` 与“我的高亮”列表，`textbook_highlights` 有对应行；刷新后仍显示；点“移除”后 mark、列表与 DB 行均消失。**通过**。
3. **章节笔记页**：侧栏“章节笔记”进入 `/textbook/notes`，列出 21 章；“已写/未写”筛选与“流行病学”搜索可用；“第一章 绪论”写入含标题、粗体、3 项列表和唯一标记 `ITER-QA-…` 的 Markdown 笔记，预览正常，保存后列表显示“已写 1 / 21 章”，刷新仍在，DB `chapter_notes` 对应行内容一致，“去精读”跳到 `/textbook?section=ch-01-sec-all`（10 张知识卡）。**通过**。
4. **自定义 AI 服务商**：设置页初始“未配置”；OpenAI、通义千问预设分别自动填充 Base URL / 模型；填入本地 `http://127.0.0.1:3221/v1`、模型 `qa-mock-model`、随机 fake key 保存后状态为“站内配置”，显示保存的 Base URL / 模型，输入框清空且页面不含 Key 明文；`GET /api/settings/ai-key` 仅返回 `configured/source/baseUrl/model/hasSavedKey`，无 Key 明文或密文字段；`study_ai_key` / `study_ai_config` cookie 为 HttpOnly、SameSite=Lax、Path=/，值为加密值，`document.cookie` 与 localStorage 均无 Key；在 `/speaking` 提交 276 字符回答后，API 返回 200 且 `mock=false`，页面显示“反馈与参考范文”而非“演示反馈”，mock 上游的评语 / 亮点 / 两条建议均渲染；mock 服务恰好收到 1 次 `/v1/chat/completions` 请求，`Authorization: Bearer sk-qa-…` 使用已保存 fake key、`model=qa-mock-model`、`response_format=json_object`，请求体含考生回答；`speaking_attempts` 已保存该反馈；回设置页“清除已保存配置”后状态“未配置”、GET 为 `configured=false/source=none`、两个 cookie 移除、刷新后仍为未配置。**通过**。

### 限制与遗留

- **真实外部 AI 未验证**：本轮未使用真实服务商 Key，也未调用任何外部 AI；已用本地 OpenAI 兼容 HTTP mock 验证“站内保存配置 → 服务端解密 → `/chat/completions` 请求 → 反馈渲染 / 保存”的完整真实路径（`AI_MOCK_RESPONSES=false`、`mock=false`）。真实模型返回质量与 401 / 429 / 超时等上游错误处理仍未实测。
- 备份导出 / 覆盖恢复（含 0004 后的历史文献恢复）留待下一轮验收；本轮只更新提示文案，未改动恢复逻辑。
- 登录页“环境未配置”分支（已去掉旧 `DEEPSEEK_API_KEY` 文案）在当前已配置 Supabase 的本机无法通过浏览器直达，只经源码与构建校验。
- 验收脚本备注：章节笔记列表摘要按既有 `truncateText` 规则去掉 Markdown 字符与连字符，脚本据此改用去连字符的文本断言；一次整页导航偶发被中间件落到 `/dashboard`，重试后通过（最终轮无重试，67/67），未改产品代码。
- 清理：临时 QA 用户 `iterqa-1798296547208@example.org` 已用 `admin.deleteUser` 删除（级联后 9 张用户表该用户行数均为 0）；`_qa_tmp`（脚本、playwright-core、截图、日志、mock server）已删除，端口 3221 不再监听。3000 的 Next 服务（PID 37772）保留运行。
- 最终 `git status --short` 为空；本轮提交：`fix: 收尾新功能文案并记录迭代验收`（未 push、未部署）。

## 2026-12-26 迭代验收：数据备份与导入恢复

日期：2026-12-26（Asia/Shanghai）。范围：设置页“数据备份与恢复”的真实浏览器/HTTP 全链路（导出 → 修改数据 → 预览 → 确认 → 覆盖恢复），以及 0004 迁移后的历史文献记录恢复。
环境：本地生产构建 `next start -p 3000`（Node PID 37772，未重新 build、未重启）、云端 Supabase（用户已应用 0001–0004）、系统 Chrome 159 headless（临时安装的 `playwright-core`）。QA 用户 `iterqa2-1798297339879@example.org`（UUID `878456e8-f027-4c49-815b-ea581ac6d882`）由 service role admin API 创建、`email_confirm:true`，通过真实 `/login` 表单登录。脚本以 `node --env-file=.env.local` 加载 env，未打印 env/密钥；未读取真实用户数据，未 push、未部署。

### 准备数据（均由真实 UI 产生，导入前计数）

- `/textbook/notes`：为“第一章 绪论”（`ch-01`）点击“写笔记”，写入含唯一标记 `ITERQA2-1798297339879` 的 Markdown 笔记（113 字符），点击“保存笔记”，弹窗显示“上次保存”，`chapter_notes` 为 1 行且内容与输入逐字一致。
- 教材页 `ch-01-sec-all`：点击“加入闪卡”→ `flashcards` 1 行（`card-00001`，`next_review_date=2026-12-26`）；在同一段创建 20 个字符选区后点击浮出的“高亮选中文字”→ `textbook_highlights` 1 行（`card-00001`），页面出现“我的高亮”列表。
- `/literature`：点击“记录今日文献”，在弹窗填写题目（含唯一标记）和文献 ID 后“保存并打卡”→ `literature_records` 1 行。`record_date=2026-12-26` 来自数据库 `app_today()`（未猜测），`is_makeup=false`、`makeup_note=null`。
- 导入前 11 张用户表计数（admin 按 `user_id`/`owner_id` 查询）：`chapter_notes=1, flashcards=1, flashcard_reviews=0, textbook_highlights=1, literature_records=1, speaking_attempts=0, expressions=0, interview_questions=0, interview_progress=0, mock_sessions=0, mock_session_questions=0`，共 4 条、4 张非空表。未填充全部 11 表，其余表按分工由此前 helper 真实云测试覆盖。

### 导出与敏感字段检查

- 设置页点击“导出全部学习数据”：`GET /api/settings/backup` 返回 HTTP 200；响应头 `Content-Type: application/json; charset=utf-8`、`Content-Disposition: attachment; filename="fushi-backup-20261226-2306.json"`、`Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`。Playwright 下载事件文件名同为 `fushi-backup-20261226-2306.json`，保存为 `_qa_tmp/backup.json`（1,529 字节）；响应体与落盘文件逐字一致。
- 顶层键恰为 `app/version/exportedAt/tables`：`app="复试备考系统"`、`version=1`、`exportedAt=2026-12-26T15:06:14.459Z`。`tables` 含 11 张表，表顺序与 `BACKUP_TABLES` 一致；每行字段仅为白名单列，所有 `user_id`/`owner_id` 均为该 QA 用户，导出内容与数据库逐表逐字段一致。
- 为验证 AI 配置不入备份：先在设置页保存一个 fake AI Key（`sk-qa-…-NOT-A-REAL-KEY`），浏览器出现 `study_ai_key`、`study_ai_config` 两个 cookie，页面不回显 Key、localStorage 不含 Key；随后导出的备份原文不含该 fake Key、不含 `sk-` 模式、不含 QA 密码/邮箱、不含任何 cookie 名或 cookie 值、不含 localStorage 值，也不含 `password`、`api_key`、`authorization`、`service_role`、`access_token`、`refresh_token`、`cookie`、`supabase` 等敏感词。备份只覆盖 11 张表的白名单学习数据。

### 修改 → 预览 → 确认 → 覆盖恢复

- 通过 admin 删除原 `ch-01` 笔记，并插入一条 `ch-02` 的多余笔记（标记 `EXTRA-ITERQA2-1798297339879`）；此时 `chapter_notes` 仍为 1 行（`ch-02`、原笔记不存在），其余 10 表计数不变。
- 在设置页通过隐藏的 `input[type=file]` 上传 `backup.json`：出现“备份预览 · backup.json”，显示“导出时间：2026/12/26 23:06（上海时间）”、“共 4 条记录，其中 4 张表非空（11 张表已检查）”及 11 张表逐表计数（与备份一致：章节笔记 1、闪卡 1、闪卡复习记录 0、教材高亮 1、文献打卡 1，其余 0）。未勾选确认时“确认覆盖并恢复”按钮禁用；勾选后可用。
- 点击恢复，`window.confirm` 弹窗包含文件名 `backup.json`、“4 条学习记录”、“覆盖当前账号”和“不能撤销”，由 `page.on('dialog', …)` 自动接受；每次恢复恰触发 1 次 confirm。`POST /api/settings/backup` 返回 HTTP 200：`{ ok:true, totalRows:4, counts:{…11 表…}, restoredAt:"2026-12-26T15:09:59.412Z" }`；页面显示“恢复完成：已按备份覆盖当前账号的学习数据，共恢复 4 条记录。AI 服务配置未受影响。”，预览区收起。
- Admin 复核（`literature_records.updated_at` 由 0004 恢复触发器按设计设为 `now()`，比较时忽略此列）：11 张表计数与备份一致，所有表逐行逐字段比较全部相等；`chapter_notes` 仅 `ch-01` 原笔记且内容逐字一致；额外的 `ch-02` / `EXTRA-…` 行数为 0；`flashcards`、`textbook_highlights`、`literature_records` 均已恢复；所有行仍归属该 QA 用户。随后刷新 `/settings` 正常、可继续操作。

### 历史文献恢复（验证 0004）

- 复制 `backup.json` 为 `backup-history.json`，将唯一 `literature_records` 行的 `record_date` 改为 `2026-11-26`（`app_today()`=2026-12-26 减 30 天），`is_makeup=false`、`makeup_note=null`，保留 `id/title/literature_id/created_at/updated_at/user_id` 等其余字段。
- 未先用 admin 删除当天记录，直接经设置页上传该文件，使恢复服务自身必须先用 service role 删除当天的 `2026-12-26` 文献行、再写入历史行（同时覆盖删除与写入两条分支）。预览显示“备份预览 · backup-history.json”、“共 4 条记录，其中 4 张表非空（11 张表已检查）”，逐表计数与备份一致；勾选确认并自动接受 confirm 后，`POST /api/settings/backup` **HTTP 200**、`{ ok:true, totalRows:4, restoredAt:"2026-12-26T15:10:45.692Z" }`，页面显示恢复成功。
- Admin 复核：该用户 `literature_records` 恰 1 行，`record_date=2026-11-26`、`is_makeup=false`、`makeup_note=null`，`id=7bb702af-bb7f-49e6-b080-9b37e1556b69`、`title`、`literature_id`、`created_at` 与原备份一致；`updated_at` 为 `2026-12-26T15:10:48.712951+00:00`（触发器更新）。其余 10 张表仍与备份一致，11 张表全部行比较通过，所有者仍为该 QA 用户；`chapter_notes` 仍只有 `ch-01` 原笔记、额外行为 0。刷新 `/literature` 后记录列表显示“11.26 / 2026 / 已打卡”及原题目标题、文献 ID。**历史日期文献恢复通过，说明 0004 的 service role 恢复路径生效，不再被旧触发器阻断。**
- 反向验证：用 QA 用户密码以普通 authenticated 客户端（anon key）尝试为同日前的 `2026-12-25` 插入 `is_makeup=false` 的文献，数据库以 `P0001` 拒绝，消息为“补记过去日期请使用补卡，并填写一句备注”；未产生额外行。说明普通用户打卡规则未被放宽，0004 仅给 service_role 恢复路径放行。

### 安全、清理与结论

- 两次恢复后所有 11 张表行的 `user_id`/`owner_id` 均为该 QA 用户；共享内容计数导入前后一致：`textbook_parts=2, textbook_chapters=21, textbook_sections=89, textbook_cards=1560, speaking_questions=24, interview_questions(owner_id is null)=40`（总计 40）。
- 用 admin `deleteUser` 删除 QA 用户，`getUserById` 不再返回该用户；按该 user id 查询 11 张用户表行数均为 0。`_qa_tmp`（playwright-core、脚本、backup.json / backup-history.json、storageState、截图、日志）与根目录调试截图已删除；未启动 mock 进程，headless Chrome 已随脚本关闭。
- 3000 端口仍由 PID 37772 监听；`GET http://127.0.0.1:3000/login` 返回 HTTP 200；未重新 build/重启/部署。
- 本轮未发现备份相关产品 bug，未改源码，因此未执行构建；仅运行了 `npx tsc --noEmit`（退出 0）与 `npm test`（8 个测试文件 / 139 项全部通过）。最终 `git status --short` 为空；本轮提交 `test: 记录备份恢复迭代验收`（仅 docs，未 push）。
- 限制：本轮只填充了 4 张关键表，`flashcard_reviews`、口语/表达/模拟面试等表的恢复仍依赖此前 helper 云测试；未验证失败后回滚分支；未调用真实外部 AI；未做多浏览器/移动端验收。验收环境远程 Supabase 响应偶发 20 秒以上，脚本已放宽等待；脚本曾因“已写笔记”筛选按钮也包含“写笔记”子串而改用 exact 选择器，以及按 UA 实际文案修正 AI 保存成功提示匹配，均非产品缺陷。

## 2026-12-27 静态导出验收（基础流程）

日期：2026-12-27（Asia/Shanghai）。范围：纯静态导出站点（`output: "export"`、`trailingSlash: true`，未设置 `NEXT_PUBLIC_BASE_PATH`）的预览服务、登录/路由守卫、教材搜索与段落连续性、正文高亮、章节笔记、文献打卡、PDF 签名链接、备份导出/覆盖恢复、0006 历史文献 RPC 恢复。基线提交 `a189b01`；云端 Supabase 已应用 0001–0006。QA 用户 `staticqa-1798306490334@example.org`（`email_confirm:true`）由 service role admin API 创建，仅通过真实 `/login/` 表单登录；脚本用 `node --env-file=.env.local` 读取环境变量，未打印或保存任何密钥；未 push、未部署。验收后该用户已删除。

### 静态预览服务与构建校验

- 新增 `scripts/serve-static.mjs`：零依赖 Node `http` 静态服务器，只服务 `out/`；支持目录 `index.html`、`/login` 与 `/login/` 同时 200、正确 MIME（含 Next RSC 的 `.txt`）、`404.html`/404 状态；对 `..`、编码后的 `%2e%2e`、反斜杠等越界路径一律 404；`PORT` 默认 3000。`package.json` 的 `start` 改为 `node scripts/serve-static.mjs`，`build`/`dev`/`test` 等未动。
- 静态服务运行：`http://127.0.0.1:3000`，PID 39172（验收后保留运行）。`GET /`、`GET /login`、`GET /textbook/notes/` 均为 `200 text/html; charset=utf-8`；`GET /dashboard/` 200；`GET /dashboard/index.txt` 为 `200 text/plain`；未知路径返回 404 页面；`/%2e%2e/package.json`、`/..%2fpackage.json`、`/..%5cpackage.json` 均为 404。
- `npx tsc --noEmit`：退出 0。
- `npm test`：**14 个测试文件 / 202 项全部通过**（基线 13 / 191；本轮新增 `tests/app-shell-nav.test.ts` 11 项）。
- `npm run build`：退出 0（Next.js 15.5.31；Generating static pages 21/21；Exporting 2/2）。`out/` 含 17 个 `index.html` 页面、`404.html`、`.nojekyll`，共 143 个文件；无 `out/api`，`src/app/api` 目录已移除（无 API 路由文件）。
- `src/` 中无实际 `/api/` 内部引用（仅第三方地址 `https://open.bigmodel.cn/api/paas/v4` 与一条注释中的旧路径）；无 `@/lib/supabase/server` 引用。

### 浏览器 E2E（76/76 检查通过）

环境：系统 Chrome 159（headless，`playwright-core` 临时安装于 `_qa_tmp`，未改 `package.json`/lock），视口 1440×1000。全流程 `console error = 0`、`pageerror = 0`；站点自有请求（Supabase 除外）无 4xx/5xx、无失败。

1. **认证守卫与路由**：未登录直接 `GET /dashboard/` 为 200，客户端落到 `/login/?next=%2Fdashboard%2F`，期间无应用外壳、无“今日任务”受保护内容；根路径 `/` 返回 200 后经客户端 `/dashboard/` 同样落到登录页。填写 `/login/` 表单真实登录后回到 `/dashboard/` 并加载“今日任务”。侧栏 11 个链接逐个点击均可到达、无 404、应用外壳保留、当前项 active（修复后每页 active=1）；刷新 `/settings/` 保持登录。
2. **搜索 / 教材 / 高亮**：`/search/?q=肿瘤标志物` 得到 36 条结果，点击含 `card=card-00264` 的结果进入 `/textbook/?section=ch-06-sec-03&card=card-00264`；正文含连续“特征性存在于恶性肿瘤细胞”，无“特征性\n\n存在”。在 card-00264 选中“这些物质存在于肿瘤细胞和组织中，也可进入血液和其他体液。”→ 出现“高亮选中文字”→ 点击后出现 `mark.textbook-highlight` 与“我的高亮”，`textbook_highlights` 新增 1 行且 quote 与选区逐字一致；刷新后仍在；点“移除”后 mark、列表与 DB 行均消失。
3. **章节笔记**：`/textbook/notes/` 列出 21 章；为 `ch-01` 写入含粗体、三项列表和唯一标记 `QA-STATIC-1798306490334` 的 Markdown 并保存；DB `chapter_notes` 内容与输入逐字一致，列表显示“已写 1 / 21 章”；刷新后仍为 1 章已写，重新打开编辑器内容逐字保留。
4. **文献打卡**：`/literature/` 记录今日文献（`静态验收文献 QA-STATIC-1798306490334` / `QA-STATIC-LIT-1798306490334`），`literature_records` 新增 1 行，`record_date=2026-12-27`、`is_makeup=false`，列表显示“已打卡”。
5. **PDF 参考（0005）**：在教材页点“PDF 参考”打开新窗口；捕获的导航为 `/storage/v1/object/sign/textbook-pdf/ch-06.pdf?token=…`（含 token，签名正常）。不带任何凭据对签名 URL 发起匿名 GET：**HTTP 200**，`content-type: application/pdf`，`content-length: 2079786`。登录用户可 `createSignedUrl` 且匿名可读，说明 0005 storage 读取 policy 生效。
6. **备份导出**：设置页“导出全部学习数据”触发浏览器 Blob 下载，文件名 `fushi-backup-20261227-0136.json`（921 字节）。顶层键为 `app/exportedAt/tables/version`，`app="复试备考系统"`、`version=1`；`tables` 为 11 张表，共 2 行（`chapter_notes` 1 行含上述笔记、`textbook_highlights` 空数组但表键存在、`literature_records` 1 行）；所有行仅含白名单列，无 API Key/密码/邮箱/cookie/token 等字段，原文不含 QA 密码、service key、anon key、邮箱或 `sk-…` 模式。
7. **覆盖恢复**：admin 删除原 `ch-01` 笔记、插入一条 `ch-02` 的多余笔记后，经 `#backup-file-input` 上传备份 → 出现“备份预览 · backup.json”“共 2 条记录，其中 2 张表非空（11 张表已检查）”；确认框未勾选时恢复按钮禁用，勾选后可用；接受 `window.confirm`（含文件名、“2 条学习记录”、不能撤销）→ 页面显示“恢复完成…共恢复 2 条记录”。DB 复核：`chapter_notes` 恢复为原 `ch-01` 且内容逐字一致、`ch-02` 多余行消失；`literature_records` 回到 2026-12-27 的原记录；11 张用户表行数全部与备份一致。
8. **历史文献恢复（0006）**：复制备份为 `backup-history.json`，将唯一文献行的 `record_date` 改为 30 天前 **2026-11-27**、`is_makeup=false`、`makeup_note=null`，其余字段不变；经同一页面上传、预览、勾选确认、接受 confirm 后恢复成功。网络证据：浏览器向 `POST /rest/v1/rpc/restore_literature_records` 发起请求并得到 **HTTP 200、响应 `1`**；恢复期间没有直接对 `literature_records` 表执行 POST/DELETE/PATCH；DB 该行 `record_date=2026-11-27`、`is_makeup=false`、`makeup_note=null` 且 id/title 不变。刷新 `/literature/` 后记录列表显示“11.27 2026 已打卡”与原题目、文献 ID。说明 0006 的 RPC 恢复路径生效，历史日期不再被旧触发器阻断。

### 修复与备注

- **修复（唯一产品问题）**：`trailingSlash: true` 下 `usePathname()` 返回带尾斜杠的路径（如 `/dashboard/`），`AppShell` 的 `isActive` 精确比较使 6 个顶级侧栏项（今日首页/教材精读/文献打卡/口语练习/表达积累/刷题训练）失去 active 高亮。将导航匹配抽到纯函数 `src/lib/nav-active.ts` 并先归一化尾斜杠，`src/components/AppShell.tsx` 引用；新增 `tests/app-shell-nav.test.ts` 11 项覆盖带/不带尾斜杠、子栏目、搜索/表达归属和边界不误匹配。修复后构建并重跑 E2E：每页侧栏 active=1。
- 其余静态化流程（根路径客户端跳转、登录守卫与 `next` 回跳、`Link` 客户端导航、RSC `.txt` 请求、Blob 下载、浏览器端备份/RLS、PDF 客户端签名、storage policy、0006 RPC）均按预期工作，无需改动。
- 验收脚本备注（非产品缺陷）：① 早期构建两次卡在 Next 清理 `.next` 阶段，原因是被进程占用的日志文件放在 `.next/` 下导致 Windows 无法删除；日志改放 `_qa_tmp` 后构建正常（后续构建请勿把打开中的日志放入 `.next/`）。② 程序化“滚动 + 立即选字”会被页面的 scroll 清除选区浮层，真实用户先滚动后选字不受影响；脚本改为先滚动等待再选字。③ 首次 PDF 捕获抓到 `createSignedUrl` 的 POST 而非新窗口带 `token` 的 GET，修正捕获后匿名 GET 通过；文献页初读早于 Supabase 查询完成，等记录卡片出现后再断言。

### 清理、提交与限制

- QA 用户已用 `admin.deleteUser` 删除，admin `getUserById` 不再返回该用户；按 user id 查询 11 张用户表行数全部为 0（`chapter_notes、flashcards、flashcard_reviews、textbook_highlights、literature_records、speaking_attempts、expressions、interview_questions、interview_progress、mock_sessions、mock_session_questions`）。`_qa_tmp`（playwright-core、脚本、备份、截图、日志）已删除；保留 `out/`、`node_modules/`、`教材/derived`、`.env.local`、`.next/`。3000 端口静态服务保留运行，最终 PID 39172（`GET /login`、`GET /textbook/notes/` 均 200）。
- 本地提交 `test: 验收静态站点基础流程`（仅本轮文件，未 push、未部署）；提交后 `git status --short` 为空。
- 限制：本轮未验收浏览器直连 AI 服务与 mock 面试（下一轮进行）；未构建/验收带 `NEXT_PUBLIC_BASE_PATH` 的子路径部署；未走备份恢复失败回滚分支；仅系统 Chrome headless 单浏览器。

## 2026-12-27 静态导出验收（AI 浏览器直连与模拟面试）

日期：2026-12-27（Asia/Shanghai）。范围：静态导出站点（`output: "export"`、`trailingSlash: true`）的浏览器直连 OpenAI 兼容 AI、口语、3 题模拟面试（9 轮追问 + 复盘）、AI 未配置提示，以及 `NEXT_PUBLIC_BASE_PATH=/fushi` 的子路径构建与挂载。基线提交 `d034f34`；云端 Supabase 已应用 0001–0006。QA 用户 `staticqaai-1798347638588@example.org`（`email_confirm:true`，service role admin API 创建，经 `/login/` 真实表单登录）。**未使用真实外部 AI Key**：临时本地 mock（`http://127.0.0.1:3221`，验收后已停）作为 OpenAI 兼容服务商，fake key 仅形如 `sk-qa-static-…`，未写入文档、日志或提交；脚本通过 `node --env-file=.env.local` 读入 env，未打印或保存密钥。未 push、未部署，未改业务源码/测试/README。

### 静态预览与本地 mock

- 3000 端口确认仍为 `scripts/serve-static.mjs`（PID 39172），`GET /login/` 200，HTML 资源为 `/_next/…`、不含 `/fushi`；未重启。`out/` 恢复后 143 个文件，安全扫描读 82 个文本文件（2,381,329 字节），无 `out/api`。
- 本地 mock 只监听 `127.0.0.1:3221`：接受 `OPTIONS` 与 `POST /v1/chat/completions`，带 `Access-Control-Allow-Origin: http://127.0.0.1:3000`、`Access-Control-Allow-Headers: authorization,content-type`、`Access-Control-Allow-Methods: POST,OPTIONS`、`Vary: Origin`；返回 OpenAI 兼容 JSON（`choices[0].message.content` 为 JSON 字符串）。按提示词识别口语/面试及 `stage`：非末轮返回 `next_followup`（`closing:null`、`improvement_points:[]`），末轮（`followup_round_3`）返回 `closing` + 3 条改进点（`next_followup:null`）；逐请求记录 method、Origin、Authorization 是否匹配 fake key、model、kind/stage，不记录 key 原文。
- 浏览器：系统 Chrome（headless，`playwright-core` 临时安装于 `_qa_tmp`，未改 `package.json`/lock），视口 1440×1000。E2E 共 **166 项检查全部通过**。

### 设置页：AI 配置仅在 localStorage

- 新浏览器上下文无旧配置；默认预设 DeepSeek 填入 `https://api.deepseek.com` / `deepseek-chat`；切到 OpenAI 后填入 `https://api.openai.com/v1` / `gpt-4o-mini`；再选自定义并填 Base URL `http://127.0.0.1:3221/v1`、模型 `qa-static-model` 与 fake key，保存提示“AI 服务配置已保存到当前浏览器（localStorage）”。
- 检查 `localStorage`：仅写入键 `fushi_ai_config_v1`，内容 `{baseUrl:"http://127.0.0.1:3221/v1", model:"qa-static-model", apiKey:<fake key>, provider:"custom"}`；无 service role key，也无其它 key。cookie 仅有 Supabase 认证 cookie（`sb-…-auth-token`），无 AI 配置 cookie；保存后 `#ai-api-key` 为空且 `type=password`，placeholder 为“留空保持不变，或输入新的 API Key”，`innerText`/`innerHTML` 均不含 fake key 明文；状态显示“当前浏览器已配置”、`data-source=localStorage`、mock Base URL 与模型；保存阶段无 `/api/` 请求。
- 刷新后配置、状态与 Base URL/模型保持，key 仍不回显，仍无 `/api/` 请求（设置/口语/模拟面试全程 **0 个 `/api/` 请求**，包括无 `/api/settings/ai-key`）。口语成功时浏览器已向 mock 发出 1 次 POST，设置阶段为 0 次。

### 口语：真实 mock 反馈 + 写入记录

- `/speaking/` 选中首题 “Please introduce yourself briefly.”，提交 205 字符英文回答。结果标题为“反馈与参考范文”，页面无“演示反馈”；显示内容完整性 4/5、连贯性 4/5、mock 评语（`【本地mock·口语评审#…】`）、亮点、2 条建议及固定参考范文；回答保留且输入框只读；页头“已练习 1 次”。
- 浏览器直连 mock 证据：恰好 **1 次** `POST /v1/chat/completions`，`Authorization: Bearer sk-qa-static-…`（与 fake key 完全一致）、`model=qa-static-model`、`response_format={"type":"json_object"}`、Origin `http://127.0.0.1:3000`；mock 返回 200 并被解析渲染。
- DB：`speaking_attempts` 新增 **1 行**，`answer_text` 与提交一致，`feedback` 的评语/亮点/两条建议为 mock 返回（`content_score=4, coherence_score=4`），`question_id` 非空。

### 未配置 AI 的提示与数据保留

- 清除 localStorage 的 AI 配置后，在口语页选另一题提交：出现“AI 服务未配置：请先到‘设置’页填写 API Key、Base URL 与模型，并保存到当前浏览器后再试。”；回答保留在输入框；mock 请求仍为 1 次，`speaking_attempts` 仍为 1 行。
- 同一未配置状态下进入 `/interview/mock/` 选择 3 题开始：考场顶部提示“当前浏览器还没有配置 AI 服务”；第 1 题点“开始作答”、填写主答后提交，错误区显示“AI 服务未配置…前往设置”并有“前往设置”链接；主答仍保留在输入框；mock 面试调用 0 次；DB 场次为 `in_progress/position=0/question_count=3`，第 1 题 `phase=main_answering` 且无 `main_answer`，其余两题 `pending`。把测试配置写回 localStorage 并触发 focus 后提示消失，重新点击“提交回答”成功继续（无需重建场次）。

### 模拟面试：3 题完整流程与复盘

- `/interview/mock/` 选择题数 3（默认温和追问）并开始，进入 `/interview/mock/session/?id=fa98ba5f-7984-48cb-835e-3d4c84512105`（UUID）。3 道随机题（肝癌/宫颈癌/淋巴瘤病例）均完成“主答 → 第 1/2/3 轮追问”：每轮“开始回答追问”→ 填写 → “提交回答”，第 3 轮后显示“本题收束”、mock closing 与 3 条改进点，每题 3 张已答追问卡片 + 4 个反馈气泡；逐题“进入下一题”，末题“完成本场，查看复盘”跳到 `/interview/mock/session/review/?id=fa98ba5f-…`。
- 复盘页：**3** 张题卡、**9** 轮追问（全部“已回答”）、**12** 个反馈气泡（3 主答 + 9 追问）、**12** 个“我的回答”区块、**3** 个整题收束、**9** 条改进点；汇总“完成追问 9 / 共 9 轮”，模式“温和追问 · 3 题”；3 条主答与 9 条追问回答原文均与提交一致，追问提示为 mock 的 `【本地mock·追问#1..3】`。刷新考场（第 1 题完成后、进入第 2 题后）与刷新复盘页后题数/轮数/反馈/改进点及 URL 中的 id 均保持不变。
- 浏览器直连 mock：面试 **12 次** POST（`main_answer` ×3、`followup_round_1/2/3` 各 ×3；`isFinal=true` ×3），每次均带正确 Bearer fake key、`model=qa-static-model`、Origin `http://127.0.0.1:3000`；主答请求 `temperature=0.45, max_tokens=1300`。解析验证：非末轮 `next_followup`、末轮 `closing + improvement_points` 均通过（页面与 DB 双向确认）。
- DB：`mock_sessions` 1 行 `status=completed, question_count=3, current_position=3, total_seconds` 有值；`mock_session_questions` 3 行全部 `phase=completed`，每题 `main_answer/main_feedback`、3 条 `followups`（answer + feedback + prompt）、`closing_feedback`、3 条 `improvement_points` 均与提交/mock 一致。
- 全程 `console error=0`、`pageerror=0`；非 Supabase 的 4xx/5xx=0；14 个 `net::ERR_ABORTED` 为页面导航取消的 Supabase 请求（已过滤）；外部请求仅 `https://repzjotgthuqvdltowqp.supabase.co`。

### mock 请求汇总（服务端记录）

- 共 **26** 条：**13 次 POST + 13 次 OPTIONS**。POST 组成：口语 1 + 模拟面试 12（主答 3、每轮追问各 3、末轮 3）；全部 200，`allAuthMatched=true`、`allModelMatched=true`、所有 POST 的 Origin 均为 `http://127.0.0.1:3000`；13 次 OPTIONS 的 `Access-Control-Request-Method=POST`、请求头 `authorization,content-type`、Origin 为 3000，均返回 CORS 放行头。浏览器发出的 13 次 POST 与 mock 服务端 13 次记录一一对应。fake key 未输出全文。

### basePath `/fushi` 构建与子路径挂载

- 先把根构建 `out/`（143 文件）复制到 `_qa_tmp/out-root`；再在进程环境设置 `NEXT_PUBLIC_BASE_PATH=/fushi` 执行 `npm run build`：exit 0（Next.js 15.5.31；`out/` 143 文件）。`out/index.html` 资源 URL 全部为 `/fushi/_next/…`（根路径 `/_next/` 为 false）。
- 用 `_qa_tmp/basepath-server.mjs` 在 3001 端口把 `/fushi/*` 映射到 `out/*`（模拟 GitHub Pages 项目子路径）。HTTP 检查 19 项全过：`/fushi/`、`/fushi/login/`、`/fushi/dashboard/`、`/fushi/settings/`、`/fushi/speaking/`、`/fushi/interview/mock/` 均 200；`/fushi` → 302 `/fushi/`；`/fushi/login/` 的 11 个 `_next` 资源（9 JS + 2 CSS）全部以 `/fushi/` 开头且 200；`index.html` 资源全部带 `/fushi/`；`/fushi/login/index.txt` 200 text/plain 且引用 `/fushi/_next/`；不带前缀的 `/login/`、`/`、`/login/index.txt` 与未知路径在 3001 均为 404。
- Playwright 冒烟 9 项全过：真实登录 `http://127.0.0.1:3001/fushi/login/` 后落到 `/fushi/dashboard/` 并加载“今日任务”；17 个站内链接全部带 `/fushi/` 前缀；11 JS + 2 CSS 资源 200；点击侧栏“口语练习”客户端导航到 `/fushi/speaking/` 并加载题目；全程无非 `/fushi` 前缀请求、无非 Supabase 4xx/5xx、console error/pageerror 0。
- 测试后停 3001，把 `_qa_tmp/out-root` 复制回 `out/`（143 文件）；3000 `/login/` 200、HTML 根资源 `/_next/` 且不含 `/fushi`、首个 CSS 资源 200；`out/index.html` 构建标记为空；3000 仍由 PID 39172 提供。子路径下未重跑完整口语/模拟面试（仅登录/dashboard/侧栏导航 + 资源 + RSC）；未实际部署到 GitHub Pages。

### 安全扫描（不打印值）

- 对恢复后的 `out/`（143 文件，82 个文本文件）扫描：service role key 值出现 **0**；`sb_secret_` 字符串出现 1 处，位于 `_next/static/chunks/652-ede7e5b37f9c530e.js`，上下文为依赖 `@supabase/supabase-js` 的 `startsWith("sb_secret_")` 前缀判断（仅库代码字面量，后面无 token）；形如 `sb_secret_<token>` 的疑似密钥 **0**；`SUPABASE_SERVICE_ROLE_KEY` 名称与 `service_role` 字面量均为 0；无 `out/api`；`NEXT_PUBLIC_SUPABASE_URL` 与 `NEXT_PUBLIC_SUPABASE_ANON_KEY` 各出现在 10 个文件中。其它非 `NEXT_PUBLIC_` env 值命中仅为公开默认值/桶名（`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL` 各 2 个文件，`SUPABASE_TEXTBOOK_BUCKET` 1 个文件，均与源码公开默认值/桶名相同）。
- 浏览器侧：localStorage 仅 `fushi_ai_config_v1`（含 fake key）；cookie 仅 Supabase 认证 cookie；均不含 service role key；未出现真实外部 AI key。测试结束已清除本浏览器 AI 配置。

### 测试、构建、修复与清理

- `npx tsc --noEmit`：两次均 exit 0（无输出）。`npm test`：两次均 **14 个测试文件 / 202 项全部通过**。`NEXT_PUBLIC_BASE_PATH=/fushi npm run build`：exit 0。根构建 `out/` 未重跑，恢复自验收前拷贝。
- **本轮未发现产品 bug，未改业务源码/测试**；E2E 的失败均为 QA 脚本自身问题（“已练习 1 次”的 innerText 换行、把 `mock-feedback-bubble` 误写成 `.mock-main-feedback`、basePath dashboard 文本只取了前 200 字符），修正脚本后全部通过，不计产品缺陷。
- 清理：`admin.deleteUser` 删除 QA 用户（`deleteUser` 无错；`getUserById` 返回 “User not found”）。删除前该用户 `speaking_attempts=1、mock_sessions=1、mock_session_questions=3`，其余 8 张表 0；删除后 11 张用户级表按 `user_id`/`owner_id` 计数全部为 **0**。已停 mock 3221 与 basePath 3001、无 headless Chrome 残留，删除 `_qa_tmp`（含 playwright-core、脚本、日志、截图、out-root 备份）；保留 3000 静态预览（PID 39172，`/login/` 200）、`out/`、`node_modules/`、`教材/derived`、`.env.local`、`.next/`。
- 本地提交 `test: 验收静态 AI 与模拟面试`（仅 `docs/QA-RESULT.md`，未 push、未部署）；提交后 `git status --short` 为空。
- 未验证/限制：真实外部 AI 服务商未调用（此前仅无 key 的 curl OPTIONS 预检显示 DeepSeek/DashScope/Moonshot/SiliconFlow/OpenRouter 有可放行 CORS 头；真实浏览器跨域 POST、Key 有效性、限流/超时/错误分支未验证；OpenAI 未给 ACAO、智谱未确认）；仅系统 Chrome headless，其他浏览器/移动端未测；basePath 仅登录/dashboard/侧栏导航与资源，未在子路径重跑完整口语/模拟面试；GitHub Pages 实际部署未验证。

## 2026-12-27 GitHub Pages 首次部署

- GitHub Actions run [52064048910](https://github.com/LuLu3103/fushi/actions/runs/52064048910)（`push`，`main` 提交 `b4809c6`）结论 **success**：`build` 与 `deploy` 两个 job 均成功，部署地址为 <https://lulu3103.github.io/fushi/>。
- 线上验证：首页 `https://lulu3103.github.io/fushi/` 与登录页 `https://lulu3103.github.io/fushi/login/` 均返回 HTTP **200**；HTML 标题分别为“复试备考系统”和“登录 · 复试备考系统”。
- 静态资源：首页与登录页引用的 **12 个不重复关键静态资源**（10 个 JS + 2 个 CSS）全部返回 HTTP 200，URL 均以 `/fushi/_next/` 开头。
- 本节为首次部署后的状态更新，取代上文 2026-12-27 静态验收时点“未 push、未部署”和“GitHub Pages 实际部署未验证”的表述。本次仅验证公开静态页面与资源；真实外部 AI 服务商、线上登录后的完整业务流程与真实数据读写未在本轮重新验证。

## 2026-12-27 迭代验收（思维导图/同伴排行榜/口语计时/模拟终止删除/模型检测/备份12表）

- 基线：本地 `main` 提交 `6dce3bc`（已含 `f70d9a1` 文献排行榜、`e7fa810` 口语计时、`6e4a079` 思维导图、`765254e` 模拟终止/删除、`75e07c2` 模型检测、`6dce3bc` 备份纳入口语计时）；`npm run build` 已由主代理成功产出最新 `out/`（146 个文件）；3000 由 `node scripts/serve-static.mjs`（PID 37000）提供静态预览。本轮未改业务源码、未重新构建、未 push/部署。
- 环境：Windows + 系统 Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe` headless；Playwright 驱动真实浏览器，真实 Supabase（A/B 用 service role 创建，浏览器用公开匿名 key 登录）；临时文件放 `_qa_tmp2/`。未读取或输出 `.env.local` 密钥值。

### 测试账号与隔离

- 新建并确认邮箱：A `iter2a-my5nx0rv5439@example.org`（初始显示名“QA主A”）、B `iter2b-my5nx0rv5439@example.org`（“QA同伴B”），均 `email_confirm:true`。A、B 都用真实 `/login/` 表单登录成功并落到 `/dashboard/`。B 的今日 `literature_records` 由 admin 写入唯一标题/ID；A 的今日文献通过 UI 记录。
- 真实账号（LuLu3103）只在排行榜中作为同伴出现，显示为“学习者eef0”（未设置 display_name 的回退名），仅昵称与统计；本轮未修改或删除其任何数据。

### A. 账号与登录

- A/B 创建成功（`email_confirmed_at` 均非空）；A 浏览器与 B 浏览器各自独立登录 `http://127.0.0.1:3000/login/`，均进入 `/dashboard/`，A 的 dashboard 可见“今日”内容。

### B. 思维导图（A，`/textbook/`）

- 默认知识卡视图：第一章“绪论”/“全章内容”，10 张知识卡；阅读视图切换组 `阅读视图切换` 中“知识卡” `aria-pressed=true`。
- 点击“思维导图”：`aria-pressed` 切到思维导图；中心主题 `h3` 为“第一章 绪论”，overview 61 字（“阐述肿瘤的基本概念与良恶性区别……”）；6 个主分支，要点数 `[5,5,5,5,6,5]`（合计 31，均在 3–6 内），分支标题为“肿瘤基本概念、我国癌症流行趋势、肿瘤发生分子机制、临床肿瘤学发展历程、学科定位与综合诊疗、本科课程教学意义”。
- 折叠第 1 支：`aria-expanded=false`、`aria-controls` 指向的正文 `hidden=true`、可见要点 5→0；再点：`aria-expanded=true`、可见要点恢复 5。
- 切回“知识卡”：同一卡片 DOM 节点（`h3` 为“1. 肿瘤的定义”）仍 `isConnected=true` 且在视口内可见，10 张卡完整；导图区隐藏。说明卡片区是 `hidden` 而非卸载，高亮/闪卡/章节笔记等已挂载状态不被打断（A 本轮未另行创建高亮/笔记，验证的是 DOM 保留而非既有高亮数据）。
- 再切到思维导图，经章节树点击“二 肿瘤流行病学”并选“第一节 肿瘤流行病学的概念”：URL 变为 `/textbook?section=ch-02-sec-01`；导图中心标题变为“第二章 肿瘤流行病学”、overview 变为“运用流行病学原理和方法……”，6 支、要点数 `[6,6,6,6,5,6]`；切回知识卡后显示该章 8 张卡且首卡可见（旧章节卡片节点已随章节切换替换，属预期）。
- 390×844 视口（导图可见）：`documentElement.clientWidth=390`、`scrollWidth=390`、`body.scrollWidth=390`；导图区矩形 left=15、right=375、width=360，可见且无横向溢出。
- AB 脚本全程 console error=0、pageerror=0。

### C. 文献排行榜（`/literature/`）

- 面板“打卡同伴 · 本月排行”初始 3 行：B“今日已打卡 / 本月 1 天 / 连续 1 天”（第 1）、A“今日未打卡 / 本月 0 天”（第 2）、真实账号“学习者eef0”（今日未打卡 / 本月 0 天）。`get_literature_leaderboard` RPC 返回 200，字段集合精确为 `{user_id, display_name, today_checked, month_checkins, is_self, current_streak}`；RPC JSON 与 UI 均不含 B 的文献标题、文献 ID、邮箱。
- A 通过“记录今日文献”→ 填写题目 `QA-A-TITLE-my5nx0rv5439 文献`、ID `QA-A-ID-my5nx0rv5439` →“保存并打卡”：行变为“今日已打卡 / 本月 1 天 / 连续 1 天”（第 1）；RPC self `{today_checked:true, month_checkins:1, current_streak:1}`。
- 面板“修改昵称”→ 输入 `QA-A-rv5439` →“保存昵称”：提示“昵称已更新，同伴们会看到新的称呼。”；行与 RPC 均显示新昵称，整页刷新后仍保持。B 的独立浏览器随后加载排行榜也能看到 `QA-A-rv5439`，自己行带“你”且显示“今日已打卡”；B 视角 UI 不含 B 的标题/ID/邮箱，也不含 A 的邮箱或文献标题。
- A 在记录列表点删除（自定义弹窗，非 `window.confirm`）→“确认删除”：A 行变为“今日未打卡 / 本月 0 天”、连续天数标签消失；RPC self `{today_checked:false, month_checkins:0, current_streak:0}`；页面不再出现 A 的文献标题；`literature_records` 中 A 记录为 0。

### D. 口语计时（A，`/speaking/`）

- 计时面板存在；默认“跟当前题目”`aria-pressed=true`，绑定题目 `self-01`“Please introduce yourself briefly.”；题库存 24 题、当前题目与作答 textarea 均可见。
- “开始计时”→ 约 2.3 秒时 `role=timer` 显示 `00:02`、徽标“计时中”→“结束并记录”：显示“上一次已记录：00:03”，记录列表出现“00:03 跟题练习 2026-12-27 17:48 删除 Please introduce yourself briefly.”。DB `speaking_timed_sessions` 新增 1 行：`question_id=self-01`、`question_snapshot=Please introduce yourself briefly.`（与当前题目逐字一致）、`started_at`→`ended_at` 3 秒、`duration_seconds=3`。
- 刷新页面后记录仍在（UI 1 条、DB 1 行）。
- 点该记录“删除”→ 弹窗文案“确定删除这条计时记录吗？…删除后无法恢复。”→ 确认后列表显示“还没有计时记录”，DB 0 行。
- 再次“开始计时”→ 1 秒后点“终止”：无 confirm（0 个对话框），提示“已终止本次计时，本次未写入记录。”，按钮回到“开始计时”，列表仍为空，DB 仍 0 行。
- 计时操作前后原有口语练习内容一直可见可用（题目库 24 项、当前题目、作答 textarea、计时题目快照）。

### E. 模拟面试终止与删除（A，`/interview/mock/`）

- 选择题数 3 →“开始模拟面试”→ 进入 `/interview/mock/session/?id=5a3bb0cf-561a-431e-9d75-07f9af587697`；终止前 DB `mock_sessions` 为该 A 的 `in_progress / gentle / question_count=3`，3 条题目行。
- 点“终止模拟”→ confirm 文案“确定终止这场模拟面试吗？……本场会标记为‘已终止’……不会再生成复盘……”→ 页面显示“本场模拟已终止。”“这场模拟已标记为‘已终止’……”。DB `status=abandoned`（不是 completed）、`completed_at` 已写入、`total_seconds=3`、`current_position=0`；`mock_session_questions` 仍 3 行。
- 回历史记录：该行“2026/12/27 17:48 已终止 温和追问 · 3 题 · 终止于第 1 题 · 用时 3 秒 删除记录”；该行无链接、无“继续作答”、无“查看复盘”。删除按钮的 aria-label 为“删除 2026/12/27 17:48 的模拟记录”（首次 QA 脚本按可见文字作为可访问名查找而超时，属脚本选择器错误，改用 `button[title="删除这场模拟记录"]` 后通过）。
- 历史行“删除记录”→ confirm 文案“确定删除这场模拟面试的记录吗？……题目、回答与反馈会一并删除……”→ 行消失；DB `mock_sessions` 无该行、`mock_session_questions` 0 行。
- 为验证复盘删除，由 admin 为 A 构造最小 completed 场次 `00793dd0-cd95-41c5-b4ae-580a1c43b0ae`（gentle / 3 题 / completed / position=3 / 1 条 completed 题目）。打开 `/interview/mock/session/review/?id=…` 正常渲染“复盘不是打分，是把下一次说清楚。”、测试题与主答；点“删除本场记录”→ confirm → 跳回 `/interview/mock/`；DB `mock_sessions` 与 `mock_session_questions` 均为 0 行。

### F. AI 模型检测（A，`/settings/`，本地 mock）

- 本地 mock：`127.0.0.1:3222`（`_qa_tmp2/model-mock.mjs`，node PID 38860）；GET/OPTIONS `/v1/models` 返回 `{data:[qa-model-b, qa-model-a, qa-model-b]}`（故意含重复与乱序），`/missing/models` 返回 404；带 CORS `Access-Control-Allow-Origin` 回显 Origin、允许 `authorization` 预检。测试后已停服务，3222 无监听。
- AI 区填 Base URL `http://127.0.0.1:3222/v1`、fake Key（`sk-qa-it2-` 前缀、长度 34），点“检测可用模型”：显示“检测到 2 个可用模型”，chip 恰为 `qa-model-a`、`qa-model-b`（去重并排序）；检测前模型输入为 `deepseek-chat`，检测后仍为 `deepseek-chat`；检测后 localStorage `fushi_ai_config_v1` 仍为 `null`。
- 点击 `qa-model-b`：模型输入框变为 `qa-model-b`，chip `aria-pressed=true`；此时 localStorage 仍为 `null`（未自动保存）。
- 404 负向：Base URL 改为 `http://127.0.0.1:3222/missing` 后检测，出现 `role=alert`“服务商未提供模型列表接口（HTTP 404）：该服务可能不支持 /models，请继续手动填写模型名称。”，可用模型区域被清空，localStorage 仍为 `null`，模型输入保持 `qa-model-b`。
- 点“保存到当前浏览器”：提示已保存，localStorage 配置为 `{baseUrl: http://127.0.0.1:3222/v1, model: qa-model-b, apiKey 长度 34}`（fake key 未打印）。
- mock 服务端记录（4 条，均为浏览器 `Origin http://127.0.0.1:3000`、`sec-fetch-mode=cors`）：`OPTIONS /v1/models → 204`、`GET /v1/models → 200`、`OPTIONS /missing/models → 204`、`GET /missing/models → 404`。两条 GET 均带 `Authorization: Bearer` 且 fake key 前缀匹配；日志只记录前缀/长度，不记录 key 值。页面唯一 console error 是这次故意触发的 404 网络日志，其余 0。

### G. 备份 12 表

- 先通过 `/speaking/` UI 新建一条计时记录（id `3e8fa52c-3b50-4fcd-b2ac-d02a9136d930`，3 秒，题目 `self-01`），再在 `/settings/` 点“导出全部学习数据”：下载 `fushi-backup-20261227-1751.json`（683 字符/695 字节）。
- 解析备份：顶层 `{app, version, exportedAt, tables}`，`version=1`；`tables` 恰含 12 张表：`chapter_notes、flashcards、flashcard_reviews、textbook_highlights、literature_records、speaking_attempts、speaking_timed_sessions、expressions、interview_questions、interview_progress、mock_sessions、mock_session_questions`；仅 `speaking_timed_sessions` 非空且为 1 行，其 `id/duration_seconds/question_snapshot/question_id` 与刚创建行一致；`literature_records` 为 0 行（A 今日记录此前已删除）。
- 敏感检查：导出 JSON 不含 AI Key 明文、`apiKey` 字段、`fushi_ai_config_v1`、`127.0.0.1:3222`、`authorization`、A/B 密码或邮箱。
- 删除该计时行后 DB 0 行；在 `/settings/` 文件输入上传同一备份：预览区显示“共 1 条记录，其中 1 张表非空（12 张表已检查）”，计数格“口语计时记录 1”；未勾选时“确认覆盖并恢复”禁用，勾选“我已了解…”后启用；点击后 confirm“即将用‘backup-qa.json’覆盖当前账号的 1 条学习记录……”；成功提示“恢复完成：已按备份覆盖当前账号的学习数据，共恢复 1 条记录。AI 服务配置未受影响。”
- 恢复后 DB 12 表计数：`speaking_timed_sessions=1`（同一 id、3 秒、`self-01` 快照一致），其余 11 张表均为 0；刷新 `/speaking/` 可见该记录。恢复前特意保存的 fake AI 配置在恢复后原样保留（baseUrl/model/key 长度不变）；随后点“清除已保存配置”，localStorage `fushi_ai_config_v1` 变为 `null`。
- 说明：首轮 G 的 QA 辅助函数把 `expressions`、`interview_questions` 的 owner 列写反导致断言中断（实际 `expressions` 用 `user_id`、`interview_questions` 用 `owner_id`）；修正后重新执行删除→上传→预览→勾选→confirm→恢复并核对 12 表，全部通过。属 QA 脚本错误，非产品缺陷。

### 测试、构建、修复

- `npx tsc --noEmit`：exit 0（无输出）。
- `npm test`：**17 个测试文件 / 263 项全部通过**（Vitest 3.2.7，2.49s）。
- 构建：本轮未改业务代码，沿用主代理已成功的 `npm run build` 产物（`out/` 146 文件）；未重跑构建、未重启 3000。
- **未发现产品 bug，未改业务源码或业务测试**；仅修正 QA 脚本自身的选择器与表 owner 列映射，不计为产品修复。

### 清理

- 删除 A/B 前：A 的 12 表计数仅 `speaking_timed_sessions=1`，B 仅 `literature_records=1`，其余均 0。
- `admin.deleteUser` 删除 A、B 均无错误；随后 `getUserById` 对两者均返回“User not found”；删除后 A/B 在全部 12 张用户级表（`interview_questions` 按 `owner_id`，其余按 `user_id`）计数均为 0。真实账号数据未触碰。
- 已停 mock（3222 无监听）、无 headless Chrome 残留；删除 `_qa_tmp2/`（Playwright、脚本、mock、截图/日志、备份、证据、`state.json`）。保留 3000 静态预览（PID 37000，`/login/` 200）、`out/`、`node_modules/`、`教材/derived`、`.env.local`、`.next/`。
- 本轮只提交 `docs/QA-RESULT.md`（`test: 记录新五项功能静态验收`），未 push；提交后 `git status --short` 为空（若有并行改动则另报）。

### 未验证/限制

- 真实外部 AI 服务商本轮未调用：模型检测只验证本地 mock 的 `/v1/models` 成功与 404；未验证真实服务商的模型列表、鉴权、限流、超时和 CORS；F 的 fake key 未用于任何真实服务。
- 仅系统 Chrome headless；Firefox/Safari/移动端真机未测；390px 为 Playwright 视口模拟而非真机。
- basePath `/fushi` 本轮未重测；当前 3000 为根路径静态导出预览。
- 备份恢复场景中只有 `speaking_timed_sessions` 非空（1 行），其余 11 张表的非空数据恢复、文献打卡 RPC 整表恢复本轮未重新覆盖；导出的备份表集合与恢复后的 12 表计数已核对。
- 排行榜验证了 A/B 与真实账号共 3 个账号；跨用户隐私仅验证 B 的标题/ID/邮箱及 A 的邮箱/标题不出现在 UI/RPC。A 的思维导图验收未新建既有高亮/笔记，仅验证卡片 DOM 未被卸载及切换后可见可用。

## 2026-12-27 本轮新功能 GitHub Pages 上线记录

- 本轮功能与文档已部署：commit `83b1cf0`（`feat: 新增思维导图、打卡排行、口语计时、模拟控制与模型检测`），workflow run [52094051259](https://github.com/LuLu3103/fushi/actions/runs/52094051259)，`build` 与 `deploy` 两个 job 均 success。
- 线上地址：https://lulu3103.github.io/fushi/ 。部署后核对 `/fushi/`、`/fushi/login/`、`/fushi/textbook/`、`/fushi/settings/` 返回 200；`/fushi/textbook/`、`/fushi/literature/`、`/fushi/speaking/`、`/fushi/settings/`、`/fushi/interview/mock/session/` 的 `_next` JS 资源分别包含新功能标签（思维导图、打卡同伴、结束并记录、检测可用模型、终止模拟）。
- 本地根路径静态预览的 A–G 验收仍是本轮真实 Supabase 数据流程的依据；线上仅做了公开页面、静态资源与新功能脚本标签检查，未在线上逐项登录复测。真实外部 AI 仍未验证。

## 2026-12-27 登录页安卓 App 下载按钮验收

- 登录页新增组件 `src/components/AndroidDownloadLink.tsx`（登录表单卡片下方）：“下载安卓 App / 安卓 7.0 及以上 · 安装后自动检查更新”，指向 `https://lulu3103.github.io/fushi-android/latest.apk`；地址常量集中在 `src/lib/android-app.ts`，不受站点 `/fushi` basePath 影响。独立更新仓库新增 `latest.apk` 稳定入口，由 `安卓app/publish-update.ps1` 每次发版覆盖。
- `npx tsc --noEmit` 通过；`npm test` **18 个测试文件 / 265 项通过**（新增 `tests/android-app-download.test.ts` 2 项）；`npm run build` 成功（21/21 静态页面）。
- 系统 Chrome headless 对本地静态构建验收：1440×900 桌面与 390×844 手机视口中按钮均可见，链接地址正确，无横向溢出（`scrollWidth - innerWidth = 0`），登录表单仍正常显示；页面无 JS 异常。桌面点击按钮实际触发浏览器下载事件，`latest.apk` 线上返回 HTTP 200、大小 1,973,987 字节、类型 `application/vnd.android.package-archive`。
- 说明：登录页由客户端渲染（静态 HTML 为 Suspense 回退），检查按钮需等待 hydration；本地根路径验收时下载目标跨源，浏览器建议文件名为 `latest.apk`；线上同源页面会采用 `download` 属性建议的 `fushi-android.apk`。未做 Firefox/Safari/真机测试。
- 已部署上线：commit `53d2b90`，workflow run [52103391149](https://github.com/LuLu3103/fushi/actions/runs/52103391149) 成功；线上 `https://lulu3103.github.io/fushi/login/` 的“下载安卓 App”按钮在 1440×900 与 390×844 视口均可见、无横向溢出、无页面 JS 异常；桌面点击触发下载事件（文件名 `fushi-android.apk`，失败标记为 null，下载地址 `https://lulu3103.github.io/fushi-android/latest.apk`，该地址与 `manifest.json` 均返回 200）。
