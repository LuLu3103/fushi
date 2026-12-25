#!/usr/bin/env node
/**
 * 将本地 教材/derived/textbook.json 导入 Supabase，并按章拆分、上传受保护的 PDF。
 * 用法：npm run db:import-textbook（需要 service_role 密钥；首次会生成 教材/derived/pdf）
 */
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, PDFName } from "pdf-lib";
import { makeAdminClient, chunk, asDbError } from "./lib/env.mjs";

const ROOT = process.cwd();
const DERIVED = path.join(ROOT, "教材", "derived");
const PDF_DIR = path.join(DERIVED, "pdf");
const PDF_GENERATOR_VERSION = "2-name-escapes-fix";
const PDF_GENERATOR_MARKER = path.join(PDF_DIR, ".generator-version");
const TEXTBOOK_DIR = path.join(ROOT, "教材");
const BUCKET = process.env.SUPABASE_TEXTBOOK_BUCKET?.trim() || "textbook-pdf";
const admin = makeAdminClient();

/**
 * pdf-lib 1.17.1 解析 PDFName 时只认大写十六进制转义（如 #2D），而本书的
 * Type0 字体写作 `/Encoding /Identity#2dH`（小写）。直接 load → copyPages → save
 * 会把名称二次转义成 `/Identity#232dH`，导致 PDF.js 等阅读器解析不到 Identity-H CMap，
 * 整章中文不显示（页面上只剩数字和英文）。
 * 加载前先把名称里的 #xx 还原成真实字符，让 pdf-lib 写回正确的 `/Identity#2dH`。
 */
function fixPdfLibNameDecoding() {
  if (PDFName.of("Identity#2dH").decodeText() === "Identity-H") return; // 新版 pdf-lib 已修复
  const originalOf = PDFName.of;
  PDFName.of = (name) =>
    originalOf(String(name).replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
}

async function main() {
  const dataPath = path.join(DERIVED, "textbook.json");
  if (!fs.existsSync(dataPath)) throw new Error("找不到 教材/derived/textbook.json，请先运行 npm run content:build。");
  const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  const { parts, chapters, sections, cards } = data;
  if (!parts?.length || !chapters?.length || !sections?.length || !cards?.length) throw new Error("派生教材数据不完整。");

  console.log(`开始导入：${parts.length} 部 / ${chapters.length} 章 / ${sections.length} 节 / ${cards.length} 张知识卡…`);

  async function upsertRows(table, rows, onConflict = "id") {
    for (const batch of chunk(rows, 40)) {
      const { error } = await admin.from(table).upsert(batch, { onConflict });
      const dbError = asDbError(error, `写入 ${table} 失败`);
      if (dbError) throw dbError;
    }
  }

  await upsertRows("textbook_parts", parts.map((p) => ({ id: p.id, title: p.title, sort_order: p.sort_order })));
  await upsertRows(
    "textbook_chapters",
    chapters.map((c) => ({
      id: c.id,
      part_id: c.part_id,
      title: c.title,
      sort_order: c.sort_order,
      pdf_page_start: c.pdf_page_start,
      pdf_page_end: c.pdf_page_end,
      intro_md: c.intro_md || "",
    })),
  );
  await upsertRows(
    "textbook_sections",
    sections.map((s) => ({
      id: s.id,
      chapter_id: s.chapter_id,
      title: s.title,
      sort_order: s.sort_order,
      pdf_page_start: s.pdf_page_start,
      pdf_page_end: s.pdf_page_end,
      intro_md: s.intro_md || "",
      is_virtual: Boolean(s.is_virtual),
    })),
  );
  await upsertRows(
    "textbook_cards",
    cards.map((c) => ({
      id: c.id,
      chapter_id: c.chapter_id,
      section_id: c.section_id,
      group_key: c.group_key,
      group_order: c.group_order,
      group_eyebrow: c.group_eyebrow,
      group_title: c.group_title,
      group_intro_md: c.group_intro_md,
      sort_order: c.sort_order,
      title: c.title,
      content_md: c.content_md,
      page_start: c.page_start,
      page_end: c.page_end,
      word_count: c.word_count || 0,
    })),
  );
  console.log("  ✓ 教材目录与知识点卡片已写入");

  // 为每章生成独立的 PDF：避免 66 MB 原书超过单文件上传限制，也方便按章打开。
  fs.mkdirSync(PDF_DIR, { recursive: true });
  const sourcePdfName = fs.readdirSync(TEXTBOOK_DIR).find((f) => f.toLowerCase().endsWith(".pdf"));
  if (!sourcePdfName) throw new Error("教材目录中没有找到原始 PDF 文件。");
  const sourcePdfPath = path.join(TEXTBOOK_DIR, sourcePdfName);
  const cachedVersion = fs.existsSync(PDF_GENERATOR_MARKER) ? fs.readFileSync(PDF_GENERATOR_MARKER, "utf8").trim() : "";
  // 旧版本生成的章节 PDF 字体编码已损坏，标记不一致时必须全部重建，不能直接复用缓存。
  const regenerateAll = cachedVersion !== PDF_GENERATOR_VERSION;
  const missing = chapters.filter((c) => regenerateAll || !fs.existsSync(path.join(PDF_DIR, `${c.id}.pdf`)));
  if (missing.length) {
    console.log(
      regenerateAll
        ? `  · 章节 PDF 生成器已更新，正在重新生成全部 ${missing.length} 个章节（修正中文字体编码）…`
        : `  · 正在从原书拆分 ${missing.length} 个章节 PDF（首次需要一点时间）…`,
    );
    fixPdfLibNameDecoding();
    const sourceBytes = fs.readFileSync(sourcePdfPath);
    const sourceDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    for (const chapter of missing) {
      const start = Math.max(1, chapter.pdf_page_start);
      const end = Math.min(sourceDoc.getPageCount(), chapter.pdf_page_end);
      const indexes = [];
      for (let p = start; p <= end; p += 1) indexes.push(p - 1);
      const out = await PDFDocument.create();
      const copied = await out.copyPages(sourceDoc, indexes);
      copied.forEach((page) => out.addPage(page));
      const bytes = await out.save();
      fs.writeFileSync(path.join(PDF_DIR, `${chapter.id}.pdf`), bytes);
      console.log(`    - ${chapter.id}（${chapter.title}，p.${start}–${end}，${(bytes.length / 1024 / 1024).toFixed(1)} MB）`);
    }
    fs.writeFileSync(PDF_GENERATOR_MARKER, `${PDF_GENERATOR_VERSION}\n`, "utf8");
  } else {
    console.log("  · 章节 PDF 已存在，跳过重新生成");
  }

  const { data: buckets, error: listError } = await admin.storage.listBuckets();
  if (listError) throw asDbError(listError, "读取 Storage buckets 失败");
  if (!buckets?.some((b) => b.name === BUCKET)) {
    const { error: createError } = await admin.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: 50 * 1024 * 1024,
      allowedMimeTypes: ["application/pdf"],
    });
    if (createError && !/already exists|exists/i.test(createError.message || "")) {
      throw asDbError(createError, "创建教材 PDF bucket 失败");
    }
    console.log(`  ✓ 已创建私有 Storage bucket：${BUCKET}`);
  }

  for (const chapter of chapters) {
    const file = path.join(PDF_DIR, `${chapter.id}.pdf`);
    if (!fs.existsSync(file)) throw new Error(`缺少章节 PDF：${file}`);
    const bytes = fs.readFileSync(file);
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(`${chapter.id}.pdf`, bytes, {
      upsert: true,
      contentType: "application/pdf",
      cacheControl: "3600",
    });
    const dbError = asDbError(uploadError, `上传 ${chapter.id}.pdf 失败`);
    if (dbError) throw dbError;
  }
  console.log(`  ✓ 已上传 ${chapters.length} 个章节 PDF 到私有 bucket「${BUCKET}」`);

  for (const [table, expected] of [
    ["textbook_parts", parts.length],
    ["textbook_chapters", chapters.length],
    ["textbook_sections", sections.length],
    ["textbook_cards", cards.length],
  ]) {
    const { count, error } = await admin.from(table).select("id", { count: "exact", head: true });
    if (error) throw asDbError(error, `核对 ${table} 失败`);
    console.log(`  · ${table}: ${count} 条（预期 ${expected}）`);
    if (count !== expected) throw new Error(`${table} 数量不一致：数据库 ${count}，派生数据 ${expected}。`);
  }

  console.log("\n教材导入完成。登录网站后即可浏览、搜索、做笔记与复习。");
  console.log("提示：教材原文与章节 PDF 只保存在本地 教材/ 与 Supabase 私有空间，没有被写入 Git 仓库。");
}

main().catch((error) => {
  console.error(`\n教材导入失败：${error.message}`);
  process.exitCode = 1;
});
