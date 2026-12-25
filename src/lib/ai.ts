import type { MockTurnResponse, SpeakingFeedback } from "./types";

export class AIServiceError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "AIServiceError";
    this.status = status;
  }
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

const DEEPSEEK_TIMEOUT_MS = 50_000;

export const AI_NOT_CONFIGURED_MESSAGE =
  "DeepSeek 尚未配置：请到网站“设置”页填写 DeepSeek API Key，或在服务端环境变量中配置 DEEPSEEK_API_KEY。";

function envDeepSeekKey(): string | null {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  return key && !key.includes("YOUR_DEEPSEEK") ? key : null;
}

/** 仅当显式设置 AI_MOCK_RESPONSES=true 时启用；用于离线走查与自动化测试。 */
export function useMockAI(): boolean {
  return process.env.AI_MOCK_RESPONSES === "true";
}

/** 兼容旧的同步环境变量判断；包含站内 cookie 的异步解析请使用 ai-key.ts 的 resolveAIKey。 */
export function isAIConfigured(): boolean {
  return useMockAI() || envDeepSeekKey() !== null;
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new AIServiceError("AI 返回了空内容，请稍后重试。");
  try {
    return JSON.parse(trimmed);
  } catch {
    // 兼容模型偶尔附带的 ```json 代码围栏。
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      // 继续尝试截取最外层对象。
    }
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // fall through
    }
  }
  throw new AIServiceError("AI 返回格式不符合预期，请重试一次。");
}

export async function callDeepSeek(
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  apiKey?: string | null,
): Promise<unknown> {
  const key = apiKey?.trim() || envDeepSeekKey();
  if (!key) {
    throw new AIServiceError(AI_NOT_CONFIGURED_MESSAGE, 503);
  }
  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com").replace(/\/+$/, "");
  const model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEEPSEEK_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new AIServiceError("AI 响应超时，请稍后重试；你的输入仍保留在页面上。", 504);
    }
    throw new AIServiceError("无法连接 DeepSeek 服务，请检查网络或稍后重试。", 502);
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    // 不把上游响应中可能出现的内部信息直接透传到页面。
    console.error(`[DeepSeek] request failed with status ${response.status}`);
    if (response.status === 401) {
      throw new AIServiceError(
        "DeepSeek API Key 无效或已失效，请到网站“设置”页检查后重新保存，或检查服务端环境变量配置。",
        502,
      );
    }
    if (response.status === 429) throw new AIServiceError("DeepSeek 请求过于频繁，请稍等片刻再试。", 502);
    throw new AIServiceError("DeepSeek 服务暂时不可用，请稍后重试。", 502);
  }

  let payload: { choices?: { message?: { content?: unknown } }[] };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new AIServiceError("DeepSeek 返回内容无法解析，请重试。");
  }
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new AIServiceError("DeepSeek 没有返回可用的反馈，请重试。");
  return extractJsonObject(content);
}

function cleanString(value: unknown, maxLength = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function clampScore(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.min(5, Math.max(1, Math.round(n)));
}

// ───────────────────────────── 口语反馈 ─────────────────────────────

export function speakingFeedbackPrompt(input: {
  question: string;
  questionZh: string;
  prompts: string[];
  referenceAnswer: string;
  answer: string;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "你是一位耐心、严格的临床肿瘤学复试英语口语教练。",
        "请评价考生的英文文字回答。反馈使用简体中文；只输出一个 JSON 对象，不要 markdown。",
        "评价重点：1）内容完整性——是否回应题目要求、论据/细节是否足够；2）连贯性——结构、逻辑衔接、连接词和段落推进。",
        "必须给出：1 个具体亮点（可引用考生原句的短语）与恰好 2 条可执行改进建议。",
        "不要虚构考生的经历，不因口音/语法小错而忽略内容，不做医学诊断。参考范文只作标杆，不要求考生逐字复述。",
        "不要给总排名或考试通过率。分数为 1–5 的整数。",
        "JSON 结构：{\"content_score\":1-5,\"coherence_score\":1-5,\"content_comment\":\"...\",\"coherence_comment\":\"...\",\"highlight\":\"...\",\"suggestions\":[\"建议一\",\"建议二\"]}",
      ].join("\n"),
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "评价以下英语口语文字回答",
        question: input.question,
        question_zh: input.questionZh,
        prompts: input.prompts,
        reference_answer: input.referenceAnswer,
        candidate_answer: input.answer,
      }),
    },
  ];
}

export function parseSpeakingFeedback(raw: unknown): SpeakingFeedback {
  const r = (raw ?? {}) as Record<string, unknown>;
  const suggestions = Array.isArray(r.suggestions) ? r.suggestions.map((s) => cleanString(s, 500)).filter(Boolean) : [];
  if (suggestions.length < 2) throw new AIServiceError("AI 反馈缺少两条改进建议，请重试。");
  const feedback: SpeakingFeedback = {
    content_score: clampScore(r.content_score),
    coherence_score: clampScore(r.coherence_score),
    content_comment: cleanString(r.content_comment, 600) || "内容评价暂不可用。",
    coherence_comment: cleanString(r.coherence_comment, 600) || "连贯性评价暂不可用。",
    highlight: cleanString(r.highlight, 600),
    suggestions: [suggestions[0], suggestions[1]],
  };
  if (!feedback.highlight) throw new AIServiceError("AI 反馈缺少亮点，请重试。");
  return feedback;
}

export async function getSpeakingFeedback(input: {
  question: string;
  questionZh: string;
  prompts: string[];
  referenceAnswer: string;
  answer: string;
}, apiKey?: string | null): Promise<SpeakingFeedback> {
  if (useMockAI()) return mockSpeakingFeedback(input.answer);
  const raw = await callDeepSeek(speakingFeedbackPrompt(input), 1200, 0.4, apiKey);
  return parseSpeakingFeedback(raw);
}

export function mockSpeakingFeedback(answer: string): SpeakingFeedback {
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  return {
    content_score: words >= 80 ? 4 : 3,
    coherence_score: words >= 70 ? 4 : 3,
    content_comment: `（演示反馈）回答覆盖了题目的主要方向，现有约 ${words} 个英文词。正式使用时，这里会具体判断是否回应了题干中的每一项要求。`,
    coherence_comment: "（演示反馈）回答有基本的开头与展开；正式使用时，这里会分析因果、转折与段落推进是否自然。",
    highlight: "（演示反馈）你尝试用完整的句子表达自己的判断，这是口语展开的良好起点。",
    suggestions: [
      "（演示反馈）先用一句话直接回答题目，再用一个具体细节或例子支撑。",
      "（演示反馈）把零散观点用 first / moreover / therefore 等连接词串成清晰的层次。",
    ],
  };
}

// ───────────────────────────── 模拟面试追问 ─────────────────────────────

export type MockPromptInput = {
  mode: "gentle" | "stress";
  category: string;
  question: string;
  referenceAnswer: string;
  keywords: string[];
  round: number;
  mainAnswer: string;
  followups: { round: number; prompt: string; answer: string | null; feedback?: string | null }[];
  isFinal: boolean;
};

export function mockTurnPrompt(input: MockPromptInput): ChatMessage[] {
  const modeNote =
    input.mode === "gentle"
      ? "当前为「温和追问」：先肯定合理之处，用提示、引导方向、拆分问题或降低难度来帮助考生说下去。语气友善，但不要放水。"
      : "当前为「压力追问」：连续追问依据、临床联系与回答漏洞，指出未论证的跳跃，要求考生在压力下保持结构；始终专业、不侮辱、不虚构事实。";
  return [
    {
      role: "system",
      content: [
        "你是中国医学院校临床肿瘤学复试的面试考官兼教练。",
        "只输出一个 JSON 对象，不输出 markdown。反馈与追问均用简体中文；若考生用英文回答英语题，可用英文追问。",
        "考查重点：概念准确、逻辑证据、边界意识、临床联系与反思能力。",
        "一次只提出一个追问；追问必须接住考生的具体回答，不要机械地列出下一道预设题。",
        "不要虚构指南、试验、文献或数据；对不能确定的内容要说明需要以现行指南/教材为准。",
        "如果考生回答有明显错误，应在 feedback 中简短纠正；不要为了追问而认可错误。",
        "每轮 feedback 控制在 100 字左右，next_followup 只写一个问题（最多 80 字）。",
        input.isFinal
          ? "这是第 3 轮追问后的收束。next_followup 必须为 null；必须给出 closing（对整题表现的综合反馈，80–150 字）与 improvement_points（2–4 条具体、可执行的改进点）。"
          : "这不是最后一轮。必须给出 next_followup（下一轮问题）；closing 为 null，improvement_points 为空数组。",
        "JSON 结构：{\"feedback\":\"对刚作答的反馈\",\"next_followup\":\"下一问或 null\",\"closing\":\"总结或 null\",\"improvement_points\":[\"改进点\"]}",
      ].join("\n"),
    },
    {
      role: "user",
      content: JSON.stringify({
        task: input.round === 0 ? "评价主答，并提出第 1 轮追问" : input.isFinal ? "评价第 3 轮追问回答并收束本题" : `评价第 ${input.round} 轮追问回答，并提出下一轮追问`,
        mode: input.mode === "gentle" ? "温和追问" : "压力追问",
        mode_instruction: modeNote,
        stage: input.round === 0 ? "main_answer" : `followup_round_${input.round}`,
        category: input.category,
        question: input.question,
        reference_answer: input.referenceAnswer,
        keywords: input.keywords,
        main_answer: input.mainAnswer,
        followup_history: input.followups,
      }),
    },
  ];
}

export function parseMockTurn(raw: unknown, isFinal: boolean): MockTurnResponse {
  const r = (raw ?? {}) as Record<string, unknown>;
  const feedback = cleanString(r.feedback, 1200);
  if (!feedback) throw new AIServiceError("AI 没有返回本轮反馈，请重试。");
  const points = Array.isArray(r.improvement_points)
    ? r.improvement_points.map((s) => cleanString(s, 500)).filter(Boolean).slice(0, 4)
    : [];
  if (isFinal) {
    const closing = cleanString(r.closing, 1500);
    if (!closing || points.length === 0) throw new AIServiceError("AI 的复盘要点不完整，请重试本轮。");
    return { feedback, next_followup: null, closing, improvement_points: points };
  }
  const next = cleanString(r.next_followup, 500);
  if (!next) throw new AIServiceError("AI 没有生成下一轮追问，请重试本轮。");
  return { feedback, next_followup: next, closing: null, improvement_points: [] };
}

export async function getMockTurn(input: MockPromptInput, apiKey?: string | null): Promise<MockTurnResponse> {
  if (useMockAI()) return mockMockTurn(input);
  const raw = await callDeepSeek(mockTurnPrompt(input), 1300, input.mode === "stress" ? 0.55 : 0.45, apiKey);
  return parseMockTurn(raw, input.isFinal);
}

export function mockMockTurn(input: MockPromptInput): MockTurnResponse {
  const keyword = input.keywords[0] || "核心概念";
  const second = input.keywords[1] || "临床联系";
  if (input.isFinal) {
    return {
      feedback: "（演示反馈）这一轮你给出了自己的理解。正式模考中，AI 会检查论据是否充分、表述是否与题干一致。",
      next_followup: null,
      closing: `（演示反馈）本题三轮追问已完成。你能够围绕“${keyword}”持续表达，下一步可把结论与依据的边界说得更清楚。`,
      improvement_points: [
        "先给一句核心判断，再展开两到三个依据，避免边想边说。",
        "主动说明概念或治疗选择的适用边界，并提醒以现行指南与病理/分期为准。",
        `把“${second}”联系到一个具体的临床场景，而不是只停留在名词层面。`,
      ],
    };
  }
  const round = input.round;
  const gentle = input.mode === "gentle";
  const prompts = [
    gentle
      ? `方向是对的。能结合你的回答，再具体说说“${keyword}”的关键作用或环节吗？`
      : `你刚才提到“${keyword}”，请给出依据：它在诊断或治疗决策中具体改变了哪一步？`,
    gentle
      ? `如果要用一个临床例子来解释“${second}”，你会怎么讲？可以分两步说。`
      : `如果“${keyword}”相关的检测结果与临床表现不一致，你会怎样验证，而不是直接下结论？`,
    gentle
      ? `最后把问题收窄一点：关于“${second}”，你认为最需要提醒患者或团队注意的一个边界是什么？`
      : `你的表述里还有一个跳跃：从“${keyword}”到临床获益之间缺少什么证据？如果证据等级不高，你会如何调整决策？`,
  ];
  return {
    feedback:
      round === 0
        ? "（演示反馈）主答有明确的作答方向。正式模考中，这里会具体评价你的概念准确性、结构与依据。"
        : "（演示反馈）你回应了追问，也补充了理由。正式模考中，这里会检验逻辑链与边界意识。",
    next_followup: prompts[Math.min(round, 2)],
    closing: null,
    improvement_points: [],
  };
}
