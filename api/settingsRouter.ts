import { z } from "zod";
import { X509Certificate } from "node:crypto";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { entraConfig, tlsConfig } from "@db/schema";
import { eq } from "drizzle-orm";
import {
  clearTokenCache,
  getEntraAccessToken,
  tokenCacheStatus,
} from "./tokenService";
import { DEFAULT_TLS_SETTINGS } from "./tlsConfig";

function mask(secret: string): string {
  if (!secret) return "";
  if (secret.length <= 4) return "••••";
  return "••••••••" + secret.slice(-4);
}

export const settingsRouter = createRouter({
  /** Public config view — the client secret is never returned in clear text. */
  getEntraConfig: publicQuery.query(async () => {
    const config = await getDb().query.entraConfig.findFirst();
    if (!config) {
      return {
        configured: false,
        enabled: false,
        tenantId: "",
        clientId: "",
        defaultScope: "",
        secretPreview: "",
        delegatedUser: "",
      };
    }
    return {
      configured: Boolean(config.tenantId && config.clientId),
      enabled: config.enabled,
      tenantId: config.tenantId,
      clientId: config.clientId,
      defaultScope: config.defaultScope,
      secretPreview: mask(config.clientSecret),
      // UPN of the user whose refresh token is stored (public-client mode).
      delegatedUser: config.delegatedUpn,
    };
  }),

  saveEntraConfig: publicQuery
    .input(
      z.object({
        tenantId: z.string().max(128),
        clientId: z.string().max(128),
        // Leave empty to keep the stored secret.
        clientSecret: z.string().max(512).optional(),
        defaultScope: z.string().max(512),
        enabled: z.boolean(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const existing = await db.query.entraConfig.findFirst();
      const secret =
        input.clientSecret && input.clientSecret.length > 0
          ? input.clientSecret
          : (existing?.clientSecret ?? "");

      // A stored refresh token is bound to tenant+client: drop it if either
      // changes, or if a secret was added (switches to client-credentials).
      const identityChanged =
        !!existing &&
        (existing.tenantId !== input.tenantId.trim() ||
          existing.clientId !== input.clientId.trim() ||
          (!!input.clientSecret && !existing.clientSecret));

      const values = {
        tenantId: input.tenantId.trim(),
        clientId: input.clientId.trim(),
        clientSecret: secret,
        defaultScope: input.defaultScope.trim(),
        enabled: input.enabled,
        updatedAt: new Date(),
        ...(identityChanged ? { refreshToken: "", delegatedUpn: "" } : {}),
      };

      if (existing) {
        await db
          .update(entraConfig)
          .set(values)
          .where(eq(entraConfig.id, existing.id));
      } else {
        await db.insert(entraConfig).values(values);
      }
      clearTokenCache();
      return { ok: true };
    }),

  /** Attempts a client-credentials token acquisition with the saved config. */
  testEntraConnection: publicQuery.mutation(async () => {
    try {
      await getEntraAccessToken();
      return { ok: true as const, message: "Token acquired successfully" };
    } catch (err) {
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }),

  tokenStatus: publicQuery.query(() => tokenCacheStatus()),

  /** TLS policy for outgoing API requests (certificate validation, custom CA). */
  getTlsConfig: publicQuery.query(async () => {
    const row = await getDb().query.tlsConfig.findFirst();
    return {
      validateCertificates:
        row?.validateCertificates ?? DEFAULT_TLS_SETTINGS.validateCertificates,
      caCert: row?.caCert ?? DEFAULT_TLS_SETTINGS.caCert,
    };
  }),

  saveTlsConfig: publicQuery
    .input(
      z.object({
        validateCertificates: z.boolean(),
        // PEM-encoded CA certificate(s); empty clears the custom CA.
        caCert: z.string().max(65536),
      }),
    )
    .mutation(async ({ input }) => {
      const caCert = input.caCert.trim();
      if (caCert) {
        // Fail fast on malformed input instead of at request time.
        try {
          new X509Certificate(caCert);
        } catch {
          throw new Error(
            "The CA certificate is not valid PEM-encoded X.509.",
          );
        }
      }
      const db = getDb();
      const existing = await db.query.tlsConfig.findFirst();
      const values = {
        validateCertificates: input.validateCertificates,
        caCert,
        updatedAt: new Date(),
      };
      if (existing) {
        await db
          .update(tlsConfig)
          .set(values)
          .where(eq(tlsConfig.id, existing.id));
      } else {
        await db.insert(tlsConfig).values(values);
      }
      return { ok: true };
    }),
});
