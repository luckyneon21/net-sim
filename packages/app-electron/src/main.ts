// packages/app-electron/src/main.ts
// Electron main: окно + orchestrator child-процесс + IPC-мост.
//
// Два режима:
//  - dev (electron . в packages/app-electron): UI — vite dev server (NETSIM_UI_URL)
//    или packages/client-ui/dist; orchestrator — TS-исходники через tsx.
//  - packaged (net-sim.exe): UI — resources/app/ui, orchestrator —
//    resources/app/orchestrator/orchestrator.mjs (бандл esbuild), контент
//    (curriculum/templates/scenarios) — в resources/app, данные — в userData.
//
// Ключевое правило запуска: ОКНО ОТКРЫВАЕТСЯ ВСЕГДА. Orchestrator подключается
// в фоне; его отказ не должен оставлять пользователя без интерфейса и без
// диагностики — все ошибки пишутся в userData/net-sim.log и (для фатальных)
// показываются системным окном.
//
// Renderer получает window.netsim из preload.cjs.

import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { OrchestratorRequest } from "@net-sim/contracts";
import { OrchClient } from "./orchClient";

const APP_PATH = app.getAppPath();
const PACKAGED = app.isPackaged;
// dev: packages/app-electron -> корень репо; packaged: пути внутри resources/app
const ROOT = resolve(APP_PATH, "..", "..");

const ORCH_ENTRY = PACKAGED
  ? join(APP_PATH, "orchestrator", "orchestrator.mjs")
  : join(ROOT, "packages", "orchestrator", "src", "index.ts");
const PRELOAD = join(APP_PATH, PACKAGED ? "dist" : "src", "preload.cjs");
const UI_DIST = PACKAGED
  ? join(APP_PATH, "ui", "index.html")
  : join(ROOT, "packages", "client-ui", "dist", "index.html");
const IPC_PORT = Number(process.env.NETSIM_IPC_PORT ?? 47110);

const LOG_FILE = join(app.getPath("userData"), "net-sim.log");

const orch = new OrchClient(IPC_PORT);
let orchProc: ChildProcess | null = null;
let win: BrowserWindow | null = null;

function logLine(msg: string): void {
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${msg}\n`);
  } catch {
    // лог не пишется — не падаем из-за этого
  }
  console.log(msg);
}

function errText(e: unknown): string {
  return e instanceof Error ? (e.stack ?? e.message) : String(e);
}

function orchestratorEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  if (PACKAGED) {
    // Контент — из resources/app (только чтение), данные — в userData (запись).
    const userData = app.getPath("userData");
    env.NETSIM_TEMPLATES_DIR = join(APP_PATH, "templates");
    env.NETSIM_CURRICULUM_DIR = join(APP_PATH, "curriculum");
    env.NETSIM_SCENARIOS_DIR = join(APP_PATH, "scenarios");
    env.NETSIM_IMAGES_DIR = join(userData, "images");
    env.NETSIM_DATA_DIR = join(userData, "data");
  }
  return env;
}

function spawnOrchestrator(): void {
  // process.execPath в Electron — это бинарник electron; ELECTRON_RUN_AS_NODE=1
  // превращает его в обычный node. В dev добавляем --import tsx для TS-входа,
  // в packaged orchestrator уже собран в .mjs бандл.
  const args = PACKAGED ? [ORCH_ENTRY] : ["--import", "tsx", ORCH_ENTRY];
  logLine(`[app] spawn orchestrator: ${args.join(" ")}`);
  // В packaged вывод orchestrator пишем в лог-файл — у exe под Windows
  // нет консоли, иначе диагностика теряется.
  const orchLog = PACKAGED ? createWriteStream(LOG_FILE, { flags: "a" }) : null;
  orchProc = spawn(process.execPath, args, {
    cwd: PACKAGED ? app.getPath("userData") : ROOT,
    stdio: PACKAGED ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"],
    env: orchestratorEnv(),
  });
  orchProc.stdout?.on("data", (d: Buffer) => orchLog?.write(d));
  orchProc.stderr?.on("data", (d: Buffer) => orchLog?.write(d));
  // Без обработчика "error" отказ spawn (ENOENT и т.п.) стал бы
  // uncaughtException и молча уронил бы весь процесс.
  orchProc.on("error", (e) => logLine(`[app] ОШИБКА spawn orchestrator: ${errText(e)}`));
  orchProc.on("exit", (code) => {
    logLine(`[app] orchestrator exited: ${code}`);
    orchLog?.end();
    orchProc = null;
  });
}

async function connectOrchestrator(): Promise<void> {
  // Если orchestrator уже запущен вручную (npm run start -w orchestrator) —
  // не дублируем процесс, просто подключаемся.
  try {
    await orch.ready(1500);
    logLine("[app] orchestrator уже запущен, подключился");
    return;
  } catch {
    // не запущен — поднимаем свой
  }
  spawnOrchestrator();
  try {
    // 60с: первый запуск под Windows может быть медленным (проверка Defender)
    await orch.ready(60000);
    logLine("[app] orchestrator IPC подключён");
  } catch (e) {
    logLine(`[app] ОШИБКА: orchestrator не поднялся за 60с: ${errText(e)}`);
    // Не падаем: окно уже открыто, UI показывает состояние "не подключён",
    // диагностика — в net-sim.log.
  }
}

async function createWindow(): Promise<void> {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#14161c",
    title: "net-sim",
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Мост: renderer invoke -> OrchClient.request; события -> webContents.send
  ipcMain.handle("netsim:req", (_e, req: OrchestratorRequest) => orch.request(req));
  orch.onEvent((ev) => {
    win?.webContents.send("netsim:event", ev);
  });

  const uiUrl = process.env.NETSIM_UI_URL;
  if (uiUrl) {
    await win.loadURL(uiUrl);
  } else {
    await win.loadFile(UI_DIST);
  }
}

async function main(): Promise<void> {
  process.on("uncaughtException", (e) => {
    logLine(`[app] uncaughtException: ${errText(e)}`);
    dialog.showErrorBox(
      "net-sim — внутренняя ошибка",
      `${e instanceof Error ? e.message : String(e)}\n\nЛог: ${LOG_FILE}`,
    );
  });

  logLine(`[app] start: packaged=${PACKAGED} appPath=${APP_PATH} userData=${app.getPath("userData")}`);
  await app.whenReady();
  await createWindow(); // окно — первым делом, всегда
  void connectOrchestrator(); // orchestrator — в фоне, его отказ не закрывает окно

  app.on("window-all-closed", () => {
    app.quit();
  });
}

app.on("will-quit", () => {
  orch.close();
  if (orchProc) {
    orchProc.kill("SIGINT"); // orchestrator сам остановит VM (graceful shutdown)
    orchProc = null;
  }
});

main().catch((e) => {
  logLine(`[app] fatal: ${errText(e)}`);
  dialog.showErrorBox(
    "net-sim — ошибка запуска",
    `${e instanceof Error ? e.message : String(e)}\n\nЛог: ${LOG_FILE}`,
  );
  app.quit();
});
