import { useEffect, useState } from "react";
import { Braces, Check, Flag, Loader2, LockKeyhole, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ENVIRONMENT_COLOR,
  SECRET_PREFIX,
  SECRET_UNCHANGED,
  isSecretKey,
  parseProjectEnvironments,
  parseProjectVariables,
  type ProjectEnvironment,
  type ProjectVariable,
} from "@/lib/projectVariables";

const SECRET_DOTS = "\u2022".repeat(8);

const duplicatesOf = (values: string[]) =>
  new Set(values.filter((value, index) => value && values.indexOf(value) !== index));

const variablesValid = (variables: ProjectVariable[]) => {
  const duplicates = duplicatesOf(variables.map((variable) => variable.key.trim()));
  return variables.every(
    (variable) =>
      variable.key.trim() &&
      variable.key.trim() !== SECRET_PREFIX &&
      !/[{}]/.test(variable.key) &&
      !duplicates.has(variable.key.trim()),
  );
};

function VariableRows({
  variables,
  onChange,
}: {
  variables: ProjectVariable[];
  onChange: (variables: ProjectVariable[]) => void;
}) {
  const duplicateKeys = duplicatesOf(variables.map((variable) => variable.key.trim()));
  const update = (index: number, patch: Partial<ProjectVariable>) =>
    onChange(
      variables.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    );

  return (
    <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
      {variables.length === 0 && (
        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-center text-sm text-zinc-500">
          No variables yet.
        </div>
      )}
      {variables.map((variable, index) => {
        const duplicate = duplicateKeys.has(variable.key.trim());
        return (
          <div key={index} className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={variable.enabled}
              onChange={(event) => update(index, { enabled: event.target.checked })}
              aria-label={`Enable variable ${variable.key || index + 1}`}
              className="mt-2 accent-violet-500"
            />
            <div className="min-w-0 flex-1">
              <Input
                value={variable.key}
                onChange={(event) => update(index, { key: event.target.value })}
                placeholder="variableName"
                aria-label="Variable name"
                className={`h-8 bg-zinc-900 font-mono text-xs ${duplicate ? "border-red-500" : ""}`}
              />
              {duplicate && (
                <p className="mt-1 text-xs text-red-400">
                  Variable names must be unique.
                </p>
              )}
            </div>
            <Input
              type={isSecretKey(variable.key) ? "password" : "text"}
              autoComplete="off"
              value={variable.value === SECRET_UNCHANGED ? SECRET_DOTS : variable.value}
              // Editing a stored secret replaces it: the dots are not part of the new value.
              onFocus={(event) => variable.value === SECRET_UNCHANGED && event.target.select()}
              onChange={(event) =>
                update(index, {
                  value: variable.value === SECRET_UNCHANGED ? event.target.value.replaceAll("•", "") : event.target.value,
                })
              }
              placeholder="Value"
              aria-label={`Value for ${variable.key || `variable ${index + 1}`}`}
              className="h-8 min-w-0 flex-[1.5] bg-zinc-900 font-mono text-xs"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="Delete variable"
              className="text-zinc-500 hover:text-red-400"
              onClick={() =>
                onChange(variables.filter((_, itemIndex) => itemIndex !== index))
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        );
      })}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs"
        onClick={() =>
          onChange([...variables, { key: "", value: "", enabled: true }])
        }
      >
        <Plus className="mr-1 h-3.5 w-3.5" /> Add variable
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs"
        title={`A variable named ${SECRET_PREFIX}name is a secret: its value is hidden and blanked in recorded runs. Use it as {{${SECRET_PREFIX}name}}.`}
        onClick={() =>
          onChange([...variables, { key: SECRET_PREFIX, value: "", enabled: true }])
        }
      >
        <LockKeyhole className="mr-1 h-3.5 w-3.5" /> Add secret
      </Button>
    </div>
  );
}

export function ProjectVariablesDialog({
  project,
  initialEnvironment,
  onClose,
}: {
  project: {
    id: number;
    name: string;
    variables: string;
    environments: string;
    activeEnvironment: string | null;
  } | null;
  /** Opens on this environment's tab (by name) instead of the project variables. */
  initialEnvironment?: string | null;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [variables, setVariables] = useState<ProjectVariable[]>([]);
  const [environments, setEnvironments] = useState<ProjectEnvironment[]>([]);
  // Indexes into `environments`; tab null is the project variables.
  const [active, setActive] = useState<number | null>(null);
  const [tab, setTab] = useState<number | null>(null);

  useEffect(() => {
    if (!project) return;
    const envs = parseProjectEnvironments(project.environments);
    const indexOf = (name?: string | null) => {
      const index = envs.findIndex((env) => env.name === name);
      return index < 0 ? null : index;
    };
    setVariables(parseProjectVariables(project.variables));
    setEnvironments(envs);
    setActive(indexOf(project.activeEnvironment));
    setTab(indexOf(initialEnvironment));
  }, [project, initialEnvironment]);

  const save = trpc.projects.setVariables.useMutation({
    onSuccess: () => {
      utils.projects.list.invalidate();
      toast.success("Variables and environments saved");
      onClose();
    },
    onError: (error) => toast.error(error.message),
  });

  const names = environments.map((env) => env.name.trim());
  const duplicateNames = duplicatesOf(names);
  const canSave =
    variablesValid(variables) &&
    environments.every(
      (env, index) =>
        names[index] && !duplicateNames.has(names[index]) && variablesValid(env.variables),
    ) &&
    !save.isPending;

  const env = tab == null ? null : environments[tab];
  const updateEnv = (patch: Partial<ProjectEnvironment>) =>
    setEnvironments((current) =>
      current.map((item, index) => (index === tab ? { ...item, ...patch } : item)),
    );
  const removeEnv = (removed: number) => {
    setEnvironments((current) => current.filter((_, index) => index !== removed));
    setActive((current) =>
      current == null || current === removed ? null : current > removed ? current - 1 : current,
    );
    setTab(null);
  };
  const tabClass = (selected: boolean) =>
    `flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs ${
      selected ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
    }`;

  return (
    <Dialog open={project != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Braces className="h-4 w-4 text-violet-400" />
            Variables — {project?.name}
          </DialogTitle>
          <DialogDescription className="text-zinc-500">
            Use a variable as {"{{variableName}}"} in URLs, headers,
            authentication, text fields, JSON, or multipart form data. The
            active environment's variables override project variables with the
            same name.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-1 border-b border-zinc-800 pb-2">
          <button type="button" className={tabClass(tab == null)} onClick={() => setTab(null)}>
            <Braces className="h-3 w-3" /> Project
          </button>
          {environments.map((item, index) => (
            <button key={index} type="button" className={tabClass(tab === index)} onClick={() => setTab(index)}>
              <Flag className="h-3 w-3" style={{ color: item.color ?? ENVIRONMENT_COLOR }} fill={active === index ? "currentColor" : "none"} />
              {item.name.trim() || "Unnamed"}
            </button>
          ))}
          <button
            type="button"
            className={tabClass(false)}
            onClick={() => {
              setEnvironments((current) => [...current, { name: `Environment ${current.length + 1}`, variables: [] }]);
              setTab(environments.length);
            }}
          >
            <Plus className="h-3 w-3" /> Environment
          </button>
        </div>

        {env && tab != null && (
          <div className="flex items-start gap-2">
            <input
              type="color"
              value={env.color ?? ENVIRONMENT_COLOR}
              onChange={(event) => updateEnv({ color: event.target.value })}
              title="Environment color"
              aria-label="Environment color"
              className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-zinc-800 bg-zinc-900 p-1"
            />
            <div className="min-w-0 flex-1">
              <Input
                value={env.name}
                onChange={(event) => updateEnv({ name: event.target.value })}
                placeholder="Environment name"
                aria-label="Environment name"
                className={`h-8 bg-zinc-900 text-sm ${!names[tab] || duplicateNames.has(names[tab]) ? "border-red-500" : ""}`}
              />
              {duplicateNames.has(names[tab]) && (
                <p className="mt-1 text-xs text-red-400">Environment names must be unique.</p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={`h-8 text-xs ${active === tab ? "border-violet-500 text-violet-400" : ""}`}
              onClick={() => setActive(active === tab ? null : tab)}
              title={active === tab ? "Stop using this environment" : "Use this environment for the project"}
            >
              {active === tab ? <Check className="mr-1 h-3.5 w-3.5" /> : <Flag className="mr-1 h-3.5 w-3.5" />}
              {active === tab ? "Active" : "Set active"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="Delete environment"
              className="text-zinc-500 hover:text-red-400"
              onClick={() => removeEnv(tab)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        {env && (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={env.confirmSend ?? false}
              onChange={(event) => updateEnv({ confirmSend: event.target.checked })}
              className="accent-violet-500"
            />
            Double confirmation: ask before every request sent with this environment
          </label>
        )}

        <VariableRows
          variables={env ? env.variables : variables}
          onChange={(next) => (env ? updateEnv({ variables: next }) : setVariables(next))}
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="bg-violet-600 text-white hover:bg-violet-500"
            disabled={!canSave || project == null}
            onClick={() =>
              project &&
              save.mutate({
                id: project.id,
                variables,
                environments: environments.map((item) => ({ ...item, name: item.name.trim() })),
                activeEnvironment: active == null ? null : names[active],
              })
            }
          >
            {save.isPending && (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            )}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
