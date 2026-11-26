import { useState } from "react";
import { Loader2, Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type AuthType = "none" | "basic" | "bearer";

export function VirtualUsersDialog({ projectId, projectName, open, onClose }: {
  projectId: number | null;
  projectName: string;
  open: boolean;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [name, setName] = useState("");
  const [authType, setAuthType] = useState<AuthType>("none");
  const [bearerToken, setBearerToken] = useState("");
  const [basicUsername, setBasicUsername] = useState("");
  const [basicPassword, setBasicPassword] = useState("");
  const users = trpc.virtualUsers.list.useQuery(
    { projectId: projectId ?? 0 },
    { enabled: open && projectId != null },
  );
  const create = trpc.virtualUsers.create.useMutation({
    onSuccess: () => {
      utils.virtualUsers.list.invalidate();
      setName(""); setBearerToken(""); setBasicUsername(""); setBasicPassword(""); setAuthType("none");
      toast.success("Virtual user created");
    }, onError: (e) => toast.error(e.message),
  });
  const remove = trpc.virtualUsers.delete.useMutation({
    onSuccess: () => utils.virtualUsers.list.invalidate(), onError: (e) => toast.error(e.message),
  });
  const submit = () => {
    if (projectId == null || !name.trim()) return;
    create.mutate({ projectId, name, authType, bearerToken: bearerToken || null, basicUsername: basicUsername || null, basicPassword: basicPassword || null });
  };

  return <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
    <DialogContent className="max-w-lg border-zinc-800 bg-zinc-950 text-zinc-100">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><Users className="h-4 w-4 text-violet-400" /> Virtual users — {projectName}</DialogTitle>
        <DialogDescription className="text-zinc-500">Credentials here override request authentication when selected for an execution list.</DialogDescription>
      </DialogHeader>
      <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-900 p-2">
        {users.data?.map((user) => <div key={user.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-sm">
          <span>{user.name} <span className="text-xs text-zinc-500">· {user.authType}</span></span>
          <Button variant="ghost" size="icon-sm" className="text-zinc-500 hover:text-red-400" title={`Delete ${user.name}`} onClick={() => remove.mutate({ id: user.id })}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>)}
        {users.isLoading && <div className="p-2 text-xs text-zinc-500">Loading…</div>}
        {!users.isLoading && users.data?.length === 0 && <div className="p-2 text-xs text-zinc-500">No virtual users yet.</div>}
      </div>
      <div className="space-y-3 border-t border-zinc-800 pt-3">
        <div><Label className="text-xs">Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="User 1" className="mt-1 h-8 bg-zinc-900" /></div>
        <div><Label className="text-xs">Authentication</Label><Select value={authType} onValueChange={(value) => setAuthType(value as AuthType)}><SelectTrigger className="mt-1 h-8 bg-zinc-900"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No auth</SelectItem><SelectItem value="basic">Basic (username/password)</SelectItem><SelectItem value="bearer">Bearer token</SelectItem></SelectContent></Select></div>
        {authType === "basic" && <div className="grid grid-cols-2 gap-2"><Input value={basicUsername} onChange={(e) => setBasicUsername(e.target.value)} placeholder="Username" className="h-8 bg-zinc-900" /><Input type="password" value={basicPassword} onChange={(e) => setBasicPassword(e.target.value)} placeholder="Password" className="h-8 bg-zinc-900" /></div>}
        {authType === "bearer" && <Input type="password" value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} placeholder="Bearer token" className="h-8 bg-zinc-900" />}
        <div className="flex justify-end"><Button size="sm" className="bg-violet-600 text-white hover:bg-violet-500" disabled={!name.trim() || create.isPending} onClick={submit}>{create.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />} Add virtual user</Button></div>
      </div>
    </DialogContent>
  </Dialog>;
}
