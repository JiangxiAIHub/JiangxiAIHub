import { createWorkerFetch } from "./handler.mjs";
import { openWorkerDatabase } from "../apps/api/src/worker-db.mjs";

export default {
  fetch: createWorkerFetch({ openDatabase: openWorkerDatabase }),
};
