import { useEffect, useRef, useState } from "react";
import type { Exercise, Lesson } from "../../../types";
import { useLessonLocale } from "../../../hooks/useLessonLocale";

interface Props {
  exercise: Exercise;
  lesson: Lesson;
  answer: string | string[];
  setAnswer: (value: string | string[]) => void;
  disabled?: boolean;
}

type Side = "left" | "right";

/**
 * Covers matching, collocation (text pairs) and image_match (word ↔ picture).
 *
 * Each pick is checked at once: a right pair locks green, a wrong one shakes
 * red and is released. Green therefore always means "correct", never just
 * "paired", and the answer only ever holds correct pairs (`i|i`).
 */
export function MatchingExercise({ exercise, lesson, answer, setAnswer, disabled }: Props) {
  const { tx, asset } = useLessonLocale(lesson);
  const isImageMatch = exercise.type === "image_match";

  const left = isImageMatch
    ? ((exercise.items ?? []) as { sk: string; imageRef: string }[]).map((it) => it.sk)
    : (exercise.pairs ?? []).map((p) => tx(p.left));
  const rightRaw = isImageMatch
    ? ((exercise.items ?? []) as { sk: string; imageRef: string }[]).map((it) => it.imageRef)
    : (exercise.pairs ?? []).map((p) => tx(p.right));

  const [order] = useState(() => {
    const idx = rightRaw.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    return idx;
  });
  const [selected, setSelected] = useState<{ side: Side; idx: number } | null>(null);
  const [wrong, setWrong] = useState<{ left: number; right: number } | null>(null);
  const wrongTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(wrongTimer.current), []);

  const chosen = Array.isArray(answer) ? answer : [];
  const solved = new Set(
    chosen
      .map((entry) => entry.split("|"))
      .filter(([l, r]) => l === r)
      .map(([l]) => Number(l))
  );

  function pick(side: Side, idx: number) {
    if (disabled || wrong || solved.has(idx)) return;
    if (!selected || selected.side === side) {
      setSelected(selected?.side === side && selected.idx === idx ? null : { side, idx });
      return;
    }
    const leftIdx = side === "left" ? idx : selected.idx;
    const rightIdx = side === "right" ? idx : selected.idx;
    setSelected(null);
    if (leftIdx === rightIdx) {
      setAnswer([...chosen.filter((entry) => Number(entry.split("|")[0]) !== leftIdx), `${leftIdx}|${rightIdx}`]);
      return;
    }
    setWrong({ left: leftIdx, right: rightIdx });
    clearTimeout(wrongTimer.current);
    wrongTimer.current = setTimeout(() => setWrong(null), 550);
  }

  function stateClass(side: Side, idx: number): string {
    if (solved.has(idx)) return " matched";
    if (wrong && wrong[side] === idx) return " wrong";
    if (selected?.side === side && selected.idx === idx) return " active";
    return "";
  }

  return (
    <div className="match-grid">
      <div className="match-col">
        {left.map((label, idx) => (
          <button
            key={idx}
            type="button"
            className={`match-item${stateClass("left", idx)}`}
            onClick={() => pick("left", idx)}
            disabled={disabled || solved.has(idx)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="match-col">
        {order.map((idx) => {
          const img = isImageMatch ? asset(rightRaw[idx], "images") : undefined;
          return (
            <button
              key={idx}
              type="button"
              className={`match-item${stateClass("right", idx)}`}
              onClick={() => pick("right", idx)}
              disabled={disabled || solved.has(idx)}
            >
              {isImageMatch
                ? (img ? <img src={img.src} alt={img.alt ?? ""} loading="lazy" className="match-item-image" /> : rightRaw[idx])
                : rightRaw[idx]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
