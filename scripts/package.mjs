// scripts/package.mjs
// Сборка portable-пакета net-sim (по умолчанию Windows x64) БЕЗ electron-builder:
//
//   node scripts/package.mjs [--target win32|linux] [--arch x64] [--skip-download]
//
// Что делает:
//   1. vite build client-ui            -> resources/app/ui
//   2. esbuild app-electron main.ts    -> resources/app/dist/main.cjs (CJS)
//      esbuild orchestrator index.ts   -> resources/app/orchestrator/orchestrator.mjs (ESM)
//   3. копирует контент (curriculum/ templates/ scenarios/) в resources/app
//   4. скачивает официальный Electron dist zip целевой ОС (кеш ~/.cache/net-sim)
//   5. раскладывает, переименовывает бинарник в net-sim(.exe), пакует zip
//
// Образы VM (images/) в пакет НЕ входят: их собирает scripts/build-images.sh,
// при запуске orchestrator ищет их в userData/images (см. README).

import { spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { get } from "node:https";
import { arch as osArch, homedir, platform as osPlatform, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const TARGET = opt("target", "win32"); // ОС назначения (где будет запускаться exe)
const ARCH = opt("arch", "x64");
const SKIP_DOWNLOAD = args.includes("--skip-download");

// Каталог сборки можно переопределить (NETSIM_REL_DIR), если release/ занят
// другим процессом (индексатор/AV держит файлы спроецированными в память).
const REL_DIR = process.env.NETSIM_REL_DIR ?? join(REPO, "release", `net-sim-${TARGET}-${ARCH}`);
const APP_DIR = TARGET === "darwin"
  ? join(REL_DIR, "net-sim.app", "Contents", "Resources", "app")
  : join(REL_DIR, "resources", "app");
const ELECTRON_FALLBACK_VERSION = "33.4.11";

const run = (cmd, cmdArgs, opts = {}) => {
  // Node ≥20.12 запрещает spawn .cmd/.bat без shell (CVE-2024-27980) —
  // на Windows включаем shell и экранируем аргументы с пробелами.
  const useShell = osPlatform() === "win32";
  const args = useShell ? cmdArgs.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : cmdArgs;
  console.log(`+ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: useShell, ...opts });
  if (r.error) throw new Error(`не удалось запустить ${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`команда завершилась с кодом ${r.status}: ${cmd}`);
};

function electronVersion() {
  try {
    const p = join(REPO, "node_modules", "electron", "package.json");
    return JSON.parse(readFileSync(p, "utf8")).version;
  } catch {
    console.warn(`! electron не установлен локально, беру версию ${ELECTRON_FALLBACK_VERSION}`);
    return ELECTRON_FALLBACK_VERSION;
  }
}

async function download(url, dest, redirects = 5) {
  await new Promise((resolveP, rejectP) => {
    get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        download(res.headers.location, dest, redirects - 1).then(resolveP, rejectP);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        rejectP(new Error(`HTTP ${res.statusCode}: ${url}`));
        return;
      }
      import("node:fs").then(({ createWriteStream }) => {
        const out = createWriteStream(dest);
        res.pipe(out);
        out.on("finish", () => out.close(resolveP));
        out.on("error", rejectP);
      });
    }).on("error", rejectP);
  });
}

async function fetchElectronZip(version) {
  const cacheDir = join(homedir(), ".cache", "net-sim");
  mkdirSync(cacheDir, { recursive: true });
  const zipPath = join(cacheDir, `electron-v${version}-${TARGET}-${ARCH}.zip`);
  if (existsSync(zipPath)) {
    console.log(`= electron dist из кеша: ${zipPath}`);
    return zipPath;
  }
  const url = `https://github.com/electron/electron/releases/download/v${version}/electron-v${version}-${TARGET}-${ARCH}.zip`;
  const tmp = join(tmpdir(), `electron-${Date.now()}.zip`);
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      console.log(`+ скачиваю ${url} (попытка ${attempt})`);
      await download(url, tmp);
      cpSync(tmp, zipPath);
      rmSync(tmp, { force: true });
      return zipPath;
    } catch (e) {
      console.warn(`! попытка ${attempt} не удалась: ${e.message}`);
    }
  }
  throw new Error("не удалось скачать Electron dist — проверь сеть и повтори");
}

function extractZip(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true });
  if (osPlatform() === "win32") {
    run("powershell", ["-NoProfile", "-Command",
      `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${destDir}' -Force`]);
  } else {
    run("unzip", ["-o", "-q", zipPath, "-d", destDir]);
  }
}

function makeZip(srcDir, zipOut) {
  if (osPlatform() === "win32") {
    // Собственный скрипт: Compress-Archive падает, если файл кем-то
    // спроецирован в память (индексаторы, AV) — читаем с FileShare.ReadWrite.
    run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
      join(REPO, "scripts", "make-zip.ps1"), "-SrcDir", srcDir, "-ZipOut", zipOut]);
  } else {
    run("zip", ["-q", "-r", zipOut, "."], { cwd: srcDir });
  }
}

async function main() {
  console.log(`net-sim package: target=${TARGET} arch=${ARCH}`);
  rmSync(REL_DIR, { recursive: true, force: true });
  mkdirSync(APP_DIR, { recursive: true });

  // 1) UI
  const npm = osPlatform() === "win32" ? "npm.cmd" : "npm";
  run(npm, ["run", "build", "--workspace", "@net-sim/client-ui"], { cwd: REPO });
  cpSync(join(REPO, "packages", "client-ui", "dist"), join(APP_DIR, "ui"), { recursive: true });

  // 2) бандлы main + orchestrator
  mkdirSync(join(APP_DIR, "dist"), { recursive: true });
  const esbuild = join(REPO, "node_modules", ".bin", osPlatform() === "win32" ? "esbuild.cmd" : "esbuild");
  run(esbuild, [
    join(REPO, "packages", "app-electron", "src", "main.ts"),
    "--bundle", "--platform=node", "--format=cjs", "--external:electron",
    `--outfile=${join(APP_DIR, "dist", "main.cjs")}`,
  ]);
  run(esbuild, [
    join(REPO, "packages", "orchestrator", "src", "index.ts"),
    "--bundle", "--platform=node", "--format=esm",
    `--outfile=${join(APP_DIR, "orchestrator", "orchestrator.mjs")}`,
  ]);
  cpSync(join(REPO, "packages", "app-electron", "src", "preload.cjs"),
    join(APP_DIR, "dist", "preload.cjs"));

  // 3) package.json приложения + контент
  const rootPkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  writeFileSync(join(APP_DIR, "package.json"), JSON.stringify({
    name: "net-sim",
    productName: "net-sim",
    version: rootPkg.version,
    private: true,
    main: "dist/main.cjs",
  }, null, 2));
  for (const dir of ["curriculum", "templates", "scenarios"]) {
    cpSync(join(REPO, dir), join(APP_DIR, dir), { recursive: true });
  }
  writeFileSync(join(APP_DIR, "README.txt"), [
    "net-sim — offline network emulator + cyber-range",
    "",
    "ЗАПУСК: net-sim.exe (Windows) / ./net-sim (Linux). Интернет не нужен.",
    "",
    "ЧТО НУЖНО ДОУСТАНОВИТЬ ДЛЯ РАБОТЫ ВИРТУАЛЬНЫХ МАШИН:",
    "1. QEMU (Windows: qemu-system-x86_64.exe в PATH, ускорение WHPX;",
    "   Linux: qemu-system-x86_64 + KVM). Без QEMU откроется редактор",
    "   топологий и учебный трек, но VM не стартуют.",
    "2. Образы VM: собери scripts/build-images.sh из репозитория и положи",
    "   *.qcow2 в каталог images рядом с данными приложения",
    `   (Windows: %APPDATA%/net-sim/images, Linux: ~/.config/net-sim/images).`,
    "",
  ].join("\r\n"));

  // 4) Electron dist
  if (!SKIP_DOWNLOAD) {
    const zipPath = await fetchElectronZip(electronVersion());
    extractZip(zipPath, REL_DIR);
    const bin = TARGET === "win32" ? "electron.exe" : "electron";
    const renamed = TARGET === "win32" ? "net-sim.exe" : "net-sim";
    cpSync(join(REL_DIR, bin), join(REL_DIR, renamed));
    rmSync(join(REL_DIR, bin));
    if (TARGET === "linux") run("chmod", ["+x", join(REL_DIR, renamed)]);
  } else {
    console.warn("! --skip-download: каталог собран без бинарника Electron");
  }

  // 5) zip
  const zipOut = join(REPO, "release", `net-sim-${TARGET}-${ARCH}-portable.zip`);
  rmSync(zipOut, { force: true });
  makeZip(REL_DIR, zipOut);

  console.log(`\nГотово:\n  каталог: ${REL_DIR}\n  архив:   ${zipOut}`);
  if (TARGET === "win32" && osArch() === ARCH && osPlatform() !== "win32") {
    console.log("Собрано на Linux: запуск exe проверяй на Windows-машине.");
  }
}

main().catch((e) => {
  console.error(`package failed: ${e.message}`);
  process.exit(1);
});
