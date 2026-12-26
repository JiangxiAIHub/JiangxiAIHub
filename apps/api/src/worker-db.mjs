import { Pool } from "@neondatabase/serverless";
import { postgresAdapter } from "./postgres.mjs";

// The Neon WebSocket transport cannot outlive its Workers request.
export async function openWorkerDatabase(env) {
  const url = new URL(env.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname.endsWith(".neon.tech") ||
      !url.username || !url.password || !url.pathname || url.pathname === "/")
    throw new Error("Approved Neon DATABASE_URL required");
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 3,
    connectionTimeoutMillis: 10000,
  });
  // pg emits idle-client errors; don't log the hostname/connection params.
  pool.on("error", () => {});
  return postgresAdapter(pool);
}
