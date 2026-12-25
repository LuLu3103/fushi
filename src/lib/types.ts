export type TextbookPart = {
  id: string;
  title: string;
  sort_order: number;
};

export type TextbookChapter = {
  id: string;
  part_id: string;
  title: string;
  sort_order: number;
  pdf_page_start: number;
  pdf_page_end: number;
  intro_md: string;
};

export type TextbookSection = {
  id: string;
  chapter_id: string;
  title: string;
  sort_order: number;
  pdf_page_start: number;
  pdf_page_end: number;
  intro_md: string;
  is_virtual: boolean;
};

export type TextbookCard = {
  id: string;
  chapter_id: string;
  section_id: string;
  group_key: string | null;
  group_order: number | null;
  group_eyebrow: string | null;
  group_title: string | null;
  group_intro_md: string | null;
  sort_order: number;
  title: string;
  content_md: string;
  page_start: number | null;
  page_end: number | null;
  word_count: number;
};

export type ChapterNote = {
  chapter_id: string;
  content_md: string;
  updated_at: string;
};

export type Flashcard = {
  card_id: string;
  next_review_date: string;
  last_result: "known" | "fuzzy" | "unknown" | null;
  last_reviewed_at: string | null;
  review_count: number;
  created_at: string;
};

export type LiteratureRecord = {
  id: string;
  record_date: string;
  title: string;
  literature_id: string;
  is_makeup: boolean;
  makeup_note: string | null;
  created_at: string;
  updated_at: string;
};

export type SpeakingQuestion = {
  id: string;
  category: string;
  question: string;
  question_zh: string;
  prompts: string[];
  reference_answer: string;
  sort_order: number;
};

export type SpeakingFeedback = {
  content_score: number;
  coherence_score: number;
  content_comment: string;
  coherence_comment: string;
  highlight: string;
  suggestions: [string, string];
};

export type SpeakingAttempt = {
  id: string;
  question_id: string | null;
  question_snapshot: string;
  question_category: string;
  reference_snapshot: string;
  answer_text: string;
  feedback: SpeakingFeedback;
  created_at: string;
};

export type ExpressionRow = {
  id: string;
  text: string;
  note: string | null;
  tags: string[];
  source_type: "reference" | "feedback" | "manual";
  source_attempt_id: string | null;
  created_at: string;
};

export type InterviewQuestion = {
  id: string;
  owner_id: string | null;
  category: string;
  question: string;
  reference_answer: string;
  keywords: string[];
  difficulty: number;
  tags: string[];
  sort_order: number;
};

export type InterviewProgress = {
  question_id: string;
  familiarity: "known" | "fuzzy" | "unknown" | null;
  in_mistakes: boolean;
  updated_at: string;
};

export type FollowupItem = {
  round: number;
  prompt: string;
  answer: string | null;
  feedback: string | null;
};

export type MockPhase =
  | "pending"
  | "main_thinking"
  | "main_answering"
  | "followup_thinking"
  | "followup_answering"
  | "completed";

export type MockSession = {
  id: string;
  mode: "gentle" | "stress";
  question_count: number;
  status: "in_progress" | "completed" | "abandoned";
  current_position: number;
  started_at: string;
  completed_at: string | null;
  total_seconds: number | null;
  created_at: string;
};

export type MockSessionQuestion = {
  id: string;
  session_id: string;
  position: number;
  question_id: string | null;
  category: string;
  question: string;
  reference_answer: string;
  keywords: string[];
  difficulty: number;
  phase: MockPhase;
  phase_started_at: string | null;
  thinking_seconds: number;
  answering_seconds: number;
  current_round: number;
  main_answer: string | null;
  main_feedback: string | null;
  followups: FollowupItem[];
  closing_feedback: string | null;
  improvement_points: string[];
  started_at: string | null;
  completed_at: string | null;
};

export type MockTurnResponse = {
  feedback: string;
  next_followup: string | null;
  closing: string | null;
  improvement_points: string[];
};

export type SearchHit = {
  card_id: string;
  section_id: string;
  chapter_id: string;
  title: string;
  content_md: string;
  section_title: string;
  chapter_title: string;
  part_title: string;
  note_content: string | null;
  matched_title: boolean;
  matched_body: boolean;
  matched_note: boolean;
  note_updated_at: string | null;
};
