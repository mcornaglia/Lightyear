import { afterEach, describe, expect, it, vi } from "vitest";
import { executeUserQueues } from "./executionQueues";

afterEach(() => vi.useRealTimers());

describe("suite test modes", () => {
  it("starts all concurrent users before any finishes", async () => {
    const started: number[] = [];
    const release: (() => void)[] = [];
    const execution = executeUserQueues([[1], [2], [3]], "concurrent", 1000, async (_, user) => {
      started.push(user);
      await new Promise<void>((resolve) => release.push(resolve));
    });
    expect(started).toEqual([0, 1, 2]);
    release.forEach((resolve) => resolve());
    await execution;
  });

  it("waits for each complete user queue in sequential mode", async () => {
    const events: string[] = [];
    await executeUserQueues([[1, 2], [1, 2]], "sequential", 0, async (queue, user) => {
      for (const api of queue) {
        events.push(`${user}:${api}`);
        await Promise.resolve();
      }
    });
    expect(events).toEqual(["0:1", "0:2", "1:1", "1:2"]);
  });

  it("ramps users at the configured delay even while earlier users are busy", async () => {
    vi.useFakeTimers();
    const started: number[] = [];
    const execution = executeUserQueues([[1], [1], [1]], "ramp", 1500, async (_, user) => {
      started.push(user);
      await new Promise<void>((resolve) => setTimeout(resolve, 10000));
    });
    expect(started).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1499);
    expect(started).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toEqual([0, 1]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(started).toEqual([0, 1, 2]);
    await vi.runAllTimersAsync();
    await execution;
  });
});

describe("execution schema", () => {
  it("expands parallel pairs, sequential repeats and rounds into steps", async () => {
    const { buildExecutionQueues } = await import("./executionQueues");
    const reqs = new Map([[1, "a"], [2, "b"], [3, "c"]]);
    const queues = buildExecutionQueues(
      [
        { itemIds: [1, 2], mode: "parallel", repeat: 1 },
        { itemIds: [3, 99], mode: "sequential", repeat: 3 },
      ],
      reqs, 2, 2,
    );
    const once = [["a", "b"], ["c"], ["c"], ["c"]];
    expect(queues).toEqual([[...once, ...once], [...once, ...once]]);
  });
});
