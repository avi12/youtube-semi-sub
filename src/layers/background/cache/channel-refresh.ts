import { fetchChannelUploads, withVideosTabDetails } from "#background/uploads/channel-uploads";
import { isUploadsWatched, isVideosTabRead } from "@/lib/schemas/semi-subscription";
import { createSerialQueue } from "@/lib/state/serial-queue";
import { channelCheckedAtItem, channelVideosItem, semiSubscriptionsItem } from "@/lib/storage";
import { MILLISECONDS_PER_MINUTE } from "@/lib/utils/time";

import { recordCheckedAt, storeUploads } from "./channel-cache";
import { mapWithConcurrency } from "./concurrency";

const MIN_REFRESH_INTERVAL_MS = 5 * MILLISECONDS_PER_MINUTE;
const MAX_CONCURRENT_FETCHES = 4;
export const UPLOADS_UNAVAILABLE_ERROR = "Couldn't load uploads from YouTube";

async function isRefreshDue(channelId: string) {
  const checkedAt = (await channelCheckedAtItem.getValue())[channelId] ?? 0;
  return Date.now() - checkedAt >= MIN_REFRESH_INTERVAL_MS;
}

/** A channel's uploads, with the Videos tab's details when they matter (`isVideosTabRead`) or an editor asks */
async function fetchUploadsForCache({
  channelId,
  isTabDetailNeeded
}: {
  channelId: string;
  isTabDetailNeeded: boolean;
}) {
  const uploads = await fetchChannelUploads(channelId);
  const subscription = (await semiSubscriptionsItem.getValue())[channelId];
  const isTabRead = isTabDetailNeeded || (!!subscription && isVideosTabRead(subscription));
  if (!uploads || !isTabRead) {
    return uploads;
  }

  return await withVideosTabDetails({
    uploads,
    knownVideos: (await channelVideosItem.getValue())[channelId]?.videos ?? []
  });
}

async function runRefresh({
  channelId,
  isForced,
  isTabDetailNeeded
}: Parameters<typeof fetchUploadsForCache>[0] & {
  isForced: boolean;
}) {
  const isDue = isForced || (await isRefreshDue(channelId));
  if (!isDue) {
    return {
      isDue,
      uploads: null
    };
  }

  const uploads = await fetchUploadsForCache({
    channelId,
    isTabDetailNeeded
  });
  if (uploads) {
    await storeUploads(uploads);
  }

  await recordCheckedAt(channelId);
  return {
    isDue,
    uploads
  };
}

const refreshQueueByChannel = new Map<string, ReturnType<typeof createSerialQueue>>();
const waitingRefreshes = new Map<string, ReturnType<typeof runRefresh>>();

/**
 * One refresh per channel at a time, from its throttle check to its store, so an older fetch is never stored after a
 * newer one. A request joins one like it that is still waiting for its turn, never one that started: that one may have
 * decided on a filter, or stored for a subscription, that has changed since
 */
function refreshUploads(request: Parameters<typeof runRefresh>[0]) {
  const { channelId, isForced, isTabDetailNeeded } = request;
  const key = [channelId, isForced, isTabDetailNeeded].join();
  const waiting = waitingRefreshes.get(key);
  if (waiting) {
    return waiting;
  }

  const enqueue = refreshQueueByChannel.get(channelId) ?? createSerialQueue();
  refreshQueueByChannel.set(channelId, enqueue);
  const refresh = enqueue(() => {
    waitingRefreshes.delete(key);
    return runRefresh(request);
  });
  waitingRefreshes.set(key, refresh);
  return refresh;
}

/**
 * Fetches the given semi-subscribed channels and caches what changed; unless forced, recently fetched ones are skipped.
 * Resolves to false when not a single due channel could be fetched (offline, or YouTube is down)
 */
export async function refreshChannels({ channelIds, isForced }: { channelIds: string[]; isForced: boolean }) {
  const refreshes = await mapWithConcurrency({
    items: channelIds,
    limit: MAX_CONCURRENT_FETCHES,
    task: channelId =>
      refreshUploads({
        channelId,
        isForced,
        isTabDetailNeeded: false
      })
  });
  const dueRefreshes = refreshes.filter(({ isDue }) => isDue);
  return dueRefreshes.length === 0 || dueRefreshes.some(({ uploads }) => uploads !== null);
}

export async function refreshAllChannels({ isForced }: Pick<Parameters<typeof refreshChannels>[0], "isForced">) {
  const subscriptions = await semiSubscriptionsItem.getValue();
  return await refreshChannels({
    channelIds: Object.values(subscriptions)
      .filter(isUploadsWatched)
      .map(subscription => subscription.channelId),
    isForced
  });
}

async function refreshSubscribedChannel(channelId: string) {
  const { uploads } = await refreshUploads({
    channelId,
    isForced: true,
    isTabDetailNeeded: true
  });
  // A failed refetch still serves what is cached, and a channel removed meanwhile what was fetched
  const cache = await channelVideosItem.getValue();
  return cache[channelId]?.videos ?? uploads?.videos;
}

async function previewChannel(channelId: string) {
  const uploads = await fetchUploadsForCache({
    channelId,
    isTabDetailNeeded: true
  });
  return uploads?.videos;
}

/**
 * A channel's uploads, unfiltered, with their lengths - an editor asks, and may add a length condition. Only a
 * semi-subscribed channel is cached - the dialog previews others first
 */
export async function refreshChannel(channelId: string) {
  const isSubscribed = Object.hasOwn(await semiSubscriptionsItem.getValue(), channelId);
  const videos = await (isSubscribed ? refreshSubscribedChannel(channelId) : previewChannel(channelId));
  if (!videos) {
    throw new Error(UPLOADS_UNAVAILABLE_ERROR);
  }

  return videos;
}
