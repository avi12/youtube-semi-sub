// www.youtube.com (Polymer) fires yt-navigate-start/-finish; m.youtube.com fires state-navigatestart/-end
const NAVIGATION_START_EVENTS = ["yt-navigate-start", "state-navigatestart"] as const;
const NAVIGATION_FINISH_EVENTS = ["yt-navigate-finish", "state-navigateend"] as const;

/** Calls back as every YouTube SPA navigation starts, with the event that names its destination */
export function onYouTubeNavigateStart(callback: (event: Event) => void) {
  for (const eventName of NAVIGATION_START_EVENTS) {
    document.addEventListener(eventName, callback);
    addEventListener(eventName, callback);
  }
}

/**
 * Calls back after every YouTube SPA navigation, once per URL change. Going back or forward calls back twice: the URL
 * changes at once (popstate) while the page still holds the data of the one being left, so its finish counts as well -
 * each step's own, when several are taken before the first one finished
 */
export function onYouTubeNavigate(callback: () => void) {
  let lastHref = "";
  let awaitedFinishCount = 0;
  let lastFinish: Event | null = null;

  function handleFinish(event: Event) {
    // One event, heard on the document and again on the window
    const isHeardAlready = event === lastFinish;
    lastFinish = event;
    const isHandled = isHeardAlready || (location.href === lastHref && awaitedFinishCount === 0);
    if (isHandled) {
      return;
    }

    lastHref = location.href;
    awaitedFinishCount = Math.max(0, awaitedFinishCount - 1);
    callback();
  }

  function handleHistoryStep() {
    const isSameUrl = location.href === lastHref;
    if (isSameUrl) {
      return;
    }

    lastHref = location.href;
    awaitedFinishCount++;
    callback();
  }

  for (const eventName of NAVIGATION_FINISH_EVENTS) {
    document.addEventListener(eventName, handleFinish);
    addEventListener(eventName, handleFinish);
  }

  addEventListener("popstate", handleHistoryStep);
  return () => {
    for (const eventName of NAVIGATION_FINISH_EVENTS) {
      document.removeEventListener(eventName, handleFinish);
      removeEventListener(eventName, handleFinish);
    }

    removeEventListener("popstate", handleHistoryStep);
  };
}
