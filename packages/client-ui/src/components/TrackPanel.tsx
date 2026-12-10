// packages/client-ui/src/components/TrackPanel.tsx
// Учебный трек: curriculum/ (14 уроков, теория markdown, quiz) запекается
// в бандл Vite через import.meta.glob — работает офлайн.

import { useState } from "react";
import type { CurriculumLesson } from "@net-sim/contracts";
import curriculumIndex from "../../../../curriculum/index.json";
import { store, useUi } from "../store";
import { call } from "../transport";

interface CurriculumIndex {
  title: string;
  levels: Array<{ level: number; title: string }>;
  lessons: CurriculumLesson[];
}

const curriculum = curriculumIndex as unknown as CurriculumIndex;

// Ключи вида "../../../../curriculum/level-1/01-....md" → маппим по theoryFile
const theoryFiles = import.meta.glob("../../../../curriculum/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function theoryOf(lesson: CurriculumLesson): string | null {
  const suffix = `/curriculum/${lesson.theoryFile}`;
  for (const [path, raw] of Object.entries(theoryFiles)) {
    if (path.endsWith(suffix)) return raw;
  }
  return null;
}

export function TrackPanel() {
  const ui = useUi();
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <>
      <h3>{curriculum.title}</h3>
      {curriculum.lessons.map((l) => (
        <div key={l.id} className="track-lesson">
          <span className="lvl">
            уровень {l.level} · {curriculum.levels.find((x) => x.level === l.level)?.title ?? ""}
          </span>
          <h4>{l.title}</h4>
          <div className="btn-row">
            <button onClick={() => setOpenId(openId === l.id ? null : l.id)}>
              {openId === l.id ? "Скрыть теорию" : "Теория"}
            </button>
            {l.scenario ? (
              <button
                disabled={!ui.connected}
                title={`загрузить топологию сценария "${l.scenario}"`}
                onClick={() =>
                  void store.run("topology.load", async () => {
                    await call({ type: "topology.load", name: l.scenario! });
                    const top = await call({ type: "topology.get" });
                    store.set({ topology: top as never });
                  })
                }
              >
                Лаба: {l.scenario}
              </button>
            ) : null}
          </div>
          {openId === l.id ? (
            <>
              <div className="track-theory">{renderMarkdownLite(theoryOf(l) ?? "теория не найдена в бандле")}</div>
              {l.quiz ? <Quiz lesson={l} /> : null}
            </>
          ) : null}
        </div>
      ))}
    </>
  );
}

// Мини-рендер markdown: заголовки, списки, `code`, абзацы. Без внешних зависимостей.
function renderMarkdownLite(md: string) {
  const lines = md.split("\n");
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flushList = (key: string) => {
    if (list.length > 0) {
      out.push(
        <ul key={key}>
          {list.map((item, i) => (
            <li key={i}>{inline(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  lines.forEach((line, i) => {
    const t = line.trimEnd();
    if (/^#{1,4}\s/.test(t)) {
      flushList(`l${i}`);
      const level = t.match(/^#+/)![0].length;
      const text = t.replace(/^#+\s*/, "");
      const Tag = (`h${Math.min(level + 1, 4)}`) as "h2" | "h3" | "h4";
      out.push(<Tag key={i}>{inline(text)}</Tag>);
    } else if (t.startsWith("- ") || t.startsWith("* ")) {
      list.push(t.slice(2));
    } else if (t === "") {
      flushList(`l${i}`);
    } else {
      flushList(`l${i}`);
      out.push(<p key={i}>{inline(t)}</p>);
    }
  });
  flushList("end");
  return out;
}

function inline(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((p, i) =>
    p.startsWith("`") && p.endsWith("`") ? <code key={i}>{p.slice(1, -1)}</code> : <span key={i}>{p}</span>,
  );
}

function Quiz({ lesson }: { lesson: CurriculumLesson }) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  if (!lesson.quiz) return null;
  return (
    <>
      {lesson.quiz.map((q, qi) => {
        const chosen = answers[qi];
        return (
          <div key={qi} className="quiz-q">
            <b>{q.q}</b>
            <div className="answers">
              {q.a.map((ans, ai) => {
                let cls = "";
                if (chosen !== undefined) {
                  if (ai === q.correct) cls = "right";
                  else if (ai === chosen) cls = "wrong";
                }
                return (
                  <button key={ai} className={cls} onClick={() => setAnswers({ ...answers, [qi]: ai })}>
                    {ans}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
