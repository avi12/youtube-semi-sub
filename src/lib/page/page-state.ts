import { PageMessage, pageMessenger, type PageState, type PageStateSnapshot } from "@/lib/messaging/page-messaging";
import { createStore } from "@/lib/state/store";

// MAIN world: the read-only mirror of the extension state the ISOLATED bridge owns

const pageStateStore = createStore<PageState | null>(null);
let appliedRevision = -Infinity;

/** The answer to the startup request can arrive after a newer push, so only a newer snapshot is applied */
function applySnapshot(snapshot: PageStateSnapshot | null) {
  if (!snapshot || snapshot.revision <= appliedRevision) {
    return;
  }

  appliedRevision = snapshot.revision;
  pageStateStore.set(snapshot.state);
}

export function getPageState() {
  return pageStateStore.get();
}

/** Calls back with every new state, and immediately with the current one when it is already known */
export function onPageState(listener: (state: PageState) => void) {
  const stopListening = pageStateStore.subscribe(state => {
    if (state) {
      listener(state);
    }
  });
  const currentState = pageStateStore.get();
  if (currentState) {
    listener(currentState);
  }

  return stopListening;
}

/** Calls back once: with the current state when it is known already, else with the first one to arrive */
export function whenPageStateKnown(listener: (state: PageState) => void) {
  const currentState = pageStateStore.get();
  if (currentState) {
    listener(currentState);
    return;
  }

  const stopListening = onPageState(state => {
    stopListening();
    listener(state);
  });
}

export function initPageState() {
  pageMessenger.onMessage(PageMessage.PAGE_STATE_CHANGED, applySnapshot);
  // The bridge may not be listening yet; it also pushes the state once ready, so a lost request is harmless
  pageMessenger
    .sendMessage(PageMessage.GET_PAGE_STATE)
    .then(applySnapshot)
    .catch(() => {});
}
