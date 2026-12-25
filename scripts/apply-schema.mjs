#!/usr/bin/env node
/**
 * 在本地把 supabase/migrations 里的 SQL 应用到 study-project。
 * 用法：npm run db:apply  （需要 .env.local 中的 SUPABASE_DB_URL）
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { requireEnv } from "./lib/env.mjs";

const ROOT = process.cwd();
const migrationsDir = path.join(ROOT, "supabase", "migrations");
const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
const url = requireEnv("SUPABASE_DB_URL");

if (!files.length) throw new Error("supabase/migrations 中没有 .sql 文件。");

const client = new pg.Client({
  connectionString: url,
  ssl: url.includes("sslmode=disable") ? false : { rejectUnauthorized: false },
});

try {
  await client.connect();
  console.log(`已连接数据库；准备应用 ${files.length} 个迁移文件…`);
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("commit");
      console.log(`  ✓ ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw new Error(`迁移 ${file} 执行失败：${error.message}`);
    }
  }
  const result = await client.query(`
    select count(*)::int as tables
    from information_schema.tables
    where table_schema = 'public'
      and table_name in (
        'textbook_parts','textbook_chapters','textbook_sections','textbook_cards',
        'chapter_notes','flashcards','flashcard_reviews','literature_records',
        'speaking_questions','speaking_attempts','expressions',
        'interview_questions','interview_progress','mock_sessions','mock_session_questions'
      )
  `);
  console.log(`数据库结构应用完成（检测到 ${result.rows[0].tables}/15 张应用表）。`);
  console.log("下一步：npm run db:seed，然后 npm run db:import-textbook。");
} catch (error) {
  console.error(`\n数据库迁移失败：${error.message}`);
  console.error("请确认 SUPABASE_DB_URL 正确、数据库可以从当前网络访问，且已在 Supabase 控制台启用该项目。");
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
