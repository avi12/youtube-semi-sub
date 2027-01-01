import type { ChannelUploads } from "#background/uploads/channel-uploads";
import { countAiVerdicts, pruneAiVerdicts } from "@/lib/filter/ai-verdicts";
import type { ChannelVideosCache } from "@/lib/schemas/feed-video";
import type { SemiSubscriptions } from "@/lib/schemas/semi-subscription";
import {
  aiVerdictsItem,
  channelCheckedAtItem,
  channelVideosItem,
  mutateStorageItem,
  semiSubscriptionsItem,
  type StorageItem
} from "@/lib/storage";

import { isVideoListUnchanged, mergeChannelVideos } from "./merge-channel-videos";

/** The very same record when there is nothing to drop, so a mutation returning it writes nothing */
function keepSubscribedChannels<Value>({
  record,
  subscriptions
}: {
  record: Record<string, Value>;
  subscriptions: SemiSubscriptions;
}) {
  const isNothingToDrop = Object.keys(record).every(channelId => Object.hasOwn(subscriptions, channelId));
  if (isNothingToDrop) {
    return record;
  }

  const kept: Record<string, Value> = {};
  for (const channelId of Object.keys(record)) {
    const value = record[channelId];
    const isKept = value !== undefined && Object.hasOwn(subscriptions, channelId);
    if (isKept) {
      kept[channelId] = value;
    }
  }
  return kept;
}

/** The cache with a fetch folded in, minus what is no longer semi-subscribed - the very same object when nothing changed */
function applyUploads({
  cache,
  uploads,
  subscriptions,
  now
}: {
  cache: ChannelVideosCache;
  uploads: ChannelUploads;
  subscriptions: SemiSubscriptions;
  now: number;
}) {
  const kept = keepSubscribedChannels({
    record: cache,
    subscriptions
  });
  const isSubscribed = Object.hasOwn(subscriptions, uploads.channelId);
  if (!isSubscribed) {
    return kept;
  }

  const entry = kept[uploads.channelId];
  const previous = entry?.videos ?? [];
  const videos = mergeChannelVideos({
    previous,
    uploads
  });
  const isUnchanged =
    entry !== undefined &&
    isVideoListUnchanged({
      previous,
      next: videos
    });
  if (isUnchanged) {
    return kept;
  }

  return {
    ...kept,
    [uploads.channelId]: {
      fetchedAt: now,
      videos
    }
  };
}

// Every mutator here reads the semi-subscriptions in its own turn: a channel removed meanwhile is never cached again,
// and one added meanwhile keeps what was just cached for it

export function storeUploads(uploads: ChannelUploads) {
  return mutateStorageItem({
    item: channelVideosItem,
    mutator: async cache =>
      applyUploads({
        cache,
        uploads,
        subscriptions: await semiSubscriptionsItem.getValue(),
        now: Date.now()
      })
  });
}

export function recordCheckedAt(channelId: string) {
  return mutateStorageItem({
    item: channelCheckedAtItem,
    async mutator(checkedAtByChannel) {
      const subscriptions = await semiSubscriptionsItem.getValue();
      const kept = keepSubscribedChannels({
        record: checkedAtByChannel,
        subscriptions
      });
      const isSubscribed = Object.hasOwn(subscriptions, channelId);
      if (!isSubscribed) {
        return kept;
      }

      return {
        ...kept,
        [channelId]: Date.now()
      };
    }
  });
}

function pruneItem<Value>(item: StorageItem<Record<string, Value>>) {
  return mutateStorageItem({
    item,
    mutator: async record =>
      keepSubscribedChannels({
        record,
        subscriptions: await semiSubscriptionsItem.getValue()
      })
  });
}

function pruneVerdicts() {
  return mutateStorageItem({
    item: aiVerdictsItem,
    async mutator(aiVerdicts) {
      const [subscriptions, channelVideos] = await Promise.all([
        semiSubscriptionsItem.getValue(),
        channelVideosItem.getValue()
      ]);
      const pruned = pruneAiVerdicts({
        aiVerdicts,
        subscriptions,
        channelVideos
      });
      const isNothingDropped = countAiVerdicts(pruned) === countAiVerdicts(aiVerdicts);
      return isNothingDropped ? aiVerdicts : pruned;
    }
  });
}

/** Drops cached data of channels that are no longer semi-subscribed, and AI verdicts no filter can use anymore */
export async function pruneChannelCaches() {
  await Promise.all([pruneItem(channelVideosItem), pruneItem(channelCheckedAtItem)]);
  // After the channel caches, since a verdict is kept only for a video still cached
  await pruneVerdicts();
}
