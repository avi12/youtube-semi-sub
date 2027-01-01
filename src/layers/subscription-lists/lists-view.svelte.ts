import { listSemiSubscriptions } from "#subscription-lists/semi-channels";
import type { PageState } from "@/lib/messaging/page-messaging";
import { onPageState } from "@/lib/page/page-state";

let pageState = $state.raw<PageState | null>(null);
const subscriptions = $derived(listSemiSubscriptions(pageState));

/**
 * What every in-page list renders, derived from the page state: the semi-subscriptions, filtered and sorted (see
 * `listSemiSubscriptions`), and whether AI match is on, since AI filters show as paused while it's off
 */
export const listsView = {
  get subscriptions() {
    return subscriptions;
  },
  get isAiEnabled() {
    return pageState?.isAiEnabled ?? false;
  }
};

/** Runs before any list starts, so each list's own page state listener finds the view up to date */
export function startListsView() {
  onPageState(state => {
    pageState = state;
  });
}
