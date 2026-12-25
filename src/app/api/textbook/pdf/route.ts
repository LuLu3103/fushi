import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const chapterId = url.searchParams.get("chapter")?.trim() || "";
    if (!/^ch-\d{2}$/.test(chapterId)) {
      return NextResponse.json({ error: "章节参数不正确。" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "请先登录后再查看参考 PDF。" }, { status: 401 });

    const { data: chapter, error: chapterError } = await supabase
      .from("textbook_chapters")
      .select("id,title,pdf_page_start")
      .eq("id", chapterId)
      .maybeSingle();
    if (chapterError) throw new Error(chapterError.message);
    if (!chapter) return NextResponse.json({ error: "没有找到这一章。" }, { status: 404 });

    const bucket = process.env.SUPABASE_TEXTBOOK_BUCKET?.trim() || "textbook-pdf";
    let admin;
    try {
      admin = createAdminClient();
    } catch {
      return NextResponse.json({ error: "服务端尚未配置 SUPABASE_SERVICE_ROLE_KEY，暂时无法生成 PDF 参考链接。" }, { status: 503 });
    }
    const { data: signed, error: signedError } = await admin.storage
      .from(bucket)
      .createSignedUrl(`${chapter.id}.pdf`, 60 * 60);
    if (signedError || !signed?.signedUrl) {
      console.error("[api/textbook/pdf]", signedError?.message || "no signed url");
      return NextResponse.json(
        { error: "这一章的参考 PDF 尚未导入，或 Storage bucket 尚无文件。请在本地运行 npm run db:import-textbook。" },
        { status: 404 },
      );
    }
    return NextResponse.json({ url: signed.signedUrl, chapter: chapter.title });
  } catch (error) {
    console.error("[api/textbook/pdf]", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "生成 PDF 参考链接失败，请稍后重试。" }, { status: 500 });
  }
}
