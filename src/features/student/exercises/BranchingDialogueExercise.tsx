import { misc } from "../../../locales/misc";
import { useT } from "../../../i18n";
import { useState } from "react";
import type { Exercise, Lesson } from "../../../types";
import { useLessonLocale } from "../../../hooks/useLessonLocale";

interface Props {
  exercise: Exercise;
  lesson: Lesson;
  setAnswer: (value: string | string[]) => void;
  disabled?: boolean;
}

/**
 * branching_dialogue — walk a small dialogue graph. Reaching a `quality:"wrong"`
 * choice routes to a dead-end node with a "try again" reset; only a fully
 * "best"-quality path is submitted as the answer.
 */
export function BranchingDialogueExercise({ exercise, lesson, setAnswer, disabled }: Props) {
  const { t } = useT();
  const { tx } = useLessonLocale(lesson);
  const nodes = exercise.nodes ?? {};
  const startNode = exercise.startNode ?? Object.keys(nodes)[0];
  const [currentNodeId, setCurrentNodeId] = useState(startNode);
  const [history, setHistory] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [succeeded, setSucceeded] = useState(false);

  const node = nodes[currentNodeId];

  function choose(choiceId: string) {
    if (disabled) return;
    const choice = node?.choices?.find((c) => c.id === choiceId);
    if (!choice) return;
    const nextHistory = [...history, choice.id];
    setHistory(nextHistory);
    if (choice.quality === "wrong" || !nodes[choice.next]) {
      if (choice.quality === "wrong") {
        setFailed(true);
        return;
      }
      // quality "best" leading to a terminal (non-fail) sentinel node id = success.
      setSucceeded(true);
      setAnswer(nextHistory);
      return;
    }
    setCurrentNodeId(choice.next);
  }

  function retry() {
    setCurrentNodeId(startNode);
    setHistory([]);
    setFailed(false);
  }

  if (succeeded) {
    return <div className="card branching-success">{exercise.successMessage ? tx(exercise.successMessage) : misc().dialogueDone}</div>;
  }

  if (failed) {
    return (
      <div className="card branching-fail">
        <p>{t("student.app.dead_end")}</p>
        <button type="button" className="chip" onClick={retry}>{t("student.app.try_again")}</button>
      </div>
    );
  }

  return (
    <div className="branching-dialogue">
      <div className="branching-node">
        {node?.speaker && <span className="dialogue-order-num">{node.speaker}</span>}
        <p className="sk exercise-statement">{node?.sk}</p>
      </div>
      <div className="option-list">
        {(node?.choices ?? []).map((choice) => (
          <button key={choice.id} type="button" className="option" disabled={disabled} onClick={() => choose(choice.id)}>
            {choice.sk}
          </button>
        ))}
      </div>
    </div>
  );
}
