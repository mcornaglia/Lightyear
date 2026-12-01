import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { VariableField } from "@/components/variable-field";
import type { ProjectVariable } from "@/lib/projectVariables";
import { EMPTY_SESSION_LOGIN, parseSessionLogin, type SessionLogin } from "@/lib/sessionLogin";
import { parseBrowserAuth, sessionHealth, type BrowserAuth, type SessionHealth } from "@/lib/browserAuth";

const selectClass = "h-9 rounded-md border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-200";

// Select items cannot be empty: stands for the project's default (no environment).
const DEFAULT_ENVIRONMENT = "__default__";

const noticeClass: Record<SessionHealth["level"], string> = {
  ok: "border-emerald-900 bg-emerald-950/40 text-emerald-300",
  session: "border-zinc-800 bg-zinc-900 text-zinc-300",
  soon: "border-amber-900 bg-amber-950/40 text-amber-300",
  expired: "border-red-900 bg-red-950/40 text-red-300",
  signedOut: "border-red-900 bg-red-950/40 text-red-300",
};

export type AuthConfigValues = {
  authType: "inherit" | "none" | "basic" | "bearer" | "entra" | "session" | "browser";
  bearerToken: string;
  basicUsername: string;
  basicPassword: string;
  /** The Entra scope, or the session login / browser sign-in as JSON. */
  authScope: string;
};

/** The level of the hierarchy whose auth is edited: a browser session is stored for it. */
export type AuthOwner = { kind: "project" | "collection" | "folder"; id: number };

/**
 * Auth configuration editor for a level of the hierarchy (project,
 * collection or folder). Everything below the level inherits its config
 * unless it defines its own.
 */
export function AuthConfigDialog({
  open,
  title,
  description,
  // "inherit" makes no sense at the top level, so projects hide it.
  isProject = false,
  initialValue = {
    authType: "inherit",
    bearerToken: "",
    basicUsername: "",
    basicPassword: "",
    authScope: "",
  },
  loading = false,
  variables = [],
  owner = null,
  environmentName = null,
  environments = [],
  editingEnvironment = null,
  onEnvironmentChange,
  onCancel,
  onSave,
}: {
  open: boolean;
  title: string;
  description?: string;
  isProject?: boolean;
  initialValue?: AuthConfigValues;
  loading?: boolean;
  /** Offered as {{variable}} suggestions in the session login fields. */
  variables?: ProjectVariable[];
  /** The level being edited: its browser session is stored for it (its project's active environment fills the URL). */
  owner?: AuthOwner | null;
  environmentName?: string | null;
  /** A project's environments: each can carry its own authentication (the dialog then offers a picker). */
  environments?: string[];
  /** The environment being edited; null is the project's default for all of them. */
  editingEnvironment?: string | null;
  onEnvironmentChange?: (environment: string | null) => void;
  onCancel: () => void;
  onSave: (value: AuthConfigValues) => void;
}) {
  // The parent remounts this dialog (via a changing `key`) whenever it is
  // opened, so `initialValue` always seeds the fields.
  const [value, setValue] = useState<AuthConfigValues>(initialValue);

  const patch = (p: Partial<AuthConfigValues>) =>
    setValue((v) => ({ ...v, ...p }));
  const login = parseSessionLogin(value.authScope) ?? EMPTY_SESSION_LOGIN;
  const patchLogin = (next: Partial<SessionLogin>) =>
    patch({ authScope: JSON.stringify({ ...login, ...next }) });
  // The scope and the session login share one field: never carry one into the other.
  const keepsJson = (type: AuthConfigValues["authType"]) => type === "session" || type === "browser";
  const changeType = (authType: AuthConfigValues["authType"]) =>
    setValue((v) => ({
      ...v,
      authType,
      authScope: keepsJson(authType) || keepsJson(v.authType) ? "" : v.authScope,
    }));

  const browser = parseBrowserAuth(value.authScope) ?? { url: "" };
  const patchBrowser = (next: Partial<BrowserAuth>) => patch({ authScope: JSON.stringify({ ...browser, ...next }) });
  const site = {
    kind: owner?.kind ?? "project",
    id: owner?.id ?? 0,
    url: browser.url,
    checkUrl: browser.checkUrl,
    checkEveryMin: browser.checkEveryMin,
    environment: environmentName,
  };
  const siteReady = value.authType === "browser" && owner != null && browser.url.trim() !== "";
  const utils = trpc.useUtils();
  const status = trpc.browserAuth.status.useQuery(site, {
    enabled: siteReady,
    retry: false,
    refetchInterval: (query) => (query.state.data?.authenticating ? 1500 : 30_000),
  });
  // Ticks the "expires in" text.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!siteReady) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [siteReady]);
  // Tells when the window's sign-in has been picked up.
  const wasAuthenticating = useRef(false);
  useEffect(() => {
    const data = status.data;
    if (!data) return;
    if (wasAuthenticating.current && !data.authenticating) {
      if (data.signedIn) toast.success(`Signed in to ${data.site}: session saved.`);
      else toast.error(`No session captured for ${data.site}.`);
      void utils.browserAuth.overview.invalidate();
    }
    wasAuthenticating.current = data.authenticating;
  }, [status.data, utils]);
  const refreshStatus = () => utils.browserAuth.invalidate();
  const mutationOptions = { onSuccess: refreshStatus, onError: (e: { message: string }) => toast.error(e.message) };
  const startSignIn = trpc.browserAuth.start.useMutation(mutationOptions);
  const finishSignIn = trpc.browserAuth.finish.useMutation(mutationOptions);
  const forgetSession = trpc.browserAuth.forget.useMutation(mutationOptions);
  const signIn = status.data;
  const health = signIn && !signIn.authenticating ? sessionHealth(signIn, now) : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !loading && onCancel()}>
      <DialogContent className="max-w-md border-zinc-800 bg-zinc-950 text-zinc-100">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && (
            <DialogDescription className="text-zinc-500">
              {description}
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="space-y-3">
          {environments.length > 0 && onEnvironmentChange && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-zinc-300">Environment</label>
              <Select
                value={editingEnvironment ?? DEFAULT_ENVIRONMENT}
                onValueChange={(v) => onEnvironmentChange(v === DEFAULT_ENVIRONMENT ? null : v)}
              >
                <SelectTrigger className="h-9 w-full bg-zinc-900">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_ENVIRONMENT}>All environments (default)</SelectItem>
                  {environments.map((name) => (
                    <SelectItem key={name} value={name}>{name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-zinc-500">
                Each environment can have its own authentication; unsaved changes are lost when you switch.
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-zinc-300">
              Authentication
            </label>
            <Select
              value={value.authType}
              onValueChange={(v) =>
                changeType(v as AuthConfigValues["authType"])
              }
            >
              <SelectTrigger className="h-9 w-full bg-zinc-900">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {!isProject && (
                  <SelectItem value="inherit">
                    {editingEnvironment != null ? "Use the project's default" : "Inherit from parent"}
                  </SelectItem>
                )}
                <SelectItem value="none">No auth</SelectItem>
                <SelectItem value="basic">
                  Basic (username/password)
                </SelectItem>
                <SelectItem value="bearer">Bearer token</SelectItem>
                <SelectItem value="entra">Microsoft Entra SSO</SelectItem>
                <SelectItem value="session">Session login (cookie)</SelectItem>
                <SelectItem value="browser">Browser session (sign in once)</SelectItem>
              </SelectContent>
            </Select>
            {value.authType === "inherit" && (
              <p className="text-xs text-zinc-500">
                {editingEnvironment != null
                  ? "The authentication set for all environments applies."
                  : "The closest parent with an auth config will be used."}
              </p>
            )}
          </div>
          {value.authType === "basic" && (
            <>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-zinc-300">
                  Username
                </label>
                <Input
                  value={value.basicUsername}
                  onChange={(e) => patch({ basicUsername: e.target.value })}
                  placeholder="Username"
                  className="h-9 w-full bg-zinc-900 font-mono text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-zinc-300">
                  Password
                </label>
                <Input
                  type="password"
                  value={value.basicPassword}
                  onChange={(e) => patch({ basicPassword: e.target.value })}
                  placeholder="Password"
                  className="h-9 w-full bg-zinc-900 font-mono text-sm"
                />
              </div>
            </>
          )}
          {value.authType === "bearer" && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-zinc-300">
                Token
              </label>
              <Input
                type="password"
                value={value.bearerToken}
                onChange={(e) => patch({ bearerToken: e.target.value })}
                placeholder="Static bearer token"
                className="h-9 w-full bg-zinc-900 font-mono text-sm"
              />
            </div>
          )}
          {value.authType === "entra" && (
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-zinc-300">
                Scope
              </label>
              <Input
                value={value.authScope}
                onChange={(e) => patch({ authScope: e.target.value })}
                placeholder="Scope (e.g. api://my-api/.default) — empty uses the default from Settings"
                className="h-9 w-full bg-zinc-900 font-mono text-xs"
              />
            </div>
          )}
          {value.authType === "browser" && (
            <div className="space-y-2">
              <p className="text-xs text-zinc-500">
                Opens the site in Lightyear's own browser (Edge or Chrome, kept between sign-ins), so single sign-on and MFA
                work. Once you are signed in, the cookies are picked up automatically, stored encrypted for this level, sent
                with every request below, and renewed out of sight when the server rejects them. Use {"{{variables}}"} so each
                environment opens its own site.
              </p>
              <VariableField
                value={browser.url}
                onChange={(url) => patchBrowser({ url })}
                variables={variables}
                ariaLabel="Browser sign-in URL"
                placeholder="https://{{URL}}/"
                className="h-9 bg-zinc-900 font-mono text-xs"
              />
              <div className="flex items-center gap-2">
                <VariableField
                  value={browser.checkUrl ?? ""}
                  onChange={(checkUrl) => patchBrowser({ checkUrl })}
                  variables={variables}
                  ariaLabel="Session check URL"
                  placeholder="Optional check URL: a light GET that needs the session, e.g. https://{{URL}}/api/me"
                  className="h-9 min-w-0 flex-1 bg-zinc-900 font-mono text-xs"
                />
                <span className="shrink-0 text-xs text-zinc-500">every</span>
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={browser.checkEveryMin ?? ""}
                  onChange={(e) => {
                    const minutes = Number(e.target.value);
                    patchBrowser({ checkEveryMin: e.target.value.trim() && minutes > 0 ? minutes : undefined });
                  }}
                  aria-label="Minutes between session checks"
                  placeholder="never"
                  className="h-9 w-20 bg-zinc-900 text-xs"
                />
                <span className="shrink-0 text-xs text-zinc-500">min</span>
              </div>
              <p className="text-xs text-zinc-500">
                With a check URL and an interval, Lightyear calls it with the session that often (left empty: never). If it
                answers 401 or redirects to a login page, the session is renewed out of sight; if that fails too, you are told
                before your next call fails.
              </p>
              {owner == null ? (
                <p className="text-xs text-amber-400">Save this authentication first, then reopen it to sign in.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>
                    Environment: <span className="text-zinc-200">{environmentName ?? "none (project variables)"}</span>
                  </span>
                  {signIn?.authenticating ? (
                    <>
                      <Button
                        size="sm"
                        className="bg-violet-600 text-white hover:bg-violet-500"
                        disabled={finishSignIn.isPending}
                        onClick={() => finishSignIn.mutate(site)}
                      >
                        {finishSignIn.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                        Done signing in
                      </Button>
                      <span>Sign in in the browser window: the session is saved as soon as the site is reached (or press Done).</span>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!siteReady || startSignIn.isPending}
                        onClick={() => startSignIn.mutate(site)}
                      >
                        {startSignIn.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                        Authenticate
                      </Button>
                      {signIn?.signedIn && (
                        <>
                          <span className="text-zinc-300">
                            Signed in to {signIn.site}
                            {signIn.capturedAt ? ` · captured ${new Date(signIn.capturedAt).toLocaleString()}` : ""}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-zinc-500"
                            disabled={forgetSession.isPending}
                            onClick={() => forgetSession.mutate(site)}
                          >
                            Forget
                          </Button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {health && (
                <div role="status" className={`rounded-md border px-3 py-2 text-xs ${noticeClass[health.level]}`}>
                  <p>{health.text}</p>
                  {signIn?.signedIn && (
                    <p className="mt-1 opacity-70">
                      Sent to {signIn.site}: {signIn.cookieNames.join(", ")}
                    </p>
                  )}
                </div>
              )}
              {status.error && <p className="text-xs text-zinc-500">{status.error.message}</p>}
            </div>
          )}
          {value.authType === "session" && (
            <div className="space-y-2">
              <p className="text-xs text-zinc-500">
                Signs in once with this call, then sends the cookies it sets with every request below, and signs in again after a
                401 or a redirect to a login page. Unlike Basic, nothing is sent until the server answers the login. Use{" "}
                {"{{variables}}"} so each environment can supply its own URL and credentials.
              </p>
              <div className="flex items-start gap-2">
                <select
                  value={login.method}
                  onChange={(e) => patchLogin({ method: e.target.value as SessionLogin["method"] })}
                  aria-label="Login method"
                  className={selectClass}
                >
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="GET">GET</option>
                </select>
                <VariableField
                  value={login.url}
                  onChange={(url) => patchLogin({ url })}
                  variables={variables}
                  ariaLabel="Login URL"
                  placeholder="https://{{URL}}/{{RETAIL_ENDPOINT}}/api/Account/Login"
                  containerClassName="min-w-0 flex-1"
                  className="h-9 bg-zinc-900 font-mono text-xs"
                />
                <select
                  value={login.bodyType}
                  onChange={(e) => patchLogin({ bodyType: e.target.value as SessionLogin["bodyType"] })}
                  aria-label="Login body type"
                  className={selectClass}
                >
                  <option value="json">JSON</option>
                  <option value="form">Form</option>
                  <option value="none">No body</option>
                </select>
              </div>
              {login.bodyType !== "none" && login.method !== "GET" && (
                <VariableField
                  multiline
                  value={login.body}
                  onChange={(body) => patchLogin({ body })}
                  variables={variables}
                  ariaLabel="Login body"
                  placeholder={
                    login.bodyType === "json"
                      ? '{"userName": "{{username}}", "password": "{{password}}"}'
                      : "userName={{username}}&password={{password}}"
                  }
                  className="bg-zinc-900 font-mono text-xs"
                />
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="bg-violet-600 text-white hover:bg-violet-500"
            disabled={
              loading ||
              (value.authType === "session" && !login.url.trim()) ||
              (value.authType === "browser" && !browser.url.trim())
            }
            onClick={() => onSave(value)}
          >
            {loading && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
