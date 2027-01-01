/**
 * Runs a task that catches up with the current state, one run at a time. A call during a run asks for one more run after
 * it, however many calls there were, so the last run always starts after the last call. Resolves once nothing is left
 * to run; rejects when the last run failed
 */
export function createCoalescedRunner(task: () => Promise<void>) {
  let currentRun: Promise<void> | null = null;
  let isRerunNeeded = false;

  async function runUntilSettled() {
    for (;;) {
      isRerunNeeded = false;
      let failure: { error: unknown } | null = null;
      try {
        await task();
      } catch (error) {
        // One thrown before the task's promise exists is caught too, or this run would stay the current one forever
        failure = { error };
      }

      if (isRerunNeeded) {
        continue;
      }

      // Cleared in the same turn as the check above: a call in between would ask a finished run for a rerun
      currentRun = null;

      if (failure) {
        throw failure.error;
      }

      return;
    }
  }

  return function run() {
    if (currentRun) {
      isRerunNeeded = true;
      return currentRun;
    }

    // Started a turn later, so a task that asks for a rerun right away finds its own run
    currentRun = Promise.resolve().then(runUntilSettled);
    return currentRun;
  };
}
