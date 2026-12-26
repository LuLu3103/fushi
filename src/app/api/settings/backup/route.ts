import "server-only";

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  BACKUP_MAX_BYTES,
  BACKUP_MAX_MB,
  formatExportFilename,
  validateBackupPayload,
} from "@/lib/backup";
import { BackupServiceError, exportUserBackup, restoreUserBackup } from "@/lib/backup-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE_HEADERS });
}

/**
 * GET /api/settings/backup
 * 导出当前登录用户的全部学习数据。必须登录；用户身份只来自 supabase.auth.getUser()，
 * 不接受任何 query/header 传入的用户标识。
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return json({ error: "请先登录后再导出学习数据备份。" }, 401);

    const now = new Date();
    const payload = await exportUserBackup(supabase, user.id, now);
    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body, "utf8") > BACKUP_MAX_BYTES) {
      return json(
        { error: `当前学习数据超过单文件备份上限（${BACKUP_MAX_MB} MB），暂时无法导出为一个文件。请先清理不必要的历史记录后再试。` },
        413,
      );
    }

    const filename = formatExportFilename(now);
    return new Response(body, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error(
      "[api/settings/backup:GET]",
      error instanceof Error ? error.name : "unknown error",
    );
    if (error instanceof BackupServiceError) return json({ error: error.message }, error.status);
    return json({ error: "导出学习数据备份失败，请稍后重试。" }, 500);
  }
}

/**
 * POST /api/settings/backup
 * 用备份文件里的数据覆盖恢复当前登录用户的学习数据。请求体就是备份 JSON 本身。
 * 先做大小 / JSON / 结构校验，再交给 restoreUserBackup 做快照、预检、替换与回滚。
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return json({ error: "请先登录后再导入学习数据备份。" }, 401);

    const declaredLength = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > BACKUP_MAX_BYTES) {
      return json({ error: `备份文件超过 ${BACKUP_MAX_MB} MB 上限，无法导入。` }, 413);
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return json({ error: "读取备份文件失败，请重试。" }, 400);
    }
    if (Buffer.byteLength(raw, "utf8") > BACKUP_MAX_BYTES) {
      return json({ error: `备份文件超过 ${BACKUP_MAX_MB} MB 上限，无法导入。` }, 413);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch {
      return json({ error: "备份文件不是有效的 JSON，请选择由本系统导出的备份文件。" }, 400);
    }

    const validation = validateBackupPayload(body);
    if (!validation.ok) return json({ error: validation.error }, 400);

    const outcome = await restoreUserBackup(supabase, user.id, validation.payload);
    if (outcome.ok) {
      return json({
        ok: true,
        counts: outcome.counts,
        totalRows: outcome.totalRows,
        restoredAt: outcome.restoredAt,
      });
    }

    // 只记录阶段/错误码/是否回滚，不记录备份内容或用户数据。
    console.error(
      "[api/settings/backup:POST]",
      outcome.stage,
      outcome.code,
      outcome.rolledBack === null ? "no_mutation" : outcome.rolledBack ? "rolled_back" : "rollback_failed",
    );
    return json(
      {
        error: outcome.error,
        code: outcome.code,
        rolledBack: outcome.rolledBack,
        rollbackError: outcome.rollbackError,
      },
      outcome.status,
    );
  } catch (error) {
    console.error(
      "[api/settings/backup:POST]",
      error instanceof Error ? error.name : "unknown error",
    );
    return json({ error: "导入学习数据备份失败，请稍后重试。" }, 500);
  }
}
