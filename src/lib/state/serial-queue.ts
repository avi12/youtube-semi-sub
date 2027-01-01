/** Runs tasks strictly one after another, in the order they were added; a failed task doesn't hold up the next */
export function createSerialQueue() {
  let lastTask: Promise<unknown> = Promise.resolve();

  return function enqueue<Result>(task: () => Result | Promise<Result>) {
    const result = lastTask.then(task);
    lastTask = result.catch(() => {});
    return result;
  };
}
