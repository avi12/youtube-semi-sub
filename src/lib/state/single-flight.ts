/** Shares one running task per key: a call for a key that is already running joins it instead of starting another */
export function createSingleFlight<Result>() {
  const runningByKey = new Map<string, Promise<Result>>();

  return function share({ key, task }: { key: string; task: () => Promise<Result> }) {
    const running = runningByKey.get(key);
    if (running) {
      return running;
    }

    const started = task().finally(() => runningByKey.delete(key));
    runningByKey.set(key, started);
    return started;
  };
}
