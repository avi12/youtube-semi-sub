/**
 * For work only the newest of which may still change state: `begin` aborts the operation before it and returns the new
 * one's signal, checked (`signal.aborted`) after every await before writing, or handed to what can be cancelled
 */
export function createLatestOperation() {
  let controller: AbortController | null = null;

  return {
    begin() {
      controller?.abort();
      controller = new AbortController();
      return controller.signal;
    },
    cancel() {
      controller?.abort();
      controller = null;
    }
  };
}
