// scripts/smoke-orchestrator.mjs
// Smoke-тест orchestrator без QEMU: поднимает процесс, прогоняет IPC-запросы
// (template.list / curriculum.* / topology.load-save-get) и проверяет ответы.
//
//   node scripts/smoke-orchestrator.mjs [путь-к-входу-orchestrator]
//   # по умолчанию: собранный бандл release/.../orchestrator.mjs, иначе src через tsx

import { spawn } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Socket } from "node:net";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLED = join(REPO, "release", "net-sim-win32-x64", "resources", "app", "orchestrator", "orchestrator.mjs");
const ENTRY = process.argv[2]
  ?? (existsSync(BUNDLED) ? BUNDLED : join(REPO, "packages", "orchestrator", "src", "index.ts"));
const IS_TS = ENTRY.endsWith(".ts");
const PORT = 47225;

const dataDir = mkdtempSync(join(tmpdir(), "netsim-smoke-"));
const env = {
  ...process.env,
  NETSIM_IPC_PORT: String(PORT),
  NETSIM_DATA_DIR: dataDir,
  NETSIM_TEMPLATES_DIR: join(REPO, "templates"),
  NETSIM_SCENARIOS_DIR: join(REPO, "scenarios"),
  NETSIM_CURRICULUM_DIR: join(REPO, "curriculum"),
  NETSIM_IMAGES_DIR: join(dataDir, "images"),
};

const child = spawn(process.execPath, IS_TS ? ["--import", "tsx", ENTRY] : [ENTRY], {
  env,
  stdio: ["ignore", "pipe", "pipe"],
});
child.stderr.on("data", (d) => process.stderr.write(d));
const fail = (msg) => {
  console.error(`SMOKE FAIL: ${msg}`);
  child.kill("SIGINT");
  process.exit(1);
};
child.on("exit", (code) => code !== 0 && code !== null && fail(`orchestrator exited: ${code}`));

// --- минимальный NDJSON-клиент ---
const sock = new Socket();
let buf = "";
const pending = new Map();
let seq = 1;
sock.on("data", (d) => {
  buf += d.toString("utf8");
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});
const req = (payload) => new Promise((res, rej) => {
  const id = seq++;
  pending.set(id, res);
  const t = setTimeout(() => rej(new Error(`timeout: ${payload.type}`)), 10000);
  t.unref();
  sock.write(JSON.stringify({ id, ...payload }) + "\n");
});

await new Promise((res, rej) => {
  const deadline = Date.now() + 15000;
  const tryC = () => sock.once("error", () => {
    if (Date.now() > deadline) rej(new Error("IPC не поднялся за 15с"));
    else setTimeout(tryC, 250);
  }).connect(PORT, "127.0.0.1");
  sock.once("connect", res);
  tryC();
}).catch((e) => fail(e.message));

const checks = [];
const check = (name, cond, extra = "") => {
  checks.push([name, !!cond]);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!cond) fail(name);
};

const templates = await req({ type: "template.list" });
check("template.list", templates.ok && templates.data.length === 9, `${templates.data?.length} шаблонов`);
const swTpl = templates.data.find((t) => t.id === "builtin-switch");
check("template.list: есть builtin-switch", swTpl && swTpl.builtin === "l2-switch");

const idx = await req({ type: "curriculum.index" });
check("curriculum.index", idx.ok && idx.data.lessons.length >= 10 && idx.data.levels.length === 5,
  `${idx.data?.lessons?.length} уроков, ${idx.data?.levels?.length} уровней`);

const lesson = idx.data.lessons[0];
const theory = await req({ type: "curriculum.theory", lessonId: lesson.id });
check("curriculum.theory", theory.ok && typeof theory.data === "string" && theory.data.length > 100,
  `${lesson.id}, ${theory.data?.length} символов`);

const traversal = await req({ type: "curriculum.theory", lessonId: "../../etc/passwd" });
check("curriculum.theory anti-traversal", !traversal.ok);

const load = await req({ type: "topology.load", name: "basic-lan" });
check("topology.load basic-lan (из scenarios/)", load.ok && load.data.nodes.length === 3,
  `${load.data?.nodes?.length} узла, ${load.data?.links?.length} линка`);

const badName = await req({ type: "topology.load", name: "../x" });
check("topology.load anti-traversal", !badName.ok);

const save = await req({ type: "topology.save", name: "smoke-test" });
check("topology.save", save.ok && save.data.path.endsWith("smoke-test.json"));

const reload = await req({ type: "topology.load", name: "smoke-test" });
check("topology.load из data/topologies", reload.ok && reload.data.nodes.length === 3);

const get = await req({ type: "topology.get" });
// name берётся из содержимого файла (там "basic-lan"), не из имени файла
check("topology.get", get.ok && get.data.nodes.length === 3 && typeof get.data.name === "string",
  `name="${get.data?.name}"`);

const missing = await req({ type: "topology.load", name: "no-such-topology" });
check("topology.load несуществующей", !missing.ok && /не найдена/.test(missing.error));

// --- builtin-switch: создание, линки, save/load (restore привязывает планы) ---
const mk = await req({ type: "vm.create", templateId: "builtin-switch", label: "SW", x: 100, y: 100 });
check("vm.create builtin-switch", mk.ok, mk.ok ? mk.data.nodeId : mk.error);
const swId = mk.data?.nodeId;
const afterCreate = await req({ type: "topology.get" });
const swNode = afterCreate.data?.nodes?.find((n) => n.id === swId);
check("builtin-switch сразу running", swNode?.state === "running", `state=${swNode?.state}`);

const mk2 = await req({ type: "vm.create", templateId: "linux-host", label: "H", x: 300, y: 100 });
const lk = await req({ type: "link.add", a: { nodeId: mk2.data.nodeId, iface: 0 }, b: { nodeId: swId, iface: 0 } });
check("link.add host<->builtin-switch", lk.ok, lk.ok ? lk.data.linkId : lk.error);

const st = await req({ type: "vm.start", nodeId: swId });
check("vm.start builtin-switch — no-op ok", st.ok);
const si = await req({ type: "console.input", nodeId: swId, data: "x\n" });
check("console.input builtin-switch — понятная ошибка", !si.ok && /нет консоли/.test(si.error ?? ""), si.error);

const save2 = await req({ type: "topology.save", name: "smoke-builtin" });
const reload2 = await req({ type: "topology.load", name: "smoke-builtin" });
// топология = basic-lan (3 узла, 2 линка) + builtin-switch + host + 1 линк
check("topology.load с builtin-switch (restore)", reload2.ok &&
  reload2.data.nodes.some((n) => n.templateId === "builtin-switch" && n.state === "running") &&
  reload2.data.links.length === 3,
  `${reload2.data?.nodes?.length} узла, ${reload2.data?.links?.length} линка`);

console.log(`\nSMOKE OK: ${checks.length}/${checks.length} проверок (${ENTRY})`);
sock.destroy();
child.kill("SIGINT");
process.exit(0);
