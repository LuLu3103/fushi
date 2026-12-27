import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BACKUP_TABLES,
  createBackupPayload,
  type BackupPayload,
  type BackupRow,
  type BackupTables,
} from "../src/lib/backup";
import { exportUserBackup, restoreUserBackup } from "../src/lib/backup-client";

const TS = "2026-12-26T10:00:00.000Z";
const OTHER_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CURRENT_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function uuid(n: number): string {
  return `11111111-1111-4111-8111-${n.toString(16).padStart(12, "0")}`;
}

/** 一份字段齐全、表间引用自洽的合法备份（每张表 1 行）。 */
function makeTables(owner: string): BackupTables {
  return {
    chapter_notes: [
      { user_id: owner, chapter_id: "chapter-01", content_md: "# 章节笔记", updated_at: TS },
    ],
    flashcards: [
      {
        user_id: owner,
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
        user_id: owner,
        card_id: "card-01",
        result: "fuzzy",
        reviewed_at: TS,
        review_date: "2026-12-26",
      },
    ],
    textbook_highlights: [
      { id: uuid(2), user_id: owner, card_id: "card-01", quote: "肿瘤免疫治疗要点", created_at: TS },
    ],
    literature_records: [
      {
        id: uuid(3),
        user_id: owner,
        record_date: "2026-12-20",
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
        user_id: owner,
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
        user_id: owner,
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
        user_id: owner,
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
        owner_id: owner,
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
        user_id: owner,
        question_id: "user-q-1",
        familiarity: "known",
        in_mistakes: false,
        updated_at: TS,
      },
    ],
    mock_sessions: [
      {
        id: uuid(6),
        user_id: owner,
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
        user_id: owner,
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
        followups: [{ round: 1, prompt: "追问" }],
        closing_feedback: "收束反馈",
        improvement_points: ["要点一"],
        started_at: TS,
        completed_at: TS,
        created_at: TS,
      },
    ],
  };
}

/** 恢复前当前账号在数据库里的快照（与目标备份的取值刻意不同）。 */
function snapshotTables(): BackupTables {
  const tables = makeTables(CURRENT_USER_ID);
  tables.chapter_notes[0].content_md = "恢复前的章节笔记";
  tables.flashcards[0].review_count = 9;
  tables.literature_records = [
    {
      id: uuid(33),
      user_id: CURRENT_USER_ID,
      record_date: "2026-01-01",
      title: "恢复前文献",
      literature_id: "PMID:OLD",
      is_makeup: true,
      makeup_note: "旧补卡",
      created_at: TS,
      updated_at: TS,
    },
  ];
  tables.speaking_timed_sessions = [
    {
      id: uuid(38),
      user_id: CURRENT_USER_ID,
      question_id: null,
      question_snapshot: "恢复前的自由口语练习",
      started_at: TS,
      ended_at: "2026-12-26T10:05:00.000Z",
      duration_seconds: 300,
      created_at: TS,
    },
  ];
  return tables;
}

/** 要恢复进去的目标数据：归属列故意写成另一个账号，验证客户端一律改写为当前用户。 */
function targetTables(): BackupTables {
  const tables = makeTables(OTHER_USER_ID);
  tables.chapter_notes[0].content_md = "# 备份里的章节笔记";
  return tables;
}

function targetPayload(): BackupPayload {
  return createBackupPayload(targetTables(), new Date("2026-12-26T10:20:00.000Z"));
}

function initialState(): Record<string, DbRow[]> {
  const current = snapshotTables();
  return {
    ...current,
    flashcards: [
      ...current.flashcards,
      {
        user_id: OTHER_USER_ID,
        card_id: "other-card",
        next_review_date: "2026-12-28",
        last_result: null,
        last_reviewed_at: null,
        review_count: 0,
        created_at: TS,
      },
    ],
    speaking_timed_sessions: [
      ...current.speaking_timed_sessions,
      {
        id: uuid(88),
        user_id: OTHER_USER_ID,
        question_id: "sq-01",
        question_snapshot: "他人的计时记录",
        started_at: TS,
        ended_at: "2026-12-26T10:02:00.000Z",
        duration_seconds: 120,
        created_at: TS,
      },
    ],
    textbook_chapters: [{ id: "chapter-01" }],
    textbook_cards: [{ id: "card-01" }],
    speaking_questions: [{ id: "sq-01" }],
  };
}

// ───────────────────────── 内存版 Supabase（仅覆盖备份客户端用到的 PostgREST 形状） ─────────────────────────
// 不是数据库真实行为的完整模拟：只验证客户端是否按预期过滤/分页/改写归属/走 RPC/失败回滚。

type DbRow = Record<string, unknown>;
type FakeError = { code?: string; message?: string };
type FakeResult = { data?: unknown; error: FakeError | null; count?: number | null };

class FakeQuery implements PromiseLike<FakeResult> {
  private mode: "select" | "delete" | "insert" = "select";
  private filters: Array<[string, unknown]> = [];
  private inFilter: { column: string; values: unknown[] } | null = null;
  private orders: Array<{ column: string; ascending: boolean }> = [];
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  private head = false;
  private countMode = false;
  private inserted: DbRow[] = [];

  constructor(
    private readonly db: FakeSupabase,
    private readonly table: string,
  ) {}

  select(_columns: string, options?: { count?: string; head?: boolean }): this {
    this.mode = "select";
    this.head = options?.head === true;
    this.countMode = options?.count === "exact";
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.inFilter = { column, values: [...values] };
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  range(from: number, to: number): this {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  delete(): this {
    this.mode = "delete";
    return this;
  }

  insert(rows: DbRow[]): this {
    this.mode = "insert";
    this.inserted = rows;
    return this;
  }

  then<TResult1 = FakeResult, TResult2 = never>(
    onfulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private matches(row: DbRow): boolean {
    if (!this.filters.every(([column, value]) => row[column] === value)) return false;
    if (this.inFilter && !this.inFilter.values.includes(row[this.inFilter.column])) return false;
    return true;
  }

  private async execute(): Promise<FakeResult> {
    this.db.operations.push({ table: this.table, mode: this.mode });

    if (this.mode === "delete") {
      this.db.deleteCalls += 1;
      const error = this.db.deleteErrors.get(this.table);
      if (error) return { error };
      if (!this.db.denyDeleteTables.has(this.table)) {
        this.db.tables[this.table] = (this.db.tables[this.table] ?? []).filter((row) => !this.matches(row));
      }
      return { error: null };
    }

    if (this.mode === "insert") {
      this.db.insertCalls += 1;
      const error = this.db.insertErrors.get(this.table);
      if (error) {
        // 一次性错误：模拟约束冲突/网络失败，回滚时写入快照应当成功。
        this.db.insertErrors.delete(this.table);
        return { error };
      }
      this.db.tables[this.table] = [
        ...(this.db.tables[this.table] ?? []),
        ...this.inserted.map((row) => ({ ...row })),
      ];
      return { error: null };
    }

    let rows = [...(this.db.tables[this.table] ?? [])].filter((row) => this.matches(row));
    for (const order of [...this.orders].reverse()) {
      rows = rows.sort((left, right) => {
        const a = left[order.column];
        const b = right[order.column];
        let compared = 0;
        if (a !== b) {
          if (a === null || typeof a === "undefined") compared = -1;
          else if (b === null || typeof b === "undefined") compared = 1;
          else if (typeof a === "number" && typeof b === "number") compared = a - b;
          else compared = String(a) < String(b) ? -1 : 1;
        }
        return order.ascending ? compared : -compared;
      });
    }

    const error = this.db.selectErrors.get(this.table);
    if (error) return { error, count: null };
    if (this.head) return { data: null, error: null, count: rows.length };

    let page = rows;
    if (this.rangeFrom !== null && this.rangeTo !== null) {
      const limit = this.db.pageLimit;
      const to = limit === null ? this.rangeTo : Math.min(this.rangeTo, this.rangeFrom + limit - 1);
      page = rows.slice(this.rangeFrom, to + 1);
    }
    return {
      data: page.map((row) => ({ ...row })),
      error: null,
      count: this.countMode ? rows.length : null,
    };
  }
}

class FakeSupabase {
  tables: Record<string, DbRow[]>;
  pageLimit: number | null = null;
  operations: Array<{ table: string; mode: string }> = [];
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  rpcError: FakeError | null = null;
  insertErrors = new Map<string, FakeError>();
  deleteErrors = new Map<string, FakeError>();
  denyDeleteTables = new Set<string>();
  selectErrors = new Map<string, FakeError>();
  deleteCalls = 0;
  insertCalls = 0;

  constructor(tables: Record<string, DbRow[]>) {
    this.tables = Object.fromEntries(
      Object.entries(tables).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]),
    );
  }

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }

  async rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: FakeError | null }> {
    this.rpcCalls.push({ name, args });
    if (name !== "restore_literature_records") {
      return { data: null, error: { code: "PGRST202", message: "Could not find the function in the schema cache" } };
    }
    if (this.rpcError) return { data: null, error: this.rpcError };
    const rows = (args.p_rows as DbRow[]).map((row) => ({ ...row }));
    const others = (this.tables.literature_records ?? []).filter(
      (row) => row.user_id !== CURRENT_USER_ID,
    );
    // 模拟 RPC：只替换当前用户的文献记录，强制归属当前用户，并由触发器覆盖 updated_at。
    const inserted = rows.map((row) => ({
      ...row,
      user_id: CURRENT_USER_ID,
      updated_at: "2026-12-27T00:00:00.000Z",
    }));
    this.tables.literature_records = [...others, ...inserted];
    return { data: inserted.length, error: null };
  }

  asClient(): SupabaseClient {
    return this as unknown as SupabaseClient;
  }
}

function currentUserRows(db: FakeSupabase, table: string): DbRow[] {
  return (db.tables[table] ?? []).filter(
    (row) => row.user_id === CURRENT_USER_ID || row.owner_id === CURRENT_USER_ID,
  );
}

function rowKeys(rows: DbRow[]): string[] {
  return rows
    .map((row) =>
      JSON.stringify(
        Object.keys(row)
          .sort()
          .map((key) => [key, row[key]]),
      ),
    )
    .sort();
}

/** 当前账号的 12 张表是否与预期逐行一致（另一账号的数据另行断言不受影响）。 */
function expectCurrentUserState(db: FakeSupabase, expected: BackupTables): void {
  for (const def of BACKUP_TABLES) {
    expect(rowKeys(currentUserRows(db, def.name)), def.name).toEqual(rowKeys(expected[def.name]));
  }
}

describe("backup-client export", () => {
  it("按当前用户过滤、按稳定排序分页导出 12 张表，并自检为合法 v1 备份", async () => {
    const state = initialState();
    state.chapter_notes = [
      ...state.chapter_notes,
      ...[2, 3, 4, 5].map((n) => ({
        user_id: CURRENT_USER_ID,
        chapter_id: `chapter-0${n}`,
        content_md: `笔记 ${n}`,
        updated_at: TS,
      })),
    ];
    const db = new FakeSupabase(state);
    // 模拟 PostgREST max-rows 小于客户端请求的 500：客户端必须用实际累计行数继续翻页。
    db.pageLimit = 2;

    const payload = await exportUserBackup(
      db.asClient(),
      CURRENT_USER_ID,
      new Date("2026-12-26T12:00:00.000Z"),
    );

    expect(payload.exportedAt).toBe("2026-12-26T12:00:00.000Z");
    expect(payload.tables.chapter_notes).toHaveLength(5);
    expect(payload.tables.chapter_notes.map((row) => row.chapter_id)).toEqual([
      "chapter-01",
      "chapter-02",
      "chapter-03",
      "chapter-04",
      "chapter-05",
    ]);
    // 另一账号的闪卡不会混入导出。
    expect(payload.tables.flashcards).toHaveLength(1);
    expect(payload.tables.flashcards[0].card_id).toBe("card-01");
    expect(payload.tables.literature_records).toHaveLength(1);
    for (const def of BACKUP_TABLES) {
      if (def.name !== "chapter_notes") expect(payload.tables[def.name]).toHaveLength(1);
    }
    // 口语计时记录只导出当前用户的行与白名单字段。
    expect(payload.tables.speaking_timed_sessions[0]).toMatchObject({
      id: uuid(38),
      user_id: CURRENT_USER_ID,
      question_id: null,
      question_snapshot: "恢复前的自由口语练习",
      duration_seconds: 300,
    });
    expect(Object.keys(payload.tables.speaking_timed_sessions[0]).sort()).toEqual([
      "created_at",
      "duration_seconds",
      "ended_at",
      "id",
      "question_id",
      "question_snapshot",
      "started_at",
      "user_id",
    ]);
    // 导出阶段绝不调用 RPC，也不会删除/写入。
    expect(db.rpcCalls).toHaveLength(0);
    expect(db.deleteCalls).toBe(0);
    expect(db.insertCalls).toBe(0);
  });

  it("口语计时记录按 created_at + id 稳定分页导出，不混入他人记录", async () => {
    const state = initialState();
    state.speaking_timed_sessions = [
      ...state.speaking_timed_sessions,
      ...[
        { id: uuid(101), created_at: "2026-12-26T11:00:00.000Z", duration: 10 },
        { id: uuid(102), created_at: "2026-12-26T09:00:00.000Z", duration: 20 },
        { id: uuid(103), created_at: "2026-12-26T11:00:00.000Z", duration: 30 },
      ].map(({ id, created_at, duration }) => ({
        id,
        user_id: CURRENT_USER_ID,
        question_id: "sq-01",
        question_snapshot: `计时记录 ${duration}`,
        started_at: TS,
        ended_at: "2026-12-26T10:10:00.000Z",
        duration_seconds: duration,
        created_at,
      })),
    ];
    const db = new FakeSupabase(state);
    db.pageLimit = 2;

    const payload = await exportUserBackup(
      db.asClient(),
      CURRENT_USER_ID,
      new Date("2026-12-26T12:00:00.000Z"),
    );

    expect(payload.tables.speaking_timed_sessions.map((row) => row.id)).toEqual([
      uuid(102),
      uuid(38),
      uuid(101),
      uuid(103),
    ]);
    expect(payload.tables.speaking_timed_sessions.some((row) => row.id === uuid(88))).toBe(false);
    for (const row of payload.tables.speaking_timed_sessions) {
      expect(row.user_id).toBe(CURRENT_USER_ID);
    }
  });
});

describe("backup-client restore", () => {
  it("恢复成功：11 张表走用户 RLS，文献打卡整表交给受控 RPC，归属一律改写为当前用户", async () => {
    const db = new FakeSupabase(initialState());
    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, targetPayload());

    expect(outcome.ok, outcome.ok ? "" : outcome.error).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.totalRows).toBe(12);
    for (const def of BACKUP_TABLES) expect(outcome.counts[def.name]).toBe(1);

    expect(db.rpcCalls).toHaveLength(1);
    expect(db.rpcCalls[0].name).toBe("restore_literature_records");
    const rpcRows = db.rpcCalls[0].args.p_rows as BackupRow[];
    expect(rpcRows).toHaveLength(1);
    expect(rpcRows[0].user_id).toBe(CURRENT_USER_ID);
    expect(rpcRows[0].id).toBe(uuid(3));
    expect(rpcRows[0].record_date).toBe("2026-12-20");
    expect(rpcRows[0].title).toBe("文献 A");
    expect(rpcRows[0].is_makeup).toBe(false);
    expect(rpcRows[0].makeup_note).toBeNull();

    // 文献记录只能经 RPC 替换：客户端从未对 literature_records 执行 delete / insert。
    expect(
      db.operations.filter((op) => op.table === "literature_records" && op.mode !== "select"),
    ).toEqual([]);

    for (const def of BACKUP_TABLES) {
      const own = (db.tables[def.name] ?? []).filter(
        (row) => row[def.ownerColumn] === CURRENT_USER_ID,
      );
      expect(own, def.name).toHaveLength(1);
    }
    expect(
      db.tables.chapter_notes.find((row) => row.user_id === CURRENT_USER_ID)?.content_md,
    ).toBe("# 备份里的章节笔记");
    expect(
      db.tables.flashcards.find((row) => row.user_id === CURRENT_USER_ID)?.review_count,
    ).toBe(3);
    expect(
      db.tables.interview_questions.find((row) => row.owner_id === CURRENT_USER_ID)?.id,
    ).toBe("user-q-1");
    // 口语计时记录保留原 id / question_id / 时长，归属改写为当前用户。
    expect(
      db.tables.speaking_timed_sessions.find((row) => row.user_id === CURRENT_USER_ID),
    ).toMatchObject({
      id: uuid(8),
      question_id: "sq-01",
      question_snapshot: "Tell me about yourself.",
      started_at: TS,
      ended_at: "2026-12-26T10:01:00.000Z",
      duration_seconds: 60,
      created_at: TS,
    });
    // 其它账号的记录不受影响。
    const others = (db.tables.flashcards ?? []).filter((row) => row.user_id === OTHER_USER_ID);
    expect(others).toHaveLength(1);
    expect(others[0].card_id).toBe("other-card");
    expect(
      (db.tables.speaking_timed_sessions ?? []).filter((row) => row.user_id === OTHER_USER_ID),
    ).toHaveLength(1);
  });

  it("口语计时记录引用的口语题不存在时在修改任何数据前被预检阻断", async () => {
    const db = new FakeSupabase(initialState());
    const payload = targetPayload();
    payload.tables.speaking_timed_sessions[0].question_id = "sq-missing";

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, payload);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("preflight");
    expect(outcome.status).toBe(409);
    expect(outcome.rolledBack).toBeNull();
    expect(outcome.error).toContain("口语计时题目");
    expect(db.deleteCalls).toBe(0);
    expect(db.insertCalls).toBe(0);
    expect(db.rpcCalls).toHaveLength(0);
    expectCurrentUserState(db, snapshotTables());
  });

  it("口语计时记录写入失败时按 touched 回滚到快照，其它表与文献均保持导入前状态", async () => {
    const db = new FakeSupabase(initialState());
    db.insertErrors.set("speaking_timed_sessions", {
      code: "23503",
      message: 'insert or update on table "speaking_timed_sessions" violates foreign key constraint',
    });

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, targetPayload());

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("apply");
    expect(outcome.rolledBack).toBe(true);
    expect(outcome.error).toContain("口语计时记录");
    expect(outcome.error).toContain("引用的记录不存在");
    // 失败发生在核心表阶段，文献表还没被触碰，因此不应调用 RPC。
    expect(db.rpcCalls).toHaveLength(0);
    expectCurrentUserState(db, snapshotTables());
    expect(
      (db.tables.speaking_timed_sessions ?? []).filter((row) => row.user_id === OTHER_USER_ID),
    ).toHaveLength(1);
    expect(
      db.operations.filter((op) => op.table === "speaking_timed_sessions" && op.mode === "insert"),
    ).toHaveLength(2);
  });

  it("旧版 v1 备份缺少口语计时记录表时按空表恢复：清空本人记录，不影响他人记录", async () => {
    const db = new FakeSupabase(initialState());
    const legacy = targetPayload();
    delete (legacy.tables as Partial<BackupTables>).speaking_timed_sessions;

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, legacy);

    expect(outcome.ok, outcome.ok ? "" : outcome.error).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.counts.speaking_timed_sessions).toBe(0);
    expect(outcome.totalRows).toBe(11);
    expect(currentUserRows(db, "speaking_timed_sessions")).toEqual([]);
    expect(
      (db.tables.speaking_timed_sessions ?? []).filter((row) => row.user_id === OTHER_USER_ID),
    ).toHaveLength(1);
  });

  it("文献 RPC 未安装/失败时：已替换的核心表按快照回滚，并提示执行 202612270006 迁移", async () => {
    const db = new FakeSupabase(initialState());
    db.rpcError = {
      code: "PGRST202",
      message:
        "Could not find the function public.restore_literature_records(p_rows) in the schema cache",
    };

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, targetPayload());

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("apply");
    expect(outcome.rolledBack).toBe(true);
    expect(outcome.code).toBe("RESTORE_FAILED_ROLLED_BACK");
    expect(outcome.error).toContain("202612270006_literature_restore_rpc.sql");
    expect(outcome.error).toContain("自动回滚");
    expect(db.rpcCalls).toHaveLength(1);
    expectCurrentUserState(db, snapshotTables());
    expect((db.tables.flashcards ?? []).filter((row) => row.user_id === OTHER_USER_ID)).toHaveLength(1);
  });

  it("核心表插入失败时按 touched 回滚到快照，文献 RPC 尚未被调用", async () => {
    const db = new FakeSupabase(initialState());
    db.insertErrors.set("mock_session_questions", {
      code: "23505",
      message: "duplicate key value violates unique constraint",
    });

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, targetPayload());

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("apply");
    expect(outcome.rolledBack).toBe(true);
    expect(outcome.error).toContain("模拟面试题目");
    expect(outcome.error).toContain("唯一性冲突");
    // 失败发生在核心表阶段，文献表还没被触碰，因此不应调用 RPC。
    expect(db.rpcCalls).toHaveLength(0);
    expectCurrentUserState(db, snapshotTables());
  });

  it("共享教材引用缺失时在修改任何数据前被预检阻断", async () => {
    const db = new FakeSupabase(initialState());
    const payload = targetPayload();
    payload.tables.flashcards[0].card_id = "card-missing";

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, payload);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("preflight");
    expect(outcome.status).toBe(409);
    expect(outcome.rolledBack).toBeNull();
    expect(outcome.error).toContain("教材卡片");
    expect(db.deleteCalls).toBe(0);
    expect(db.insertCalls).toBe(0);
    expect(db.rpcCalls).toHaveLength(0);
    expectCurrentUserState(db, snapshotTables());
  });

  it("RPC 返回字段校验错误时展示中文原因（不含字段值）并回滚核心表", async () => {
    const db = new FakeSupabase(initialState());
    db.rpcError = {
      code: "P0001",
      message: "第 1 行文献记录的 record_date 不是有效日期（YYYY-MM-DD）",
    };

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, targetPayload());

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.rolledBack).toBe(true);
    expect(outcome.error).toContain("record_date 不是有效日期");
    expectCurrentUserState(db, snapshotTables());
  });

  it("备份版本不合法时在校验阶段返回失败，不读取/改动任何数据", async () => {
    const db = new FakeSupabase(initialState());
    const bad = { ...targetPayload(), version: 2 } as unknown as BackupPayload;

    const outcome = await restoreUserBackup(db.asClient(), CURRENT_USER_ID, bad);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.stage).toBe("validation");
    expect(outcome.status).toBe(400);
    expect(outcome.rolledBack).toBeNull();
    expect(db.operations).toEqual([]);
    expect(db.rpcCalls).toHaveLength(0);
  });
});
