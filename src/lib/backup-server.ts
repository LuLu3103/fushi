/**
 * 学习数据备份的服务端实现（仅供 Route Handler / 服务端测试使用，不要从客户端组件 import）。
 *
 * 安全边界：
 * - 导出、快照、数据库引用预检以及除 literature_records 外的删除/写入全部使用
 *   “当前登录用户”的 Supabase 客户端（JWT + RLS）。
 * - 不采用备份里的 user_id / owner_id；写入前统一改写为 auth 用户，删除时也按 auth 用户过滤。
 * - 唯一使用 service role 客户端的地方是 literature_records 的删除、写入与失败回滚：
 *   202612260004 为 validate_literature_record() 增加了仅 auth.role() = 'service_role' 可用的
 *   恢复路径，才能原样写回历史日期、原有 is_makeup / makeup_note 的文献记录。该客户端不会用于
 *   其它表；删除按 .eq("user_id", userId) 限定，写入行统一改写并校验为当前登录用户。
 * - flashcard_reviews 的本人 DELETE 由 202612260004 的 RLS policy 放行，清理和其它表一样走用户客户端。
 * - 未配置 SUPABASE_SERVICE_ROLE_KEY 时，恢复会在任何改动之前返回 503；导出不需要该 key。
 */

import { createClient as createAdminBaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv, getServiceRoleKey } from "./supabase/env";
import {
  BACKUP_DELETE_ORDER,
  BACKUP_INSERT_ORDER,
  BACKUP_MAX_ROWS_PER_TABLE,
  BACKUP_TABLES,
  countBackupRows,
  createBackupPayload,
  getBackupTableDefinition,
  prepareRowsForRestore,
  validateBackupPayload,
  type BackupPayload,
  type BackupRow,
  type BackupTableName,
  type BackupTables,
} from "./backup";

/** 每页读取行数；循环里用实际累计行数作为下一次 range 起点，兼容服务端 max-rows 更小的情况。 */
const FETCH_PAGE_SIZE = 500;
const INSERT_CHUNK_SIZE = 200;
const PREFLIGHT_CHUNK_SIZE = 80;

type DbErrorLike = { code?: string | null; message?: string | null };

export class BackupServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, options: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "BackupServiceError";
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

function safeReason(error: unknown): string {
  return error instanceof BackupServiceError ? error.message : "服务端处理异常";
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function databaseError(action: "写入" | "清理", table: BackupTableName, error: DbErrorLike): BackupServiceError {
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
      reason = "当前账号没有相应权限";
      break;
    case "PGRST301":
      reason = "登录状态已失效，请重新登录";
      break;
    case "57014":
      reason = "数据库处理超时";
      break;
    case "P0001":
      reason =
        table === "literature_records"
          ? "不符合当前数据库业务规则（恢复历史文献打卡前请确认已应用 202612260004 迁移）"
          : "不符合当前数据库业务规则";
      break;
    default:
      reason = "数据库返回错误";
  }
  // 不把 Postgres 原始长错误直接透传给客户端；这里只给出归类后的可读原因。
  return new BackupServiceError(`${action}“${def.label}”失败：${reason}。`, {
    status: 500,
    code: `DB_${dbCode || "UNKNOWN"}`,
  });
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
      throw new BackupServiceError(`读取“${def.label}”失败，请稍后重试。`, {
        status: 500,
        code: "EXPORT_QUERY_FAILED",
      });
    }
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...(data as unknown as BackupRow[]));
    if (rows.length > BACKUP_MAX_ROWS_PER_TABLE) {
      throw new BackupServiceError(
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
    throw new BackupServiceError("导出的数据未通过备份完整性校验，暂时无法生成备份文件，请稍后重试。", {
      status: 500,
      code: "EXPORT_SELF_CHECK_FAILED",
    });
  }
  return checked.payload;
}

async function countOwnRows(supabase: SupabaseClient, table: BackupTableName, userId: string): Promise<number> {
  const def = getBackupTableDefinition(table);
  const { count, error } = await supabase
    .from(def.name)
    .select(def.orderBy[0], { count: "exact", head: true })
    .eq(def.ownerColumn, userId);
  if (error || typeof count !== "number") {
    throw new BackupServiceError(`统计“${def.label}”记录数失败，请稍后重试。`, {
      status: 500,
      code: "COUNT_QUERY_FAILED",
    });
  }
  return count;
}

/**
 * 仅用于 literature_records 的恢复写入（删除、插入、失败回滚），走 202612260004 中
 * validate_literature_record() 仅 auth.role() = 'service_role' 可用的恢复路径。
 * 未配置 SUPABASE_SERVICE_ROLE_KEY（或服务端 Supabase 环境不完整）时返回 null，
 * 由调用方在改动任何数据前中止。该客户端绝不可传给其它表或用于无 user_id 过滤的查询。
 */
function createBackupAdminClient(): SupabaseClient | null {
  try {
    const env = getPublicSupabaseEnv();
    return createAdminBaseClient(env.url, getServiceRoleKey(), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  } catch {
    return null;
  }
}

/** 删除当前用户在某表的全部行，并校验确实删到 0 行（RLS 拒绝时 delete 可能静默返回 0 行）。 */
async function deleteOwnRows(
  supabase: SupabaseClient,
  admin: SupabaseClient | null,
  table: BackupTableName,
  userId: string,
): Promise<void> {
  const def = getBackupTableDefinition(table);
  let error: DbErrorLike | null = null;

  if (table === "literature_records") {
    if (!admin) {
      throw new BackupServiceError(
        "服务端未配置 SUPABASE_SERVICE_ROLE_KEY，无法通过专用恢复路径写入文献打卡。",
        { status: 503, code: "SERVICE_ROLE_UNAVAILABLE" },
      );
    }
    // service role 会绕过 RLS，必须显式限定当前登录用户，绝不能删除别人的文献记录。
    const result = await admin.from("literature_records").delete().eq("user_id", userId);
    error = result.error;
  } else {
    // flashcard_reviews 的本人 DELETE 已由 202612260004 的 policy 放行，
    // 与其它表一样使用登录用户客户端 + RLS，且按归属列限定当前用户。
    const result = await supabase.from(def.name).delete().eq(def.ownerColumn, userId);
    error = result.error;
  }

  if (error) throw databaseError("清理", table, error);

  const remaining = await countOwnRows(supabase, table, userId);
  if (remaining !== 0) {
    throw new BackupServiceError(`清理旧“${def.label}”未完成（仍剩 ${remaining} 条），已停止后续操作。`, {
      status: 500,
      code: "DELETE_INCOMPLETE",
    });
  }
}

async function insertOwnRows(
  supabase: SupabaseClient,
  admin: SupabaseClient | null,
  table: BackupTableName,
  rows: BackupRow[],
  userId: string,
): Promise<void> {
  const def = getBackupTableDefinition(table);

  if (table === "literature_records") {
    if (!admin) {
      throw new BackupServiceError(
        "服务端未配置 SUPABASE_SERVICE_ROLE_KEY，无法通过专用恢复路径写入文献打卡。",
        { status: 503, code: "SERVICE_ROLE_UNAVAILABLE" },
      );
    }
    // service role 绕过 RLS：写入前逐行确认归属列已被 prepareRowsForRestore 改写为当前登录用户。
    // 任何一行归属不符都立即停止，绝不跨用户写入。
    for (const row of rows) {
      if (row.user_id !== userId) {
        throw new BackupServiceError("写入“文献打卡”失败：存在不属于当前登录用户的记录，已停止写入。", {
          status: 500,
          code: "OWNER_MISMATCH",
        });
      }
    }
    for (const part of chunk(rows, INSERT_CHUNK_SIZE)) {
      const { error } = await admin.from("literature_records").insert(part);
      if (error) throw databaseError("写入", table, error);
    }
    return;
  }

  for (const part of chunk(rows, INSERT_CHUNK_SIZE)) {
    const { error } = await supabase.from(def.name).insert(part);
    if (error) throw databaseError("写入", table, error);
  }
}

/**
 * 用 tables 替换当前用户在 names 这些表里的数据。
 * 先按 BACKUP_DELETE_ORDER 清空本人行，再按 BACKUP_INSERT_ORDER 写入，最后逐表核对行数。
 * touched 记录“已经尝试/完成删除”的表，供失败时只回滚被改动过的表。
 * markTouchedBeforeDelete=false 用于 literature_records：它的删除是单条原子语句，
 * 若删除直接报错，表内容未变，就不应标记为已改动，避免无谓地重写快照。
 * 只有 literature_records 的删除/写入走 admin（service role）；其余表始终走传入的用户客户端。
 */
async function replaceScopedTables(
  supabase: SupabaseClient,
  admin: SupabaseClient | null,
  userId: string,
  tables: BackupTables,
  names: ReadonlySet<BackupTableName>,
  touched: Set<BackupTableName>,
  options: { markTouchedBeforeDelete?: boolean } = {},
): Promise<void> {
  const markBefore = options.markTouchedBeforeDelete !== false;
  for (const table of BACKUP_DELETE_ORDER) {
    if (!names.has(table)) continue;
    if (markBefore) touched.add(table);
    await deleteOwnRows(supabase, admin, table, userId);
    touched.add(table);
  }

  const prepared = prepareRowsForRestore(tables, userId);
  for (const table of BACKUP_INSERT_ORDER) {
    if (!names.has(table)) continue;
    await insertOwnRows(supabase, admin, table, prepared[table], userId);
  }

  for (const def of BACKUP_TABLES) {
    if (!names.has(def.name)) continue;
    const expected = tables[def.name].length;
    const actual = await countOwnRows(supabase, def.name, userId);
    if (actual !== expected) {
      throw new BackupServiceError(
        `写入后核对“${def.label}”不一致（期望 ${expected} 条，实际 ${actual} 条）。`,
        { status: 500, code: "RESTORE_VERIFY_FAILED" },
      );
    }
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
      throw new BackupServiceError("前置校验读取共享教材/题库失败，请稍后重试。", {
        status: 500,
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
    throw new BackupServiceError(`${message}（缺失 ${missingCount} 项）。`, {
      status: 409,
      code: "MISSING_REFERENCE",
    });
  }
}

/**
 * 删除前的数据库前置校验：
 * - 自导入面试题 id 不能与内置题库冲突；
 * - 刷题进度/模拟题引用的 question_id 必须来自备份内的自导入题或现有内置题；
 * - 闪卡/高亮/笔记/口语记录引用的共享教材、口语题必须仍存在。
 */
async function runPreflightChecks(supabase: SupabaseClient, payload: BackupPayload): Promise<void> {
  const tables = payload.tables;
  const ownQuestionIds = tables.interview_questions.map((row) => row.id as string);

  for (const part of chunk(ownQuestionIds, PREFLIGHT_CHUNK_SIZE)) {
    const { data, error } = await supabase.from("interview_questions").select("id,owner_id").in("id", part);
    if (error) {
      throw new BackupServiceError("前置校验面试题库失败，请稍后重试。", {
        status: 500,
        code: "PREFLIGHT_QUERY_FAILED",
      });
    }
    for (const row of (data ?? []) as { id?: unknown; owner_id?: unknown }[]) {
      if (row.owner_id === null) {
        throw new BackupServiceError(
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
      throw new BackupServiceError("前置校验面试题库引用失败，请稍后重试。", {
        status: 500,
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
    throw new BackupServiceError(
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
 * 覆盖恢复当前用户的全部学习数据。
 *
 * 流程：格式/类型/唯一性/内部引用校验 → 检查恢复所需的 service role 配置 → 抓取当前完整快照
 * → 数据库引用预检 → 删除本人旧数据 → 按父→子顺序写入 → 逐表核对行数。
 * 文献打卡不再做触发器规则预检：202612260004 起由 service role 客户端的专用恢复路径写入，
 * 历史日期与原有补卡标记均可原样恢复；其它表仍使用用户 client 的 RLS。
 * 任一步失败都会用同一套“删除+写入”函数把快照写回；回滚也失败时返回 rolledBack=false
 * 和明确提示。Supabase/PostgREST 不支持跨请求事务，因此这是“快照 + 补偿回滚”，不是原子事务。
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

  // literature_records 的删除/写入/回滚统一走 service role 的专用触发器恢复路径（0004 迁移），
  // 所以任何恢复都需要该 key。缺失时必须在抓取快照与改动任何数据之前返回 503。
  const admin = createBackupAdminClient();
  if (!admin) {
    return failure(
      "preflight",
      503,
      "SERVICE_ROLE_UNAVAILABLE",
      "服务端未配置 SUPABASE_SERVICE_ROLE_KEY，无法通过专用恢复路径写入文献打卡。为保护现有数据，本次未执行任何删除或写入；请先在服务端环境变量中配置该 key 并确认已应用 202612260004 迁移。",
      null,
    );
  }

  let snapshot: BackupTables;
  try {
    snapshot = await exportUserData(supabase, userId);
  } catch (error) {
    return failure(
      "snapshot",
      error instanceof BackupServiceError ? error.status : 500,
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
      error instanceof BackupServiceError ? error.status : 500,
      error instanceof BackupServiceError ? error.code : "PREFLIGHT_FAILED",
      `前置校验未通过：${safeReason(error)} 本次未改动任何数据。`,
      null,
    );
  }

  // literature_records 单独放在最后替换：它的写入走 service role 的专用恢复路径，
  // 若其它表就先失败，回滚时不应也无须触碰文献记录。
  const coreTableNames = new Set<BackupTableName>(
    BACKUP_TABLES.map((def) => def.name).filter((name) => name !== "literature_records"),
  );
  const literatureTableNames = new Set<BackupTableName>(["literature_records"]);
  const touched = new Set<BackupTableName>();

  try {
    await replaceScopedTables(
      supabase,
      admin,
      userId,
      safePayload.tables,
      coreTableNames,
      touched,
    );
    await replaceScopedTables(
      supabase,
      admin,
      userId,
      safePayload.tables,
      literatureTableNames,
      touched,
      { markTouchedBeforeDelete: false },
    );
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
      // 只回滚已尝试改动过的表；没碰过的表保持原样。
      const touchedCore = new Set<BackupTableName>(
        [...touched].filter((name) => name !== "literature_records"),
      );
      if (touchedCore.size > 0) {
        await replaceScopedTables(
          supabase,
          admin,
          userId,
          snapshot,
          touchedCore,
          new Set<BackupTableName>(),
        );
      }
      if (touched.has("literature_records")) {
        // 文献记录如果其实仍与快照一致（例如删除尚未成功），就不要重写，
        // 否则用同一套 service role 恢复路径把快照中的历史文献记录写回。
        // 此处读取仍使用用户 client（RLS + 归属过滤），不使用 admin 读数据。
        const currentLiterature = await fetchOwnTableRows(supabase, "literature_records", userId);
        const expectedLiterature = prepareRowsForRestore(snapshot, userId).literature_records;
        if (!rowsExactlyEqual(currentLiterature, expectedLiterature)) {
          await replaceScopedTables(
            supabase,
            admin,
            userId,
            snapshot,
            literatureTableNames,
            new Set<BackupTableName>(),
            { markTouchedBeforeDelete: false },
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
