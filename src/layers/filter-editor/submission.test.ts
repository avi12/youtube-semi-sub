import { describe, expect, it, vi } from "vitest";

import { createSubmission } from "./submission.svelte";

describe("createSubmission", () => {
  it("ignores a second submit while one runs", async () => {
    const gate = Promise.withResolvers<void>();
    const task = vi.fn(() => gate.promise);
    const submission = createSubmission();

    const first = submission.run(task);
    expect(submission.isRunning).toBe(true);
    await expect(submission.run(task)).resolves.toBe(false);
    expect(task).toHaveBeenCalledTimes(1);

    gate.resolve();
    await expect(first).resolves.toBe(true);
    expect(submission.isRunning).toBe(false);
  });

  it("shows a failure until the next try", async () => {
    const submission = createSubmission();
    await expect(submission.run(() => Promise.reject(new Error("failed")))).resolves.toBe(false);
    expect(submission.isFailed).toBe(true);

    await expect(submission.run(() => Promise.resolve())).resolves.toBe(true);
    expect(submission.isFailed).toBe(false);
  });

  it("doesn't tell a form that closed meanwhile to close", async () => {
    const gate = Promise.withResolvers<void>();
    const submission = createSubmission();
    const saved = submission.run(() => gate.promise);
    submission.dispose();
    gate.resolve();
    await expect(saved).resolves.toBe(false);
  });

  it("hands on a failure its closed form can't show, but not a success", async () => {
    const onUnseenFailure = vi.fn();
    const submission = createSubmission({ onUnseenFailure });
    const failing = Promise.withResolvers<void>();
    const run = submission.run(() => failing.promise);
    submission.dispose();
    failing.reject(new Error("Background gone"));
    await run;
    expect(onUnseenFailure).toHaveBeenCalledOnce();

    const other = createSubmission({ onUnseenFailure });
    const succeeding = other.run(async () => {});
    other.dispose();
    await succeeding;
    expect(onUnseenFailure).toHaveBeenCalledOnce();
  });
});
