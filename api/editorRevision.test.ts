import { describe, expect, it } from "vitest";
import superjson from "superjson";
import { editorRevision } from "@/lib/request-items";

// Mock rows only: the editor must keep unsaved edits across refetches and reload only on a real save.
const request = { id: 7, name: "Mock list", updatedAt: new Date("2026-01-01T10:00:00Z") };
const instance = { id: 3, name: "Mock instance", updatedAt: new Date("2026-01-01T11:00:00Z") };
const refetch = <T>(row: T): T => superjson.parse(superjson.stringify(row));

describe("request editor revision", () => {
  it("stays the same when a refetch returns new Date objects for unchanged rows", () => {
    const again = refetch(request);
    expect(again.updatedAt).not.toBe(request.updatedAt);
    expect(editorRevision(7, null, again)).toBe(editorRevision(7, null, request));
    expect(editorRevision(7, 3, refetch(request), refetch(instance))).toBe(editorRevision(7, 3, request, instance));
  });

  it("changes on a save or when another request or instance opens", () => {
    const saved = { ...request, updatedAt: new Date("2026-01-01T10:05:00Z") };
    expect(editorRevision(7, null, saved)).not.toBe(editorRevision(7, null, request));
    expect(editorRevision(8, null, request)).not.toBe(editorRevision(7, null, request));
    expect(editorRevision(7, 3, request, instance)).not.toBe(editorRevision(7, null, request));
  });
});
