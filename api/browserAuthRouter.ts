import { z } from "zod";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { collections, folders, projects } from "@db/schema";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { openSecrets } from "./projectSecrets";
import { effectiveProjectVariables, projectAuthOf } from "../src/lib/projectVariables";
import { parseBrowserAuth } from "../src/lib/browserAuth";
import {
  browserSessionStatus,
  browserSiteUrl,
  finishBrowserSignIn,
  forgetBrowserSession,
  startBrowserSignIn,
} from "./browserSession";

// The level whose auth it is, and its sign-in URL (filled with the project's active environment).
const siteInput = z.object({
  kind: z.enum(["project", "collection", "folder"]),
  id: z.number(),
  url: z.string(),
  checkUrl: z.string().optional(),
  checkEveryMin: z.number().positive().optional(),
  // The environment whose variables fill the URLs (null: none); omitted: the project's active one.
  environment: z.string().nullable().optional(),
});

async function siteOf({ kind, id, url, checkUrl, checkEveryMin, environment }: z.infer<typeof siteInput>) {
  const db = getDb();
  let projectId: number | null | undefined = kind === "project" ? id : undefined;
  let collectionId = kind === "collection" ? id : undefined;
  if (kind === "folder") {
    const folder = await db.query.folders.findFirst({ where: eq(folders.id, id) });
    if (!folder) throw new TRPCError({ code: "NOT_FOUND", message: "Folder not found." });
    collectionId = folder.collectionId;
  }
  if (collectionId != null) {
    const collection = await db.query.collections.findFirst({ where: eq(collections.id, collectionId) });
    if (!collection) throw new TRPCError({ code: "NOT_FOUND", message: "Collection not found." });
    projectId = collection.projectId;
  }
  const project = projectId == null ? undefined : await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  const variables = effectiveProjectVariables(project && openSecrets(project), environment);
  let check: { url: string; everyMs: number } | null = null;
  if (checkUrl?.trim() && checkEveryMin) {
    try {
      check = { url: browserSiteUrl({ url: checkUrl }, variables), everyMs: checkEveryMin * 60_000 };
    } catch (error) {
      throw new Error(`Check URL: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { owner: `${kind}:${id}`, site: browserSiteUrl({ url }, variables), check };
}

export const browserAuthRouter = createRouter({
  /** The session of every level set to browser auth, for the badges on the tree's key icons. */
  overview: publicQuery.query(async () => {
    const db = getDb();
    const levels = [
      ...(await db.query.projects.findMany())
        .map((row) => ({ kind: "project" as const, row, auth: projectAuthOf(row) }))
        .filter(({ auth }) => auth.authType === "browser"),
      ...(await db.query.collections.findMany({ where: eq(collections.authType, "browser") })).map((row) => ({ kind: "collection" as const, row, auth: row })),
      ...(await db.query.folders.findMany({ where: eq(folders.authType, "browser") })).map((row) => ({ kind: "folder" as const, row, auth: row })),
    ];
    return Promise.all(
      levels.map(async ({ kind, row, auth: carrier }) => {
        const level = { kind, id: row.id, name: row.name, owner: `${kind}:${row.id}` };
        try {
          const auth = parseBrowserAuth(carrier.authScope);
          const { owner, site, check } = await siteOf({
            kind,
            id: row.id,
            url: auth?.url ?? "",
            checkUrl: auth?.checkUrl,
            checkEveryMin: auth?.checkEveryMin,
          });
          return { ...level, status: browserSessionStatus(owner, site, check), error: null };
        } catch (error) {
          return { ...level, status: null, error: error instanceof Error ? error.message : String(error) };
        }
      }),
    );
  }),

  status: publicQuery.input(siteInput).query(async ({ input }) => {
    const { owner, site, check } = await siteOf(input);
    return browserSessionStatus(owner, site, check);
  }),

  /** Opens a window on the site in Lightyear's browser; the cookies are stored once the sign-in completes. */
  start: publicQuery.input(siteInput).mutation(async ({ input }) => {
    const { owner, site } = await siteOf(input);
    await startBrowserSignIn(owner, site);
  }),

  finish: publicQuery.input(siteInput).mutation(async ({ input }) => {
    const { owner, site } = await siteOf(input);
    await finishBrowserSignIn(owner, site);
  }),

  forget: publicQuery.input(siteInput).mutation(async ({ input }) => {
    const { owner, site } = await siteOf(input);
    forgetBrowserSession(owner, site);
  }),
});
