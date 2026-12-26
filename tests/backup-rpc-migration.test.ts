import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../supabase/migrations/202612270006_literature_restore_rpc.sql", import.meta.url),
);
const sql = readFileSync(migrationPath, "utf8");

const triggerStart = sql.indexOf("create or replace function public.validate_literature_record()");
const rpcStart = sql.indexOf("create or replace function public.restore_literature_records(p_rows jsonb)");
const grantStart = sql.indexOf(
  "revoke all on function public.restore_literature_records(jsonb) from public;",
  rpcStart,
);
const triggerBody = sql.slice(triggerStart, rpcStart);
const rpcBody = sql.slice(rpcStart, grantStart);
/** 去掉 `--` 行注释后再做结构性断言，避免注释里的说明文字被误判为可执行 SQL。 */
const sqlCode = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("202612270006 literature restore RPC migration", () => {
  it("是增量、可重复执行的迁移：只重建两个函数并调整授权，不重建触发器/策略或改动表结构", () => {
    expect(triggerStart).toBeGreaterThan(-1);
    expect(rpcStart).toBeGreaterThan(triggerStart);
    expect(grantStart).toBeGreaterThan(rpcStart);
    expect(sql).toContain("create or replace function public.validate_literature_record()\nreturns trigger");
    expect(sql).toContain(
      "create or replace function public.restore_literature_records(p_rows jsonb)\nreturns integer",
    );
    expect(sql).not.toMatch(/\b(create|drop|alter)\s+table\b/i);
    expect(sql).not.toMatch(/\b(create|drop|alter)\s+trigger\b/i);
    expect(sql).not.toMatch(/drop\s+(function|policy)\b/i);
    expect(sql).not.toMatch(/create\s+policy\b/i);
    expect(sql).not.toMatch(/\btruncate\b/i);
    // 只有 SECURITY DEFINER 的恢复 RPC 使用 definer；trigger 函数仍是 invoker，保持原样。
    expect(sqlCode.match(/security\s+definer/gi) ?? []).toHaveLength(1);
    expect(rpcBody).toMatch(/security definer\s+set search_path = public/i);
    expect(triggerBody).not.toMatch(/security\s+definer/i);
    expect(triggerBody).toContain("set search_path = public");
  });

  it("校验触发器保留全部普通用户规则与 0004 的 service_role 分支", () => {
    for (const message of [
      "请先登录",
      "不能给未来日期打卡",
      "今天无需补卡，请直接记录今日文献",
      "补记过去日期请使用补卡，并填写一句备注",
      "只能补最近 7 天内的漏卡",
      "补卡必须填写一句备注",
      "每月最多补卡 2 次，该月次数已用完",
    ]) {
      expect(triggerBody).toContain(message);
    }

    const roleCheck = triggerBody.indexOf("if auth.role() = 'service_role' then");
    const normalRules = triggerBody.indexOf("if new.record_date > v_today then");
    expect(roleCheck).toBeGreaterThan(-1);
    expect(normalRules).toBeGreaterThan(roleCheck);

    const roleBranch = triggerBody.slice(roleCheck, normalRules);
    expect(roleBranch).toContain("new.title := btrim(new.title)");
    expect(roleBranch).toContain("new.literature_id := btrim(new.literature_id)");
    expect(roleBranch).toContain("new.updated_at := now()");
    expect(roleBranch).toContain("return new;");
    expect(roleBranch).not.toContain("new.record_date");
    expect(roleBranch).not.toContain("new.is_makeup");
    expect(roleBranch).not.toContain("new.makeup_note");
  });

  it("只新增一个事务内 GUC 例外：必须同时是 on、已登录且 new.user_id = auth.uid()，仍 trim 并覆盖 updated_at", () => {
    const gucCheck = triggerBody.indexOf("if current_setting('app.literature_restore', true) = 'on'");
    const roleCheck = triggerBody.indexOf("if auth.role() = 'service_role' then");
    const normalRules = triggerBody.indexOf("if new.record_date > v_today then");
    expect(gucCheck).toBeGreaterThan(-1);
    expect(roleCheck).toBeGreaterThan(gucCheck);
    expect(normalRules).toBeGreaterThan(roleCheck);

    const branch = triggerBody.slice(gucCheck, roleCheck);
    expect(branch).toContain("and auth.uid() is not null");
    expect(branch).toContain("and new.user_id = auth.uid() then");
    expect(branch).toContain("new.title := btrim(new.title)");
    expect(branch).toContain("new.literature_id := btrim(new.literature_id)");
    expect(branch).toContain("new.updated_at := now()");
    expect(branch).toContain("return new;");
    // 恢复分支不能改写日期 / 补卡标记 / 备注，历史日期与原有补卡信息才能原样写回。
    expect(branch).not.toContain("new.record_date");
    expect(branch).not.toContain("new.is_makeup");
    expect(branch).not.toContain("new.makeup_note");
    // 触发器只能读取 GUC，不能自己打开它；打开 GUC 的 set_config 只在 SECURITY DEFINER RPC 中。
    expect(triggerBody).not.toMatch(/perform\s+set_config\s*\(/i);
    expect(rpcBody).toContain("perform set_config('app.literature_restore', 'on', true);");
  });

  it("恢复 RPC 校验登录、数组形态与行数上限，并在改动前完成字段校验", () => {
    expect(rpcBody).toContain("v_user uuid := auth.uid();");
    expect(rpcBody).toContain("if v_user is null then");
    expect(rpcBody).toContain("if p_rows is null or jsonb_typeof(p_rows) <> 'array' then");
    expect(rpcBody).toContain("if v_total > 100000 then");
    expect(rpcBody).toContain("raise exception '文献打卡恢复数据超过 100000 行上限';");
    expect(rpcBody).toContain("raise exception '请先登录后再恢复文献打卡';");

    for (const field of [
      "record_date",
      "title",
      "literature_id",
      "is_makeup",
      "makeup_note",
      "created_at",
      "updated_at",
    ]) {
      expect(rpcBody).toContain(`'${field}'`);
    }
    for (const message of ["不是合法的 UUID", "不是有效日期", "与前面的记录重复", "长度必须为", "必须是布尔值"]) {
      expect(rpcBody).toContain(message);
    }

    const validateLoop = rpcBody.indexOf("-- 第一遍只做校验");
    const deleteStatement = rpcBody.indexOf("delete from public.literature_records");
    expect(validateLoop).toBeGreaterThan(-1);
    expect(deleteStatement).toBeGreaterThan(validateLoop);
    expect(rpcBody.slice(validateLoop, deleteStatement)).toContain("end loop;");
  });

  it("只删除/写入 auth.uid() 自己的行：忽略 payload 的 user_id，id 缺失时生成", () => {
    expect(rpcBody).toContain(
      "delete from public.literature_records where user_id = v_user;",
    );
    expect(rpcBody).toContain(
      "insert into public.literature_records\n      (id, user_id, record_date, title, literature_id, is_makeup, makeup_note, created_at, updated_at)",
    );
    expect(rpcBody).toContain("(v_id, v_user, v_record_date, v_title, v_literature_id, v_is_makeup, v_makeup_note, v_created_at, v_updated_at);");
    // 不读取 payload 里的 user_id 作为归属；user_id 一律为 auth.uid()。
    expect(rpcBody).not.toMatch(/v_row\s*->>?\s*'user_id'/);
    expect(rpcBody).not.toMatch(/auth\.uid\(\)\s*=\s*\(v_row/);
    // id 合法则保留，缺失/null 则 gen_random_uuid()。
    expect(rpcBody).toContain("v_id := (v_row ->> 'id')::uuid;");
    expect(rpcBody).toContain("v_id := gen_random_uuid();");
    expect(rpcBody).toContain("v_row ? 'id' and jsonb_typeof(v_row -> 'id') <> 'null'");
    // 记录数量由实际插入循环累计并返回。
    expect(rpcBody).toContain("v_count := v_count + 1;");
    expect(rpcBody).toContain("return v_count;");
  });

  it("GUC 只在本事务内生效，且在 RPC 返回前显式关闭；函数在单个事务内原子完成", () => {
    const deleteStatement = rpcBody.indexOf("delete from public.literature_records where user_id = v_user;");
    const onStatement = rpcBody.indexOf("perform set_config('app.literature_restore', 'on', true);");
    const insertLoop = rpcBody.indexOf("for v_index in 1 .. v_total loop", onStatement);
    const offStatement = rpcBody.indexOf("perform set_config('app.literature_restore', 'off', true);", insertLoop);
    const returnStatement = rpcBody.indexOf("return v_count;", offStatement);
    expect(deleteStatement).toBeGreaterThan(-1);
    expect(onStatement).toBeGreaterThan(deleteStatement);
    expect(insertLoop).toBeGreaterThan(onStatement);
    expect(offStatement).toBeGreaterThan(insertLoop);
    expect(returnStatement).toBeGreaterThan(offStatement);
    // 两处 set_config 的第三个参数都必须是 true（is_local），不能污染连接级会话。
    expect(rpcBody.match(/set_config\('app\.literature_restore', '(on|off)', true\)/g) ?? []).toHaveLength(2);
    expect(rpcBody).not.toMatch(/set_config\('app\.literature_restore', '(on|off)', false\)/);
    // 没有 COMMIT / 独立的第二段替换：一次 RPC 调用由数据库原子执行。
    expect(rpcBody).not.toMatch(/\bcommit\b/i);
  });

  it("只向 authenticated 授予 execute，先从 public 与 anon 收回；不向 service_role 授权", () => {
    expect(sql).toContain(
      "revoke all on function public.restore_literature_records(jsonb) from public;",
    );
    expect(sql).toContain("revoke all on function public.restore_literature_records(jsonb) from anon;");
    expect(sql).toContain(
      "grant execute on function public.restore_literature_records(jsonb) to authenticated;",
    );
    const grantLines = sql.match(/^\s*grant\b[^;]*;/gim) ?? [];
    expect(grantLines).toHaveLength(1);
    const grantLine = grantLines[0] ?? "";
    expect(grantLine).toMatch(/to authenticated/i);
    // public 是函数所在的 schema 名；这里只看被授权方（to 之后）只有 authenticated。
    const grantee = /\)\s+to\s+([^;]+);/i.exec(grantLine)?.[1]?.trim();
    expect(grantee).toBe("authenticated");
    expect(sql).not.toMatch(/grant\s+(all|execute)[^;]*\bto\s+(anon|public|service_role)\b/i);
  });
});

describe("static backup wiring", () => {
  it("旧的备份 API 路由已删除，设置页不再 fetch 它，也不再引用仅服务端备份实现", () => {
    expect(existsSync(new URL("../src/app/api/settings/backup/route.ts", import.meta.url))).toBe(false);
    const page = readFileSync(
      new URL("../src/app/(app)/settings/page.tsx", import.meta.url),
      "utf8",
    );
    expect(page).not.toContain("/api/settings/backup");
    expect(page).not.toContain("backup-server");
    expect(page).toContain('from "@/lib/backup-client"');
    expect(page).toContain("exportLearningBackup");
    expect(page).toContain("restoreLearningBackup");
  });

  it("backup-client 不引入仅服务端模块或 service role 客户端/密钥读取函数", () => {
    const client = readFileSync(new URL("../src/lib/backup-client.ts", import.meta.url), "utf8");
    expect(client).not.toContain('import "server-only"');
    expect(client).not.toContain('"next/headers"');
    expect(client).not.toContain("backup-server");
    expect(client).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(client).not.toContain("getServiceRoleKey");
    expect(client).not.toContain("createAdminBaseClient");
    expect(client).not.toMatch(/from\s+["']@\/lib\/supabase\/server["']/);
    expect(client).not.toMatch(/from\s+["']\.\/supabase\/server["']/);
    // 文献打卡整表替换必须走受控 RPC，而不是直接 delete/insert 绕过触发器。
    expect(client).toContain('supabase.rpc("restore_literature_records", { p_rows: preparedRows })');
  });
});
