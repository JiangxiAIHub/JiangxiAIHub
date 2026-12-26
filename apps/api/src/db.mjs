// Deliberately tiny SQL boundary: the application owns fixed SQL strings and parameterizes all input.
import { mkdir, chmod } from "node:fs/promises";
import path from "node:path";
function postgresSQL(sql) {
  let index = 0;
  return sql.replace(/'(?:[^']|'')*'|\?/g, (match) =>
    match === "?" ? "$" + ++index : match
  );
}
export function postgresAdapter(pool) {
  const handle = (client) => ({
    exec: async (sql) => {
      await client.query(sql);
    },
    prepare: (sql) => {
      const query = (args) => client.query(postgresSQL(sql), args);
      return {
        get: async (...args) => (await query(args)).rows[0],
        all: async (...args) => (await query(args)).rows,
        run: async (...args) => ({ changes: (await query(args)).rowCount }),
      };
    },
  });
  return {
    ...handle(pool),
    dialect: "postgres",
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({
          ...handle(client),
          lock: async (key) => {
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
              [String(key)]
            );
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (e) {
        try {
          await client.query("ROLLBACK");
        } catch {}
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
export async function openDatabase(env = process.env) {
  if (env.DATABASE_URL) {
    const { Pool } = await import("@neondatabase/serverless");
    return postgresAdapter(
      new Pool({
        connectionString: env.DATABASE_URL,
        max: 5,
        connectionTimeoutMillis: 10000,
      })
    );
  }
  const file = env.DATABASE_PATH;
  if (!file && env.NODE_ENV === "production")
    throw new Error(
      "A managed DATABASE_URL or explicit persistent DATABASE_PATH is required"
    );
  const filename = file || path.resolve(".data/community.sqlite");
  if (filename !== ":memory:")
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  if (filename !== ":memory:") await chmod(filename, 0o600);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;"
  );
  // DatabaseSync's connection is shared; even single statements must wait while an async
  // transaction is in flight so another request cannot see / change its uncommitted state.
  let tail = Promise.resolve();
  const enqueue = (fn) => {
    const task = tail.then(fn);
    tail = task.catch(() => {});
    return task;
  };
  const make = (schedule) => ({
    exec: (sql) => schedule(() => db.exec(sql)),
    prepare: (sql) =>
      Object.fromEntries(
        ["get", "all", "run"].map((method) => [
          method,
          (...args) => schedule(() => db.prepare(sql)[method](...args)),
        ])
      ),
  });
  return {
    ...make(enqueue),
    dialect: "sqlite",
    transaction: (fn) =>
      enqueue(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const value = await fn({
            ...make(async (fn) => fn()),
            lock: async () => {},
          });
          db.exec("COMMIT");
          return value;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      }),
    close: () => enqueue(() => db.close()),
  };
}
