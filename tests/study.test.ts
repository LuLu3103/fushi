import { describe, expect, it } from "vitest";
import {
  AIServiceError,
  mockMockTurn,
  parseMockTurn,
  parseSpeakingFeedback,
  type MockPromptInput,
} from "../src/lib/ai";
import {
  MAKEUP_MONTHLY_LIMIT,
  MAKEUP_WINDOW_DAYS,
  STUDY_TIMEZONE,
  WEEKDAY_LABELS,
  addDays,
  calendarDayStatus,
  checkMakeupEligibility,
  computeStreak,
  formatDuration,
  monthGrid,
  monthKey,
  monthLitStats,
  shanghaiDate,
  startOfWeek,
  weekDates,
  weekdayIndex,
} from "../src/lib/study";
import type { LiteratureRecord } from "../src/lib/types";

type LitRecord = Pick<LiteratureRecord, "record_date" | "is_makeup">;

const lit = (record_date: string, is_makeup = false): LitRecord => ({ record_date, is_makeup });

describe("study.ts", () => {
  describe("shanghaiDate 上海时区换日", () => {
    it("以 UTC+8 的午夜作为换日边界", () => {
      expect(STUDY_TIMEZONE).toBe("Asia/Shanghai");
      expect(shanghaiDate("2025-12-31T15:59:59.000Z")).toBe("2025-12-31");
      expect(shanghaiDate("2025-12-31T16:00:00.000Z")).toBe("2026-01-01");
      expect(shanghaiDate("2024-02-28T15:59:59.000Z")).toBe("2024-02-28");
      expect(shanghaiDate("2024-02-28T16:00:00.000Z")).toBe("2024-02-29");
    });

    it("支持 Date、毫秒时间戳与带时区偏移的 ISO 字符串", () => {
      expect(shanghaiDate(new Date("2026-03-01T00:30:00+08:00"))).toBe("2026-03-01");
      expect(shanghaiDate(Date.parse("2025-12-31T16:00:00Z"))).toBe("2026-01-01");
      expect(shanghaiDate("2026-03-01T00:30:00+08:00")).toBe("2026-03-01");
    });
  });

  describe("addDays 跨月/跨年", () => {
    it("跨月前后移动", () => {
      expect(addDays("2025-01-31", 1)).toBe("2025-02-01");
      expect(addDays("2025-03-01", -1)).toBe("2025-02-28");
      expect(addDays("2025-04-30", 1)).toBe("2025-05-01");
      expect(addDays("2025-01-01", -1)).toBe("2024-12-31");
    });

    it("跨年前后移动", () => {
      expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
      expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    });

    it("正确处理闰年二月", () => {
      expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
      expect(addDays("2024-02-29", 1)).toBe("2024-03-01");
      expect(addDays("2024-02-28", 2)).toBe("2024-03-01");
      expect(addDays("2025-02-28", 1)).toBe("2025-03-01");
    });
  });

  describe("周一起始", () => {
    it("weekdayIndex 以周一为 0、周日为 6", () => {
      expect(weekdayIndex("2025-01-06")).toBe(0);
      expect(weekdayIndex("2025-01-07")).toBe(1);
      expect(weekdayIndex("2025-01-08")).toBe(2);
      expect(weekdayIndex("2025-01-09")).toBe(3);
      expect(weekdayIndex("2025-01-10")).toBe(4);
      expect(weekdayIndex("2025-01-11")).toBe(5);
      expect(weekdayIndex("2025-01-12")).toBe(6);
      expect(WEEKDAY_LABELS[weekdayIndex("2025-01-08")]).toBe("周三");
    });

    it("startOfWeek 回到本周一，可跨月/跨年", () => {
      expect(startOfWeek("2026-01-01")).toBe("2025-12-29");
      expect(startOfWeek("2026-01-04")).toBe("2025-12-29");
      expect(startOfWeek("2025-01-05")).toBe("2024-12-30");
      expect(startOfWeek("2025-01-06")).toBe("2025-01-06");
    });

    it("weekDates 返回周一到周日 7 天", () => {
      expect(weekDates("2026-01-01")).toEqual([
        "2025-12-29",
        "2025-12-30",
        "2025-12-31",
        "2026-01-01",
        "2026-01-02",
        "2026-01-03",
        "2026-01-04",
      ]);
      expect(weekDates("2025-01-08")).toEqual([
        "2025-01-06",
        "2025-01-07",
        "2025-01-08",
        "2025-01-09",
        "2025-01-10",
        "2025-01-11",
        "2025-01-12",
      ]);
    });
  });

  describe("monthGrid 月历", () => {
    const dates = (grid: (string | null)[]) => grid.filter((v): v is string => v !== null);

    it("每行从周一开始，日期连续且不包含相邻月份", () => {
      const cases = [
        { year: 2025, monthIndex: 8, days: 30, lead: 0 }, // 2025-09-01 周一
        { year: 2025, monthIndex: 1, days: 28, lead: 5 }, // 2025-02-01 周六
        { year: 2024, monthIndex: 1, days: 29, lead: 3 }, // 2024-02-01 周四（闰年）
        { year: 2026, monthIndex: 1, days: 28, lead: 6 }, // 2026-02-01 周日
        { year: 2025, monthIndex: 2, days: 31, lead: 5 }, // 2025-03-01 周六，需要 6 行
      ] as const;

      for (const { year, monthIndex, days, lead } of cases) {
        const grid = monthGrid(year, monthIndex);
        const month = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
        expect(grid.length % 7).toBe(0);
        expect(grid.slice(0, lead).every((v) => v === null)).toBe(true);
        expect(grid[lead]).toBe(`${month}-01`);
        expect(dates(grid)).toHaveLength(days);
        expect(dates(grid)[0]).toBe(`${month}-01`);
        expect(dates(grid)[days - 1]).toBe(`${month}-${String(days).padStart(2, "0")}`);
        grid.forEach((value, index) => {
          if (value) expect(weekdayIndex(value)).toBe(index % 7);
        });
      }
    });

    it("前后补 null，使总格数为 7 的倍数", () => {
      const feb = monthGrid(2025, 1);
      expect(feb).toHaveLength(35);
      expect(feb.slice(0, 5)).toEqual([null, null, null, null, null]);
      expect(feb[5]).toBe("2025-02-01");
      expect(feb[feb.length - 1]).toBeNull();

      const mar = monthGrid(2025, 2);
      expect(mar).toHaveLength(42);
      expect(mar[5]).toBe("2025-03-01");
      expect(mar[35]).toBe("2025-03-31");
      expect(mar.slice(36)).toEqual([null, null, null, null, null, null]);
    });
  });

  describe("computeStreak 连续打卡", () => {
    it("今天已打卡时从今天向前数连续天数", () => {
      expect(computeStreak(["2025-01-01", "2025-01-02", "2025-01-03"], "2025-01-03")).toBe(3);
    });

    it("今天还没打卡但昨天打过，连续记录仍然延续", () => {
      expect(computeStreak(["2025-01-01", "2025-01-02", "2025-01-03"], "2025-01-04")).toBe(3);
      expect(computeStreak(["2025-01-03"], "2025-01-04")).toBe(1);
    });

    it("今天和昨天都没有记录时为 0", () => {
      expect(computeStreak(["2025-01-01", "2025-01-02", "2025-01-03"], "2025-01-05")).toBe(0);
      expect(computeStreak([], "2025-01-04")).toBe(0);
    });

    it("断档后从最近的连续段重新计数", () => {
      const dates = ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-05", "2025-01-06", "2025-01-07"];
      expect(computeStreak(dates, "2025-01-05")).toBe(1);
      expect(computeStreak(dates, "2025-01-07")).toBe(3);
      expect(computeStreak(dates, "2025-01-08")).toBe(3);
      expect(computeStreak([...dates, "2025-01-08"], "2025-01-08")).toBe(4);
    });

    it("重复/乱序日期不重复计数，补卡日期也算有效打卡日", () => {
      expect(
        computeStreak(["2025-01-03", "2025-01-02", "2025-01-03", "2025-01-01"], "2025-01-03"),
      ).toBe(3);
      // computeStreak 只接收日期集合；补卡成功后其日期就进入集合，与正常打卡同等参与连续计算。
      const datesIncludingMakeup = ["2025-01-01", "2025-01-02", "2025-01-03"];
      expect(computeStreak(datesIncludingMakeup, "2025-01-04")).toBe(3);
    });

    it("可以跨月、跨年连续", () => {
      expect(computeStreak(["2025-12-30", "2025-12-31", "2026-01-01"], "2026-01-01")).toBe(3);
      expect(computeStreak(["2025-12-30", "2025-12-31"], "2026-01-01")).toBe(2);
      expect(computeStreak(["2025-12-30", "2025-12-31"], "2026-01-02")).toBe(0);
    });
  });

  describe("checkMakeupEligibility 补卡资格", () => {
    it("常量体现 7 天窗口与每月 2 次上限", () => {
      expect(MAKEUP_WINDOW_DAYS).toBe(7);
      expect(MAKEUP_MONTHLY_LIMIT).toBe(2);
    });

    it("最近 7 天内（含边界）且早于今天的漏卡可以补", () => {
      const today = "2025-03-10";
      expect(checkMakeupEligibility("2025-03-09", today, [])).toEqual({ allowed: true });
      expect(checkMakeupEligibility("2025-03-03", today, [])).toEqual({ allowed: true });
    });

    it("超过 7 天、今天或未来日期不能补卡", () => {
      const today = "2025-03-10";
      const tooOld = checkMakeupEligibility("2025-03-02", today, []);
      expect(tooOld.allowed).toBe(false);
      expect(tooOld.reason).toContain("7 天");

      const sameDay = checkMakeupEligibility(today, today, []);
      expect(sameDay.allowed).toBe(false);
      expect(sameDay.reason).toContain("今天");

      const future = checkMakeupEligibility("2025-03-11", today, []);
      expect(future.allowed).toBe(false);
      expect(future.reason).toContain("未来");
    });

    it("这一天已有记录时不能重复补卡", () => {
      const today = "2025-03-10";
      const normalExisting = checkMakeupEligibility("2025-03-08", today, [lit("2025-03-08")]);
      expect(normalExisting.allowed).toBe(false);
      expect(normalExisting.reason).toContain("已经有打卡记录");
      expect(checkMakeupEligibility("2025-03-08", today, [lit("2025-03-08", true)]).allowed).toBe(false);
    });

    it("普通打卡不占补卡额度，只统计当月的补卡记录", () => {
      const today = "2025-03-10";
      const oneMakeup = [
        lit("2025-03-01"),
        lit("2025-03-02"),
        lit("2025-03-03"),
        lit("2025-03-04", true),
      ];
      expect(checkMakeupEligibility("2025-03-05", today, oneMakeup).allowed).toBe(true);

      const twoMakeups = [...oneMakeup, lit("2025-03-06", true)];
      const blocked = checkMakeupEligibility("2025-03-05", today, twoMakeups);
      expect(blocked.allowed).toBe(false);
      expect(blocked.reason).toContain("2 次");
    });

    it("每月 2 次上限跨月独立，额度按漏卡日期所在月份计算", () => {
      const today = "2025-03-02";
      const februaryUsedUp = [lit("2025-02-20", true), lit("2025-02-21", true)];
      const febBlocked = checkMakeupEligibility("2025-02-28", today, februaryUsedUp);
      expect(febBlocked.allowed).toBe(false);
      expect(febBlocked.reason).toContain("2 次");
      expect(checkMakeupEligibility("2025-03-01", today, februaryUsedUp).allowed).toBe(true);

      // 跨年同样按月隔离：12 月额度用完不影响 1 月 1 日。
      const decemberUsedUp = [lit("2025-12-20", true), lit("2025-12-21", true)];
      expect(checkMakeupEligibility("2025-12-30", "2026-01-02", decemberUsedUp).allowed).toBe(false);
      expect(checkMakeupEligibility("2026-01-01", "2026-01-02", decemberUsedUp).allowed).toBe(true);
    });
  });

  describe("calendarDayStatus 日历状态", () => {
    const today = "2025-02-06";
    const records = [
      lit("2025-02-03"),
      lit("2025-02-04", true),
      lit("2025-02-06"),
    ];

    it("分别识别 normal / makeup / missed / today-empty / future", () => {
      expect(calendarDayStatus("2025-02-03", today, records)).toBe("normal");
      expect(calendarDayStatus("2025-02-04", today, records)).toBe("makeup");
      expect(calendarDayStatus("2025-02-05", today, records)).toBe("missed");
      expect(calendarDayStatus(today, today, records)).toBe("normal");
      expect(calendarDayStatus("2025-02-07", today, records)).toBe("future");
    });

    it("今天没有记录为 today-empty；无记录时过去为 missed、未来为 future", () => {
      expect(calendarDayStatus("2025-02-05", "2025-03-01", records)).toBe("missed");
      expect(calendarDayStatus("2025-03-01", "2025-03-01", records)).toBe("today-empty");
      expect(calendarDayStatus("2025-03-02", "2025-03-01", records)).toBe("future");
      expect(calendarDayStatus("2025-02-03", today, [])).toBe("missed");
    });
  });

  describe("monthLitStats 月统计", () => {
    const records = [
      lit("2024-12-31", true),
      lit("2025-01-01"),
      lit("2025-01-15"),
      lit("2025-01-31", true),
      lit("2025-02-01", true),
    ];

    it("按自然月统计总数、正常打卡与补卡次数", () => {
      expect(monthLitStats(records, "2025-01")).toEqual({ total: 3, normal: 2, usedMakeups: 1 });
      expect(monthLitStats(records, "2025-02")).toEqual({ total: 1, normal: 0, usedMakeups: 1 });
      expect(monthLitStats(records, "2024-12")).toEqual({ total: 1, normal: 0, usedMakeups: 1 });
      expect(monthLitStats(records, "2025-03")).toEqual({ total: 0, normal: 0, usedMakeups: 0 });
    });

    it("monthKey 取日期前 7 位 YYYY-MM", () => {
      expect(monthKey("2025-01-31")).toBe("2025-01");
      expect(monthKey("2025-12-01")).toBe("2025-12");
    });
  });

  describe("formatDuration", () => {
    it.each([
      [0, "00:00"],
      [9, "00:09"],
      [59, "00:59"],
      [60, "01:00"],
      [61, "01:01"],
      [125, "02:05"],
      [3599, "59:59"],
      [3600, "60:00"],
      [3661, "61:01"],
      [61.99, "01:01"],
      [-1, "00:00"],
    ] as const)("%s 秒 → %s", (seconds, expected) => {
      expect(formatDuration(seconds)).toBe(expected);
    });
  });
});

const feedbackRaw = () => ({
  content_score: 4,
  coherence_score: 3,
  content_comment: "内容完整，回应了题目要求。",
  coherence_comment: "结构清楚，有基本的衔接。",
  highlight: "用词准确",
  suggestions: ["补一个具体例子", "用连接词组织段落"],
});

describe("ai.ts", () => {
  describe("parseSpeakingFeedback", () => {
    it("清洗文本并只保留恰好 2 条改进建议", () => {
      const feedback = parseSpeakingFeedback({
        ...feedbackRaw(),
        highlight: "  用词准确  ",
        suggestions: [" 第一条建议 ", " 第二条建议 ", " 第三条应被丢弃 "],
      });
      expect(feedback.highlight).toBe("用词准确");
      expect(feedback.suggestions).toEqual(["第一条建议", "第二条建议"]);
      expect(feedback.suggestions).toHaveLength(2);
      expect(feedback.content_comment).toBe("内容完整，回应了题目要求。");
      expect(feedback.coherence_comment).toBe("结构清楚，有基本的衔接。");
    });

    it("分数 clamp 到 1–5 的整数，非数字回落为 3", () => {
      const scores = (content: unknown, coherence: unknown) => {
        const parsed = parseSpeakingFeedback({
          ...feedbackRaw(),
          content_score: content,
          coherence_score: coherence,
        });
        return [parsed.content_score, parsed.coherence_score];
      };

      expect(scores(9, -2)).toEqual([5, 1]);
      expect(scores(0, 5)).toEqual([1, 5]);
      expect(scores(4.6, 2.4)).toEqual([5, 2]);
      expect(scores("5", "1")).toEqual([5, 1]);
      expect(scores(Number.NaN, "not-a-number")).toEqual([3, 3]);
      expect(scores(undefined, undefined)).toEqual([3, 3]);
    });

    it("不足两条有效建议时抛出 AIServiceError", () => {
      expect(() => parseSpeakingFeedback({ ...feedbackRaw(), suggestions: ["只有一条"] })).toThrow(
        AIServiceError,
      );
      expect(() => parseSpeakingFeedback({ ...feedbackRaw(), suggestions: ["有效建议", "   "] })).toThrow(
        AIServiceError,
      );
      expect(() => parseSpeakingFeedback({ ...feedbackRaw(), suggestions: undefined })).toThrow(
        AIServiceError,
      );
      expect(() => parseSpeakingFeedback(null)).toThrow(AIServiceError);
    });

    it("缺少亮点时抛出 AIServiceError", () => {
      expect(() => parseSpeakingFeedback({ ...feedbackRaw(), highlight: "   " })).toThrow(AIServiceError);
      expect(() => parseSpeakingFeedback({ ...feedbackRaw(), highlight: undefined })).toThrow(
        AIServiceError,
      );
    });

    it("评语缺失时使用兜底文案", () => {
      const feedback = parseSpeakingFeedback({
        ...feedbackRaw(),
        content_comment: undefined,
        coherence_comment: "   ",
      });
      expect(feedback.content_comment).toBe("内容评价暂不可用。");
      expect(feedback.coherence_comment).toBe("连贯性评价暂不可用。");
    });
  });

  describe("parseMockTurn", () => {
    it("非末轮返回 feedback 与 next_followup，并清空收束字段", () => {
      const turn = parseMockTurn(
        {
          feedback: " 回答有结构 ",
          next_followup: " 请具体说明依据？ ",
          closing: "非末轮不应保留的总结",
          improvement_points: ["非末轮不应保留的改进点"],
        },
        false,
      );
      expect(turn).toEqual({
        feedback: "回答有结构",
        next_followup: "请具体说明依据？",
        closing: null,
        improvement_points: [],
      });
    });

    it("非末轮必须有 feedback 与 next_followup", () => {
      expect(() => parseMockTurn({ feedback: "有反馈" }, false)).toThrow(AIServiceError);
      expect(() => parseMockTurn({ feedback: "有反馈", next_followup: "   " }, false)).toThrow(
        AIServiceError,
      );
      expect(() => parseMockTurn({ next_followup: "有追问" }, false)).toThrow(AIServiceError);
      expect(() => parseMockTurn(null, false)).toThrow(AIServiceError);
    });

    it("末轮返回 closing 与最多 4 条改进点，next_followup 为 null", () => {
      const turn = parseMockTurn(
        {
          feedback: " 最后一轮回答有进步 ",
          next_followup: "末轮不应保留的追问",
          closing: " 整体表现稳定，继续加强依据。 ",
          improvement_points: [" 改进一 ", "   ", "改进二", "改进三", "改进四", "改进五"],
        },
        true,
      );
      expect(turn.feedback).toBe("最后一轮回答有进步");
      expect(turn.next_followup).toBeNull();
      expect(turn.closing).toBe("整体表现稳定，继续加强依据。");
      expect(turn.improvement_points).toEqual(["改进一", "改进二", "改进三", "改进四"]);
    });

    it("末轮缺少 closing 或有效 improvement_points 时抛错", () => {
      expect(() =>
        parseMockTurn({ feedback: "有反馈", closing: "  ", improvement_points: ["改进一"] }, true),
      ).toThrow(AIServiceError);
      expect(() =>
        parseMockTurn({ feedback: "有反馈", improvement_points: ["改进一"] }, true),
      ).toThrow(AIServiceError);
      expect(() =>
        parseMockTurn({ feedback: "有反馈", closing: "总结", improvement_points: [] }, true),
      ).toThrow(AIServiceError);
      expect(() =>
        parseMockTurn({ feedback: "有反馈", closing: "总结", improvement_points: ["  "] }, true),
      ).toThrow(AIServiceError);
      expect(() => parseMockTurn({ feedback: "有反馈", closing: "总结" }, true)).toThrow(
        AIServiceError,
      );
      expect(() =>
        parseMockTurn({ feedback: "  ", closing: "总结", improvement_points: ["改进一"] }, true),
      ).toThrow(AIServiceError);
    });
  });

  describe("mockMockTurn", () => {
    const baseInput: MockPromptInput = {
      mode: "gentle",
      category: "专业题",
      question: "简述 PD-L1 的临床意义。",
      referenceAnswer: "参考答案（测试用）",
      keywords: ["免疫检查点", "PD-L1"],
      round: 0,
      mainAnswer: "我的回答（测试用）",
      followups: [],
      isFinal: false,
    };

    for (const mode of ["gentle", "stress"] as const) {
      it(`${mode} 模式末轮返回收束：closing + improvement_points，且 next_followup 为 null`, () => {
        const turn = mockMockTurn({ ...baseInput, mode, round: 3, isFinal: true });
        expect(turn.next_followup).toBeNull();
        expect(turn.feedback).toBeTruthy();
        expect(turn.closing).toBeTruthy();
        expect(turn.closing).toContain("免疫检查点");
        expect(turn.improvement_points.length).toBeGreaterThanOrEqual(2);
        expect(turn.improvement_points.length).toBeLessThanOrEqual(4);
        expect(turn.improvement_points.every((p) => p.trim().length > 0)).toBe(true);
        const parsed = parseMockTurn(turn, true);
        expect(parsed.next_followup).toBeNull();
        expect(parsed.closing).toBe(turn.closing);
      });

      it(`${mode} 模式非末轮返回 next_followup，不提前收束`, () => {
        for (const round of [0, 1, 2]) {
          const turn = mockMockTurn({ ...baseInput, mode, round, isFinal: false });
          expect(turn.feedback).toBeTruthy();
          expect(turn.next_followup).toBeTruthy();
          expect(turn.closing).toBeNull();
          expect(turn.improvement_points).toEqual([]);
          expect(() => parseMockTurn(turn, false)).not.toThrow();
        }
      });
    }

    it("关键词为空时使用兜底术语，仍然生成末轮收束", () => {
      const turn = mockMockTurn({ ...baseInput, keywords: [], round: 3, isFinal: true });
      expect(turn.next_followup).toBeNull();
      expect(turn.closing).toContain("核心概念");
      expect(turn.improvement_points.length).toBeGreaterThan(0);
    });
  });
});
