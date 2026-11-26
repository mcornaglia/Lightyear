import { describe, expect, it } from "vitest";
import { buildExecutionQueues, defaultStages } from "./executionQueues";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
} from "./requestTimeout";
import { beginActiveExecution, listActiveExecutions } from "./activeExecutions";
import { createServer } from "node:http";
import { executeRequest } from "./runner";

describe("request timeout policy", () => {
  it("keeps APIs alive by default and supports manual cutoffs", () => {
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(0);
    expect(MAX_REQUEST_TIMEOUT_MS).toBe(2_147_483_647);
  });
});

describe("active editor executions", () => {
  it("keeps a target active until every concurrent execution finishes", () => {
    const finishFirst = beginActiveExecution(41, 7);
    const finishSecond = beginActiveExecution(41, 7);

    expect(listActiveExecutions()).toContainEqual({
      requestId: 41,
      instanceId: 7,
    });

    finishFirst();
    expect(listActiveExecutions()).toContainEqual({
      requestId: 41,
      instanceId: 7,
    });

    finishSecond();
    expect(listActiveExecutions()).not.toContainEqual({
      requestId: 41,
      instanceId: 7,
    });
  });
});

/** Default schema (list order), one call per step, flattened for assertions. */
const flatQueues = <T,>(ids: number[], requests: Map<number, T>, users: number, rounds: number) =>
  buildExecutionQueues(defaultStages(ids), requests, users, rounds).map((queue) => queue.flat());

describe("buildExecutionQueues", () => {
  it("supports 200 independent users running every API in every round", () => {
    const requests = new Map([[1, "first API"], [2, "second API"]]);
    const queues = flatQueues([1, 2], requests, 200, 2);

    expect(queues).toHaveLength(200);
    expect(queues.flat()).toHaveLength(800);
    expect(queues.every((queue) => queue.length === 4)).toBe(true);
    queues[0].pop();
    expect(queues[1]).toHaveLength(4);
  });

  it("caps user counts above 200 and keeps the minimum at one", () => {
    const requests = new Map([[1, "API"]]);
    expect(flatQueues([1], requests, 201, 1)).toHaveLength(200);
    expect(flatQueues([1], requests, 0, 1)).toEqual([["API"]]);
  });

  it("runs every API for every user in every round", () => {
    const requests = new Map([
      [1, "first API"],
      [2, "second API"],
    ]);

    const queues = flatQueues([1, 2], requests, 5, 5);

    expect(queues).toHaveLength(5);
    expect(queues.flat()).toHaveLength(50);
    expect(queues.every((queue) => queue.length === 10)).toBe(true);
    expect(queues[0]).toEqual([
      "first API",
      "second API",
      "first API",
      "second API",
      "first API",
      "second API",
      "first API",
      "second API",
      "first API",
      "second API",
    ]);
  });

  it("skips deleted APIs without changing the number of user queues", () => {
    const queues = flatQueues([1, 99], new Map([[1, "API"]]), 3, 2);

    expect(queues).toEqual([
      ["API", "API"],
      ["API", "API"],
      ["API", "API"],
    ]);
  });
});

describe("request payload execution", () => {
  it("interpolates project variables and sends multipart text and file parts", async () => {
    let received:
      | {
          url: string;
          headers: Record<string, string | string[] | undefined>;
          body: string;
        }
      | undefined;
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      request.on("end", () => {
        received = {
          url: request.url ?? "",
          headers: request.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        response.statusCode = 204;
        response.end();
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    try {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test port");
      const outcome = await executeRequest(
        {
          method: "POST",
          url: `http://127.0.0.1:${address.port}/users/{{userId}}`,
          headers: JSON.stringify([
            { key: "X-Project", value: "{{projectName}}", enabled: true },
          ]),
          bodyType: "multipart",
          body: JSON.stringify([
            {
              enabled: true,
              name: "caption",
              kind: "text",
              value: "User {{userId}}",
            },
            {
              enabled: true,
              name: "asset",
              kind: "file",
              fileName: "hello-{{userId}}.txt",
              mimeType: "text/plain",
              data: "aGVsbG8=",
              size: 5,
            },
          ]),
          timeoutMs: 5_000,
          authType: "none",
          bearerToken: null,
          basicUsername: null,
          basicPassword: null,
          authScope: null,
        },
        [
          { key: "userId", value: "42", enabled: true },
          { key: "projectName", value: "Lightyear", enabled: true },
        ],
      );

      expect(outcome.statusCode).toBe(204);
      expect(received?.url).toBe("/users/42");
      expect(received?.headers["x-project"]).toBe("Lightyear");
      expect(received?.headers["content-type"]).toMatch(
        /^multipart\/form-data; boundary=/,
      );
      expect(received?.body).toContain('name="caption"');
      expect(received?.body).toContain("User 42");
      expect(received?.body).toContain('filename="hello-42.txt"');
      expect(received?.body).toContain("hello");
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
