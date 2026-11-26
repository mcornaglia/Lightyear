import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, LogIn, LogOut, XCircle } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type MeResponse = {
  user: { id: number; name: string | null; email: string | null } | null;
  mode: "local" | "entra";
};

export default function Settings() {
  const utils = trpc.useUtils();
  const configQuery = trpc.settings.getEntraConfig.useQuery();
  const tokenStatus = trpc.settings.tokenStatus.useQuery(undefined, {
    refetchInterval: 15000,
  });

  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [defaultScope, setDefaultScope] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);

  const tlsQuery = trpc.settings.getTlsConfig.useQuery();
  const [validateCertificates, setValidateCertificates] = useState(true);
  const [caCert, setCaCert] = useState("");
  // Populate the form once the saved config arrives (render-phase adjust, no effect).
  const [tlsLoaded, setTlsLoaded] = useState(false);
  if (tlsQuery.data && !tlsLoaded) {
    setTlsLoaded(true);
    setValidateCertificates(tlsQuery.data.validateCertificates);
    setCaCert(tlsQuery.data.caCert);
  }

  const saveTls = trpc.settings.saveTlsConfig.useMutation({
    onSuccess: () => {
      utils.settings.getTlsConfig.invalidate();
      toast.success("TLS settings saved");
    },
    onError: (e) => toast.error(e.message),
  });

  // Interactive sign-in status (cookies are httpOnly, so ask the server).
  const loadMe = () =>
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setMe(null));

  useEffect(() => {
    loadMe();
    // Handle redirect feedback from the Entra sign-in flow.
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err) toast.error(`Entra sign-in failed: ${err}`);
    if (params.get("signedin")) toast.success("Signed in with Microsoft Entra");
    if (err || params.get("signedin")) {
      window.history.replaceState(null, "", window.location.pathname);
      loadMe();
    }
  }, []);

  useEffect(() => {
    const c = configQuery.data;
    if (!c) return;
    setTenantId(c.tenantId);
    setClientId(c.clientId);
    setDefaultScope(c.defaultScope);
    setEnabled(c.enabled);
  }, [configQuery.data]);

  const save = trpc.settings.saveEntraConfig.useMutation({
    onSuccess: () => {
      utils.settings.getEntraConfig.invalidate();
      setClientSecret("");
      toast.success("Entra configuration saved");
    },
    onError: (e) => toast.error(e.message),
  });

  const test = trpc.settings.testEntraConnection.useMutation({
    onSuccess: (r) => {
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      utils.settings.tokenStatus.invalidate();
    },
  });

  const logout = async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    loadMe();
    toast.success("Signed out");
  };

  const secretPreview = configQuery.data?.secretPreview;
  const delegatedUser = configQuery.data?.delegatedUser;

  return (
    <div className="h-full overflow-y-auto p-6">
      <h1 className="mb-1 text-lg font-semibold">Settings</h1>
      <p className="mb-5 text-sm text-zinc-500">
        Configure Microsoft Entra ID (Azure AD) so requests can call APIs
        protected by Entra SSO, and the TLS policy for outgoing requests.
      </p>

      <div className="grid max-w-4xl grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="border-zinc-800 bg-zinc-900">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              Microsoft Entra connection
              {configQuery.data?.configured && (
                <Badge
                  variant="outline"
                  className={
                    enabled
                      ? "border-emerald-500/30 text-emerald-400"
                      : "border-zinc-600 text-zinc-500"
                  }
                >
                  {enabled ? "enabled" : "disabled"}
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-xs text-zinc-500">
                Tenant ID (Directory ID)
              </Label>
              <Input
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                className="mt-1 bg-zinc-900 font-mono text-xs"
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-500">
                Client ID (Application ID)
              </Label>
              <Input
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                className="mt-1 bg-zinc-900 font-mono text-xs"
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-500">
                Client secret{" "}
                <span className="text-zinc-600">(optional</span>
                {secretPreview && (
                  <span className="text-zinc-600">
                    , stored: {secretPreview} — leave empty to keep
                  </span>
                )}
                <span className="text-zinc-600">)</span>
              </Label>
              <Input
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder="Empty = public client (PKCE, no secret needed)"
                className="mt-1 bg-zinc-900 font-mono text-xs"
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-500">
                Default scope for API tokens
              </Label>
              <Input
                value={defaultScope}
                onChange={(e) => setDefaultScope(e.target.value)}
                placeholder="api://your-api/.default"
                className="mt-1 bg-zinc-900 font-mono text-xs"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Switch checked={enabled} onCheckedChange={setEnabled} />
              <Label className="text-sm">Enable Entra SSO</Label>
            </div>
            <div className="flex gap-2 pt-2">
              <Button
                size="sm"
                className="bg-violet-600 text-white hover:bg-violet-500"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({
                    tenantId,
                    clientId,
                    clientSecret: clientSecret || undefined,
                    defaultScope,
                    enabled,
                  })
                }
              >
                Save
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={test.isPending}
                onClick={() => test.mutate()}
              >
                {test.isPending && (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                )}
                Test token acquisition
              </Button>
            </div>
            <p className="pt-1 text-xs leading-relaxed text-zinc-600">
              <span className="text-zinc-400">With a secret</span> (confidential
              client): tokens are acquired app-only via client credentials;
              use a <code className="text-zinc-400">.default</code> scope.{" "}
              <span className="text-zinc-400">Without a secret</span> (public
              client): sign in below once — API calls then use your delegated
              token, kept alive by a refresh token. Register the redirect URI{" "}
              <code className="text-zinc-400">
                {window.location.origin}/api/auth/entra/callback
              </code>{" "}
              on a "Mobile and desktop applications" (or SPA) platform, and use
              a delegated scope like{" "}
              <code className="text-zinc-400">
                api://your-api/access_as_user
              </code>
              .
            </p>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-zinc-800 bg-zinc-900">
            <CardHeader>
              <CardTitle className="text-sm">Interactive sign-in</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {me?.user ? (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>
                      {me.user.name}
                      <span className="ml-2 text-xs text-zinc-500">
                        {me.user.email}
                      </span>
                    </span>
                  </div>
                  <Button size="sm" variant="outline" onClick={logout}>
                    <LogOut className="mr-1 h-3.5 w-3.5" /> Sign out
                  </Button>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm text-zinc-400">
                    <XCircle className="h-4 w-4 text-zinc-600" />
                    Not signed in (local mode)
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      // Silent first: reuses the existing Entra browser
                      // session; falls back to interactive login if none.
                      window.location.href = "/api/auth/entra/login?silent=1";
                    }}
                  >
                    <LogIn className="mr-1 h-3.5 w-3.5" /> Sign in with
                    Microsoft
                  </Button>
                </div>
              )}
              {delegatedUser && (
                <p className="text-xs text-emerald-500/80">
                  Delegated API token active for {delegatedUser} — requests can
                  acquire tokens without a client secret.
                </p>
              )}
              <p className="text-xs text-zinc-600">
                {secretPreview
                  ? "Optional. Requests work without signing in — Entra tokens for API calls are acquired app-only via client credentials."
                  : "No client secret configured (public-client mode) — sign in once and your delegated token is used for API calls, refreshed automatically."}
              </p>
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900">
            <CardHeader>
              <CardTitle className="text-sm">Token cache</CardTitle>
            </CardHeader>
            <CardContent>
              {(tokenStatus.data ?? []).length === 0 ? (
                <p className="text-sm text-zinc-600">
                  No tokens acquired yet.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {(tokenStatus.data ?? []).map((t) => (
                    <li
                      key={t.scope}
                      className="flex items-center justify-between text-xs"
                    >
                      <code className="text-zinc-400">{t.scope}</code>
                      <Badge
                        variant="outline"
                        className={
                          t.valid
                            ? "border-emerald-500/30 text-emerald-400"
                            : "border-red-500/30 text-red-400"
                        }
                      >
                        {t.valid
                          ? `valid until ${new Date(t.expiresAt).toLocaleTimeString()}`
                          : "expired"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900">
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm">
                TLS / certificates
                {!validateCertificates && (
                  <Badge
                    variant="outline"
                    className="border-amber-500/30 text-amber-400"
                  >
                    validation off
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2">
                <Switch
                  checked={validateCertificates}
                  onCheckedChange={setValidateCertificates}
                />
                <Label className="text-sm">Verify TLS certificates</Label>
              </div>
              {!validateCertificates && (
                <p className="text-xs leading-relaxed text-amber-500/80">
                  Certificate validation is disabled. Requests accept any
                  certificate, including self-signed ones — only use this
                  against servers you trust.
                </p>
              )}
              <div>
                <Label className="text-xs text-zinc-500">
                  Custom CA certificate (PEM){" "}
                  <span className="text-zinc-600">(optional)</span>
                </Label>
                <Textarea
                  value={caCert}
                  onChange={(e) => setCaCert(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  rows={5}
                  className="mt-1 bg-zinc-900 font-mono text-xs"
                />
                <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                  Trusted in addition to the system CAs — use this for APIs
                  secured by a private or corporate certificate authority
                  instead of disabling validation.
                </p>
              </div>
              <div className="pt-1">
                <Button
                  size="sm"
                  className="bg-violet-600 text-white hover:bg-violet-500"
                  disabled={saveTls.isPending}
                  onClick={() =>
                    saveTls.mutate({ validateCertificates, caCert })
                  }
                >
                  Save
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
