import { describe, expect, it } from "vitest";
import {
  appendNextFollowup,
  answeringPhaseAfterBegin,
  elapsedSeconds,
  firstFollowups,
  isFinalFollowupRound,
  isLastMockQuestion,
  isMockSessionId,
  mockReviewHref,
  mockSessionHistoryAction,
  mockSessionHref,
  mockSessionStatusLabel,
  mockSessionStatusTone,
  parseMockMode,
  parseMockQuestionCount,
  pickRandomQuestions,
  withFollowupAnswer,
  withFollowupFeedback,
} from "../src/lib/mock-flow";

describe("mock-flow 计时", () => {
  it("按秒向下取整，无效时间与未来时间返回 0", () => {
    const start = "2026-12-27T00:00:00.000Z";
    const startMs = Date.parse(start);
    expect(elapsedSeconds(start, startMs + 5999)).toBe(5);
    expect(elapsedSeconds(start, startMs + 6000)).toBe(6);
    expect(elapsedSeconds(start, startMs - 1)).toBe(0);
    expect(elapsedSeconds(null, startMs)).toBe(0);
    expect(elapsedSeconds(undefined, startMs)).toBe(0);
    expect(elapsedSeconds("not-a-date", startMs)).toBe(0);
  });
});

describe("mock-flow 创建场次参数", () => {
  it("只接受 gentle / stress 两种模式", () => {
    expect(parseMockMode("gentle")).toBe("gentle");
    expect(parseMockMode("stress")).toBe("stress");
    expect(parseMockMode("hard")).toBeNull();
    expect(parseMockMode(null)).toBeNull();
  });

  it("题数只接受 3–10 的整数（含数字字符串）", () => {
    expect(parseMockQuestionCount(3)).toBe(3);
    expect(parseMockQuestionCount(10)).toBe(10);
    expect(parseMockQuestionCount("5")).toBe(5);
    expect(parseMockQuestionCount(2)).toBeNull();
    expect(parseMockQuestionCount(11)).toBeNull();
    expect(parseMockQuestionCount(5.5)).toBeNull();
    expect(parseMockQuestionCount("")).toBeNull();
    expect(parseMockQuestionCount(null)).toBeNull();
    expect(parseMockQuestionCount(true)).toBeNull();
  });

  it("Fisher–Yates 抽题不重复、不修改原题库，且数量正确", () => {
    const pool = [1, 2, 3, 4, 5, 6, 7, 8];
    const snapshot = [...pool];
    const picked = pickRandomQuestions(pool, 5, () => 0);
    expect(picked).toHaveLength(5);
    expect(new Set(picked).size).toBe(5);
    expect(picked.every((item) => pool.includes(item))).toBe(true);
    expect(pool).toEqual(snapshot);

    // 随机值接近 1 时每轮都与自己交换，结果保持原顺序。
    expect(pickRandomQuestions(pool, 3, () => 0.999999)).toEqual([1, 2, 3]);
    // 随机值恒为 0 时依次与首项交换（与旧 API 的 Fisher–Yates 实现一致）。
    expect(pickRandomQuestions(pool, 3, () => 0)).toEqual([2, 3, 4]);
    expect(pickRandomQuestions([], 3)).toEqual([]);
  });
});

describe("mock-flow 追问状态", () => {
  it("只有思考阶段可以开始作答", () => {
    expect(answeringPhaseAfterBegin("main_thinking")).toBe("main_answering");
    expect(answeringPhaseAfterBegin("followup_thinking")).toBe("followup_answering");
    expect(answeringPhaseAfterBegin("main_answering")).toBeNull();
    expect(answeringPhaseAfterBegin("followup_answering")).toBeNull();
    expect(answeringPhaseAfterBegin("pending")).toBeNull();
    expect(answeringPhaseAfterBegin("completed")).toBeNull();
  });

  it("主答成功先进入第 1 轮追问，第 3 轮结束收束", () => {
    const first = firstFollowups("请说说它的机制。");
    expect(first).toEqual([{ round: 1, prompt: "请说说它的机制。", answer: null, feedback: null }]);
    expect(isFinalFollowupRound(1)).toBe(false);
    expect(isFinalFollowupRound(2)).toBe(false);
    expect(isFinalFollowupRound(3)).toBe(true);
  });

  it("记录回答、写入反馈、追加下一问都不修改旧数组", () => {
    const first = firstFollowups("第一问");
    const answered = withFollowupAnswer(first, 1, "我的回答");
    expect(answered[0]).toEqual({ round: 1, prompt: "第一问", answer: "我的回答", feedback: null });
    expect(first[0].answer).toBeNull();

    const withFeedback = withFollowupFeedback(answered, 1, "本轮反馈");
    expect(withFeedback[0].feedback).toBe("本轮反馈");
    expect(answered[0].feedback).toBeNull();

    const next = appendNextFollowup(withFeedback, 1, "第二问");
    expect(next).toHaveLength(2);
    expect(next[0].feedback).toBe("本轮反馈");
    expect(next[1]).toEqual({ round: 2, prompt: "第二问", answer: null, feedback: null });
    expect(withFeedback).toHaveLength(1);
  });

  it("最后一题按 position + 1 >= question_count 判断", () => {
    expect(isLastMockQuestion(0, 3)).toBe(false);
    expect(isLastMockQuestion(1, 3)).toBe(false);
    expect(isLastMockQuestion(2, 3)).toBe(true);
    expect(isLastMockQuestion(0, 1)).toBe(true);
  });
});

describe("mock-flow 静态路由", () => {
  const id = "00000000-0000-4000-8000-000000000000";

  it("考场与复盘都使用查询参数静态页，不再出现动态路径段", () => {
    expect(mockSessionHref(id)).toBe(`/interview/mock/session/?id=${id}`);
    expect(mockReviewHref(id)).toBe(`/interview/mock/session/review/?id=${id}`);
    expect(mockSessionHref("a b/c")).toBe("/interview/mock/session/?id=a%20b%2Fc");
    expect(mockReviewHref("a b/c")).toBe("/interview/mock/session/review/?id=a%20b%2Fc");
  });

  it("只把合法 UUID 当作场次 id", () => {
    expect(isMockSessionId(id)).toBe(true);
    expect(isMockSessionId(` ${id} `)).toBe(true);
    expect(isMockSessionId("")).toBe(false);
    expect(isMockSessionId("not-a-uuid")).toBe(false);
    expect(isMockSessionId(null)).toBe(false);
  });
});

describe("mock-flow 场次状态与历史动作", () => {
  it("状态标签：进行中 / 已完成 / 已终止", () => {
    expect(mockSessionStatusLabel("in_progress")).toBe("进行中");
    expect(mockSessionStatusLabel("completed")).toBe("已完成");
    expect(mockSessionStatusLabel("abandoned")).toBe("已终止");
    expect(mockSessionStatusTone("in_progress")).toBe("progress");
    expect(mockSessionStatusTone("completed")).toBe("completed");
    expect(mockSessionStatusTone("abandoned")).toBe("abandoned");
  });

  it("历史动作：仅进行中可继续、仅已完成可复盘、已终止不进入考场/复盘", () => {
    expect(mockSessionHistoryAction("in_progress")).toBe("continue");
    expect(mockSessionHistoryAction("completed")).toBe("review");
    expect(mockSessionHistoryAction("abandoned")).toBe("none");
    expect(mockSessionHistoryAction("unknown")).toBe("none");
  });
});
