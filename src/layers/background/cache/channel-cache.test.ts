import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { getAiFilterKey } from "@/lib/filter/ai-filter-key";
import { type AiFilter, DEFAULT_TITLE_FILTER, FilterKind } from "@/lib/filter/schema/video-filter-schema";
import type { FeedVideo } from "@/lib/schemas/feed-video";
import type { SemiSubscription, SemiSubscriptions } from "@/lib/schemas/semi-subscription";
import {
  aiVerdictsItem,
  channelCheckedAtItem,
  channelVideosItem,
  mutateStorageItem,
  semiSubscriptionsItem,
  type StorageItem
} from "@/lib/storage";

import { pruneChannelCaches } from "./channel-cache";

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const OTHER_CHANNEL_ID = "UCXuqSBlHAE6Xw-yeJA0Tunw";
const VIDEO_ID = "QVv3mQzlrN0";
const SETTLE_TURNS = 20;

const AI_FILTER: AiFilter = {
  kind: FilterKind.AI_MATCH,
  description: "only reviews"
};

const VIDEO: FeedVideo = {
  videoId: VIDEO_ID,
  channelId: CHANNEL_ID,
  channelTitle: "Channel",
  title: "Video",
  publishedAt: 0,
  thumbnailUrl: "https://i.ytimg.com/vi/QVv3mQzlrN0/hqdefault.jpg",
  isShort: false
};

function createSubscriptions({
  channelIds,
  followFilter = DEFAULT_TITLE_FILTER
}: Partial<Pick<SemiSubscription, "followFilter">> & {
  channelIds: string[];
}) {
  const subscriptions: SemiSubscriptions = {};
  for (const channelId of channelIds) {
    subscriptions[channelId] = {
      channelId,
      title: "Channel",
      followFilter,
      createdAt: 0,
      hideFilter: DEFAULT_TITLE_FILTER,
      isSubscribed: false
    };
  }
  return subscriptions;
}

/** Lets everything that isn't held by a gate run to its end */
async function settle() {
  for (let i = 0; i < SETTLE_TURNS; i++) {
    await new Promise(resolve => setTimeout(resolve));
  }
}

/** Holds every later write of an item back until `release` */
function holdItem<Value>(item: StorageItem<Value>) {
  const gate = Promise.withResolvers<void>();
  const held = mutateStorageItem({
    item,
    async mutator(value) {
      await gate.promise;
      return value;
    }
  });
  return {
    async release() {
      gate.resolve();
      await held;
    }
  };
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe("pruneChannelCaches", () => {
  it("drops channels that are no longer semi-subscribed", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions({ channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] }));
    await channelVideosItem.setValue({
      [CHANNEL_ID]: {
        fetchedAt: 1,
        videos: []
      },
      [OTHER_CHANNEL_ID]: {
        fetchedAt: 1,
        videos: []
      }
    });
    await semiSubscriptionsItem.setValue(createSubscriptions({ channelIds: [CHANNEL_ID] }));
    await pruneChannelCaches();

    expect(Object.keys(await channelVideosItem.getValue())).toEqual([CHANNEL_ID]);
  });

  it("drops AI verdicts of filters no longer in use and of videos no longer cached", async () => {
    const key = getAiFilterKey(AI_FILTER);
    await semiSubscriptionsItem.setValue(
      createSubscriptions({
        channelIds: [CHANNEL_ID],
        followFilter: AI_FILTER
      })
    );
    await channelVideosItem.setValue({
      [CHANNEL_ID]: {
        fetchedAt: 1,
        videos: [VIDEO]
      }
    });
    await aiVerdictsItem.setValue({
      [key]: {
        QVv3mQzlrN0: true,
        zzzzzzzzzzz: false
      },
      [getAiFilterKey({ description: "an old filter" })]: {
        QVv3mQzlrN0: true
      }
    });
    await pruneChannelCaches();

    expect(await aiVerdictsItem.getValue()).toEqual({
      [key]: {
        QVv3mQzlrN0: true
      }
    });
  });

  it("keeps what was cached for a channel added while the prune waited its turn", async () => {
    const entry = {
      fetchedAt: 1,
      videos: []
    };
    await channelVideosItem.setValue({
      [OTHER_CHANNEL_ID]: entry
    });
    await channelCheckedAtItem.setValue({
      [OTHER_CHANNEL_ID]: 1
    });
    const channelVideos = holdItem(channelVideosItem);
    const prune = pruneChannelCaches();
    await settle();
    await semiSubscriptionsItem.setValue(createSubscriptions({ channelIds: [OTHER_CHANNEL_ID] }));
    await channelVideos.release();
    await prune;

    expect(await channelVideosItem.getValue()).toEqual({
      [OTHER_CHANNEL_ID]: entry
    });
  });

  it("keeps the verdicts of a channel saved and cached while the prune waited its turn", async () => {
    const verdicts = {
      [getAiFilterKey(AI_FILTER)]: {
        [VIDEO_ID]: true
      }
    };
    await aiVerdictsItem.setValue(verdicts);
    const aiVerdicts = holdItem(aiVerdictsItem);
    const prune = pruneChannelCaches();
    await settle();
    await semiSubscriptionsItem.setValue(
      createSubscriptions({
        channelIds: [CHANNEL_ID],
        followFilter: AI_FILTER
      })
    );
    await channelVideosItem.setValue({
      [CHANNEL_ID]: {
        fetchedAt: 1,
        videos: [VIDEO]
      }
    });
    await aiVerdicts.release();
    await prune;

    expect(await aiVerdictsItem.getValue()).toEqual(verdicts);
  });
});
