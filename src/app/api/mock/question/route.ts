import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AIServiceError, AI_NOT_CONFIGURED_MESSAGE, getMockTurn } from "@/lib/ai";
import { resolveAIConfig } from "@/lib/ai-key";
import type { FollowupItem, MockSession, MockSessionQuestion } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

function nowIso() {
  return new Date().toISOString();
}

function elapsedSeconds(since: string | null): number {
  if (!since) return 0;
  const t = new Date(since).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / 1000));
}

function conflict(message: string) {
  return NextResponse.json({ error: message }, { status: 409 });
}

export async function POST(request: Request) {
  try {
    let body: { action?: unknown; sessionQuestionId?: unknown; answer?: unknown; round?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "请求格式不正确。" }, { status: 400 });
    }
    const action = typeof body.action === "string" ? body.action : "";
    const sessionQuestionId = typeof body.sessionQuestionId === "string" ? body.sessionQuestionId : "";
    if (!sessionQuestionId) return NextResponse.json({ error: "缺少题目。" }, { status: 400 });

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "请先登录。" }, { status: 401 });

    const { data: rawQuestion, error: sqError } = await supabase
      .from("mock_session_questions")
      .select("*")
      .eq("id", sessionQuestionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (sqError) throw new Error(sqError.message);
    if (!rawQuestion) return NextResponse.json({ error: "没有找到本次模拟的题目。" }, { status: 404 });
    const sq = rawQuestion as MockSessionQuestion;

    if (action === "begin_answer") {
      if (sq.phase !== "main_thinking" && sq.phase !== "followup_thinking") {
        return conflict("当前不在思考阶段，请刷新页面。");
      }
      const elapsed = elapsedSeconds(sq.phase_started_at);
      const nextPhase = sq.phase === "main_thinking" ? "main_answering" : "followup_answering";
      const { data: updated, error } = await supabase
        .from("mock_session_questions")
        .update({
          phase: nextPhase,
          phase_started_at: nowIso(),
          thinking_seconds: sq.thinking_seconds + elapsed,
        })
        .eq("id", sq.id)
        .eq("phase", sq.phase)
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) return conflict("状态刚刚发生变化，请刷新页面后再试。");
      return NextResponse.json({ question: updated });
    }

    if (action === "submit_main") {
      const answer = typeof body.answer === "string" ? body.answer.trim() : "";
      if (answer.length < 1) return NextResponse.json({ error: "请先写下你的回答。" }, { status: 400 });
      if (answer.length > 6000) return NextResponse.json({ error: "回答过长，请控制在 6000 字符以内。" }, { status: 400 });
      if (sq.phase !== "main_answering") return conflict("主答已提交或当前状态已变化，请刷新页面。");
      const ai = await resolveAIConfig();
      if (ai.source === "none") return NextResponse.json({ error: AI_NOT_CONFIGURED_MESSAGE }, { status: 503 });
      const elapsed = elapsedSeconds(sq.phase_started_at);
      const mode = await modeOfSession(supabase, sq.session_id);
      const turn = await getMockTurn({
        mode,
        category: sq.category,
        question: sq.question,
        referenceAnswer: sq.reference_answer,
        keywords: sq.keywords || [],
        round: 0,
        mainAnswer: answer,
        followups: [],
        isFinal: false,
      }, {
        apiKey: ai.key,
        baseUrl: ai.baseUrl,
        model: ai.model,
      });
      if (!turn.next_followup) throw new AIServiceError("AI 没有生成追问，请重试。");
      const followups: FollowupItem[] = [{ round: 1, prompt: turn.next_followup, answer: null, feedback: null }];
      const now = nowIso();
      const { data: updated, error } = await supabase
        .from("mock_session_questions")
        .update({
          phase: "followup_thinking",
          phase_started_at: now,
          answering_seconds: sq.answering_seconds + elapsed,
          main_answer: answer,
          main_feedback: turn.feedback,
          current_round: 1,
          followups,
        })
        .eq("id", sq.id)
        .eq("phase", "main_answering")
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) return conflict("状态刚刚发生变化，请刷新页面查看最新进度。");
      return NextResponse.json({ question: updated });
    }

    if (action === "submit_followup") {
      const round = Number(body.round);
      const answer = typeof body.answer === "string" ? body.answer.trim() : "";
      if (!Number.isInteger(round) || round < 1 || round > 3) return NextResponse.json({ error: "追问轮次不正确。" }, { status: 400 });
      if (answer.length < 1) return NextResponse.json({ error: "请先写下你的回答。" }, { status: 400 });
      if (answer.length > 6000) return NextResponse.json({ error: "回答过长，请控制在 6000 字符以内。" }, { status: 400 });
      if (sq.phase !== "followup_answering" || sq.current_round !== round) {
        return conflict("当前追问状态已变化，请刷新页面。");
      }
      if (!sq.main_answer) return conflict("尚未保存主答，请刷新页面。");
      const ai = await resolveAIConfig();
      if (ai.source === "none") return NextResponse.json({ error: AI_NOT_CONFIGURED_MESSAGE }, { status: 503 });

      const existing = Array.isArray(sq.followups) ? (sq.followups as FollowupItem[]) : [];
      const current = existing.find((f) => f.round === round);
      if (!current?.prompt) return conflict("找不到本轮追问，请刷新页面。");
      const completedHistory: FollowupItem[] = existing.map((f) =>
        f.round === round ? { ...f, answer, feedback: null } : f,
      );
      const elapsed = elapsedSeconds(sq.phase_started_at);
      const isFinal = round >= 3;
      const mode = await modeOfSession(supabase, sq.session_id);
      const turn = await getMockTurn({
        mode,
        category: sq.category,
        question: sq.question,
        referenceAnswer: sq.reference_answer,
        keywords: sq.keywords || [],
        round,
        mainAnswer: sq.main_answer,
        followups: completedHistory,
        isFinal,
      }, {
        apiKey: ai.key,
        baseUrl: ai.baseUrl,
        model: ai.model,
      });
      const nextFollowups: FollowupItem[] = completedHistory.map((f) =>
        f.round === round ? { ...f, feedback: turn.feedback } : f,
      );
      const now = nowIso();
      let update: Record<string, unknown>;
      if (isFinal) {
        update = {
          phase: "completed",
          phase_started_at: null,
          answering_seconds: sq.answering_seconds + elapsed,
          followups: nextFollowups,
          closing_feedback: turn.closing,
          improvement_points: turn.improvement_points,
          completed_at: now,
        };
      } else {
        if (!turn.next_followup) throw new AIServiceError("AI 没有生成下一轮追问，请重试。");
        nextFollowups.push({ round: round + 1, prompt: turn.next_followup, answer: null, feedback: null });
        update = {
          phase: "followup_thinking",
          phase_started_at: now,
          answering_seconds: sq.answering_seconds + elapsed,
          current_round: round + 1,
          followups: nextFollowups,
        };
      }
      const { data: updated, error } = await supabase
        .from("mock_session_questions")
        .update(update)
        .eq("id", sq.id)
        .eq("phase", "followup_answering")
        .eq("current_round", round)
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) return conflict("状态刚刚发生变化，请刷新页面查看最新进度。");
      return NextResponse.json({ question: updated });
    }

    if (action === "advance") {
      if (sq.phase !== "completed") return conflict("请先完成本题的三轮追问。");
      const { data: rawSession, error: sessionError } = await supabase
        .from("mock_sessions")
        .select("*")
        .eq("id", sq.session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (sessionError) throw new Error(sessionError.message);
      if (!rawSession) return NextResponse.json({ error: "没有找到这次模拟面试。" }, { status: 404 });
      const session = rawSession as MockSession;
      if (session.status !== "in_progress") return conflict("这场模拟面试已经结束，可直接查看复盘。");
      if (session.current_position !== sq.position) return conflict("进度已变化，请刷新页面。");

      const now = nowIso();
      const nextPosition = sq.position + 1;
      if (nextPosition >= session.question_count) {
        const total = elapsedSeconds(session.started_at);
        const { data: updatedSession, error } = await supabase
          .from("mock_sessions")
          .update({
            status: "completed",
            completed_at: now,
            total_seconds: total,
            current_position: session.question_count,
          })
          .eq("id", session.id)
          .eq("status", "in_progress")
          .eq("current_position", sq.position)
          .select("*")
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!updatedSession) return conflict("状态刚刚发生变化，请刷新页面。");
        return NextResponse.json({ done: true, session: updatedSession });
      }

      const { data: nextRaw, error: nextError } = await supabase
        .from("mock_session_questions")
        .select("id,phase")
        .eq("session_id", session.id)
        .eq("position", nextPosition)
        .maybeSingle();
      if (nextError) throw new Error(nextError.message);
      if (!nextRaw) return NextResponse.json({ error: "找不到下一题，可能数据不完整。" }, { status: 500 });

      const { error: startError } = await supabase
        .from("mock_session_questions")
        .update({ phase: "main_thinking", phase_started_at: now, started_at: now })
        .eq("id", nextRaw.id)
        .eq("phase", "pending");
      if (startError) throw new Error(startError.message);

      const { data: updatedSession, error: sessionUpdateError } = await supabase
        .from("mock_sessions")
        .update({ current_position: nextPosition })
        .eq("id", session.id)
        .eq("status", "in_progress")
        .eq("current_position", sq.position)
        .select("*")
        .maybeSingle();
      if (sessionUpdateError) throw new Error(sessionUpdateError.message);
      if (!updatedSession) return conflict("状态刚刚发生变化，请刷新页面。");
      return NextResponse.json({ done: false, session: updatedSession });
    }

    return NextResponse.json({ error: "无法识别的操作。" }, { status: 400 });
  } catch (error) {
    if (error instanceof AIServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[api/mock/question]", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "本轮操作没有完成，请稍后重试；如果连续失败，请刷新页面查看已保存的进度。" }, { status: 500 });
  }
}

async function modeOfSession(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string,
): Promise<"gentle" | "stress"> {
  const { data, error } = await supabase.from("mock_sessions").select("mode").eq("id", sessionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("模拟面试不存在");
  return data.mode === "stress" ? "stress" : "gentle";
}
