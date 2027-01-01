import { buildSemiGuideEntry } from "#subscription-lists/guide/data/semi-guide-entries";
import { listsView } from "#subscription-lists/lists-view.svelte";
import { listFilteredSubscribedChannelIds, listFollowedSubscriptions } from "#subscription-lists/semi-channels";

/** What the sidebar gets, the same for a guide response on its way in and the guide on the page */
export function readGuidePlacements() {
  return {
    entries: listFollowedSubscriptions(listsView.subscriptions).map(buildSemiGuideEntry),
    pinnedChannelIds: listFilteredSubscribedChannelIds(listsView.subscriptions)
  };
}
