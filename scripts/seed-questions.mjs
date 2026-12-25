#!/usr/bin/env node
/**
 * 导入自编的内置口语题库和面试题库。可重复执行（按 id 幂等 upsert）。
 * 用法：npm run db:seed（需要 service_role 密钥）
 */
import fs from "node:fs";
import path from "node:path";
import { makeAdminClient, chunk, asDbError } from "./lib/env.mjs";

const ROOT = process.cwd();
const admin = makeAdminClient();

function readJson(relative) {
  const file = path.join(ROOT, relative);
  if (!fs.existsSync(file)) throw new Error(`找不到 ${relative}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  const speaking = readJson("content/speaking-questions.json");
  const interview = readJson("content/interview-questions.json");
  const speakingItems = Array.isArray(speaking.items) ? speaking.items : [];
  const interviewItems = Array.isArray(interview.items) ? interview.items : [];
  if (!speakingItems.length || !interviewItems.length) throw new Error("题库 JSON 中没有 items。");

  console.log(`准备导入 ${speakingItems.length} 道口语题、${interviewItems.length} 道面试题…`);

  let written = 0;
  for (const batch of chunk(speakingItems, 30)) {
    const rows = batch.map((q, index) => ({
      id: q.id,
      category: q.category,
      question: q.question,
      question_zh: q.question_zh || "",
      prompts: q.prompts || [],
      reference_answer: q.reference_answer,
      sort_order: written + index,
    }));
    const { error } = await admin.from("speaking_questions").upsert(rows, { onConflict: "id" });
    const dbError = asDbError(error, "导入口语题失败");
    if (dbError) throw dbError;
    written += batch.length;
  }
  console.log(`  ✓ 口语题 ${written} 道（含 4 个分类的固定参考范文）`);

  written = 0;
  for (const batch of chunk(interviewItems, 30)) {
    const rows = batch.map((q, index) => ({
      id: q.id,
      owner_id: null,
      category: q.category,
      question: q.question,
      reference_answer: q.reference_answer,
      keywords: q.keywords || [],
      difficulty: Number(q.difficulty) || 2,
      tags: q.tags || [],
      sort_order: written + index,
    }));
    const { error } = await admin.from("interview_questions").upsert(rows, { onConflict: "id" });
    const dbError = asDbError(error, "导入面试题失败");
    if (dbError) throw dbError;
    written += batch.length;
  }
  console.log(`  ✓ 面试题 ${written} 道（5 个分类）`);

  const [sRes, iRes] = await Promise.all([
    admin.from("speaking_questions").select("id", { count: "exact", head: true }),
    admin.from("interview_questions").select("id", { count: "exact", head: true }).is("owner_id", null),
  ]);
  if (sRes.error || iRes.error) throw asDbError(sRes.error || iRes.error, "校验导入结果失败");
  console.log(`校验：口语题库 ${sRes.count} 道；内置面试题库 ${iRes.count} 道。`);
  console.log("下一步：npm run db:import-textbook，导入《临床肿瘤学》卡片与章节 PDF。");
}

main().catch((error) => {
  console.error(`\n题库导入失败：${error.message}`);
  process.exitCode = 1;
});
