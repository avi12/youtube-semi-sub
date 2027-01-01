/**
 * One value with one owner: read with `get`, replaced with `set`, followed with `subscribe`. Every listener sees every
 * value, in the order they were set - a `set` made by a listener is delivered after the one being delivered, and one that
 * throws keeps neither the other listeners nor the later values from arriving
 */
export function createStore<T>(initialValue: T) {
  const listeners = new Set<(value: T) => void>();
  const undelivered: T[] = [];
  let current = initialValue;
  let isDelivering = false;

  function tellListeners(value: T) {
    // A copy, so one that starts listening meanwhile waits for the next value
    for (const listener of new Set(listeners)) {
      if (!listeners.has(listener)) {
        continue;
      }

      try {
        listener(value);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function deliver() {
    isDelivering = true;
    // Grows while it is walked when a listener sets another value
    for (const value of undelivered) {
      tellListeners(value);
    }
    undelivered.length = 0;
    isDelivering = false;
  }

  return {
    get() {
      return current;
    },
    /** Setting the value it already holds tells no one */
    set(value: T) {
      if (Object.is(value, current)) {
        return;
      }

      current = value;
      undelivered.push(value);

      if (!isDelivering) {
        deliver();
      }
    },
    /** Calls back with every later value; returns the function that stops it */
    subscribe(listener: (value: T) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}
