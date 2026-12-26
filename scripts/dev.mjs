import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";
const root = fileURLToPath(new URL("..", import.meta.url)),
  envPath = path.join(root, ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);
const env = {
  ...process.env,
  PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN || "http://127.0.0.1:3000",
  DATABASE_PATH:
    process.env.DATABASE_PATH || path.join(root, ".data/community.sqlite"),
};
const procs = [
  ["start", "@jx/api"],
  ["dev", "@jx/web"],
].map(([script, w]) =>
  spawn(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", script, "--workspace", w],
    { env, cwd: root, stdio: "inherit", detached: process.platform !== "win32" }
  )
);
let ending = false;
function stop(code) {
  if (ending) return;
  ending = true;
  for (const p of procs) {
    try {
      if (process.platform === "win32") p.kill();
      else process.kill(-p.pid, "SIGTERM");
    } catch {}
  }
  process.exitCode = code;
}
procs.forEach((p) => {
  p.on("exit", (code) => stop(code ?? 1));
  p.on("error", () => stop(1));
});
process.once("SIGINT", () => stop(0));
process.once("SIGTERM", () => stop(0));
