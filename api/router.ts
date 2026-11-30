import { createRouter, publicQuery } from "./middleware";
import {
  collectionsRouter,
  foldersRouter,
  requestInstancesRouter,
  requestsRouter,
} from "./collectionRouters";
import { browserAuthRouter } from "./browserAuthRouter";
import { projectsRouter } from "./projectsRouter";
import { runsRouter } from "./runRouter";
import { schedulesRouter } from "./scheduleRouter";
import { settingsRouter } from "./settingsRouter";
import { metricsRouter } from "./metricsRouter";
import { listsRouter } from "./listsRouter";
import { virtualUsersRouter } from "./virtualUsersRouter";
import { integrationsRouter, issuesRouter } from "./issuesRouter";
import { isProjectZHosted, syncTree } from "./tree";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  runtime: publicQuery.query(() => ({
    hostMode: isProjectZHosted() ? ("project-z" as const) : ("standalone" as const),
    basePath: (process.env.LIGHTYEAR_BASE_PATH || "/").replace(/\/+$/, "") || "/",
  })),
  projects: projectsRouter,
  browserAuth: browserAuthRouter,
  collections: collectionsRouter,
  folders: foldersRouter,
  requests: requestsRouter,
  requestInstances: requestInstancesRouter,
  runs: runsRouter,
  schedules: schedulesRouter,
  settings: settingsRouter,
  metrics: metricsRouter,
  lists: listsRouter,
  virtualUsers: virtualUsersRouter,
  issues: issuesRouter,
  integrations: integrationsRouter,
  // Dual-mode hierarchy (local tree.json standalone, or Project Z gateway when PROJECT_Z_URL is set).
  tree: createRouter({ sync: publicQuery.query(async () => ({ nodes: await syncTree() })) }),
});

export type AppRouter = typeof appRouter;
