import { openDatabase } from "./db.mjs";
import { createApp } from "./app.mjs";
import { serve } from "./http.mjs";
const env = { ...process.env };
if (env.NODE_ENV === "production" && !env.PUBLIC_ORIGIN)
  throw new Error("PUBLIC_ORIGIN is required in production");
env.PUBLIC_ORIGIN ||= "http://127.0.0.1:3000";
const url = new URL(env.PUBLIC_ORIGIN);
if (
  env.PUBLIC_ORIGIN !== url.origin ||
  !/^https?:$/.test(url.protocol) ||
  (env.NODE_ENV === "production" && url.protocol !== "https:")
)
  throw new Error(
    "PUBLIC_ORIGIN must be a canonical origin; use HTTPS in production"
  );
const db = await openDatabase(env);
const server = serve({ handle: await createApp({ db, env }), env });
server.listen(Number(env.API_PORT || 4001), env.API_HOST || "127.0.0.1", () =>
  console.log("Community API ready")
);
for (const sig of ["SIGTERM", "SIGINT"])
  process.once(sig, () =>
    server.close(() => {
      void db.close();
    })
  );
