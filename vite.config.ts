import devServer from "@hono/vite-dev-server";
import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = import.meta.dirname;

function normalizeBase(raw?: string): string {
  const value = (raw || "/").trim();
  if (!value || value === "/") return "/";
  const withLead = value.startsWith("/") ? value : `/${value}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

const base = normalizeBase(process.env.LIGHTYEAR_BASE_PATH);
const outSubdir = base === "/" ? "" : base.replace(/^\/|\/$/g, "");

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
    react(),
  ],
  server: {
    port: Number(process.env.PORT) || (process.env.PROJECT_Z_URL ? 3001 : 3000),
    watch: {
      // The local SQLite database and tree.json live in ./data — writes during
      // a run must not trigger a full-page reload.
      ignored: ["**/data/**", "**/dist/**"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@db": path.resolve(__dirname, "./db"),
      db: path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: outSubdir
      ? path.resolve(__dirname, "dist/public", outSubdir)
      : path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});
