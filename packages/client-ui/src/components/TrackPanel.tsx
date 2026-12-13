// packages/client-ui/src/components/TrackPanel.tsx
// Учебный трек: curriculum отдаёт orchestrator по IPC (curriculum.index /
// curriculum.theory). Контент живёт в curriculum/ отдельно от кода и
// обновляется без пересборки приложения.

import { useEffect, useState } from "react";
import type { CurriculumIndex, CurriculumLesson } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";

export function TrackPanel() {
  const ui = useUi();
  const [index, setIndex] = useState<CurriculumIndex | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [theory, setTheory] = useState<Record<string, string>>({});

  // Индекс трека — один раз после подключения orchestrator
  useEffect(() => {
    if (!ui.connected || index) return;
    call<CurriculumIndex>({ type: "curriculum.index" })
      .then(setIndex)
      .catch((e: unknown) => setLoadErr(e instanceof Error ? e.message : String(e)));
  }, [ui.connected, index]);

  const toggle = (l: CurriculumLesson): void => {
    const next = openId === l.id ? null : l.id;
    setOpenId(next);
    if (next && theory[l.id] === undefined) {
      call<string>({ type: "curriculum.theory", lessonId: l.id })
        .then((md) => setTheory((t) => ({ ...t, [l.id]: md })))
        .catch((e: unknown) =>
          setTheory((t) => ({
            ...t,
            [l.id]: `не удалось загрузить теорию: ${e instanceof Error ? e.message : String(e)}`,
          })),
        );
    }
  };

  if (!ui.connected) {
    return <p className="track-off">Учебный трек доступен после подключения orchestrator.</p>;
  }
  if (loadErr) {
    return <p className="track-off">Не удалось загрузить учебный трек: {loadErr}</p>;
  }
  if (!index) {
    return <p className="track-off">Загрузка учебного трека…</p>;
  }

  return (
    <>
      <h3>{index.title}</h3>
      {index.lessons.map((l) => (
        <div key={l.id} className="track-lesson">
          <span className="lvl">
            уровень {l.level} · {index.levels.find((x) => x.level === l.level)?.title ?? ""}
          </span>
          <h4>{l.title}</h4>
          <div className="btn-row">
            <button onClick={() => toggle(l)}>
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
              <div className="track-theory">{renderTheory(theory, l.id)}</div>
              {l.quiz ? <Quiz lesson={l} /> : null}
            </>
          ) : null}
        </div>
      ))}
    </>
  );
}

// Достаёт теорию из кеша; пока грузится — плейсхолдер.
function renderTheory(cache: Record<string, string>, id: string) {
  const md = cache[id];
  return md !== undefined ? renderMarkdownLite(md) : <p>Загрузка…</p>;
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
