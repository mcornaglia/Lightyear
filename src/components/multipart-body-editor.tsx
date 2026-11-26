import { Paperclip, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { VariableField } from "@/components/variable-field";
import type { ProjectVariable } from "@/lib/projectVariables";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type MultipartEntry = {
  id: string;
  enabled: boolean;
  name: string;
  kind: "text" | "file";
  value?: string;
  fileName?: string;
  mimeType?: string;
  data?: string;
  size?: number;
};

const MAX_TOTAL_FILE_BYTES = 32 * 1024 * 1024;

function parseEntries(raw: string): MultipartEntry[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function newEntry(): MultipartEntry {
  return {
    id: crypto.randomUUID(),
    enabled: true,
    name: "",
    kind: "text",
    value: "",
  };
}

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("File read failed"));
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.readAsDataURL(file);
  });
}

export function MultipartBodyEditor({
  value,
  onChange,
  variables,
}: {
  value: string;
  onChange: (value: string) => void;
  variables: ProjectVariable[];
}) {
  const entries = parseEntries(value);
  const update = (next: MultipartEntry[]) => onChange(JSON.stringify(next));

  const setEntry = (index: number, patch: Partial<MultipartEntry>) =>
    update(
      entries.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    );

  const chooseFile = async (index: number, file?: File) => {
    if (!file) return;
    const otherBytes = entries.reduce(
      (total, entry, entryIndex) =>
        total + (entryIndex === index ? 0 : (entry.size ?? 0)),
      0,
    );
    if (otherBytes + file.size > MAX_TOTAL_FILE_BYTES) {
      toast.error("Attached files can total at most 32 MB per request.");
      return;
    }
    try {
      const data = await readFile(file);
      setEntry(index, {
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        data,
        size: file.size,
      });
    } catch {
      toast.error(`Could not read ${file.name}. Choose the file again.`);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 text-xs text-zinc-500">
        <Paperclip className="h-3.5 w-3.5" />
        Add text and file parts. Lightyear sets the multipart boundary
        automatically.
      </div>
      {entries.map((entry, index) => (
        <div
          key={entry.id || index}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="checkbox"
            checked={entry.enabled}
            onChange={(event) =>
              setEntry(index, { enabled: event.target.checked })
            }
            aria-label={`Enable form field ${entry.name || index + 1}`}
            className="accent-violet-500"
          />
          <VariableField
            value={entry.name}
            onChange={(name) => setEntry(index, { name })}
            variables={variables}
            ariaLabel="Multipart field name"
            placeholder="Field name"
            containerClassName="min-w-32 flex-1"
            className="h-8 bg-zinc-900 font-mono text-xs"
          />
          <Select
            value={entry.kind}
            onValueChange={(kind) =>
              setEntry(index, {
                kind: kind as MultipartEntry["kind"],
                ...(kind === "text"
                  ? { value: entry.value ?? "" }
                  : {
                      fileName: undefined,
                      mimeType: undefined,
                      data: undefined,
                      size: 0,
                    }),
              })
            }
          >
            <SelectTrigger className="h-8 w-24 bg-zinc-900 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="text">Text</SelectItem>
              <SelectItem value="file">File</SelectItem>
            </SelectContent>
          </Select>
          {entry.kind === "text" ? (
            <VariableField
              value={entry.value ?? ""}
              onChange={(fieldValue) => setEntry(index, { value: fieldValue })}
              variables={variables}
              ariaLabel={`Value for ${entry.name || `multipart field ${index + 1}`}`}
              placeholder="Value or {{variable}}"
              containerClassName="min-w-48 flex-[2]"
              className="h-8 bg-zinc-900 font-mono text-xs"
            />
          ) : (
            <label className="flex h-8 min-w-48 flex-[2] cursor-pointer items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-400 hover:text-zinc-200">
              <Upload className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {entry.fileName || "Choose file"}
              </span>
              {entry.size != null && entry.size > 0 && (
                <span className="shrink-0 text-[10px] text-zinc-500">
                  {(entry.size / 1024).toFixed(
                    entry.size < 1024 * 1024 ? 0 : 1,
                  )}{" "}
                  KB
                </span>
              )}
              <input
                type="file"
                className="sr-only"
                onChange={(event) => chooseFile(index, event.target.files?.[0])}
              />
            </label>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="Delete form field"
            className="text-zinc-500 hover:text-red-400"
            onClick={() =>
              update(entries.filter((_, entryIndex) => entryIndex !== index))
            }
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs"
        onClick={() => update([...entries, newEntry()])}
      >
        <Plus className="mr-1 h-3.5 w-3.5" /> Add form field
      </Button>
    </div>
  );
}
