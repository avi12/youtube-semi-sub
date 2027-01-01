import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import channelVideosPageHtml from "#background/fixtures/channel-videos-page.html?raw";
import { DEFAULT_TITLE_FILTER, FilterKind } from "@/lib/filter/schema/video-filter-schema";
import type { SemiSubscriptions } from "@/lib/schemas/semi-subscription";
import { channelCheckedAtItem, channelVideosItem, mutateStorageItem, semiSubscriptionsItem } from "@/lib/storage";
import rssFeedXml from "@/lib/youtube/fixtures/rss-feed.xml?raw";

import { refreshChannel, refreshChannels } from "./channel-refresh";

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const OTHER_CHANNEL_ID = "UCXuqSBlHAE6Xw-yeJA0Tunw";
const RSS_PATH = "/feeds/videos.xml";
const NEW_VIDEO_ID = "NewVideo123";
const NOT_FOUND_STATUS = 404;
const SETTLE_TURNS = 20;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

// Stubbed by the setup file, so unstubbing the globals after a test takes it away too
const { DOMParser } = globalThis;
const fetchMock = vi.fn<typeof fetch>();

function respondWith({ rss, videosTab }: { rss: string | null; videosTab: string | null }) {
  fetchMock.mockImplementation(async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    const body = url.pathname === RSS_PATH ? rss : videosTab;
    return body === null
      ? new Response(null, {
          status: NOT_FOUND_STATUS
        })
      : new Response(body);
  });
}

/** RSS requests only - a followed channel also reads its Videos tab for what RSS doesn't tell */
function countRssFetches() {
  return fetchMock.mock.calls.filter(([input]) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return url.pathname === RSS_PATH;
  }).length;
}

function countFetches() {
  return fetchMock.mock.calls.length;
}

/** Lets everything that isn't held by a gate run to its end */
async function settle() {
  for (let i = 0; i < SETTLE_TURNS; i++) {
    await new Promise(resolve => setTimeout(resolve));
  }
}

/** Holds every later write of the cached uploads back until `release` */
function holdChannelVideos() {
  const gate = Promise.withResolvers<void>();
  const held = mutateStorageItem({
    item: channelVideosItem,
    async mutator(cache) {
      await gate.promise;
      return cache;
    }
  });
  return {
    async release() {
      gate.resolve();
      await held;
    }
  };
}

function createSubscriptions(channelIds: string[]) {
  const subscriptions: SemiSubscriptions = {};
  for (const channelId of channelIds) {
    subscriptions[channelId] = {
      channelId,
      title: "Channel",
      followFilter: {
        kind: FilterKind.REGEX,
        pattern: "",
        flags: "i"
      },
      createdAt: 0,
      hideFilter: DEFAULT_TITLE_FILTER,
      isSubscribed: false
    };
  }
  return subscriptions;
}

beforeEach(() => {
  fakeBrowser.reset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("DOMParser", DOMParser);
  vi.useFakeTimers({
    toFake: ["Date"]
  });
  respondWith({
    rss: rssFeedXml,
    videosTab: channelVideosPageHtml
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("refreshChannels", () => {
  it("caches a semi-subscribed channel's uploads from RSS", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    expect(
      await refreshChannels({
        channelIds: [CHANNEL_ID],
        isForced: false
      })
    ).toBe(true);

    const cache = await channelVideosItem.getValue();
    expect(cache[CHANNEL_ID]?.videos.map(video => video.videoId)).toEqual([
      "QVv3mQzlrN0",
      "_0G4OG39XjI",
      "3iRUwVzRDZQ",
      "R6yNUnRXZ64"
    ]);
    expect(cache[CHANNEL_ID]?.fetchedAt).toBe(Date.now());
  });

  it("falls back to the Videos tab when RSS fails", async () => {
    respondWith({
      rss: null,
      videosTab: channelVideosPageHtml
    });
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: false
    });

    const cache = await channelVideosItem.getValue();
    expect(cache[CHANNEL_ID]?.videos).toHaveLength(4);
  });

  it("resolves to false when nothing could be fetched", async () => {
    respondWith({
      rss: null,
      videosTab: null
    });
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    expect(
      await refreshChannels({
        channelIds: [CHANNEL_ID],
        isForced: false
      })
    ).toBe(false);
    expect(await channelVideosItem.getValue()).toEqual({});
  });

  it("skips a recently fetched channel unless forced", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: false
    });
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: false
    });
    expect(countRssFetches()).toBe(1);

    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    expect(countRssFetches()).toBe(2);

    vi.setSystemTime(Date.now() + REFRESH_INTERVAL_MS);
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: false
    });
    expect(countRssFetches()).toBe(3);
  });

  it("leaves the cache untouched when nothing changed", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: false
    });
    const firstFetchedAt = Date.now();
    vi.setSystemTime(firstFetchedAt + REFRESH_INTERVAL_MS);
    const setValueSpy = vi.spyOn(channelVideosItem, "setValue");

    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    expect(setValueSpy).not.toHaveBeenCalled();
    expect((await channelVideosItem.getValue())[CHANNEL_ID]?.fetchedAt).toBe(firstFetchedAt);
  });

  it("never caches a channel that is not semi-subscribed", async () => {
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    expect(await channelVideosItem.getValue()).toEqual({});
  });
});

describe("refreshChannel", () => {
  it("previews a channel that is not semi-subscribed without caching it", async () => {
    const videos = await refreshChannel(CHANNEL_ID);
    expect(videos).toHaveLength(4);
    expect(await channelVideosItem.getValue()).toEqual({});
  });

  it("serves the cache when a semi-subscribed channel can't be refetched", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    await refreshChannel(CHANNEL_ID);
    respondWith({
      rss: null,
      videosTab: null
    });
    expect(await refreshChannel(CHANNEL_ID)).toHaveLength(4);
  });

  it("rejects when there is neither a fetch nor a cache", async () => {
    respondWith({
      rss: null,
      videosTab: null
    });
    await expect(refreshChannel(CHANNEL_ID)).rejects.toThrow();
  });
});

describe("overlapping refreshes", () => {
  it("never stores an older fetch after a newer one", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    const videosTabGate = Promise.withResolvers<void>();
    const videosTabRequested = Promise.withResolvers<void>();
    let rss = rssFeedXml;
    let isFirstTabRead = true;
    fetchMock.mockImplementation(async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === RSS_PATH) {
        return new Response(rss);
      }

      if (isFirstTabRead) {
        isFirstTabRead = false;
        videosTabRequested.resolve();
        await videosTabGate.promise;
      }

      return new Response(channelVideosPageHtml);
    });

    const older = refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    await videosTabRequested.promise;
    // The newest upload is replaced by another one
    rss = rssFeedXml.replaceAll("QVv3mQzlrN0", NEW_VIDEO_ID);
    const newer = refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    await settle();
    videosTabGate.resolve();
    await Promise.all([older, newer]);

    const cache = await channelVideosItem.getValue();
    expect(cache[CHANNEL_ID]?.videos[0]?.videoId).toBe(NEW_VIDEO_ID);
  });

  it("fetches a channel once when several tabs open together", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    await refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    const singleRefreshFetches = countFetches();
    await channelVideosItem.setValue({});
    vi.setSystemTime(Date.now() + REFRESH_INTERVAL_MS);
    fetchMock.mockClear();

    const request = {
      channelIds: [CHANNEL_ID],
      isForced: false
    };
    const first = refreshChannels(request);
    await Promise.resolve();
    await Promise.all([first, refreshChannels(request)]);
    expect(countFetches()).toBe(singleRefreshFetches);
  });

  it("reads the lengths an editor asks for beside a refresh that doesn't", async () => {
    const subscriptions = createSubscriptions([CHANNEL_ID]);
    for (const subscription of Object.values(subscriptions)) {
      subscription.isSubscribed = true;
    }
    await semiSubscriptionsItem.setValue(subscriptions);
    await Promise.all([
      refreshChannels({
        channelIds: [CHANNEL_ID],
        isForced: true
      }),
      refreshChannel(CHANNEL_ID)
    ]);
    expect(countFetches()).toBeGreaterThan(countRssFetches());
  });
});

describe("semi-subscriptions changed during a refresh", () => {
  it("keeps the uploads of a channel added before the store", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    const channelVideos = holdChannelVideos();
    const refresh = refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    await settle();
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID, OTHER_CHANNEL_ID]));
    await channelVideosItem.setValue({
      [OTHER_CHANNEL_ID]: {
        fetchedAt: 1,
        videos: []
      }
    });
    await channelVideos.release();
    await refresh;

    expect(Object.keys(await channelVideosItem.getValue()).toSorted()).toEqual(
      [CHANNEL_ID, OTHER_CHANNEL_ID].toSorted()
    );
  });

  it("doesn't cache a channel removed before the store", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    const channelVideos = holdChannelVideos();
    const refresh = refreshChannels({
      channelIds: [CHANNEL_ID],
      isForced: true
    });
    await settle();
    await semiSubscriptionsItem.setValue({});
    await channelVideos.release();
    await refresh;

    expect(await channelVideosItem.getValue()).toEqual({});
    expect(await channelCheckedAtItem.getValue()).toEqual({});
  });

  it("still serves an editor whose channel was removed while it was fetched", async () => {
    await semiSubscriptionsItem.setValue(createSubscriptions([CHANNEL_ID]));
    const channelVideos = holdChannelVideos();
    const videos = refreshChannel(CHANNEL_ID);
    await settle();
    await semiSubscriptionsItem.setValue({});
    await channelVideos.release();

    expect(await videos).toHaveLength(4);
  });
});
