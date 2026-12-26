import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../apps/api/src/db.mjs";
import {
  collectAssets,
  importContent,
} from "../apps/api/src/content/index.mjs";
const rootDir = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
let replace = false,
  allowRemote = false,
  mapFile;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--replace" && !replace) replace = true;
  else if (args[i] === "--allow-remote-db" && !allowRemote) allowRemote = true;
  else if (
    args[i] === "--media-map" &&
    !mapFile &&
    args[i + 1] &&
    !args[i + 1].startsWith("--")
  )
    mapFile = args[++i];
  else {
    console.error(
      "Usage: node scripts/seed-content.mjs [--media-map path.json] [--replace] [--allow-remote-db]"
    );
    process.exit(2);
  }
}
let db;
try {
  const envPath = join(rootDir, ".env");
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  if (process.env.DATABASE_URL && !allowRemote)
    throw new Error("Explicit remote DB approval flag required");
  if (process.env.REQUIRE_D1V_STORAGE === "1" && !mapFile)
    throw new Error("An approved verified D1V media map is required");
  const manifest = JSON.parse(
    await readFile(
      new URL("../apps/api/content/public-pages.json", import.meta.url),
      "utf8"
    )
  );
  const assets = await collectAssets({ rootDir });
  const mediaMap = mapFile
    ? JSON.parse(await readFile(mapFile, "utf8"))
    : undefined;
  db = await openDatabase({
    ...process.env,
    DATABASE_PATH:
      process.env.DATABASE_PATH || join(rootDir, ".data/community.sqlite"),
  });
  console.log(
    JSON.stringify(
      await importContent({ db, manifest, assets, mediaMap, replace }),
      null,
      2
    )
  );
} catch {
  // Avoid logging database URLs, media map contents or content/driver error values.
  console.error(
    "Editorial seed failed. Check input inventory, database configuration, and explicit --replace policy. No partial import was published."
  );
  process.exitCode = 1;
} finally {
  if (db) await db.close();
}
