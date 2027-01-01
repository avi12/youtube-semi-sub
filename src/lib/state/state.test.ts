import { describe, expect, it, vi } from "vitest";

import { createCoalescedRunner } from "./coalesced-runner";
import { createLatestOperation } from "./latest-operation";
import { createSerialQueue } from "./serial-queue";
import { createSingleFlight } from "./single-flight";
import { createStore } from "./store";

describe("createStore", () => {
  it("tells every listener each value in order, also when a listener sets another", () => {
    const store = createStore(0);
    const seen: number[] = [];
    store.subscribe(value => {
      if (value === 1) {
        store.set(2);
      }
    });
    store.subscribe(value => seen.push(value));

    store.set(1);
    expect(seen).toEqual([1, 2]);
    expect(store.get()).toBe(2);
  });

  it("stays quiet for the same value and for a listener that stopped", () => {
    const store = createStore("same");
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.set("same");
    stop();
    store.set("other");
    expect(listener).not.toHaveBeenCalled();
  });

  it("delivers to every listener, and every later value, when one throws", () => {
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createStore(0);
    store.subscribe(value => {
      if (value === 1) {
        store.set(2);
        throw new Error("failed");
      }
    });
    const seen: number[] = [];
    store.subscribe(value => seen.push(value));

    store.set(1);
    store.set(3);
    expect(seen).toEqual([1, 2, 3]);
    expect(logError).toHaveBeenCalledTimes(1);
    logError.mockRestore();
  });
});

describe("createCoalescedRunner", () => {
  it("never overlaps, and turns a burst into one more run", async () => {
    const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const task = vi.fn(() => gates[task.mock.calls.length - 1]?.promise ?? Promise.resolve());
    const run = createCoalescedRunner(task);

    const settled = run();
    await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(1));
    void run();
    void run();
    expect(task).toHaveBeenCalledTimes(1);

    gates[0]?.resolve();
    gates[1]?.resolve();
    await settled;
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("runs again for a call made the moment a run settled", async () => {
    const task = vi.fn(() => Promise.resolve());
    const run = createCoalescedRunner(task);
    await run().then(() => run());
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("still does the rerun asked for while a run failed", async () => {
    const task = vi.fn(() => Promise.resolve());
    const run = createCoalescedRunner(task);
    task.mockImplementationOnce(() => {
      void run();
      return Promise.reject(new Error("failed"));
    });
    await expect(run()).resolves.toBeUndefined();
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("can run again after a task that threw before returning a promise", async () => {
    const task = vi.fn(() => Promise.resolve());
    task.mockImplementationOnce(() => {
      throw new Error("failed");
    });
    const run = createCoalescedRunner(task);
    await expect(run()).rejects.toThrow("failed");
    await run();
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("rejects when the last run failed, and can run again", async () => {
    const task = vi.fn(() => Promise.resolve());
    const run = createCoalescedRunner(task);
    task.mockRejectedValueOnce(new Error("failed"));
    await expect(run()).rejects.toThrow("failed");
    await expect(run()).resolves.toBeUndefined();
  });
});

describe("createSerialQueue", () => {
  it("runs tasks in order, past a failed one", async () => {
    const enqueue = createSerialQueue();
    const gate = Promise.withResolvers<void>();
    const order: string[] = [];
    const first = enqueue(async () => {
      await gate.promise;
      order.push("first");
      throw new Error("failed");
    });
    const second = enqueue(() => order.push("second"));

    gate.resolve();
    await expect(first).rejects.toThrow("failed");
    await second;
    expect(order).toEqual(["first", "second"]);
  });
});

describe("createSingleFlight", () => {
  it("joins a running task of the same key only", async () => {
    const share = createSingleFlight<string>();
    const task = vi.fn(() => Promise.resolve("done"));
    await Promise.all([
      share({
        key: "one",
        task
      }),
      share({
        key: "one",
        task
      }),
      share({
        key: "two",
        task
      })
    ]);
    expect(task).toHaveBeenCalledTimes(2);

    await share({
      key: "one",
      task
    });
    expect(task).toHaveBeenCalledTimes(3);
  });
});

describe("createLatestOperation", () => {
  it("aborts the operation before the newest, and the newest on cancel", () => {
    const operation = createLatestOperation();
    const first = operation.begin();
    const second = operation.begin();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);

    operation.cancel();
    expect(second.aborted).toBe(true);
  });
});
