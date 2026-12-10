// packages/app-electron/scripts/dev.mjs
// Кроссплатформенный запуск Electron с tsx-загрузчиком для main.ts.
// NODE_OPTIONS=--import tsx позволяет Electron main-процессу грузить TS.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(HERE, "..");
const require = createRequire(import.meta.url);
const electronPath = require("electron"); // путь к бинарнику electron

const child = spawn(electronPath, ["."], {
  cwd: PKG,
  stdio: "inherit",
  env: { ...process.env, NODE_OPTIONS: "--import tsx" },
});
child.on("exit", (code) => process.exit(code ?? 0));
