export const INTERVIEW_CATEGORIES = ["专业题", "科研题", "英语题", "综合素质题", "病例分析题"] as const;
export type InterviewCategory = (typeof INTERVIEW_CATEGORIES)[number];

export const SPEAKING_CATEGORIES = ["自我介绍", "科研经历", "为什么学肿瘤", "读研规划"] as const;
export type SpeakingCategory = (typeof SPEAKING_CATEGORIES)[number];

export const FIXED_EXPRESSION_TAGS = ["开场白", "连接词", "专业表达", "观点表达", "总结收尾", "好句"] as const;

export type ReviewResult = "known" | "fuzzy" | "unknown";
export const REVIEW_RESULTS: Record<ReviewResult, { label: string; hint: string; nextLabel: string; tone: string }> = {
  known: { label: "会", hint: "从容回忆，能用自己的话讲清楚", nextLabel: "3 天后复习", tone: "known" },
  fuzzy: { label: "模糊", hint: "有印象，但还差一点线索", nextLabel: "1 天后复习", tone: "fuzzy" },
  unknown: { label: "不会", hint: "先留在今天，稍后再看一次", nextLabel: "今天队尾再见", tone: "unknown" },
};

export type MockMode = "gentle" | "stress";
export const MOCK_MODES: Record<MockMode, { name: string; short: string; description: string; example: string }> = {
  gentle: {
    name: "温和追问",
    short: "给提示、搭阶梯",
    description: "先接住你的回答，再给一点方向或降低难度，适合第一次完整走完流程。",
    example: "“方向是对的，试着再具体一点：它主要影响哪个环节？”",
  },
  stress: {
    name: "压力追问",
    short: "连续追问、挑战漏洞",
    description: "会持续追问依据与临床联系，指出回答里还没说清的部分，锻炼临场稳定度。",
    example: "“你说它有效，证据来自哪里？如果结果与预期不一致，怎么验证？”",
  },
};

export type Familiarity = "known" | "fuzzy" | "unknown";
export const FAMILIARITY: Record<Familiarity, { label: string; short: string; color: string }> = {
  known: { label: "会", short: "已掌握", color: "var(--color-sage)" },
  fuzzy: { label: "模糊", short: "要巩固", color: "var(--color-amber)" },
  unknown: { label: "不会", short: "待攻克", color: "var(--color-coral)" },
};

export const DIFFICULTY_LABELS: Record<number, string> = {
  1: "入门",
  2: "基础",
  3: "进阶",
  4: "挑战",
  5: "高阶",
};

export const MOCK_TIME_LIMITS = {
  mainThinking: 60,
  mainAnswering: 180,
  followupThinking: 30,
  followupAnswering: 90,
} as const;

export const MOCK_TOTAL_QUESTION_LIMIT = 3;
export const MIN_MOCK_QUESTIONS = 3;
export const MAX_MOCK_QUESTIONS = 10;
export const DEFAULT_MOCK_QUESTIONS = 5;
