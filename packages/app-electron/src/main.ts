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
// Renderer получает window.netsim из preload.cjs.

import { app, BrowserWindow, ipcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { join, resolve } from "node:path";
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

const orch = new OrchClient(IPC_PORT);
let orchProc: ChildProcess | null = null;
let win: BrowserWindow | null = null;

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
  orchProc = spawn(process.execPath, args, {
    cwd: PACKAGED ? app.getPath("userData") : ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    env: orchestratorEnv(),
  });
  orchProc.on("exit", (code) => {
    console.log(`[app] orchestrator exited: ${code}`);
    orchProc = null;
  });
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
  // Если orchestrator уже запущен вручную (npm run start -w orchestrator) —
  // не дублируем процесс, просто подключаемся.
  try {
    await orch.ready(1500);
    console.log("[app] orchestrator уже запущен, подключился");
  } catch {
    console.log("[app] запускаю orchestrator...");
    spawnOrchestrator();
    await orch.ready(20000);
    console.log("[app] orchestrator IPC подключён");
  }

  await app.whenReady();
  await createWindow();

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
  console.error("[app] fatal:", e);
  app.quit();
});
