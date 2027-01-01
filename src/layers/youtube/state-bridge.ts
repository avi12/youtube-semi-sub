import { showChangeFailure } from "#dialog";
import type { ContentScriptContext } from "#imports";
import { selectHiddenVideoIds } from "@/lib/filter/title-filter";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import { PageMessage, pageMessenger, type PageState, type PageStateSnapshot } from "@/lib/messaging/page-messaging";
import { videosByChannelFromCache } from "@/lib/schemas/feed-video";
import type { StoredState } from "@/lib/schemas/stored-state";
import { removeSemiSubscription, setSemiSubscriptionSubscribed } from "@/lib/semi-subscription-storage";
import { subscribeToStoredState } from "@/lib/storage";
import { prefersReducedMotion } from "@/lib/utils/motion";

// ISOLATED world: the only page-side context with storage access. It owns the state the MAIN world mirrors

/** A coarse clock reads the same for two states in a row, and the page would drop the second as no newer */
const MIN_REVISION_STEP = 1;

let currentSnapshot: PageStateSnapshot | null = null;

function derivePageState({
  isExtensionEnabled,
  isAnimationsEnabled,
  isAiEnabled,
  subscriptions,
  channelVideos,
  aiVerdicts
}: StoredState) {
  const filterInput = {
    subscriptions,
    videosByChannel: videosByChannelFromCache(channelVideos),
    aiVerdicts,
    isAiEnabled
  };
  const state: PageState = {
    isExtensionEnabled,
    isAnimationsEnabled: isAnimationsEnabled && !prefersReducedMotion(),
    isAiEnabled,
    subscriptions,
    aiVerdicts,
    followedUploads: Object.values(subscriptions).flatMap(subscription => {
      const isFollowed = subscription && !subscription.isSubscribed;
      return isFollowed ? (filterInput.videosByChannel[subscription.channelId] ?? []) : [];
    }),
    hiddenVideoIds: selectHiddenVideoIds(filterInput)
  };
  return state;
}

function publishPageState(storedState: StoredState) {
  currentSnapshot = {
    // The page's own clock, so a bridge that replaces this one in the same page carries on from it
    revision: Math.max(performance.now(), (currentSnapshot?.revision ?? 0) + MIN_REVISION_STEP),
    state: derivePageState(storedState)
  };
  pageMessenger.sendMessage(PageMessage.PAGE_STATE_CHANGED, currentSnapshot).catch(() => {});
}

export function startStateBridge(context: Pick<ContentScriptContext, "onInvalidated">) {
  const stopListeners = [
    pageMessenger.onMessage(PageMessage.GET_PAGE_STATE, () => currentSnapshot),
    // Subscribing switches the channel to hiding; unsubscribing switches it back to following
    pageMessenger.onMessage(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, async change => {
      await setSemiSubscriptionSubscribed(change);
    }),
    pageMessenger.onMessage(PageMessage.SEMI_UNSUBSCRIBE, async ({ channelId }) => {
      await removeSemiSubscription(channelId).catch(showChangeFailure);
    }),
    subscribeToStoredState(publishPageState)
  ];
  // The bridge that replaces this one answers from then on
  for (const stopListening of stopListeners) {
    context.onInvalidated(stopListening);
  }

  sendMessage(MessageType.REFRESH_STALE_CHANNELS).catch(() => {});
}
