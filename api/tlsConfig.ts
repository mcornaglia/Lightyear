import { Agent, type Dispatcher } from "undici";
import { getDb } from "./queries/connection";

export type TlsSettings = {
  // When false, server certificates are not verified (allows self-signed).
  validateCertificates: boolean;
  // Optional PEM-encoded CA certificate(s) trusted in addition to system CAs.
  caCert: string;
};

export const DEFAULT_TLS_SETTINGS: TlsSettings = {
  validateCertificates: true,
  caCert: "",
};

export function buildDispatcher(settings: TlsSettings): Dispatcher {
  return new Agent({
    // Undici otherwise stops waiting for headers/body data after its transport
    // defaults. A request's optional manual cutoff is enforced by the runner.
    headersTimeout: 0,
    bodyTimeout: 0,
    connect: {
      rejectUnauthorized: settings.validateCertificates,
      ...(settings.caCert.trim() ? { ca: settings.caCert } : {}),
    },
  });
}

let cached: { key: string; dispatcher: Dispatcher } | null = null;

export async function getTlsSettings(): Promise<TlsSettings> {
  const row = await getDb().query.tlsConfig.findFirst();
  return {
    validateCertificates:
      row?.validateCertificates ?? DEFAULT_TLS_SETTINGS.validateCertificates,
    caCert: row?.caCert ?? DEFAULT_TLS_SETTINGS.caCert,
  };
}

/**
 * Dispatcher for outgoing API requests, rebuilt whenever the saved TLS
 * settings change so edits on the Settings page apply without a restart.
 */
export async function getRequestDispatcher(): Promise<Dispatcher> {
  const settings = await getTlsSettings();
  const key = JSON.stringify(settings);
  if (!cached || cached.key !== key) {
    void cached?.dispatcher.close();
    cached = { key, dispatcher: buildDispatcher(settings) };
  }
  return cached.dispatcher;
}
