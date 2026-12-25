import { BookmarkPlus, Quote } from "lucide-react";
import type { SpeakingFeedback } from "@/lib/types";

export default function SpeakingFeedbackView({
  feedback,
  onCollect,
}: {
  feedback: SpeakingFeedback;
  onCollect?: (text: string, source: "feedback" | "reference") => void;
}) {
  const suggestions = Array.isArray(feedback.suggestions) ? feedback.suggestions : [];
  return (
    <div className="speaking-feedback">
      <div className="feedback-grid">
        <div className="feedback-score-card">
          <div className="feedback-score-top">
            <span>内容完整性</span>
            <strong>
              {feedback.content_score}
              <small>/ 5</small>
            </strong>
          </div>
          <div className="score-dots" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <i key={i} className={i < feedback.content_score ? "on" : ""} />
            ))}
          </div>
          <p>{feedback.content_comment}</p>
        </div>
        <div className="feedback-score-card">
          <div className="feedback-score-top">
            <span>连贯性</span>
            <strong>
              {feedback.coherence_score}
              <small>/ 5</small>
            </strong>
          </div>
          <div className="score-dots" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <i key={i} className={i < feedback.coherence_score ? "on" : ""} />
            ))}
          </div>
          <p>{feedback.coherence_comment}</p>
        </div>
      </div>

      <div className="feedback-highlight">
        <span className="feedback-highlight-icon">
          <Quote size={16} />
        </span>
        <div>
          <p className="feedback-label">一个亮点</p>
          <p className="feedback-highlight-text">{feedback.highlight}</p>
        </div>
        {onCollect ? (
          <button type="button" className="btn btn-secondary btn-sm feedback-collect" onClick={() => onCollect(feedback.highlight, "feedback")}>
            <BookmarkPlus size={14} /> 收藏
          </button>
        ) : null}
      </div>

      <div className="feedback-suggestions">
        <p className="feedback-label">再向前一步</p>
        <ol>
          {suggestions.map((suggestion, idx) => (
            <li key={idx}>
              <span className="suggestion-num">{String(idx + 1).padStart(2, "0")}</span>
              <span className="suggestion-text">{suggestion}</span>
              {onCollect ? (
                <button type="button" className="icon-btn feedback-suggestion-bookmark" aria-label="收藏这条建议" title="收藏这条表达" onClick={() => onCollect(suggestion, "feedback")}>
                  <BookmarkPlus size={14} />
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** 把参考范文按段落、句子拆开，允许逐句收藏。 */
export function ReferenceAnswerBlock({
  text,
  onCollect,
}: {
  text: string;
  onCollect?: (text: string) => void;
}) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div className="reference-answer">
      {paragraphs.map((paragraph, pIndex) => {
        const sentences = paragraph
          .replace(/\s+/g, " ")
          .split(/(?<=[.!?。！？])\s+/)
          .filter((s) => s.trim());
        return (
          <p key={pIndex}>
            {sentences.map((sentence, sIndex) => (
              <span className="ref-sentence" key={sIndex}>
                <span>{sentence}</span>{" "}
                {onCollect ? (
                  <button type="button" className="ref-bookmark" onClick={() => onCollect(sentence)} aria-label="收藏这句话" title="收藏这句话">
                    <BookmarkPlus size={12} />
                  </button>
                ) : null}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
