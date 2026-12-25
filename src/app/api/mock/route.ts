import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_MOCK_QUESTIONS, MIN_MOCK_QUESTIONS } from "@/lib/constants";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    let body: { mode?: unknown; count?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "请求格式不正确。" }, { status: 400 });
    }
    const mode = body.mode === "stress" ? "stress" : body.mode === "gentle" ? "gentle" : null;
    const count = Number(body.count);
    if (!mode) return NextResponse.json({ error: "请选择追问模式。" }, { status: 400 });
    if (!Number.isInteger(count) || count < MIN_MOCK_QUESTIONS || count > MAX_MOCK_QUESTIONS) {
      return NextResponse.json({ error: `题数需为 ${MIN_MOCK_QUESTIONS}–${MAX_MOCK_QUESTIONS} 题。` }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "请先登录。" }, { status: 401 });

    const { data: bank, error: bankError } = await supabase
      .from("interview_questions")
      .select("id,category,question,reference_answer,keywords,difficulty,sort_order")
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (bankError) throw new Error(bankError.message);
    if (!bank || bank.length < count) {
      return NextResponse.json({ error: `题库可用题目不足 ${count} 道，请先导入题库或减少题数。` }, { status: 400 });
    }

    // Fisher–Yates 均匀随机；不按难度或分类预设顺序。
    const pool = [...bank];
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, count);
    const now = new Date().toISOString();
    const sessionId = randomUUID();

    const { error: sessionError } = await supabase.from("mock_sessions").insert({
      id: sessionId,
      user_id: user.id,
      mode,
      question_count: count,
      status: "in_progress",
      current_position: 0,
      started_at: now,
      created_at: now,
    });
    if (sessionError) throw new Error(sessionError.message);

    const rows = picked.map((q, index) => ({
      id: randomUUID(),
      session_id: sessionId,
      user_id: user.id,
      position: index,
      question_id: q.id,
      category: q.category,
      question: q.question,
      reference_answer: q.reference_answer || "",
      keywords: q.keywords || [],
      difficulty: q.difficulty || 2,
      phase: index === 0 ? "main_thinking" : "pending",
      phase_started_at: index === 0 ? now : null,
      started_at: index === 0 ? now : null,
    }));
    const { error: questionsError } = await supabase.from("mock_session_questions").insert(rows);
    if (questionsError) {
      await supabase.from("mock_sessions").delete().eq("id", sessionId);
      throw new Error(questionsError.message);
    }

    return NextResponse.json({ id: sessionId });
  } catch (error) {
    console.error("[api/mock]", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "创建模拟面试失败，请稍后重试。" }, { status: 500 });
  }
}
