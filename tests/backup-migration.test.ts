import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  fileURLToPath(new URL("../supabase/migrations/202612260004_backup_restore_support.sql", import.meta.url)),
  "utf8",
);

const functionStart = sql.indexOf("create or replace function public.validate_literature_record()");
const functionEnd = sql.indexOf("-- flashcard_reviews", functionStart);
const fnBody = sql.slice(functionStart, functionEnd);

describe("202612260004 backup restore migration", () => {
  it("只重建同一签名的 trigger 函数，保留原触发器和普通用户的打卡规则", () => {
    expect(sql).toContain("create or replace function public.validate_literature_record()\nreturns trigger");
    expect(sql).toContain("set search_path = public");
    expect(sql).not.toMatch(/security\s+definer/i);
    expect(sql).not.toMatch(/\b(create|drop)\s+trigger\b/i);
    expect(sql).not.toMatch(/\b(drop|alter)\s+table\b/i);
    expect(sql).not.toMatch(/\b(insert\s+into|update|delete\s+from)\s+public\./i);

    for (const message of [
      "请先登录",
      "不能给未来日期打卡",
      "今天无需补卡，请直接记录今日文献",
      "补记过去日期请使用补卡，并填写一句备注",
      "只能补最近 7 天内的漏卡",
      "补卡必须填写一句备注",
      "每月最多补卡 2 次，该月次数已用完",
    ]) {
      expect(fnBody).toContain(message);
    }
  });

  it("仅 auth.role() = 'service_role' 可进入恢复分支，且在普通规则之前 return new", () => {
    const roleCheck = fnBody.indexOf("if auth.role() = 'service_role' then");
    const normalRules = fnBody.indexOf("if new.record_date > v_today then");
    expect(roleCheck).toBeGreaterThan(-1);
    expect(normalRules).toBeGreaterThan(roleCheck);

    const branch = fnBody.slice(roleCheck, normalRules);
    expect(branch).toContain("if new.user_id is null then");
    expect(branch).toContain("new.title := btrim(new.title)");
    expect(branch).toContain("new.literature_id := btrim(new.literature_id)");
    expect(branch).toContain("new.updated_at := now()");
    expect(branch).toContain("return new;");
    // 恢复分支不能改写备份中已有的补卡标记 / 备注 / 日期。
    expect(branch).not.toContain("new.is_makeup");
    expect(branch).not.toContain("new.makeup_note");
    expect(branch).not.toContain("new.record_date");
  });

  it("flashcard_reviews 新增本人 DELETE policy，且不修改授权或现有数据", () => {
    expect(sql).toContain('drop policy if exists "flashcard_reviews_delete_own" on public.flashcard_reviews;');
    expect(sql).toMatch(
      /create policy "flashcard_reviews_delete_own" on public\.flashcard_reviews\s+for delete to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\);/,
    );
    // 0001 的 grant 已包含 delete，本迁移不应再新增 grant。
    expect(sql).not.toMatch(/^\s*grant\b/im);
  });
});
