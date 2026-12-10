// packages/orchestrator/src/templates.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NodeTemplate } from "@net-sim/contracts";

// Реестр шаблонов узлов: читает templates/*.json из корня репо.
// Формат файла — NodeTemplate из contracts (поле build/sums игнорируются).
export class TemplateRegistry {
  private templates = new Map<string, NodeTemplate>();

  constructor(private dir: string) {}

  load(): number {
    this.templates.clear();
    let n = 0;
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith(".json") || f.startsWith("IMPORT")) continue;
      const raw = JSON.parse(readFileSync(join(this.dir, f), "utf8")) as Record<string, unknown>;
      const t = this.validate(raw, f);
      this.templates.set(t.id, t);
      n++;
    }
    return n;
  }

  private validate(raw: Record<string, unknown>, file: string): NodeTemplate {
    const req = ["id", "name", "type", "image", "ramMb", "cpus", "maxInterfaces"] as const;
    for (const k of req) {
      if (!(k in raw)) throw new Error(`template ${file}: нет обязательного поля "${k}"`);
    }
    return raw as unknown as NodeTemplate;
  }

  get(id: string): NodeTemplate {
    const t = this.templates.get(id);
    if (!t) {
      const known = [...this.templates.keys()].join(", ");
      throw new Error(`шаблон не найден: "${id}" (доступны: ${known})`);
    }
    return t;
  }

  list(): NodeTemplate[] {
    return [...this.templates.values()];
  }
}
