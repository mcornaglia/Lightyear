import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
let buildTemp = null;

if (process.platform === "win32") {
  // esbuild needs to delete its temporary files; the system temp directory
  // can deny that operation on Windows. Keep build scratch files local.
  buildTemp = resolve(root, "tmp", "build");
  await mkdir(buildTemp, { recursive: true });
  env.TEMP = buildTemp;
  env.TMP = buildTemp;
}

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const useCmd = process.platform === "win32";
    const file = useCmd ? process.env.ComSpec ?? "cmd.exe" : command;
    const finalArgs = useCmd ? ["/d", "/s", "/c", command, ...args] : args;
    const child = spawn(file, finalArgs, { cwd: root, env, stdio: "inherit", shell: false });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} exited with code ${code ?? "unknown"}`));
    });
  });
}

try {
  await run("npx", ["vite", "build"]);
  await run("npx", [
    "esbuild",
    "api/boot.ts",
    "--platform=node",
    "--bundle",
    "--format=esm",
    "--outdir=dist",
    "--banner:js=import { createRequire } from 'module';const require = createRequire(import.meta.url);",
  ]);
} finally {
  if (buildTemp) {
    await rm(buildTemp, { recursive: true, force: true }).catch(() => {});
  }
}
