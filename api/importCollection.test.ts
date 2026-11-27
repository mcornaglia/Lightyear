import { describe, expect, it } from "vitest";
import { parseCollectionJson } from "./importCollection";

describe("native collection import", () => {
  it("keeps the nested folder path of each request", () => {
    const parsed = parseCollectionJson(JSON.stringify({
      name: "Shop",
      requests: [
        { name: "a", url: "/a", folderPath: [{ name: "Orders", type: "topic" }, { name: "Admin", type: "folder" }, { name: "Bulk", type: "topic" }] },
        { name: "b", url: "/b", folder: "Legacy" },
      ],
    }));
    expect(parsed.requests[0].folderPath).toEqual([
      { name: "Orders", type: "topic" },
      { name: "Admin", type: "folder" },
      { name: "Bulk", type: "folder" },
    ]);
    expect(parsed.requests[0].folder).toBe("Orders / Admin / Bulk");
    expect(parsed.requests[1].folderPath).toEqual([]);
    expect(parsed.requests[1].folder).toBe("Legacy");
  });
});
