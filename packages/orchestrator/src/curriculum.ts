// packages/orchestrator/src/curriculum.ts
// Учебный трек: читает curriculum/ с диска и отдаёт по IPC.
// Контент отделён от кода — обновляется без пересборки приложения
// (см. docs/CONCEPT-v3.md, таблица рисков).

import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { CurriculumIndex, CurriculumLesson } from "@net-sim/contracts";

export class CurriculumService {
  private index: CurriculumIndex | null = null;

  constructor(private readonly dir: string) {}

  /** Индекс трека (index.json). Кэшируется — перечитывается после рестарта. */
  getIndex(): CurriculumIndex {
    if (this.index) return this.index;
    const path = join(this.dir, "index.json");
    if (!existsSync(path)) throw new Error(`curriculum не найден: ${path}`);
    const raw = JSON.parse(readFileSync(path, "utf8")) as CurriculumIndex;
    if (!raw.title || !Array.isArray(raw.levels) || !Array.isArray(raw.lessons)) {
      throw new Error(`некорректный формат: ${path}`);
    }
    this.index = raw;
    return raw;
  }

  /** Markdown теории урока. Файл строго внутри curriculum/ (анти-traversal). */
  getTheory(lessonId: string): string {
    const lesson = this.lesson(lessonId);
    const path = this.safePath(lesson.theoryFile);
    if (!existsSync(path)) throw new Error(`теория не найдена: ${lesson.theoryFile}`);
    return readFileSync(path, "utf8");
  }

  private lesson(lessonId: string): CurriculumLesson {
    const l = this.getIndex().lessons.find((x) => x.id === lessonId);
    if (!l) throw new Error(`урок не найден: ${lessonId}`);
    return l;
  }

  private safePath(rel: string): string {
    const abs = resolve(this.dir, rel);
    const root = resolve(this.dir) + sep;
    if (!abs.startsWith(root)) throw new Error(`недопустимый путь: ${rel}`);
    if (!abs.endsWith(".md")) throw new Error(`не markdown: ${rel}`);
    return abs;
  }
}
