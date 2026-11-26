import fs from "node:fs";
import path from "node:path";
import { createRequire as createNativeRequire } from "node:module";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@db/schema";
import * as relations from "@db/relations";
import { dbPath } from "./dbPath";
import { sealPlaintext } from "../projectSecrets";

// better-sqlite3 is a native module — load it at runtime so the esbuild
// bundle keeps it external (bundling its `bindings` loader breaks).
const nativeRequire = createNativeRequire(import.meta.url);
const Database = nativeRequire("better-sqlite3") as typeof import("better-sqlite3");

const fullSchema = { ...schema, ...relations };

// Local-first storage: a single SQLite file next to the project (see dbPath.ts).

let instance: ReturnType<typeof drizzle<typeof fullSchema>>;

export function getDb() {
  if (!instance) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const sqlite = new Database(dbPath);
    sqlite.pragma("busy_timeout = 5000");
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    instance = drizzle(sqlite, { schema: fullSchema });

    // Self-healing schema: apply bundled migrations on first open, so the
    // tool runs with zero database setup (delete data/app.db to reset).
    const migrationsFolder = path.resolve(process.cwd(), "db", "migrations");
    if (fs.existsSync(migrationsFolder)) {
      migrate(instance, { migrationsFolder });
    }

    // A few early local databases recorded the request-body migration without
    // receiving its column. Verify this additive field at startup so those
    // installations upgrade safely instead of failing when a request runs.
    const runResultColumns = sqlite
      .prepare("PRAGMA table_info(`run_results`)")
      .all() as Array<{ name: string }>;
    if (
      runResultColumns.length > 0 &&
      !runResultColumns.some((column) => column.name === "requestBody")
    ) {
      sqlite.exec("ALTER TABLE `run_results` ADD `requestBody` text");
    }
    if (runResultColumns.length > 0 && !runResultColumns.some((column) => column.name === "stageName")) {
      sqlite.exec("ALTER TABLE `run_results` ADD `stageName` text");
    }

    // Local Lightyear hierarchy (api/tree.ts): projects, collections, folders
    // and requests bind to tree nodes. Additive, so applied in place.
    for (const table of ["projects", "collections", "folders", "requests"]) {
      const columns = sqlite.prepare(`PRAGMA table_info(\`${table}\`)`).all() as Array<{ name: string }>;
      if (columns.length > 0 && !columns.some((column) => column.name === "nodeId")) {
        sqlite.exec(`ALTER TABLE \`${table}\` ADD \`nodeId\` text`);
      }
    }

    // Keep existing local databases compatible when their migration journal
    // was recorded before the selection-summary column could be applied.
    const requestInstanceColumns = sqlite
      .prepare("PRAGMA table_info(`request_instances`)")
      .all() as Array<{ name: string }>;
    if (
      requestInstanceColumns.length > 0 &&
      !requestInstanceColumns.some(
        (column) => column.name === "selectionSummary",
      )
    ) {
      sqlite.exec(
        "ALTER TABLE `request_instances` ADD `selectionSummary` text",
      );
    }

    // Secret variables ($$name) saved before encryption existed are encrypted in place.
    const projectColumns = sqlite.prepare("PRAGMA table_info(`projects`)").all() as Array<{ name: string }>;
    if (projectColumns.some((column) => column.name === "environments")) {
      const rows = sqlite.prepare("SELECT id, variables, environments FROM projects").all() as Array<{
        id: number;
        variables: string;
        environments: string;
      }>;
      const update = sqlite.prepare("UPDATE projects SET variables = ?, environments = ? WHERE id = ?");
      for (const row of rows) {
        const sealed = sealPlaintext(row);
        if (sealed) update.run(sealed.variables, sealed.environments, row.id);
      }
    }
  }
  return instance;
}
