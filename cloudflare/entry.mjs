import { createWorkerFetch } from "./handler.mjs";
import { openWorkerDatabase } from "../apps/api/src/worker-db.mjs";
import { operatorRoute, PATH } from "./member-schema/guard.mjs";
import submissions from "./member-schema/submissions.sql?raw";
import preferences from "./member-schema/preferences.sql?raw";
const existing = createWorkerFetch({ openDatabase: openWorkerDatabase });
const provision = operatorRoute({openDatabase:openWorkerDatabase,sql:submissions+preferences});
export default {
  fetch(request,env,ctx) {
    return new URL(request.url).pathname===PATH ? provision(request,env) : existing(request,env,ctx);
  }
};
