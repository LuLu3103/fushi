import { describe, expect, it } from "vitest";
import {
  BACKUP_APP,
  BACKUP_DELETE_ORDER,
  BACKUP_INSERT_ORDER,
  BACKUP_MAX_ROWS_PER_TABLE,
  BACKUP_TABLE_NAMES,
  BACKUP_TABLES,
  BACKUP_VERSION,
  countBackupRows,
  createBackupPayload,
  formatExportFilename,
  getBackupRestoreBlockers,
  parseBackupText,
  prepareRowsForRestore,
  summarizeBackup,
  validateBackupPayload,
  type BackupPayload,
  type BackupRow,
  type BackupTables,
} from "../src/lib/backup";

const TS = "2026-12-26T10:00:00.000Z";
const OTHER_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CURRENT_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function uuid(n: number): string {
  return `11111111-1111-4111-8111-${n.toString(16).padStart(12, "0")}`;
}

/** 一份字段齐全、表间引用自洽的合法备份（每张表 1 行）。 */
function buildTables(): BackupTables {
  return {
    chapter_notes: [
      { user_id: OTHER_USER_ID, chapter_id: "chapter-01", content_md: "# 章节笔记", updated_at: TS },
    ],
    flashcards: [
      {
        user_id: OTHER_USER_ID,
        card_id: "card-01",
        next_review_date: "2026-12-28",
        last_result: "fuzzy",
        last_reviewed_at: TS,
        review_count: 3,
        created_at: TS,
      },
    ],
    flashcard_reviews: [
      {
        id: uuid(1),
        user_id: OTHER_USER_ID,
        card_id: "card-01",
        result: "fuzzy",
        reviewed_at: TS,
        review_date: "2026-12-26",
      },
    ],
    textbook_highlights: [
      { id: uuid(2), user_id: OTHER_USER_ID, card_id: "card-01", quote: "肿瘤免疫治疗要点", created_at: TS },
    ],
    literature_records: [
      {
        id: uuid(3),
        user_id: OTHER_USER_ID,
        record_date: "2026-12-26",
        title: "文献 A",
        literature_id: "PMID:123456",
        is_makeup: false,
        makeup_note: null,
        created_at: TS,
        updated_at: TS,
      },
    ],
    speaking_attempts: [
      {
        id: uuid(4),
        user_id: OTHER_USER_ID,
        question_id: "sq-01",
        question_snapshot: "Tell me about yourself.",
        question_category: "自我介绍",
        reference_snapshot: "My name is ...",
        answer_text: "I am a medical student.",
        feedback: { completeness: 4, note: "不错" },
        created_at: TS,
      },
    ],
    speaking_timed_sessions: [
      {
        id: uuid(8),
        user_id: OTHER_USER_ID,
        question_id: "sq-01",
        question_snapshot: "Tell me about yourself.",
        started_at: TS,
        ended_at: "2026-12-26T10:01:00.000Z",
        duration_seconds: 60,
        created_at: TS,
      },
    ],
    expressions: [
      {
        id: uuid(5),
        user_id: OTHER_USER_ID,
        text: "In conclusion, ...",
        note: "收尾表达",
        tags: ["总结收尾"],
        source_type: "feedback",
        source_attempt_id: uuid(4),
        created_at: TS,
      },
    ],
    interview_questions: [
      {
        id: "user-q-1",
        owner_id: OTHER_USER_ID,
        category: "专业题",
        question: "什么是肿瘤免疫治疗？",
        reference_answer: "参考答案",
        keywords: ["免疫治疗"],
        difficulty: 2,
        tags: ["自导入"],
        sort_order: 10,
        created_at: TS,
      },
    ],
    interview_progress: [
      {
        user_id: OTHER_USER_ID,
        question_id: "user-q-1",
        familiarity: "known",
        in_mistakes: false,
        updated_at: TS,
      },
    ],
    mock_sessions: [
      {
        id: uuid(6),
        user_id: OTHER_USER_ID,
        mode: "gentle",
        question_count: 5,
        status: "completed",
        current_position: 5,
        started_at: TS,
        completed_at: TS,
        total_seconds: 600,
        created_at: TS,
      },
    ],
    mock_session_questions: [
      {
        id: uuid(7),
        session_id: uuid(6),
        user_id: OTHER_USER_ID,
        position: 0,
        question_id: "user-q-1",
        category: "专业题",
        question: "什么是肿瘤免疫治疗？",
        reference_answer: "参考答案",
        keywords: ["免疫治疗"],
        difficulty: 2,
        phase: "completed",
        phase_started_at: TS,
        thinking_seconds: 30,
        answering_seconds: 60,
        current_round: 1,
        main_answer: "我的回答",
        main_feedback: "反馈",
        followups: [{ round: 1, prompt: "追问", answer: "回答", feedback: "反馈" }],
        closing_feedback: "收束反馈",
        improvement_points: ["要点一"],
        started_at: TS,
        completed_at: TS,
        created_at: TS,
      },
    ],
  };
}

function buildPayload(tables: BackupTables = buildTables()): BackupPayload {
  return createBackupPayload(tables, new Date("2026-12-26T10:20:00.000Z"));
}

function expectValid(payload: unknown) {
  const result = validateBackupPayload(payload);
  expect(result.ok, result.ok ? "" : result.error).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return result;
}

function expectInvalid(payload: unknown, pattern?: RegExp) {
  const result = validateBackupPayload(payload);
  expect(result.ok).toBe(false);
  if (!result.ok && pattern) expect(result.error).toMatch(pattern);
  return result;
}

function expectTablesInvalid(mutate: (tables: BackupTables) => void, pattern?: RegExp) {
  const tables = buildTables();
  mutate(tables);
  return expectInvalid(buildPayload(tables), pattern);
}

function literatureRow(overrides: Partial<BackupRow>): BackupRow {
  return {
    id: uuid(3),
    user_id: OTHER_USER_ID,
    record_date: "2026-12-26",
    title: "文献 A",
    literature_id: "PMID:123456",
    is_makeup: false,
    makeup_note: null,
    created_at: TS,
    updated_at: TS,
    ...overrides,
  };
}

function payloadWithLiterature(rows: BackupRow[]): BackupPayload {
  const tables = buildTables();
  tables.literature_records = rows;
  return buildPayload(tables);
}

describe("backup format and validation", () => {
  it("接受完整版本 1 备份并给出逐表预览摘要", () => {
    const result = expectValid(buildPayload());
    expect(result.payload.app).toBe(BACKUP_APP);
    expect(result.payload.version).toBe(BACKUP_VERSION);
    expect(result.payload.exportedAt).toBe("2026-12-26T10:20:00.000Z");
    expect(result.summary.totalRows).toBe(12);
    expect(result.summary.nonEmptyTableCount).toBe(12);
    expect(result.summary.rows.map((row) => row.name)).toEqual([...BACKUP_TABLE_NAMES]);
    for (const name of BACKUP_TABLE_NAMES) expect(result.summary.counts[name]).toBe(1);
    expect(result.summary.rows.find((row) => row.name === "literature_records")?.label).toBe("文献打卡");
  });

  it("createBackupPayload 会补齐全部数据表并写入 app/version/exportedAt", () => {
    const payload = createBackupPayload({}, new Date("2026-12-26T16:05:00.000Z"));
    expect(payload.app).toBe(BACKUP_APP);
    expect(payload.version).toBe(BACKUP_VERSION);
    expect(payload.exportedAt).toBe("2026-12-26T16:05:00.000Z");
    expect(Object.keys(payload.tables)).toEqual([...BACKUP_TABLE_NAMES]);
    for (const name of BACKUP_TABLE_NAMES) expect(payload.tables[name]).toEqual([]);

    const result = expectValid(payload);
    expect(result.summary.totalRows).toBe(0);
    expect(result.summary.nonEmptyTableCount).toBe(0);
  });

  it("拒绝非对象、错误 app、未知版本、无效导出时间和未知顶层字段", () => {
    for (const value of [null, "text", 1, [], undefined]) expectInvalid(value);
    expectInvalid({ ...buildPayload(), app: "其他系统" }, /app/);
    expectInvalid({ ...buildPayload(), version: 2 }, /不支持的备份版本/);
    expectInvalid({ ...buildPayload(), version: "1" }, /version/);
    expectInvalid({ ...buildPayload(), exportedAt: "not-a-time" }, /导出时间/);
    expectInvalid({ ...buildPayload(), extra: true }, /不支持的顶层字段/);
    // 可被 Date.parse 解析的日期字符串（如 YYYY-MM-DD）也接受，页面按上海时间展示。
    expectValid({ ...buildPayload(), exportedAt: "2026-12-26" });
  });

  it("拒绝未知数据表、缺失数据表与非数组表值", () => {
    const withUnknownTable = buildPayload();
    (withUnknownTable.tables as Record<string, unknown>).auth_users = [{ id: "secret" }];
    expectInvalid(withUnknownTable, /不支持的数据表/);

    const missingTable = buildPayload();
    delete (missingTable.tables as Partial<BackupTables>).flashcards;
    expectInvalid(missingTable, /缺少数据表/);

    const wrongShape = buildPayload();
    (wrongShape.tables as unknown as Record<string, unknown>).flashcards = { "0": {} };
    expectInvalid(wrongShape, /必须是数组/);
  });

  it("兼容旧版 v1 备份：缺少新增的口语计时记录表时按空表导入，其它表仍缺一不可", () => {
    const legacy = buildPayload();
    delete (legacy.tables as Partial<BackupTables>).speaking_timed_sessions;
    const result = expectValid(legacy);
    expect(result.payload.version).toBe(BACKUP_VERSION);
    expect(result.payload.tables.speaking_timed_sessions).toEqual([]);
    expect(result.summary.counts.speaking_timed_sessions).toBe(0);
    expect(result.summary.rows.map((row) => row.name)).toEqual([...BACKUP_TABLE_NAMES]);
    expect(result.summary.totalRows).toBe(11);
    expect(result.summary.nonEmptyTableCount).toBe(11);

    const stillMissing = buildPayload();
    delete (stillMissing.tables as Partial<BackupTables>).speaking_attempts;
    expectInvalid(stillMissing, /缺少数据表/);
  });

  it("拒绝未知字段与缺失字段，错误信息不回显字段值", () => {
    const extra = buildPayload();
    (extra.tables.chapter_notes[0] as BackupRow).api_key = "sk-test-should-not-echo";
    const extraResult = expectInvalid(extra, /不支持的字段“api_key”/);
    if (!extraResult.ok) expect(extraResult.error).not.toContain("sk-test-should-not-echo");

    expectTablesInvalid((tables) => {
      delete (tables.chapter_notes[0] as BackupRow).content_md;
    }, /缺少字段“content_md”/);

    expectTablesInvalid((tables) => {
      delete (tables.mock_session_questions[0] as BackupRow).main_feedback;
    }, /缺少字段“main_feedback”/);

    expectTablesInvalid((tables) => {
      (tables.chapter_notes[0] as BackupRow).content_md = 123;
    }, /类型或格式不正确/);
  });

  it("归属字段 user_id / owner_id 可省略或为任意值，导入时一律改写为当前用户", () => {
    const payload = buildPayload();
    delete (payload.tables.chapter_notes[0] as BackupRow).user_id;
    (payload.tables.interview_questions[0] as BackupRow).owner_id = "not-a-uuid";
    (payload.tables.flashcards[0] as BackupRow).user_id = "another-user";
    const result = expectValid(payload);
    const prepared = prepareRowsForRestore(result.payload.tables, CURRENT_USER_ID);
    expect(prepared.chapter_notes[0].user_id).toBe(CURRENT_USER_ID);
    expect(prepared.flashcards[0].user_id).toBe(CURRENT_USER_ID);
    expect(prepared.interview_questions[0].owner_id).toBe(CURRENT_USER_ID);
  });

  it("校验字段类型、枚举、数值范围与长度", () => {
    expectTablesInvalid((tables) => {
      tables.flashcards[0].review_count = -1;
    }, /超出允许范围/);
    expectTablesInvalid((tables) => {
      tables.flashcards[0].last_result = "mastered";
    }, /取值不在允许范围内/);
    expectTablesInvalid((tables) => {
      tables.flashcard_reviews[0].id = "not-a-uuid";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.literature_records[0].record_date = "2026-02-30";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.literature_records[0].is_makeup = "false";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.expressions[0].tags = ["ok", 3];
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.mock_session_questions[0].followups = "not-an-array";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.interview_questions[0].question = "   ";
    }, /长度不符合要求/);
    expectTablesInvalid((tables) => {
      tables.textbook_highlights[0].quote = "a";
    }, /长度不符合要求/);
    expectTablesInvalid((tables) => {
      tables.mock_sessions[0].question_count = 2;
    }, /超出允许范围/);
    expectTablesInvalid((tables) => {
      tables.mock_session_questions[0].phase = "unknown";
    }, /取值不在允许范围内/);
    expectTablesInvalid((tables) => {
      tables.chapter_notes[0].updated_at = "not-a-time";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.expressions[0].source_type = "ai";
    }, /取值不在允许范围内/);
  });

  it("校验口语计时记录的时长范围、快照长度、时间顺序、ID 与必填字段", () => {
    for (const duration of [0, 86401, -1]) {
      expectTablesInvalid((tables) => {
        tables.speaking_timed_sessions[0].duration_seconds = duration;
      }, /超出允许范围/);
    }
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].duration_seconds = 60.5;
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].duration_seconds = "60";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].id = "not-a-uuid";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].started_at = "not-a-time";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].ended_at = "not-a-time";
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].question_id = 123;
    }, /类型或格式不正确/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].question_snapshot = "   ";
    }, /长度不符合要求/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].question_snapshot = "题".repeat(1001);
    }, /长度不符合要求/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].ended_at = "2026-12-26T09:59:59.000Z";
    }, /结束时间早于开始时间/);
    for (const field of ["id", "question_id", "question_snapshot", "started_at", "ended_at", "duration_seconds"] as const) {
      expectTablesInvalid((tables) => {
        delete (tables.speaking_timed_sessions[0] as BackupRow)[field];
      }, new RegExp(`缺少字段“${field}”`));
    }
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions[0].created_at = "not-a-time";
    }, /类型或格式不正确/);
  });

  it("口语计时记录接受时长 1/86400、快照 1000 字符、question_id 为 null 与起止时间相同", () => {
    const tables = buildTables();
    tables.speaking_timed_sessions[0].duration_seconds = 1;
    tables.speaking_timed_sessions[0].question_snapshot = "题".repeat(1000);
    tables.speaking_timed_sessions[0].question_id = null;
    tables.speaking_timed_sessions[0].ended_at = tables.speaking_timed_sessions[0].started_at;
    expectValid(buildPayload(tables));

    tables.speaking_timed_sessions[0].duration_seconds = 86400;
    expectValid(buildPayload(tables));
  });

  it("口语计时记录的 user_id 可省略或为非法值，导入时一律改写为当前用户且保留 id / question_id", () => {
    const tables = buildTables();
    tables.speaking_timed_sessions[0].user_id = "not-a-uuid";
    const prepared = prepareRowsForRestore(expectValid(buildPayload(tables)).payload.tables, CURRENT_USER_ID);
    expect(prepared.speaking_timed_sessions[0].user_id).toBe(CURRENT_USER_ID);
    expect(prepared.speaking_timed_sessions[0].id).toBe(uuid(8));
    expect(prepared.speaking_timed_sessions[0].question_id).toBe("sq-01");

    const omitted = buildTables();
    delete (omitted.speaking_timed_sessions[0] as BackupRow).user_id;
    const preparedOmitted = prepareRowsForRestore(expectValid(buildPayload(omitted)).payload.tables, CURRENT_USER_ID);
    expect(preparedOmitted.speaking_timed_sessions[0].id).toBe(uuid(8));
    expect(preparedOmitted.speaking_timed_sessions[0].user_id).toBe(CURRENT_USER_ID);
  });

  it("允许合法可空字段为 null", () => {
    const tables = buildTables();
    tables.expressions[0].source_attempt_id = null;
    tables.expressions[0].note = null;
    tables.flashcards[0].last_result = null;
    tables.flashcards[0].last_reviewed_at = null;
    tables.interview_progress[0].familiarity = null;
    tables.speaking_timed_sessions[0].question_id = null;
    expectValid(buildPayload(tables));
  });

  it("拒绝表内唯一键重复（按恢复后归属同一用户检查）", () => {
    expectTablesInvalid((tables) => {
      tables.chapter_notes.push({ ...tables.chapter_notes[0], content_md: "另一条" });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.flashcards.push({ ...tables.flashcards[0] });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.flashcard_reviews.push({ ...tables.flashcard_reviews[0] });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.literature_records.push({ ...tables.literature_records[0], id: uuid(20) });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.interview_questions.push({ ...tables.interview_questions[0] });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.interview_progress.push({ ...tables.interview_progress[0] });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.mock_sessions.push({ ...tables.mock_sessions[0] });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.mock_session_questions.push({ ...tables.mock_session_questions[0], id: uuid(21) });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.textbook_highlights.push({ ...tables.textbook_highlights[0], id: uuid(22) });
    }, /重复记录/);
    expectTablesInvalid((tables) => {
      tables.speaking_timed_sessions.push({ ...tables.speaking_timed_sessions[0], duration_seconds: 30 });
    }, /重复记录/);
  });

  it("同一张卡的多条复习记录（不同 id / 日期）不算重复", () => {
    const tables = buildTables();
    tables.flashcard_reviews.push({ ...tables.flashcard_reviews[0], id: uuid(23), review_date: "2026-12-25" });
    expectValid(buildPayload(tables));
  });

  it("拒绝备份内部断裂的引用：表达积累→口语练习、模拟题→模拟场次", () => {
    expectTablesInvalid((tables) => {
      tables.expressions[0].source_attempt_id = uuid(999);
    }, /表达积累/);
    expectTablesInvalid((tables) => {
      tables.mock_session_questions[0].session_id = uuid(999);
    }, /模拟面试题目/);
  });

  it("拒绝超过单表上限或总行数上限的备份", () => {
    const tooManyInOneTable = buildPayload();
    (tooManyInOneTable.tables as unknown as Record<string, unknown>).flashcards = new Array(
      BACKUP_MAX_ROWS_PER_TABLE + 1,
    );
    expectInvalid(tooManyInOneTable, /超过单表/);

    const tooManyInTotal = buildPayload();
    const tables = tooManyInTotal.tables as unknown as Record<string, unknown>;
    for (const name of ["chapter_notes", "flashcards", "flashcard_reviews", "textbook_highlights"]) {
      tables[name] = new Array(BACKUP_MAX_ROWS_PER_TABLE);
    }
    expectInvalid(tooManyInTotal, /总行数超过/);
  });

  it("校验不会修改传入的 payload", () => {
    const payload = buildPayload();
    const before = JSON.stringify(payload);
    expectValid(payload);
    expect(JSON.stringify(payload)).toBe(before);
  });
});

describe("backup scope and restore ordering", () => {
  it("备份白名单不含任何凭据 / 共享内容表", () => {
    expect(BACKUP_TABLE_NAMES).not.toContain("textbook_cards");
    expect(BACKUP_TABLE_NAMES).not.toContain("textbook_chapters");
    expect(BACKUP_TABLE_NAMES).not.toContain("speaking_questions");
    expect(BACKUP_TABLE_NAMES).not.toContain("study_ai_key");
    expect(BACKUP_TABLE_NAMES).not.toContain("users");
    const columnNames = BACKUP_TABLES.flatMap((def) => def.columns.map((column) => column.name));
    for (const name of columnNames) {
      expect(name).not.toMatch(/api_key|cookie|password|passwd|secret|token/i);
    }
    expect(BACKUP_TABLES.find((def) => def.name === "interview_questions")?.ownerColumn).toBe("owner_id");
    expect(BACKUP_TABLES.filter((def) => def.ownerColumn === "user_id")).toHaveLength(11);
    expect(BACKUP_TABLES.find((def) => def.name === "speaking_timed_sessions")).toMatchObject({
      label: "口语计时记录",
      ownerColumn: "user_id",
      orderBy: ["user_id", "created_at", "id"],
    });
  });

  it("写入顺序覆盖全部表且父表先于子表；删除顺序相反", () => {
    expect([...BACKUP_INSERT_ORDER].sort()).toEqual([...BACKUP_TABLE_NAMES].sort());
    expect([...BACKUP_DELETE_ORDER].sort()).toEqual([...BACKUP_TABLE_NAMES].sort());
    for (const [parent, child] of [
      ["interview_questions", "interview_progress"],
      ["interview_questions", "mock_session_questions"],
      ["mock_sessions", "mock_session_questions"],
      ["speaking_attempts", "expressions"],
    ] as const) {
      expect(BACKUP_INSERT_ORDER.indexOf(parent)).toBeLessThan(BACKUP_INSERT_ORDER.indexOf(child));
      expect(BACKUP_DELETE_ORDER.indexOf(child)).toBeLessThan(BACKUP_DELETE_ORDER.indexOf(parent));
    }
  });

  it("prepareRowsForRestore 覆盖归属字段、剔除白名单外字段且不修改原对象", () => {
    const tables = buildTables();
    (tables.chapter_notes[0] as BackupRow).api_key = "sk-should-be-dropped";
    (tables.flashcards[0] as BackupRow).user_id = "someone-else";
    (tables.interview_questions[0] as BackupRow).owner_id = "another-user";
    const before = JSON.stringify(tables);

    const prepared = prepareRowsForRestore(tables, CURRENT_USER_ID);
    expect(JSON.stringify(tables)).toBe(before);

    for (const def of BACKUP_TABLES) {
      for (const row of prepared[def.name]) {
        expect(row[def.ownerColumn]).toBe(CURRENT_USER_ID);
        expect(Object.keys(row).sort()).toEqual(def.columns.map((column) => column.name).sort());
      }
    }
    expect(prepared.chapter_notes[0]).not.toHaveProperty("api_key");
    expect(prepared.chapter_notes[0].content_md).toBe("# 章节笔记");
    expect(prepared.mock_session_questions[0].followups).toEqual(tables.mock_session_questions[0].followups);
  });
});

describe("backup summary and parsing", () => {
  it("summarizeBackup / countBackupRows 正确统计各表与总量", () => {
    const tables = buildTables();
    tables.flashcards.push({ ...tables.flashcards[0], card_id: "card-02" });
    const payload = buildPayload(tables);
    const summary = summarizeBackup(payload);
    expect(summary.counts.flashcards).toBe(2);
    expect(summary.totalRows).toBe(13);
    expect(summary.nonEmptyTableCount).toBe(12);
    expect(countBackupRows(payload.tables)).toEqual(summary.counts);
  });

  it("parseBackupText 支持 BOM，友好处理无效 JSON 与未知版本", () => {
    const good = parseBackupText("\uFEFF" + JSON.stringify(buildPayload()));
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.summary.totalRows).toBe(12);

    const bad = parseBackupText("{not json");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/JSON/);

    const wrongVersion = parseBackupText(JSON.stringify({ ...buildPayload(), version: 7 }));
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.error).toMatch(/不支持的备份版本/);
  });

  it("导出文件名按上海时间生成 fushi-backup-YYYYMMDD-HHmm.json", () => {
    expect(formatExportFilename(new Date("2026-12-26T16:05:00.000Z"))).toBe("fushi-backup-20261227-0005.json");
    expect(formatExportFilename(new Date("2026-12-26T15:59:00.000Z"))).toBe("fushi-backup-20261226-2359.json");
  });
});

describe("literature restore preflight", () => {
  it("跨天后恢复历史日期的正常文献打卡不再被预检阻断", () => {
    const payload = payloadWithLiterature([literatureRow({ record_date: "2026-01-05" })]);
    expectValid(payload);
    expect(getBackupRestoreBlockers(payload, "2026-12-26")).toEqual([]);
  });

  it("未来日期、把今天标成补卡、超过 7 天窗口、缺少备注、同月超过 2 次补卡均不再阻断恢复", () => {
    const payloads = [
      payloadWithLiterature([literatureRow({ record_date: "2026-12-27" })]),
      payloadWithLiterature([literatureRow({ is_makeup: true, makeup_note: "补记" })]),
      payloadWithLiterature([
        literatureRow({ id: uuid(40), record_date: "2026-12-18", is_makeup: true, makeup_note: "补记" }),
      ]),
      payloadWithLiterature([
        literatureRow({ id: uuid(41), record_date: "2026-12-24", is_makeup: true, makeup_note: "   " }),
      ]),
      payloadWithLiterature([
        literatureRow({ id: uuid(50), record_date: "2026-12-20", is_makeup: true, makeup_note: "补记" }),
        literatureRow({ id: uuid(51), record_date: "2026-12-21", is_makeup: true, makeup_note: "补记" }),
        literatureRow({ id: uuid(52), record_date: "2026-12-22", is_makeup: true, makeup_note: "补记" }),
      ]),
    ];
    for (const payload of payloads) {
      expectValid(payload);
      expect(getBackupRestoreBlockers(payload, "2026-12-26")).toEqual([]);
    }
  });

  it("当天正常打卡、最近 7 天内且当月不超过 2 次的补卡仍然没有阻断项", () => {
    expect(getBackupRestoreBlockers(payloadWithLiterature([literatureRow({})]), "2026-12-26")).toEqual([]);

    const rows = [
      literatureRow({ id: uuid(30), record_date: "2026-12-24", is_makeup: true, makeup_note: "补记" }),
      literatureRow({ id: uuid(31), record_date: "2026-12-19", is_makeup: true, makeup_note: "补记" }),
    ];
    expect(getBackupRestoreBlockers(payloadWithLiterature(rows), "2026-12-26")).toEqual([]);
  });

  it("没有文献记录时同样没有阻断项", () => {
    expect(getBackupRestoreBlockers(payloadWithLiterature([]), "2099-01-01")).toEqual([]);
  });
});
