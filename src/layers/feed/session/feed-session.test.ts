import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ChannelNativesNamespace from "#feed/channel-natives";
import { CHANNEL_ID, desktopFeedItem, feedVideo, richItem, videoId } from "#feed/fixtures/feed-fixtures";
import {
  AI_FILTER,
  type FeedSession,
  findNativeRendererByTitle,
  KEEP_FILTER,
  nativeTitles,
  officialSubscriptions,
  OTHER_CHANNEL_ID,
  pageState,
  PUBLISHED,
  semiChannelItem,
  startSession
} from "#feed/fixtures/session-fixtures";
import { getAiFilterKey } from "@/lib/filter/ai-filter-key";
import { FilterKind } from "@/lib/filter/schema/video-filter-schema";
import type { PageState } from "@/lib/messaging/page-messaging";

vi.mock("#channel-button", () => ({
  readOfficialSubscription: (channelId: string) => officialSubscriptions.get(channelId)
}));

vi.mock("#feed/channel-natives", async importOriginal => ({
  ...(await importOriginal<typeof ChannelNativesNamespace>()),
  findNativeRenderer: findNativeRendererByTitle
}));

/** The cached upload the filter passed; its tile's title doesn't say so, only the cache does */
const CACHED_PASSING_VIDEO = {
  ...feedVideo({
    index: 1,
    hours: 2
  }),
  title: "Keep: the cached title passes"
};

let session: FeedSession;

beforeEach(async () => {
  session = await startSession();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a semi-subscription switched to hiding by an official subscription", () => {
  it("leaves the videos it inserted to YouTube instead of taking them out", () => {
    session.trackSubscriptionTransitions(
      pageState({
        isSubscribed: false,
        followedUploads: [CACHED_PASSING_VIDEO]
      })
    );
    session.recordFeedChange({
      insertedIds: [CACHED_PASSING_VIDEO.videoId],
      removedIds: []
    });

    const subscribed = pageState({
      isSubscribed: true,
      followedUploads: []
    });
    session.trackSubscriptionTransitions(subscribed);
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 1 })],
        state: subscribed
      })
    ).toEqual(new Set());
  });
});

describe("a semi-subscription switched back to following by an official unsubscribe", () => {
  function resume(overrides: Omit<Parameters<typeof pageState>[0], "isSubscribed" | "followedUploads"> = {}) {
    session.trackSubscriptionTransitions(
      pageState({
        ...overrides,
        isSubscribed: true,
        followedUploads: []
      })
    );
    const resumed = pageState({
      ...overrides,
      isSubscribed: false,
      followedUploads: [CACHED_PASSING_VIDEO]
    });
    session.trackSubscriptionTransitions(resumed);
    return resumed;
  }

  it("takes out only that channel's videos its filter rejects - judged by title, not by the lagging cache", () => {
    const state = resume();
    const collaboration = richItem({
      ...semiChannelItem({ index: 4 }).richItemRenderer.content,
      collaborator: {
        browseEndpoint: {
          browseId: OTHER_CHANNEL_ID
        }
      }
    });
    const contents = [
      semiChannelItem({ index: 1 }),
      semiChannelItem({ index: 2 }),
      desktopFeedItem({
        index: 3,
        published: PUBLISHED
      }),
      collaboration,
      semiChannelItem({
        index: 5,
        title: "Keep: not cached yet"
      })
    ];
    expect(
      session.findRemovedVideoIds({
        contents,
        state
      })
    ).toEqual(new Set([videoId(2)]));
  });

  it("judges a collaboration once the user is known not to be subscribed to the other channel on it", () => {
    officialSubscriptions.set(OTHER_CHANNEL_ID, false);
    const state = resume();
    const collaboration = richItem({
      ...semiChannelItem({ index: 4 }).richItemRenderer.content,
      collaborator: {
        browseEndpoint: {
          browseId: OTHER_CHANNEL_ID
        }
      }
    });
    expect(
      session.findRemovedVideoIds({
        contents: [collaboration],
        state
      })
    ).toEqual(new Set([videoId(4)]));
  });

  it("takes out a passing one once a filter edit rejects it", () => {
    resume();
    const contents = [
      semiChannelItem({
        index: 5,
        title: "Keep this"
      })
    ];
    const editedFilter = pageState({
      isSubscribed: false,
      followedUploads: [],
      filter: {
        ...KEEP_FILTER,
        pattern: "something else"
      }
    });
    session.trackSubscriptionTransitions(editedFilter);
    expect(
      session.findRemovedVideoIds({
        contents,
        state: editedFilter
      })
    ).toEqual(new Set([videoId(5)]));
  });

  it("keeps a passing video the cached uploads don't list yet, whatever state arrives in between", () => {
    const state = resume();
    const contents = [
      semiChannelItem({
        index: 5,
        title: "Keep this"
      })
    ];
    expect(
      session.findRemovedVideoIds({
        contents,
        state
      })
    ).toEqual(new Set());
  });

  it("leaves a passing video to YouTube on a subscribe before the cached uploads list it", () => {
    resume();
    const contents = [
      semiChannelItem({
        index: 5,
        title: "Keep this"
      })
    ];
    const subscribed = pageState({
      isSubscribed: true,
      followedUploads: []
    });
    session.trackSubscriptionTransitions(subscribed);
    expect(
      session.findRemovedVideoIds({
        contents,
        state: subscribed
      })
    ).toEqual(new Set());
  });

  it("takes out a video whose rejecting verdict arrives later", () => {
    const pending = resume({
      filter: AI_FILTER,
      isAiEnabled: true
    });
    const contents = [semiChannelItem({ index: 2 })];
    const judged: PageState = {
      ...pending,
      aiVerdicts: {
        [getAiFilterKey(AI_FILTER)]: {
          [videoId(2)]: false
        }
      }
    };
    expect(
      session.findRemovedVideoIds({
        contents,
        state: judged
      })
    ).toEqual(new Set([videoId(2)]));
  });

  it("takes out a rejected video that an older feed page brings in after the feed was clean", () => {
    const state = resume();
    const cleanContents = [semiChannelItem({ index: 1 })];
    expect(
      session.findRemovedVideoIds({
        contents: cleanContents,
        state
      })
    ).toEqual(new Set());

    const contents = [...cleanContents, semiChannelItem({ index: 2 })];
    expect(
      session.findRejectedResumedIds({
        contents,
        state
      })
    ).toEqual([videoId(2)]);
    expect(
      session.findRemovedVideoIds({
        contents,
        state
      })
    ).toEqual(new Set([videoId(2)]));
  });

  it("takes out a passing video once the semi-subscription is dropped too", () => {
    const state = resume();
    const dropped: PageState = {
      ...state,
      subscriptions: {},
      followedUploads: []
    };
    session.trackSubscriptionTransitions(dropped);
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 1 })],
        state: dropped
      })
    ).toEqual(new Set([videoId(1)]));
  });

  it("forgets the resume when the user subscribes again first", () => {
    resume();
    const subscribed = pageState({
      isSubscribed: true,
      followedUploads: []
    });
    session.trackSubscriptionTransitions(subscribed);
    expect(session.listResumedChannelIds()).toEqual([]);
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 2 })],
        state: subscribed
      })
    ).toEqual(new Set());
  });

  it("keeps an AI filter's video while its verdict is pending, and takes out a rejected one", () => {
    const state = resume({
      filter: AI_FILTER,
      isAiEnabled: true,
      aiVerdicts: {
        [getAiFilterKey(AI_FILTER)]: {
          [videoId(2)]: false
        }
      }
    });
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 2 }), semiChannelItem({ index: 3 })],
        state
      })
    ).toEqual(new Set([videoId(2)]));
  });

  it("takes out everything a paused AI filter can't judge", () => {
    const state = resume({
      filter: AI_FILTER
    });
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 2 }), semiChannelItem({ index: 3 })],
        state
      })
    ).toEqual(new Set([videoId(2), videoId(3)]));
  });
});

describe("a semi-subscription dropped while away from the feed, its channel then subscribed to", () => {
  const followed = pageState({
    isSubscribed: false,
    followedUploads: [CACHED_PASSING_VIDEO]
  });
  const dropped: PageState = {
    ...followed,
    subscriptions: {},
    followedUploads: []
  };
  const contents = [semiChannelItem({ index: 1 })];

  it("leaves the video it had inserted to YouTube, which lists it now", () => {
    session.trackSubscriptionTransitions(followed);
    session.recordFeedChange({
      insertedIds: [CACHED_PASSING_VIDEO.videoId],
      removedIds: []
    });
    session.trackSubscriptionTransitions(dropped);
    expect(
      session.findRemovedVideoIds({
        contents,
        state: dropped
      })
    ).toEqual(new Set([CACHED_PASSING_VIDEO.videoId]));

    officialSubscriptions.set(CHANNEL_ID, true);
    expect(
      session.findRemovedVideoIds({
        contents,
        state: dropped
      })
    ).toEqual(new Set());
  });

  it("no longer judges its videos by a resume the feed never settled", () => {
    const subscribed = pageState({
      isSubscribed: true,
      followedUploads: []
    });
    session.trackSubscriptionTransitions(subscribed);
    session.trackSubscriptionTransitions(followed);
    session.trackSubscriptionTransitions(dropped);

    // Saved anew while subscribed: only its hide filter is set
    const savedAnew: PageState = {
      ...subscribed,
      subscriptions: Object.fromEntries(
        Object.entries(subscribed.subscriptions).map(([channelId, subscription]) => [
          channelId,
          {
            ...subscription,
            followFilter: null
          }
        ])
      )
    };
    session.trackSubscriptionTransitions(savedAnew);
    expect(
      session.findRemovedVideoIds({
        contents: [semiChannelItem({ index: 2 })],
        state: savedAnew
      })
    ).toEqual(new Set());
  });
});

describe("a semi-subscription's Shorts across a subscribe and an unsubscribe", () => {
  const short = {
    ...feedVideo({
      index: 60,
      hours: 2,
      isShort: true
    }),
    title: "Keep this Short"
  };

  function subscribeAndUnsubscribe(resumedFeedVideos: PageState["followedUploads"]) {
    session.trackSubscriptionTransitions(
      pageState({
        isSubscribed: false,
        followedUploads: [short]
      })
    );
    session.recordFeedChange({
      insertedIds: [short.videoId],
      removedIds: []
    });
    const subscribed = pageState({
      isSubscribed: true,
      followedUploads: []
    });
    session.trackSubscriptionTransitions(subscribed);
    const removedWhileSubscribed = session.findRemovedVideoIds({
      contents: [],
      state: subscribed
    });
    const resumed = pageState({
      isSubscribed: false,
      followedUploads: resumedFeedVideos
    });
    session.trackSubscriptionTransitions(resumed);
    return {
      removedWhileSubscribed,
      resumed
    };
  }

  it("hands an inserted Short over to YouTube on a subscribe, and takes it back on an unsubscribe when the filter rejects it", () => {
    const { removedWhileSubscribed, resumed } = subscribeAndUnsubscribe([]);
    expect(removedWhileSubscribed).toEqual(new Set());
    expect(
      session.findRemovedVideoIds({
        contents: [],
        state: resumed
      })
    ).toEqual(new Set([short.videoId]));
  });

  it("manages a passing Short again after the resume, so a later filter edit takes it out", () => {
    const { resumed } = subscribeAndUnsubscribe([short]);
    expect(
      session.findRemovedVideoIds({
        contents: [],
        state: resumed
      })
    ).toEqual(new Set());

    const editedFilter = pageState({
      isSubscribed: false,
      followedUploads: [],
      filter: {
        ...KEEP_FILTER,
        pattern: "something else"
      }
    });
    session.trackSubscriptionTransitions(editedFilter);
    expect(
      session.findRemovedVideoIds({
        contents: [],
        state: editedFilter
      })
    ).toEqual(new Set([short.videoId]));
  });
});

describe("a semi-subscription's Short whose channel is dropped, then subscribed to", () => {
  it("leaves the Short to YouTube, though it names no channel", () => {
    const short = {
      ...feedVideo({
        index: 60,
        hours: 2,
        isShort: true
      }),
      title: "Keep this Short"
    };
    const followed = pageState({
      isSubscribed: false,
      followedUploads: [short]
    });
    session.trackSubscriptionTransitions(followed);
    session.recordFeedChange({
      insertedIds: [short.videoId],
      removedIds: []
    });
    const dropped: PageState = {
      ...followed,
      subscriptions: {},
      followedUploads: []
    };
    session.trackSubscriptionTransitions(dropped);
    expect(
      session.findRemovedVideoIds({
        contents: [],
        state: dropped
      })
    ).toEqual(new Set([short.videoId]));

    officialSubscriptions.set(short.channelId, true);
    expect(
      session.findRemovedVideoIds({
        contents: [],
        state: dropped
      })
    ).toEqual(new Set());
  });
});

describe("a title YouTube tests against another", () => {
  it("follows a video by the title its tile will show, not the cached one", () => {
    const cachedPassing = {
      ...feedVideo({
        index: 7,
        hours: 1
      }),
      title: "Keep: the cached title"
    };
    const cachedFailing = feedVideo({
      index: 8,
      hours: 2
    });
    nativeTitles.set(cachedPassing.videoId, "A title the filter rejects");
    nativeTitles.set(cachedFailing.videoId, "Keep: the title shown");
    const state = pageState({
      isSubscribed: false,
      followedUploads: [cachedPassing, cachedFailing]
    });
    const plan = session.planForPageState({
      contents: [
        desktopFeedItem({
          index: 3,
          published: "1 day ago"
        })
      ],
      state,
      removedVideoIds: new Set()
    });
    expect(plan.insertedVideos.map(video => [video.videoId, video.title])).toEqual([
      [cachedFailing.videoId, "Keep: the title shown"]
    ]);
  });

  it("keeps a tile whose shown title the hide filter rejects, though its cached title matched", () => {
    const state: PageState = {
      ...pageState({
        isSubscribed: true,
        followedUploads: [],
        hideFilter: {
          kind: FilterKind.REGEX,
          pattern: "^hide",
          flags: "i"
        }
      }),
      hiddenVideoIds: [videoId(1), videoId(2)]
    };
    expect(
      session.findHiddenVideoIds({
        contents: [
          semiChannelItem({
            index: 1,
            title: "A title the hide filter rejects"
          })
        ],
        state
      })
    ).toEqual(new Set([videoId(2)]));
  });
});
