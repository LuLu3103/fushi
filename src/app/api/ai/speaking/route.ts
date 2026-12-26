import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AIServiceError, AI_NOT_CONFIGURED_MESSAGE, getSpeakingFeedback, useMockAI } from "@/lib/ai";
import { resolveAIConfig } from "@/lib/ai-key";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    let body: { questionId?: unknown; answer?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "请求格式不正确。" }, { status: 400 });
    }
    const questionId = typeof body.questionId === "string" ? body.questionId : "";
    const answer = typeof body.answer === "string" ? body.answer.trim() : "";
    if (!questionId) return NextResponse.json({ error: "缺少口语题目。" }, { status: 400 });
    if (answer.length < 20) return NextResponse.json({ error: "请至少写 20 个字符的英文回答，再交给 AI 反馈。" }, { status: 400 });
    if (answer.length > 6000) return NextResponse.json({ error: "回答过长，请控制在 6000 字符以内。" }, { status: 400 });
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "请先登录后再提交练习。" }, { status: 401 });

    const ai = await resolveAIConfig();
    if (ai.source === "none") {
      return NextResponse.json({ error: AI_NOT_CONFIGURED_MESSAGE }, { status: 503 });
    }

    const { data: question, error: qError } = await supabase
      .from("speaking_questions")
      .select("id,category,question,question_zh,prompts,reference_answer")
      .eq("id", questionId)
      .maybeSingle();
    if (qError) throw new Error(qError.message);
    if (!question) return NextResponse.json({ error: "没有找到这道口语题。" }, { status: 404 });

    const prompts = Array.isArray(question.prompts) ? question.prompts.filter((p): p is string => typeof p === "string") : [];
    const feedback = await getSpeakingFeedback({
      question: question.question,
      questionZh: question.question_zh || "",
      prompts,
      referenceAnswer: question.reference_answer,
      answer,
    }, {
      apiKey: ai.key,
      baseUrl: ai.baseUrl,
      model: ai.model,
    });

    const { data: attempt, error: insertError } = await supabase
      .from("speaking_attempts")
      .insert({
        user_id: user.id,
        question_id: question.id,
        question_snapshot: question.question,
        question_category: question.category,
        reference_snapshot: question.reference_answer,
        answer_text: answer,
        feedback,
      })
      .select("id,question_id,question_snapshot,question_category,reference_snapshot,answer_text,feedback,created_at")
      .single();
    if (insertError) throw new Error(insertError.message);

    return NextResponse.json({ attempt, mock: useMockAI() });
  } catch (error) {
    if (error instanceof AIServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/ai/speaking]", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "保存反馈时遇到问题，请稍后重试。你的回答仍保留在页面上。" }, { status: 500 });
  }
}
