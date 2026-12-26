/**
 * 学习数据备份的共享格式、校验与摘要。
 *
 * 这个模块会被设置页（浏览器）和服务端 API 同时使用，因此不能 import "server-only"、
 * Supabase 服务端客户端、环境变量或任何密钥；也不做任何网络/数据库访问。
 *
 * 备份表清单与字段以 supabase/migrations/202612260001_init.sql 与
 * 202612260003_textbook_highlights.sql 为准；新增数据库列时需要同步更新这里。
 */

import { addDays } from "./study";

export const BACKUP_APP = "复试备考系统";
export const BACKUP_VERSION = 1;
export const BACKUP_MAX_MB = 20;
export const BACKUP_MAX_BYTES = BACKUP_MAX_MB * 1024 * 1024;
export const BACKUP_MAX_ROWS_PER_TABLE = 100_000;
export const BACKUP_MAX_TOTAL_ROWS = 300_000;

export const BACKUP_TABLE_NAMES = [
  "chapter_notes",
  "flashcards",
  "flashcard_reviews",
  "textbook_highlights",
  "literature_records",
  "speaking_attempts",
  "expressions",
  "interview_questions",
  "interview_progress",
  "mock_sessions",
  "mock_session_questions",
] as const;

export type BackupTableName = (typeof BACKUP_TABLE_NAMES)[number];

export type BackupColumnKind =
  | "string"
  | "uuid"
  | "date"
  | "timestamp"
  | "number"
  | "boolean"
  | "string[]"
  | "json"
  | "json[]";

export type BackupColumnDefinition = {
  name: string;
  kind: BackupColumnKind;
  nullable?: boolean;
  /** 仅允许这些字符串取值（枚举列）。 */
  values?: readonly string[];
  integer?: boolean;
  min?: number;
  max?: number;
  /** 字符串长度限制；trimmed 为 true 时与数据库的 btrim(...) 检查保持一致，只去掉首尾空格。 */
  minLength?: number;
  maxLength?: number;
  trimmed?: boolean;
};

export type BackupTableDefinition = {
  name: BackupTableName;
  label: string;
  /** 该表属于哪个用户的归属列；导出用它过滤，导入时一律改写为当前登录用户。 */
  ownerColumn: "user_id" | "owner_id";
  columns: readonly BackupColumnDefinition[];
  /** 导出分页使用的稳定排序键（唯一或可组合为唯一）。 */
  orderBy: readonly string[];
};

/**
 * 列表/预览顺序。parent → child 的写入顺序见 BACKUP_INSERT_ORDER，
 * 删除顺序见 BACKUP_DELETE_ORDER。
 */
export const BACKUP_TABLES: readonly BackupTableDefinition[] = [
  {
    name: "chapter_notes",
    label: "章节笔记",
    ownerColumn: "user_id",
    orderBy: ["user_id", "chapter_id"],
    columns: [
      { name: "user_id", kind: "uuid" },
      { name: "chapter_id", kind: "string" },
      { name: "content_md", kind: "string" },
      { name: "updated_at", kind: "timestamp" },
    ],
  },
  {
    name: "flashcards",
    label: "闪卡",
    ownerColumn: "user_id",
    orderBy: ["user_id", "card_id"],
    columns: [
      { name: "user_id", kind: "uuid" },
      { name: "card_id", kind: "string" },
      { name: "next_review_date", kind: "date" },
      { name: "last_result", kind: "string", nullable: true, values: ["known", "fuzzy", "unknown"] },
      { name: "last_reviewed_at", kind: "timestamp", nullable: true },
      { name: "review_count", kind: "number", integer: true, min: 0 },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "flashcard_reviews",
    label: "闪卡复习记录",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "card_id", kind: "string" },
      { name: "result", kind: "string", values: ["known", "fuzzy", "unknown"] },
      { name: "reviewed_at", kind: "timestamp" },
      { name: "review_date", kind: "date" },
    ],
  },
  {
    name: "textbook_highlights",
    label: "教材高亮",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "card_id", kind: "string" },
      { name: "quote", kind: "string", minLength: 2, maxLength: 300 },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "literature_records",
    label: "文献打卡",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "record_date", kind: "date" },
      { name: "title", kind: "string", minLength: 1, maxLength: 400, trimmed: true },
      { name: "literature_id", kind: "string", minLength: 1, maxLength: 200, trimmed: true },
      { name: "is_makeup", kind: "boolean" },
      { name: "makeup_note", kind: "string", nullable: true, maxLength: 600 },
      { name: "created_at", kind: "timestamp" },
      { name: "updated_at", kind: "timestamp" },
    ],
  },
  {
    name: "speaking_attempts",
    label: "口语练习记录",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "question_id", kind: "string", nullable: true },
      { name: "question_snapshot", kind: "string" },
      { name: "question_category", kind: "string" },
      { name: "reference_snapshot", kind: "string" },
      { name: "answer_text", kind: "string" },
      { name: "feedback", kind: "json" },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "expressions",
    label: "表达积累",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "text", kind: "string", minLength: 1, maxLength: 2000, trimmed: true },
      { name: "note", kind: "string", nullable: true, maxLength: 800 },
      { name: "tags", kind: "string[]" },
      { name: "source_type", kind: "string", values: ["reference", "feedback", "manual"] },
      { name: "source_attempt_id", kind: "uuid", nullable: true },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "interview_questions",
    label: "自导入面试题",
    ownerColumn: "owner_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "string" },
      { name: "owner_id", kind: "uuid" },
      { name: "category", kind: "string" },
      { name: "question", kind: "string", minLength: 1, maxLength: 2000, trimmed: true },
      { name: "reference_answer", kind: "string" },
      { name: "keywords", kind: "string[]" },
      { name: "difficulty", kind: "number", integer: true, min: 1, max: 5 },
      { name: "tags", kind: "string[]" },
      { name: "sort_order", kind: "number", integer: true },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "interview_progress",
    label: "刷题进度",
    ownerColumn: "user_id",
    orderBy: ["user_id", "question_id"],
    columns: [
      { name: "user_id", kind: "uuid" },
      { name: "question_id", kind: "string" },
      { name: "familiarity", kind: "string", nullable: true, values: ["known", "fuzzy", "unknown"] },
      { name: "in_mistakes", kind: "boolean" },
      { name: "updated_at", kind: "timestamp" },
    ],
  },
  {
    name: "mock_sessions",
    label: "模拟面试",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "mode", kind: "string", values: ["gentle", "stress"] },
      { name: "question_count", kind: "number", integer: true, min: 3, max: 10 },
      { name: "status", kind: "string", values: ["in_progress", "completed", "abandoned"] },
      { name: "current_position", kind: "number", integer: true, min: 0 },
      { name: "started_at", kind: "timestamp" },
      { name: "completed_at", kind: "timestamp", nullable: true },
      { name: "total_seconds", kind: "number", integer: true, min: 0, nullable: true },
      { name: "created_at", kind: "timestamp" },
    ],
  },
  {
    name: "mock_session_questions",
    label: "模拟面试题目",
    ownerColumn: "user_id",
    orderBy: ["id"],
    columns: [
      { name: "id", kind: "uuid" },
      { name: "session_id", kind: "uuid" },
      { name: "user_id", kind: "uuid" },
      { name: "position", kind: "number", integer: true, min: 0 },
      { name: "question_id", kind: "string", nullable: true },
      { name: "category", kind: "string" },
      { name: "question", kind: "string" },
      { name: "reference_answer", kind: "string" },
      { name: "keywords", kind: "string[]" },
      { name: "difficulty", kind: "number", integer: true },
      { name: "phase", kind: "string", values: ["pending", "main_thinking", "main_answering", "followup_thinking", "followup_answering", "completed"] },
      { name: "phase_started_at", kind: "timestamp", nullable: true },
      { name: "thinking_seconds", kind: "number", integer: true, min: 0 },
      { name: "answering_seconds", kind: "number", integer: true, min: 0 },
      { name: "current_round", kind: "number", integer: true, min: 0, max: 3 },
      { name: "main_answer", kind: "string", nullable: true },
      { name: "main_feedback", kind: "string", nullable: true },
      { name: "followups", kind: "json[]" },
      { name: "closing_feedback", kind: "string", nullable: true },
      { name: "improvement_points", kind: "json[]" },
      { name: "started_at", kind: "timestamp", nullable: true },
      { name: "completed_at", kind: "timestamp", nullable: true },
      { name: "created_at", kind: "timestamp" },
    ],
  },
];

const BACKUP_TABLE_BY_NAME = new Map(
  BACKUP_TABLES.map((definition) => [definition.name, definition] as const),
);

export function getBackupTableDefinition(name: BackupTableName): BackupTableDefinition {
  const definition = BACKUP_TABLE_BY_NAME.get(name);
  if (!definition) throw new Error(`Unknown backup table: ${name}`);
  return definition;
}

/**
 * 写入顺序：先写被引用的父表，再写子表。
 * - mock_sessions → mock_session_questions
 * - speaking_attempts → expressions
 * - interview_questions(仅本人) → interview_progress / mock_session_questions
 * - flashcards 与 flashcard_reviews 都直接引用共享教材卡片，彼此无外键
 */
export const BACKUP_INSERT_ORDER: readonly BackupTableName[] = [
  "interview_questions",
  "mock_sessions",
  "speaking_attempts",
  "flashcards",
  "chapter_notes",
  "literature_records",
  "textbook_highlights",
  "expressions",
  "interview_progress",
  "mock_session_questions",
  "flashcard_reviews",
];

/**
 * 删除顺序：先删子表，再删父表，避免外键级联/set null 误改仍要恢复的数据。
 * 只删除当前用户自己的行；内置 interview_questions(owner_id is null) 永不触碰。
 */
export const BACKUP_DELETE_ORDER: readonly BackupTableName[] = [
  "mock_session_questions",
  "mock_sessions",
  "expressions",
  "speaking_attempts",
  "flashcard_reviews",
  "flashcards",
  "interview_progress",
  "interview_questions",
  "textbook_highlights",
  "chapter_notes",
  "literature_records",
];

export type BackupRow = Record<string, unknown>;
export type BackupTables = Record<BackupTableName, BackupRow[]>;
export type BackupPayload = {
  app: string;
  version: number;
  exportedAt: string;
  tables: BackupTables;
};

export type BackupSummary = {
  exportedAt: string;
  counts: Record<BackupTableName, number>;
  rows: { name: BackupTableName; label: string; count: number }[];
  totalRows: number;
  nonEmptyTableCount: number;
};

export type BackupValidationResult =
  | { ok: true; payload: BackupPayload; summary: BackupSummary }
  | { ok: false; error: string };

const TOP_LEVEL_KEYS = ["app", "version", "exportedAt", "tables"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 与数据库 unique / primary key 约束对应，按“恢复后都归属同一用户”检查重复。 */
const UNIQUE_KEYS: Record<BackupTableName, readonly (readonly string[])[]> = {
  chapter_notes: [["chapter_id"]],
  flashcards: [["card_id"]],
  flashcard_reviews: [["id"]],
  textbook_highlights: [
    ["id"],
    ["card_id", "quote"],
  ],
  literature_records: [
    ["id"],
    ["record_date"],
  ],
  speaking_attempts: [["id"]],
  expressions: [["id"]],
  interview_questions: [["id"]],
  interview_progress: [["question_id"]],
  mock_sessions: [["id"]],
  mock_session_questions: [
    ["id"],
    ["session_id", "position"],
  ],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 30) return false;
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  if (isPlainObject(value)) return Object.values(value).every((item) => isJsonValue(item, depth + 1));
  return false;
}

/** 与 Postgres 的 btrim(text) 一致：只去掉首尾的普通空格。 */
function btrim(value: string): string {
  return value.replace(/^ +| +$/g, "");
}

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function invalid(detail: string): { ok: false; error: string } {
  return { ok: false, error: `备份文件无效：${detail}` };
}

function checkColumnValue(column: BackupColumnDefinition, value: unknown): "ok" | "type" | "range" | "values" | "length" {
  if (value === null) return column.nullable ? "ok" : "type";

  switch (column.kind) {
    case "string": {
      if (typeof value !== "string") return "type";
      if (column.values && !column.values.includes(value)) return "values";
      const checked = column.trimmed ? btrim(value) : value;
      if (column.minLength !== undefined && checked.length < column.minLength) return "length";
      if (column.maxLength !== undefined && checked.length > column.maxLength) return "length";
      return "ok";
    }
    case "uuid":
      return typeof value === "string" && UUID_PATTERN.test(value) ? "ok" : "type";
    case "date":
      return typeof value === "string" && isValidDateOnly(value) ? "ok" : "type";
    case "timestamp":
      return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? "ok" : "type";
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "type";
      if (column.integer && !Number.isInteger(value)) return "type";
      if (column.min !== undefined && value < column.min) return "range";
      if (column.max !== undefined && value > column.max) return "range";
      return "ok";
    }
    case "boolean":
      return typeof value === "boolean" ? "ok" : "type";
    case "string[]":
      return Array.isArray(value) && value.every((item) => typeof item === "string") ? "ok" : "type";
    case "json":
      return isJsonValue(value) ? "ok" : "type";
    case "json[]":
      return Array.isArray(value) && value.every((item) => isJsonValue(item)) ? "ok" : "type";
  }
}

function validateRows(def: BackupTableDefinition, rows: BackupRow[]): string | null {
  const allowedColumns = new Set(def.columns.map((column) => column.name));

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const location = `数据表“${def.label}”（${def.name}）第 ${index + 1} 行`;
    if (!isPlainObject(row)) return `${location}必须是 JSON 对象。`;

    for (const key of Object.keys(row)) {
      if (!allowedColumns.has(key)) {
        return `${location}包含不支持的字段“${key.slice(0, 80)}”。`;
      }
    }

    for (const column of def.columns) {
      // user_id / owner_id 属于当前登录账号的归属信息：允许省略，存在时也一律忽略并由服务端改写。
      if (column.name === def.ownerColumn) continue;
      if (!(column.name in row)) return `${location}缺少字段“${column.name}”。`;
      const value = row[column.name];
      const checked = checkColumnValue(column, value);
      if (checked === "ok") continue;
      if (checked === "length") return `${location}的字段“${column.name}”长度不符合要求。`;
      if (checked === "values") return `${location}的字段“${column.name}”取值不在允许范围内。`;
      if (checked === "range") return `${location}的字段“${column.name}”超出允许范围。`;
      return `${location}的字段“${column.name}”类型或格式不正确。`;
    }

    if (typeof row[def.ownerColumn] !== "undefined" && row[def.ownerColumn] !== null && typeof row[def.ownerColumn] !== "string") {
      return `${location}的归属字段“${def.ownerColumn}”格式不正确。`;
    }
  }

  for (const keyColumns of UNIQUE_KEYS[def.name]) {
    const seen = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify(keyColumns.map((column) => row[column]));
      if (seen.has(key)) {
        return `数据表“${def.label}”存在重复记录（${keyColumns.join("、")} 不允许重复）。`;
      }
      seen.add(key);
    }
  }

  return null;
}

/**
 * 校验任意 JSON 值是否为可导入的完整版本 1 备份。
 * 只做纯格式/类型/表内唯一性/表间引用校验；数据库引用与文献触发器规则由服务端和
 * getBackupRestoreBlockers 继续检查。错误信息不回显字段内容，只说明位置与原因。
 */
export function validateBackupPayload(input: unknown): BackupValidationResult {
  if (!isPlainObject(input)) return invalid("根节点必须是 JSON 对象。");

  const keys = Object.keys(input);
  for (const key of keys) {
    if (!(TOP_LEVEL_KEYS as readonly string[]).includes(key)) {
      return invalid(`包含不支持的顶层字段“${key.slice(0, 80)}”。`);
    }
  }
  for (const key of TOP_LEVEL_KEYS) {
    if (!(key in input)) return invalid(`缺少顶层字段“${key}”。`);
  }

  if (input.app !== BACKUP_APP) return invalid("不是“复试备考系统”导出的备份（app 字段不匹配）。");
  if (typeof input.version !== "number" || !Number.isInteger(input.version)) {
    return invalid("version 必须是整数。");
  }
  if (input.version !== BACKUP_VERSION) {
    return invalid(`不支持的备份版本（仅支持版本 ${BACKUP_VERSION}）。`);
  }
  if (typeof input.exportedAt !== "string" || Number.isNaN(Date.parse(input.exportedAt))) {
    return invalid("导出时间 exportedAt 不是有效时间。");
  }
  if (!isPlainObject(input.tables)) return invalid("tables 必须是按数据表名组织的对象。");

  const tablesInput = input.tables;
  const allowedTables = new Set<string>(BACKUP_TABLE_NAMES);
  for (const key of Object.keys(tablesInput)) {
    if (!allowedTables.has(key)) return invalid(`包含不支持的数据表“${key.slice(0, 80)}”。`);
  }
  for (const name of BACKUP_TABLE_NAMES) {
    if (!(name in tablesInput)) return invalid(`缺少数据表“${name}”。`);
  }

  const tables = {} as BackupTables;
  let totalRows = 0;
  for (const def of BACKUP_TABLES) {
    const rawRows = tablesInput[def.name];
    if (!Array.isArray(rawRows)) return invalid(`数据表“${def.label}”（${def.name}）必须是数组。`);
    if (rawRows.length > BACKUP_MAX_ROWS_PER_TABLE) {
      return invalid(`数据表“${def.label}”超过单表 ${BACKUP_MAX_ROWS_PER_TABLE.toLocaleString("en-US")} 行上限。`);
    }
    totalRows += rawRows.length;
    if (totalRows > BACKUP_MAX_TOTAL_ROWS) {
      return invalid(`备份总行数超过 ${BACKUP_MAX_TOTAL_ROWS.toLocaleString("en-US")} 行上限。`);
    }
  }

  for (const def of BACKUP_TABLES) {
    const rows = tablesInput[def.name] as BackupRow[];
    const rowError = validateRows(def, rows);
    if (rowError) return invalid(rowError);
    tables[def.name] = rows.map((row) => ({ ...row }));
  }

  // 备份内部必须自洽的引用（不依赖数据库即可判断）。
  const attemptIds = new Set(tables.speaking_attempts.map((row) => row.id));
  if (tables.expressions.some((row) => row.source_attempt_id !== null && !attemptIds.has(row.source_attempt_id))) {
    return invalid("表达积累中存在引用了备份内不存在的口语练习记录的数据。");
  }
  const sessionIds = new Set(tables.mock_sessions.map((row) => row.id));
  if (tables.mock_session_questions.some((row) => !sessionIds.has(row.session_id))) {
    return invalid("模拟面试题目中存在引用了备份内不存在的模拟场次的数据。");
  }

  const payload: BackupPayload = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: input.exportedAt,
    tables,
  };
  return { ok: true, payload, summary: summarizeBackup(payload) };
}

export function countBackupRows(tables: BackupTables): Record<BackupTableName, number> {
  const counts = {} as Record<BackupTableName, number>;
  for (const def of BACKUP_TABLES) counts[def.name] = tables[def.name].length;
  return counts;
}

export function summarizeBackup(payload: BackupPayload): BackupSummary {
  const counts = countBackupRows(payload.tables);
  const rows = BACKUP_TABLES.map((def) => ({ name: def.name, label: def.label, count: counts[def.name] }));
  return {
    exportedAt: payload.exportedAt,
    counts,
    rows,
    totalRows: rows.reduce((sum, row) => sum + row.count, 0),
    nonEmptyTableCount: rows.filter((row) => row.count > 0).length,
  };
}

/** 创建规范化的备份对象（缺失的表补为空数组）；用于服务端导出和测试。 */
export function createBackupPayload(tables: Partial<BackupTables>, now: Date = new Date()): BackupPayload {
  const normalized = {} as BackupTables;
  for (const def of BACKUP_TABLES) normalized[def.name] = tables[def.name] ?? [];
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    tables: normalized,
  };
}

/**
 * 生成导入时要写入的行：只保留白名单字段（纵深防御），并把归属列一律改写为当前登录用户。
 * 绝不会修改传入对象，也不会采用备份中的 user_id / owner_id。
 */
export function prepareRowsForRestore(tables: BackupTables, userId: string): BackupTables {
  const prepared = {} as BackupTables;
  for (const def of BACKUP_TABLES) {
    prepared[def.name] = tables[def.name].map((row) => {
      const cleanRow: BackupRow = {};
      for (const column of def.columns) {
        cleanRow[column.name] = column.name === def.ownerColumn ? userId : row[column.name];
      }
      return cleanRow;
    });
  }
  return prepared;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export type BackupParseResult =
  | { ok: true; payload: BackupPayload; summary: BackupSummary }
  | { ok: false; error: string };

/** 浏览器读取文件文本 / 服务端读取请求体后的统一解析入口（先查大小，再解析，再校验）。 */
export function parseBackupText(text: string): BackupParseResult {
  if (utf8ByteLength(text) > BACKUP_MAX_BYTES) {
    return { ok: false, error: `备份文件超过 ${BACKUP_MAX_MB} MB 上限，无法导入。` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, error: "备份文件不是有效的 JSON，请选择由本系统导出的备份文件。" };
  }
  return validateBackupPayload(parsed);
}

/** 与导出接口的 Content-Disposition 文件名保持一致：fushi-backup-YYYYMMDD-HHmm.json（上海时间）。 */
export function formatExportFilename(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `fushi-backup-${pick("year")}${pick("month")}${pick("day")}-${pick("hour")}${pick("minute")}.json`;
}

/**
 * 文献打卡表的现有触发器只允许：今天写正常打卡、最近 7 天内写补卡（必须有备注，每月最多 2 次）。
 * 这会让“跨天后恢复历史正常打卡”在数据库层失败，因此恢复前先按上海时间检查并给出明确原因，
 * 避免先删除现有数据再失败。返回空数组表示没有阻断项。
 */
export function getBackupRestoreBlockers(payload: BackupPayload, today: string): string[] {
  const blockers: string[] = [];
  const records = payload.tables.literature_records;
  if (records.length === 0) return blockers;

  const earliestMakeup = addDays(today, -7);
  let historicalNormal = 0;
  let future = 0;
  let makeupOnToday = 0;
  let makeupTooOld = 0;
  let makeupWithoutNote = 0;
  const makeupPerMonth = new Map<string, number>();

  for (const row of records) {
    const recordDate = row.record_date;
    const isMakeup = row.is_makeup === true;
    if (typeof recordDate !== "string" || !isValidDateOnly(recordDate)) continue;
    if (recordDate > today) {
      future += 1;
      continue;
    }
    if (recordDate === today) {
      if (isMakeup) makeupOnToday += 1;
      continue;
    }
    if (!isMakeup) {
      historicalNormal += 1;
      continue;
    }
    if (recordDate < earliestMakeup) makeupTooOld += 1;
    const note = typeof row.makeup_note === "string" ? btrim(row.makeup_note) : "";
    if (!note) makeupWithoutNote += 1;
    const month = recordDate.slice(0, 7);
    makeupPerMonth.set(month, (makeupPerMonth.get(month) ?? 0) + 1);
  }

  const overLimitMonths = [...makeupPerMonth.entries()].filter(([, count]) => count > 2).map(([month]) => month);

  if (historicalNormal > 0) {
    blockers.push(
      `有 ${historicalNormal} 条历史日期的正常文献打卡。现有数据库触发器只允许当天写正常打卡、最近 7 天内写补卡，跨天后无法直接恢复这些记录。`,
    );
  }
  if (future > 0) blockers.push(`有 ${future} 条文献打卡日期晚于今天。`);
  if (makeupOnToday > 0) blockers.push(`有 ${makeupOnToday} 条文献记录把今天标记为补卡（今天只能正常打卡）。`);
  if (makeupTooOld > 0) blockers.push(`有 ${makeupTooOld} 条补卡记录早于最近 7 天窗口。`);
  if (makeupWithoutNote > 0) blockers.push(`有 ${makeupWithoutNote} 条补卡记录缺少备注。`);
  if (overLimitMonths.length > 0) {
    blockers.push(`补卡记录在 ${overLimitMonths.join("、")} 超过每月 2 次上限。`);
  }
  if (blockers.length > 0) {
    blockers.push("这是现有文献补卡触发器带来的恢复限制；本次不会改动任何数据。");
  }
  return blockers;
}
