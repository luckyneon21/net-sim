// packages/app-electron/src/main.ts
// Electron main: окно + orchestrator child-процесс + IPC-мост.
//
// UI: env NETSIM_UI_URL (vite dev server) или собранный client-ui/dist.
// Orchestrator: node-процесс packages/orchestrator/src/index.ts (через tsx).
// Renderer получает window.netsim из preload.cjs.

import { app, BrowserWindow, ipcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { OrchestratorRequest } from "@net-sim/contracts";
import { OrchClient } from "./orchClient";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", ".."); // корень репо net-sim
const ORCH_ENTRY = join(ROOT, "packages", "orchestrator", "src", "index.ts");
const PRELOAD = join(HERE, "preload.cjs");
const UI_DIST = join(ROOT, "packages", "client-ui", "dist", "index.html");
const IPC_PORT = Number(process.env.NETSIM_IPC_PORT ?? 47110);

const orch = new OrchClient(IPC_PORT);
let orchProc: ChildProcess | null = null;
let win: BrowserWindow | null = null;

function spawnOrchestrator(): void {
  // process.execPath в Electron — это бинарник electron; ELECTRON_RUN_AS_NODE=1
  // превращает его в обычный node, --import tsx позволяет грузить .ts вход.
  orchProc = spawn(process.execPath, ["--import", "tsx", ORCH_ENTRY], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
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
