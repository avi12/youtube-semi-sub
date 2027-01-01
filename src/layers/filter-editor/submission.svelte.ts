enum SubmissionStatus {
  IDLE = "idle",
  RUNNING = "running",
  FAILED = "failed"
}

/**
 * The save or removal of the form around a `FilterEditor`: one at a time, and its failure shown until the next try.
 * The form calls `dispose` when it goes away, since what it submitted may still be running then; a failure it can't show
 * any more goes to `onUnseenFailure`
 */
export function createSubmission({ onUnseenFailure }: { onUnseenFailure?: () => void } = {}) {
  let status = $state(SubmissionStatus.IDLE);
  let isDisposed = false;

  return {
    get isRunning() {
      return status === SubmissionStatus.RUNNING;
    },
    get isFailed() {
      return status === SubmissionStatus.FAILED;
    },
    /** Resolves to whether the task succeeded with its form still there, so the form may close itself */
    async run(task: () => Promise<void>) {
      if (status === SubmissionStatus.RUNNING) {
        return false;
      }

      status = SubmissionStatus.RUNNING;
      const isDone = await task().then(
        () => true,
        () => false
      );
      if (isDisposed) {
        if (!isDone) {
          onUnseenFailure?.();
        }

        return false;
      }

      status = isDone ? SubmissionStatus.IDLE : SubmissionStatus.FAILED;
      return isDone;
    },
    dispose() {
      isDisposed = true;
    }
  };
}
