import { useState } from "react";
import { Loader2 } from "lucide-react";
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

const selectClass = "h-9 rounded-md border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-200";

export type AuthConfigValues = {
  authType: "inherit" | "none" | "basic" | "bearer" | "entra" | "session";
  bearerToken: string;
  basicUsername: string;
  basicPassword: string;
  /** The Entra scope, or the session login as JSON. */
  authScope: string;
};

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
  const changeType = (authType: AuthConfigValues["authType"]) =>
    setValue((v) => ({
      ...v,
      authType,
      authScope: authType === "session" || v.authType === "session" ? "" : v.authScope,
    }));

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
                  <SelectItem value="inherit">Inherit from parent</SelectItem>
                )}
                <SelectItem value="none">No auth</SelectItem>
                <SelectItem value="basic">
                  Basic (username/password)
                </SelectItem>
                <SelectItem value="bearer">Bearer token</SelectItem>
                <SelectItem value="entra">Microsoft Entra SSO</SelectItem>
                <SelectItem value="session">Session login (cookie)</SelectItem>
              </SelectContent>
            </Select>
            {value.authType === "inherit" && (
              <p className="text-xs text-zinc-500">
                The closest parent with an auth config will be used.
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
            disabled={loading || (value.authType === "session" && !login.url.trim())}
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
