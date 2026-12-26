// Shared transaction adapter for Node and per-request edge PostgreSQL clients.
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
