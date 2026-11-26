import path from "node:path";

// Local-first storage: a single SQLite file next to the project; override with SQLITE_PATH.
export const dbPath = process.env.SQLITE_PATH ?? path.resolve(process.cwd(), "data", "app.db");
