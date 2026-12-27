/**
 * 学习数据备份的浏览器实现（设置页“数据备份与恢复”使用）。
 *
 * 纯静态站点没有 Next API 路由，也不能在浏览器里使用 service role key，因此：
 * - 导出、快照、数据库引用预检以及除 literature_records 外的 11 张表的删除/写入/核对，
 *   全部使用“当前登录用户”的浏览器 Supabase client（用户 JWT + RLS），不采用备份里的
 *   user_id / owner_id，写入前统一改写为当前登录用户，删除时也按归属列限定当前用户。
 * - literature_records 的整表替换（删除旧记录 + 写入备份行 / 失败后写回快照）统一通过
 *   Supabase RPC `restore_literature_records(p_rows)` 完成。该函数是
 *   supabase/migrations/202612270006_literature_restore_rpc.sql 中的 SECURITY DEFINER 函数，
 *   在数据库内校验 auth.uid() 并强制只操作当前登录用户自己的文献记录，从而能够恢复超过 7 天的
 *   历史正常打卡，同时不放松普通交互的补卡规则。浏览器无法直接设置其事务内 GUC。
 * - flashcard_reviews 的本人 DELETE 由 202612260004 的 RLS policy 放行，与其它表一样走用户客户端。
 *
 * 安全边界：本模块只依赖浏览器可用的模块，绝不引入仅限服务端的依赖，也不读取任何
 * service role 密钥环境变量；不做任何 Node 专属 IO。
 * 恢复语义与旧的仅服务端实现相同：恢复前完整校验和抓取快照；先按删除顺序清理、再按写入顺序
 * 插入并逐表核对行数；任一步失败都会用快照回滚已触碰的表。Supabase/PostgREST 不支持跨请求事务，
 * 所以这是“快照 + 补偿回滚”，不是跨表原子事务；literature_records 的单表替换由 RPC 原子完成。
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BACKUP_DELETE_ORDER,
  BACKUP_INSERT_ORDER,
  BACKUP_MAX_BYTES,
  BACKUP_MAX_MB,
  BACKUP_MAX_ROWS_PER_TABLE,
  BACKUP_TABLES,
  countBackupRows,
  createBackupPayload,
  formatExportFilename,
  getBackupTableDefinition,
  prepareRowsForRestore,
  validateBackupPayload,
  type BackupPayload,
  type BackupRow,
  type BackupTableName,
  type BackupTables,
} from "./backup";
import { createClient as createBrowserSupabaseClient } from "./supabase/client";

/** 每页读取行数；循环里用实际累计行数作为下一次 range 起点，兼容服务端 max-rows 更小的情况。 */
const FETCH_PAGE_SIZE = 500;
const INSERT_CHUNK_SIZE = 200;
const PREFLIGHT_CHUNK_SIZE = 80;

/** 浏览器端错误：message 一律是可以直接展示给用户的中文原因，不包含备份内容或凭据。 */
export class BackupClientError extends Error {
  readonly code: string;
  /** 兼容旧 API 结果结构的状态码；浏览器端没有真正的 HTTP 响应，仅用于结果摘要。 */
  readonly status: number;

  constructor(message: string, options: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "BackupClientError";
    this.status = options.status ?? 500;
    this.code = options.code ?? "BACKUP_ERROR";
  }
}

export type BackupRestoreSuccess = {
  ok: true;
  counts: Record<BackupTableName, number>;
  totalRows: number;
  restoredAt: string;
};

export type BackupRestoreFailure = {
  ok: false;
  /** 兼容旧 API 的结果结构：校验失败 400，其余为 500（真正的 HTTP 状态已不存在）。 */
  status: number;
  code: string;
  error: string;
  stage: "validation" | "preflight" | "snapshot" | "apply" | "rollback";
  /**
   * null：尚未对数据做任何改动；
   * true：写入失败后已成功回滚到导入前的快照；
   * false：回滚也失败，数据可能不完整（必须显式告知用户）。
   */
  rolledBack: boolean | null;
  rollbackError?: string;
};

export type BackupRestoreOutcome = BackupRestoreSuccess | BackupRestoreFailure;

type DbErrorLike = { code?: string | null; message?: string | null };

function safeReason(error: unknown): string {
  return error instanceof BackupClientError ? error.message : "备份操作发生异常";
}

function withPeriod(text: string): string {
  return /[。.!！?？]$/.test(text) ? text : `${text}。`;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function databaseError(
  action: "写入" | "清理" | "恢复",
  table: BackupTableName,
  error: DbErrorLike,
): BackupClientError {
  const def = getBackupTableDefinition(table);
  const dbCode = error.code ?? "";
  let reason: string;
  switch (dbCode) {
    case "23505":
      reason = "与现有数据存在唯一性冲突（可能有重复记录，或与内置题库/共享内容冲突）";
      break;
    case "23503":
      reason = "引用的记录不存在（教材、题库或其它关联数据可能已变化）";
      break;
    case "23502":
      reason = "缺少必填字段";
      break;
    case "23514":
      reason = "数据不符合当前数据库约束";
      break;
    case "22P02":
      reason = "数据格式不正确";
      break;
    case "42501":
      reason = "当前账号没有相应权限（请确认登录状态，以及数据库 RLS / 授权迁移已应用）";
      break;
    case "PGRST301":
    case "PGRST303":
      reason = "登录状态已失效，请重新登录";
      break;
    case "57014":
      reason = "数据库处理超时";
      break;
    case "P0001":
      reason =
        table === "literature_records"
          ? "不符合当前数据库业务规则（恢复历史文献打卡前请确认已应用 202612270006_literature_restore_rpc.sql 迁移）"
          : "不符合当前数据库业务规则";
      break;
    default:
      reason = "数据库返回错误";
  }
  // 不把 Postgres 原始长错误直接透传给页面；这里只给出归类后的可读原因。
  return new BackupClientError(`${action}“${def.label}”失败：${reason}。`, {
    code: `DB_${dbCode || "UNKNOWN"}`,
  });
}

/** 只接受函数自己 raise 的中文短消息（例如字段校验错误）；其它数据库原文一律不透出。 */
function chineseDbMessage(error: DbErrorLike): string {
  const raw = (error.message ?? "").replace(/\s+/g, " ").trim();
  if (!raw || raw.length > 300 || !/[\u3400-\u9fff]/.test(raw)) return "";
  return raw;
}

/**
 * 把 restore_literature_records RPC 的错误归类成中文提示。
 * - 函数尚未安装（未执行 202612270006）时给出明确的迁移提示；
 * - 函数内部 raise 的中文字段校验错误（例如“第 3 行文献记录的 title 长度必须为...”）直接展示，
 *   这些消息只包含行号/字段名，不含字段值；
 * - 其它错误走通用归类，不透传数据库原文。
 */
function literatureRestoreError(error: DbErrorLike): BackupClientError {
  const dbCode = error.code ?? "";
  const rawMessage = (error.message ?? "").trim();

  if (
    dbCode === "PGRST202" ||
    dbCode === "42883" ||
    rawMessage.includes("restore_literature_records")
  ) {
    return new BackupClientError(
      "恢复“文献打卡”失败：数据库尚未安装文献恢复函数，请先执行 supabase/migrations/202612270006_literature_restore_rpc.sql 迁移后重试。",
      { code: "LITERATURE_RESTORE_RPC_MISSING" },
    );
  }
  if (dbCode === "42501") {
    return new BackupClientError(
      "恢复“文献打卡”失败：当前账号没有执行文献恢复的权限，请确认已应用 202612270006_literature_restore_rpc.sql 迁移。",
      { code: "DB_42501" },
    );
  }
  if (dbCode === "P0001" || dbCode === "22023" || dbCode === "28000") {
    const detail = chineseDbMessage(error);
    if (detail) {
      return new BackupClientError(`恢复“文献打卡”失败：${withPeriod(detail)}`, {
        code: `DB_${dbCode}`,
      });
    }
  }
  return databaseError("恢复", "literature_records", error);
}

/**
 * 分页读取当前用户在某张表的全部行（默认每页 500，循环 range 直到没有新行）。
 * 只 select 白名单列，避免未来数据库新增列混入导出（也避免导出任何意外列）。
 */
export async function fetchOwnTableRows(
  supabase: SupabaseClient,
  table: BackupTableName,
  userId: string,
): Promise<BackupRow[]> {
  const def = getBackupTableDefinition(table);
  const columns = def.columns.map((column) => column.name).join(",");
  const rows: BackupRow[] = [];

  for (;;) {
    let query = supabase.from(def.name).select(columns).eq(def.ownerColumn, userId);
    for (const orderColumn of def.orderBy) query = query.order(orderColumn, { ascending: true });
    const from = rows.length;
    const { data, error } = await query.range(from, from + FETCH_PAGE_SIZE - 1);
    if (error) {
      throw new BackupClientError(`读取“${def.label}”失败，请稍后重试。`, {
        code: "EXPORT_QUERY_FAILED",
      });
    }
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...(data as unknown as BackupRow[]));
    if (rows.length > BACKUP_MAX_ROWS_PER_TABLE) {
      throw new BackupClientError(
        `“${def.label}”超过单表 ${BACKUP_MAX_ROWS_PER_TABLE.toLocaleString("en-US")} 行的备份上限，无法导出。`,
        { status: 413, code: "EXPORT_TOO_LARGE" },
      );
    }
  }
  return rows;
}

/** 用与导出完全相同的函数抓取当前用户的完整快照。 */
export async function exportUserData(supabase: SupabaseClient, userId: string): Promise<BackupTables> {
  const tables = {} as BackupTables;
  for (const def of BACKUP_TABLES) {
    tables[def.name] = await fetchOwnTableRows(supabase, def.name, userId);
  }
  return tables;
}

/** 生成完整备份，并自检生成结果能被同版本的导入校验接受。 */
export async function exportUserBackup(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<BackupPayload> {
  const tables = await exportUserData(supabase, userId);
  const payload = createBackupPayload(tables, now);
  const checked = validateBackupPayload(payload);
  if (!checked.ok) {
    throw new BackupClientError("导出的数据未通过备份完整性校验，暂时无法生成备份文件，请稍后重试。", {
      code: "EXPORT_SELF_CHECK_FAILED",
    });
  }
  return checked.payload;
}

async function countOwnRows(
  supabase: SupabaseClient,
  table: BackupTableName,
  userId: string,
): Promise<number> {
  const def = getBackupTableDefinition(table);
  const { count, error } = await supabase
    .from(def.name)
    .select(def.orderBy[0], { count: "exact", head: true })
    .eq(def.ownerColumn, userId);
  if (error || typeof count !== "number") {
    throw new BackupClientError(`统计“${def.label}”记录数失败，请稍后重试。`, {
      code: "COUNT_QUERY_FAILED",
    });
  }
  return count;
}

/**
 * 删除当前用户在某张（非文献）表的全部行，并校验确实删到 0 行
 * （RLS 拒绝时 delete 可能静默返回 0 行）。literature_records 不走这里，见 replaceLiteratureTable。
 */
async function deleteOwnRows(
  supabase: SupabaseClient,
  table: BackupTableName,
  userId: string,
): Promise<void> {
  const def = getBackupTableDefinition(table);
  if (table === "literature_records") {
    throw new BackupClientError("文献打卡必须通过 restore_literature_records RPC 整表替换。", {
      code: "INTERNAL_ERROR",
    });
  }
  // flashcard_reviews 的本人 DELETE 已由 202612260004 的 policy 放行，
  // 与其它表一样使用登录用户客户端 + RLS，且按归属列限定当前用户。
  const { error } = await supabase.from(def.name).delete().eq(def.ownerColumn, userId);
  if (error) throw databaseError("清理", table, error);

  const remaining = await countOwnRows(supabase, table, userId);
  if (remaining !== 0) {
    throw new BackupClientError(`清理旧“${def.label}”未完成（仍剩 ${remaining} 条），已停止后续操作。`, {
      code: "DELETE_INCOMPLETE",
    });
  }
}

/** 以用户 JWT + RLS 写入某张（非文献）表；rows 已经过 prepareRowsForRestore 白名单化与归属改写。 */
async function insertOwnRows(
  supabase: SupabaseClient,
  table: BackupTableName,
  rows: BackupRow[],
): Promise<void> {
  const def = getBackupTableDefinition(table);
  if (table === "literature_records") {
    throw new BackupClientError("文献打卡必须通过 restore_literature_records RPC 整表替换。", {
      code: "INTERNAL_ERROR",
    });
  }
  for (const part of chunk(rows, INSERT_CHUNK_SIZE)) {
    const { error } = await supabase.from(def.name).insert(part);
    if (error) throw databaseError("写入", table, error);
  }
}

/**
 * 用 prepared（已按白名单+当前用户改写）替换 names 中除 literature_records 外的表。
 * 先按 BACKUP_DELETE_ORDER 清空本人行，再按 BACKUP_INSERT_ORDER 写入，最后逐表核对行数。
 * touched 记录“已经尝试/完成删除”的表，供失败时只回滚被改动过的表。
 */
async function replaceCoreTables(
  supabase: SupabaseClient,
  userId: string,
  prepared: BackupTables,
  names: ReadonlySet<BackupTableName>,
  touched: Set<BackupTableName>,
): Promise<void> {
  for (const table of BACKUP_DELETE_ORDER) {
    if (!names.has(table)) continue;
    touched.add(table);
    await deleteOwnRows(supabase, table, userId);
  }

  for (const table of BACKUP_INSERT_ORDER) {
    if (!names.has(table)) continue;
    await insertOwnRows(supabase, table, prepared[table]);
  }

  for (const def of BACKUP_TABLES) {
    if (!names.has(def.name)) continue;
    const expected = prepared[def.name].length;
    const actual = await countOwnRows(supabase, def.name, userId);
    if (actual !== expected) {
      throw new BackupClientError(
        `写入后核对“${def.label}”不一致（期望 ${expected} 条，实际 ${actual} 条）。`,
        { code: "RESTORE_VERIFY_FAILED" },
      );
    }
  }
}

/** 读取 RPC 返回值（integer）——兼容 PostgREST 返回数字、字符串或单元素数组的形式。 */
function readInsertedCount(data: unknown): number | null {
  if (typeof data === "number" && Number.isFinite(data)) return data;
  if (typeof data === "string" && data.trim() !== "" && Number.isFinite(Number(data))) return Number(data);
  if (Array.isArray(data) && data.length === 1) return readInsertedCount(data[0]);
  if (data && typeof data === "object") {
    const values = Object.values(data as Record<string, unknown>);
    if (values.length === 1) return readInsertedCount(values[0]);
  }
  return null;
}

/**
 * 用 restore_literature_records RPC 原子替换当前用户的 literature_records（删除旧记录 + 插入新行）。
 * 只有 RPC 成功后才会把该表加入 touched：RPC 失败会整条语句回滚，表内容保持原样，无需回滚；
 * 成功后若行数核对失败，touched 已包含该表，失败处理会用快照再调用一次 RPC 写回。
 */
export async function replaceLiteratureTable(
  supabase: SupabaseClient,
  userId: string,
  preparedRows: BackupRow[],
  touched: Set<BackupTableName>,
): Promise<void> {
  // 纵深防御：调用 RPC 前逐行确认归属列已改写为当前登录用户（RPC 内还会再次强制为 auth.uid()）。
  for (const row of preparedRows) {
    if (row.user_id !== userId) {
      throw new BackupClientError("恢复“文献打卡”失败：存在不属于当前登录用户的记录，已停止恢复。", {
        code: "OWNER_MISMATCH",
      });
    }
  }

  const { data, error } = await supabase.rpc("restore_literature_records", { p_rows: preparedRows });
  if (error) throw literatureRestoreError(error);

  const inserted = readInsertedCount(data);
  if (inserted !== preparedRows.length) {
    throw new BackupClientError(
      `恢复“文献打卡”后返回的写入行数不一致（期望 ${preparedRows.length} 条，实际 ${
        inserted === null ? "未知" : inserted
      } 条）。`,
      { code: "RESTORE_VERIFY_FAILED" },
    );
  }
  touched.add("literature_records");

  const actual = await countOwnRows(supabase, "literature_records", userId);
  if (actual !== preparedRows.length) {
    throw new BackupClientError(
      `写入后核对“文献打卡”不一致（期望 ${preparedRows.length} 条，实际 ${actual} 条）。`,
      { code: "RESTORE_VERIFY_FAILED" },
    );
  }
}

function normalizeRowForCompare(row: BackupRow): string {
  return JSON.stringify(
    Object.keys(row)
      .sort()
      .map((key) => [key, row[key]]),
  );
}

function rowsExactlyEqual(left: BackupRow[], right: BackupRow[]): boolean {
  if (left.length !== right.length) return false;
  const leftKeys = left.map(normalizeRowForCompare).sort();
  const rightKeys = right.map(normalizeRowForCompare).sort();
  return leftKeys.every((value, index) => value === rightKeys[index]);
}

async function fetchExistingIds(
  supabase: SupabaseClient,
  table: "textbook_chapters" | "textbook_cards" | "speaking_questions",
  ids: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunk([...new Set(ids)], PREFLIGHT_CHUNK_SIZE)) {
    const { data, error } = await supabase.from(table).select("id").in("id", part);
    if (error) {
      throw new BackupClientError("前置校验读取共享教材/题库失败，请稍后重试。", {
        code: "PREFLIGHT_QUERY_FAILED",
      });
    }
    for (const row of (data ?? []) as { id?: unknown }[]) {
      if (typeof row.id === "string") found.add(row.id);
    }
  }
  return found;
}

async function assertReferencesExist(
  supabase: SupabaseClient,
  ids: readonly string[],
  table: "textbook_chapters" | "textbook_cards" | "speaking_questions",
  message: string,
): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await fetchExistingIds(supabase, table, unique);
  const missingCount = unique.filter((id) => !found.has(id)).length;
  if (missingCount > 0) {
    throw new BackupClientError(`${message}（缺失 ${missingCount} 项）。`, {
      code: "MISSING_REFERENCE",
      status: 409,
    });
  }
}

/**
 * 删除前的数据库前置校验（全部使用当前登录用户的 JWT + RLS 读取）：
 * - 自导入面试题 id 不能与内置题库冲突；
 * - 刷题进度/模拟题引用的 question_id 必须来自备份内的自导入题或现有内置题；
 * - 闪卡/高亮/笔记/口语记录引用的共享教材、口语题必须仍存在；
 * - 口语计时记录引用的口语题必须仍存在（question_id 为 null 的自由练习不检查）。
 */
async function runPreflightChecks(supabase: SupabaseClient, payload: BackupPayload): Promise<void> {
  const tables = payload.tables;
  const ownQuestionIds = tables.interview_questions.map((row) => row.id as string);

  for (const part of chunk(ownQuestionIds, PREFLIGHT_CHUNK_SIZE)) {
    const { data, error } = await supabase.from("interview_questions").select("id,owner_id").in("id", part);
    if (error) {
      throw new BackupClientError("前置校验面试题库失败，请稍后重试。", {
        code: "PREFLIGHT_QUERY_FAILED",
      });
    }
    for (const row of (data ?? []) as { id?: unknown; owner_id?: unknown }[]) {
      if (row.owner_id === null) {
        throw new BackupClientError(
          "备份中的自导入面试题与内置题库的题目 ID 冲突，无法在保留内置题库的前提下恢复。",
          { status: 409, code: "BUILTIN_QUESTION_CONFLICT" },
        );
      }
    }
  }

  const ownQuestionIdSet = new Set(ownQuestionIds);
  const referencedQuestionIds = new Set<string>();
  for (const row of tables.interview_progress) referencedQuestionIds.add(row.question_id as string);
  for (const row of tables.mock_session_questions) {
    if (typeof row.question_id === "string") referencedQuestionIds.add(row.question_id);
  }
  const externalQuestionIds = [...referencedQuestionIds].filter((id) => !ownQuestionIdSet.has(id));
  const existingBuiltinIds = new Set<string>();
  for (const part of chunk(externalQuestionIds, PREFLIGHT_CHUNK_SIZE)) {
    const { data, error } = await supabase.from("interview_questions").select("id,owner_id").in("id", part);
    if (error) {
      throw new BackupClientError("前置校验面试题库引用失败，请稍后重试。", {
        code: "PREFLIGHT_QUERY_FAILED",
      });
    }
    for (const row of (data ?? []) as { id?: unknown; owner_id?: unknown }[]) {
      // 只有内置题（owner_id is null）可以在本次覆盖后继续被引用；
      // 其它自导入题若没包含在备份里，恢复后会被删除。
      if (row.owner_id === null && typeof row.id === "string") existingBuiltinIds.add(row.id);
    }
  }
  const unresolvedQuestions = externalQuestionIds.filter((id) => !existingBuiltinIds.has(id));
  if (unresolvedQuestions.length > 0) {
    throw new BackupClientError(
      `备份中的刷题进度或模拟题记录引用了题库中不存在的题目（缺失 ${unresolvedQuestions.length} 道）；备份可能不完整，或内置题库已变化。`,
      { status: 409, code: "MISSING_INTERVIEW_QUESTION" },
    );
  }

  const cardIds = [
    ...tables.flashcards.map((row) => row.card_id as string),
    ...tables.flashcard_reviews.map((row) => row.card_id as string),
    ...tables.textbook_highlights.map((row) => row.card_id as string),
  ];
  await assertReferencesExist(supabase, cardIds, "textbook_cards", "备份引用的教材卡片已不存在");

  const chapterIds = tables.chapter_notes.map((row) => row.chapter_id as string);
  await assertReferencesExist(supabase, chapterIds, "textbook_chapters", "备份引用的教材章节已不存在");

  const speakingQuestionIds = tables.speaking_attempts
    .map((row) => row.question_id)
    .filter((value): value is string => typeof value === "string");
  await assertReferencesExist(supabase, speakingQuestionIds, "speaking_questions", "备份引用的口语题目已不存在");

  const timedSpeakingQuestionIds = tables.speaking_timed_sessions
    .map((row) => row.question_id)
    .filter((value): value is string => typeof value === "string");
  await assertReferencesExist(
    supabase,
    timedSpeakingQuestionIds,
    "speaking_questions",
    "备份引用的口语计时题目已不存在",
  );
}

function failure(
  stage: BackupRestoreFailure["stage"],
  status: number,
  code: string,
  error: string,
  rolledBack: boolean | null,
  rollbackError?: string,
): BackupRestoreFailure {
  return { ok: false, status, code, error, stage, rolledBack, ...(rollbackError ? { rollbackError } : {}) };
}

/**
 * 覆盖恢复当前用户的全部学习数据（浏览器版，调用方传入已登录用户的 Supabase client 与 user.id）。
 *
 * 流程：格式/类型/唯一性/内部引用校验 → 抓取当前完整快照 → 数据库引用预检 →
 * 11 张核心表按“删除顺序清空本人行 → 写入顺序插入 → 逐表核对行数”替换（用户 JWT + RLS）→
 * 最后通过 restore_literature_records RPC 原子替换文献打卡（RPC 内强制 auth.uid() 归属）。
 * 任一步失败都会用同一套替换函数把快照写回已触碰的表；回滚也失败时返回 rolledBack=false 和明确提示。
 * Supabase/PostgREST 不支持跨请求事务，因此这是“快照 + 补偿回滚”，不是跨表原子事务。
 */
export async function restoreUserBackup(
  supabase: SupabaseClient,
  userId: string,
  payload: BackupPayload,
): Promise<BackupRestoreOutcome> {
  const validation = validateBackupPayload(payload);
  if (!validation.ok) {
    return failure("validation", 400, "INVALID_BACKUP", validation.error, null);
  }
  const safePayload = validation.payload;

  let snapshot: BackupTables;
  try {
    snapshot = await exportUserData(supabase, userId);
  } catch (error) {
    return failure(
      "snapshot",
      error instanceof BackupClientError ? error.status : 500,
      "SNAPSHOT_FAILED",
      `读取当前数据快照失败：${safeReason(error)} 为保护现有数据，本次未执行任何删除或写入。`,
      null,
    );
  }

  try {
    await runPreflightChecks(supabase, safePayload);
  } catch (error) {
    return failure(
      "preflight",
      error instanceof BackupClientError ? error.status : 500,
      error instanceof BackupClientError ? error.code : "PREFLIGHT_FAILED",
      `前置校验未通过：${safeReason(error)} 本次未改动任何数据。`,
      null,
    );
  }

  // 11 张核心表走用户 JWT + RLS；literature_records 最后通过受控 RPC 整表原子替换。
  const coreTableNames = new Set<BackupTableName>(
    BACKUP_TABLES.map((def) => def.name).filter((name) => name !== "literature_records"),
  );
  const touched = new Set<BackupTableName>();

  try {
    const preparedTarget = prepareRowsForRestore(safePayload.tables, userId);
    await replaceCoreTables(supabase, userId, preparedTarget, coreTableNames, touched);
    await replaceLiteratureTable(supabase, userId, preparedTarget.literature_records, touched);

    const counts = countBackupRows(safePayload.tables);
    return {
      ok: true,
      counts,
      totalRows: Object.values(counts).reduce((sum, count) => sum + count, 0),
      restoredAt: new Date().toISOString(),
    };
  } catch (applyError) {
    const applyReason = safeReason(applyError);

    try {
      const preparedSnapshot = prepareRowsForRestore(snapshot, userId);

      // 只回滚已尝试改动过的表；没碰过的表保持原样。
      const touchedCore = new Set<BackupTableName>(
        [...touched].filter((name) => name !== "literature_records"),
      );
      if (touchedCore.size > 0) {
        await replaceCoreTables(
          supabase,
          userId,
          preparedSnapshot,
          touchedCore,
          new Set<BackupTableName>(),
        );
      }
      if (touched.has("literature_records")) {
        // 文献记录如果其实仍与快照一致（例如写入尚未真正生效），就不要重写；
        // 否则通过同一个 RPC 把快照中的历史文献记录整表写回。
        // 此处读取仍使用用户 client（RLS + 归属过滤）。
        const currentLiterature = await fetchOwnTableRows(supabase, "literature_records", userId);
        if (!rowsExactlyEqual(currentLiterature, preparedSnapshot.literature_records)) {
          await replaceLiteratureTable(
            supabase,
            userId,
            preparedSnapshot.literature_records,
            new Set<BackupTableName>(),
          );
        }
      }
    } catch (rollbackError) {
      const rollbackReason = safeReason(rollbackError);
      return failure(
        "rollback",
        500,
        "RESTORE_FAILED_ROLLBACK_FAILED",
        `导入失败，且自动回滚也未完成，当前账号的学习数据可能不完整。请保留备份文件，不要继续写入新的数据，并联系维护者处理。失败原因：${applyReason}；回滚失败原因：${rollbackReason}`,
        false,
        rollbackReason,
      );
    }

    return failure(
      "apply",
      500,
      "RESTORE_FAILED_ROLLED_BACK",
      `导入失败，已自动回滚到导入前的数据状态，没有丢失原有数据。失败原因：${applyReason}`,
      true,
    );
  }
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function resolveBrowserSession(action: "export" | "restore"): Promise<{
  supabase: SupabaseClient;
  userId: string;
}> {
  let supabase: SupabaseClient;
  try {
    supabase = createBrowserSupabaseClient();
  } catch (error) {
    throw new BackupClientError(
      error instanceof Error && error.message.trim()
        ? error.message
        : "Supabase 尚未配置，暂时无法使用备份功能。",
      { code: "SUPABASE_UNAVAILABLE" },
    );
  }

  let userId: string | null = null;
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user && typeof data.user.id === "string" && data.user.id.length > 0) {
      userId = data.user.id;
    }
  } catch {
    userId = null;
  }
  if (!userId) {
    throw new BackupClientError(
      action === "export" ? "请先登录后再导出学习数据备份。" : "请先登录后再导入学习数据备份。",
      { code: "NOT_AUTHENTICATED" },
    );
  }
  return { supabase, userId };
}

export type LearningBackupExport = {
  payload: BackupPayload;
  /** fushi-backup-YYYYMMDD-HHmm.json（上海时间），与旧接口的 Content-Disposition 一致。 */
  filename: string;
  /** 与旧接口响应体一致的紧凑 JSON 文本。 */
  json: string;
};

/**
 * 设置页导出入口：从当前浏览器登录会话读取当前账号的 12 张表并生成备份 JSON。
 * 只在内存中生成文本，不写服务端、不读 localStorage 中的 AI 配置。
 */
export async function exportLearningBackup(now: Date = new Date()): Promise<LearningBackupExport> {
  const { supabase, userId } = await resolveBrowserSession("export");
  const payload = await exportUserBackup(supabase, userId, now);
  const json = JSON.stringify(payload);
  if (utf8ByteLength(json) > BACKUP_MAX_BYTES) {
    throw new BackupClientError(
      `当前学习数据超过单文件备份上限（${BACKUP_MAX_MB} MB），暂时无法导出为一个文件。请先清理不必要的历史记录后再试。`,
      { status: 413, code: "EXPORT_TOO_LARGE" },
    );
  }
  return { payload, filename: formatExportFilename(now), json };
}

/**
 * 设置页恢复入口：用当前浏览器登录会话覆盖恢复当前账号的 12 张表。
 * 返回与旧 API 兼容的结果摘要；不会读取/修改 localStorage 中的 AI 配置。
 */
export async function restoreLearningBackup(payload: BackupPayload): Promise<BackupRestoreOutcome> {
  const { supabase, userId } = await resolveBrowserSession("restore");
  return restoreUserBackup(supabase, userId, payload);
}
