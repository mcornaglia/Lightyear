import { eq } from "drizzle-orm";
import { getDb } from "./queries/connection";
import { collections, folders, projects } from "@db/schema";
import { folderAncestors } from "./tree";
import { projectAuthOf } from "../src/lib/projectVariables";

/**
 * An auth config with "inherit" already resolved away — ready for the
 * runner to turn into an Authorization header.
 */
export type ResolvedAuth = {
  authType: "none" | "basic" | "bearer" | "entra" | "session" | "browser";
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
  authScope: string | null;
  /** The level the auth comes from, e.g. "folder:7" (browser sessions are stored per level); null on the request itself. */
  authOwner?: string | null;
};

const NO_AUTH: ResolvedAuth = {
  authType: "none",
  bearerToken: null,
  basicUsername: null,
  basicPassword: null,
  authScope: null,
};

type AuthCarrier = {
  authType: string;
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
  authScope: string | null;
};

function concrete(entry: AuthCarrier, owner: string | null = null): ResolvedAuth | null {
  if (entry.authType === "inherit") return null;
  return {
    authType: entry.authType as ResolvedAuth["authType"],
    bearerToken: entry.bearerToken,
    basicUsername: entry.basicUsername,
    basicPassword: entry.basicPassword,
    authScope: entry.authScope,
    authOwner: owner,
  };
}

/**
 * Resolves the effective auth for a request by walking the hierarchy
 * request → folder (and enclosing folders/topics) → collection → project (or its environment's own auth). The closest level whose
 * authType is not "inherit" wins (an explicit "none" stops the chain,
 * disabling auth inherited from above). Falls back to no auth.
 * `environment` undefined means the project's active environment.
 */
export async function resolveAuth(
  self: AuthCarrier,
  parent: { folderId?: number | null; collectionId?: number | null },
  environment?: string | null,
): Promise<ResolvedAuth> {
  const own = concrete(self);
  if (own) return own;

  const db = getDb();

  if (parent.folderId != null) {
    const folder = await db.query.folders.findFirst({
      where: eq(folders.id, parent.folderId),
    });
    if (folder) {
      const auth = concrete(folder, `folder:${folder.id}`);
      if (auth) return auth;
      // Folders nest in the shared tree: walk the enclosing folders/topics too.
      for (const nodeId of await folderAncestors(folder.nodeId)) {
        const outer = await db.query.folders.findFirst({ where: eq(folders.nodeId, nodeId) });
        const outerAuth = outer && concrete(outer, `folder:${outer.id}`);
        if (outerAuth) return outerAuth;
      }
    }
  }

  if (parent.collectionId != null) {
    const collection = await db.query.collections.findFirst({
      where: eq(collections.id, parent.collectionId),
    });
    if (collection) {
      const auth = concrete(collection, `collection:${collection.id}`);
      if (auth) return auth;
      if (collection.projectId != null) {
        const project = await db.query.projects.findFirst({
          where: eq(projects.id, collection.projectId),
        });
        if (project) {
          const auth = concrete(projectAuthOf(project, environment), `project:${project.id}`);
          if (auth) return auth;
        }
      }
    }
  }

  return NO_AUTH;
}
