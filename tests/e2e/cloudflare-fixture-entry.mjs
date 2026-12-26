// Local-only workerd entry; not referenced by cloudflare.config.ts or deployed.
import { createWorkerFetch } from "../../cloudflare/handler.mjs";
async function openDatabase(_env, bindings) {
  const rpc = async (input) => {
    const response = await bindings.FIXTURE_DB.fetch("https://fixture.invalid/db", {
      method: "POST", body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) throw Error("Fixture DB operation failed");
    return result.value;
  };
  const session = await rpc({ op: "open" });
  const make = (tx) => ({
    exec: (sql) => rpc({ op: "exec", sql, session, tx }),
    prepare: (sql) => Object.fromEntries(["get","all","run"].map(op => [
      op, (...args) => rpc({ op, sql, args, session, tx }),
    ])),
    lock: () => Promise.resolve(),
  });
  return {
    ...make(null),
    dialect: "sqlite",
    async transaction(fn) {
      const tx = await rpc({ op: "begin", session });
      try {
        const result = await fn(make(tx));
        await rpc({ op: "commit", session, tx });
        return result;
      } catch (error) {
        await rpc({ op: "rollback", session, tx });
        throw error;
      }
    },
    close: () => rpc({ op: "close", session }),
  };
}
const mockFetch = bindings => (input, init) =>
  bindings.FIXTURE_PROVIDER.fetch(new Request(input, init));
export default { fetch: createWorkerFetch({ openDatabase, fetchUpstream: mockFetch }) };
