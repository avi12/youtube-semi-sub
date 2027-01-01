import { setImmediate as nextMacrotask } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ChannelNativesNamespace from "#feed/channel-natives";
import { desktopFeedItem, feedVideo, NOW, videoId } from "#feed/fixtures/feed-fixtures";
import { OTHER_CHANNEL_ID, pageState, semiChannelItem, startSession } from "#feed/fixtures/session-fixtures";
import { videoIdFromGridItem } from "#feed/items/feed-items";
import { FilterKind } from "@/lib/filter/schema/video-filter-schema";
import type { PageState } from "@/lib/messaging/page-messaging";
import { MILLISECONDS_PER_HOUR } from "@/lib/utils/time";

import type * as FeedGridNamespace from "./feed-grid";
import type * as YtafNamespace from "./ytaf";

/** A step of the animated write, held until the test lets it go on */
function createGate() {
  const reached = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    open: opened.resolve,
    pass() {
      reached.resolve();
      return opened.promise;
    }
  };
}

function createPage() {
  const grid: {
    contents: unknown[] | null;
    writeCount: number;
  } = {
    contents: null,
    writeCount: 0
  };
  const state: { current: PageState | null } = { current: null };
  return {
    grid,
    state,
    isYtafActive: false,
    nudgeCount: 0,
    stateListeners: new Set<(state: PageState) => void>(),
    ytafListeners: new Set<() => void>(),
    visibilityListeners: new Set<() => void>(),
    domListeners: new Set<() => void>(),
    nativeLoads: new Set<unknown>(),
    /** Before the write: the thumbnails of what it inserts are decoded */
    decode: createGate(),
    /** After the write: the tiles are about to move */
    frame: createGate()
  };
}

let page = createPage();

vi.mock("#channel-button", () => ({
  readOfficialSubscription: () => undefined
}));

vi.mock("@/lib/page/page-state", () => ({
  getPageState: () => page.state.current,
  onPageState: (listener: (state: PageState) => void) => page.stateListeners.add(listener)
}));

vi.mock("@/lib/youtube/page/navigation", () => ({
  onYouTubeNavigate() {},
  onYouTubeNavigateStart() {}
}));

vi.mock("#feed/channel-natives", async importOriginal => ({
  ...(await importOriginal<typeof ChannelNativesNamespace>()),
  loadChannelNatives(videos: readonly unknown[]) {
    for (const video of videos) {
      page.nativeLoads.add(video);
    }
    return Promise.resolve([]);
  }
}));

vi.mock("./ytaf", async importOriginal => ({
  ...(await importOriginal<typeof YtafNamespace>()),
  isYouTubeAutoFeedActive: () => page.isYtafActive,
  nudgeYouTubeAutoFeed() {
    page.nudgeCount++;
  },
  watchYouTubeAutoFeedSwitch: (listener: () => void) => page.ytafListeners.add(listener)
}));

vi.mock("./feed-grid", async importOriginal => ({
  ...(await importOriginal<typeof FeedGridNamespace>()),
  findFeedGrid: () =>
    page.grid.contents && {
      isSupported: true,
      grid: {
        readContents: () => page.grid.contents,
        writeContents(contents: unknown[]) {
          page.grid.contents = contents;
          page.grid.writeCount++;
        },
        findTiles: () => [],
        findShortsShelfTiles: () => []
      }
    }
}));

class StubImage {
  src = "";
  decode() {
    return page.decode.pass();
  }
}

class StubMutationObserver {
  constructor(private readonly onChange: () => void) {}
  observe() {
    page.domListeners.add(this.onChange);
  }
  disconnect() {
    page.domListeners.delete(this.onChange);
  }
}

const FOLLOWED_VIDEO = {
  ...feedVideo({
    index: 50,
    hours: 3
  }),
  title: "Keep this one"
};
const FOLLOWING = pageState({
  isSubscribed: false,
  followedUploads: [FOLLOWED_VIDEO]
});
const SUBSCRIBED = pageState({
  isSubscribed: true,
  followedUploads: []
});

/** A channel first saved while subscribed: following it again lets nothing through */
function withoutFollowFilter(state: PageState) {
  const subscriptions: PageState["subscriptions"] = {};
  for (const [channelId, subscription] of Object.entries(state.subscriptions)) {
    subscriptions[channelId] = {
      ...subscription,
      followFilter: null
    };
  }
  return {
    ...state,
    subscriptions
  };
}

function pushState(state: PageState) {
  page.state.current = state;
  for (const listener of page.stateListeners) {
    listener(state);
  }
}

function setVisibility(visibilityState: DocumentVisibilityState) {
  vi.stubGlobal("document", {
    documentElement: {
      lang: "en"
    },
    visibilityState,
    getAnimations: () => [],
    addEventListener: (_eventName: string, listener: () => void) => page.visibilityListeners.add(listener)
  });
  for (const listener of page.visibilityListeners) {
    listener();
  }
}

function shownIds() {
  return (page.grid.contents ?? []).map(videoIdFromGridItem);
}

/** Lets the write finish, and every run it asked for */
async function finishWrites() {
  page.decode.open();
  page.frame.open();
  await nextMacrotask();
}

beforeEach(async () => {
  page = createPage();
  page.grid.contents = [
    desktopFeedItem({
      index: 1,
      published: "1 hour ago"
    }),
    desktopFeedItem({
      index: 2,
      published: "1 day ago"
    })
  ];
  setVisibility("visible");
  vi.stubGlobal("location", { pathname: "/feed/subscriptions" });
  vi.stubGlobal("Image", StubImage);
  vi.stubGlobal("MutationObserver", StubMutationObserver);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    page.frame.pass().then(callback, () => {});
  });
  await startSession();
  const { startLiveFeed } = await import("./live-feed");
  startLiveFeed();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the live feed, when something changes while a write is under way", () => {
  it("leaves a video to YouTube when the user subscribes while it animates in", async () => {
    pushState(FOLLOWING);
    page.decode.open();
    await page.frame.reached;
    pushState(SUBSCRIBED);
    await finishWrites();
    expect(shownIds()).toContain(FOLLOWED_VIDEO.videoId);
  });

  it("takes out the rejected videos of a channel the user unsubscribes from during another write", async () => {
    page.grid.contents = [
      semiChannelItem({
        index: 1,
        title: "Hide me"
      }),
      semiChannelItem({
        index: 2,
        title: "Nothing follows this"
      }),
      desktopFeedItem({
        index: 3,
        published: "1 day ago"
      })
    ];
    pushState(
      withoutFollowFilter(
        pageState({
          isSubscribed: true,
          followedUploads: [],
          hideFilter: {
            kind: FilterKind.REGEX,
            pattern: "^hide",
            flags: "i"
          }
        })
      )
    );
    await page.frame.reached;
    expect(shownIds()).toEqual([videoId(2), videoId(3)]);

    pushState(
      withoutFollowFilter(
        pageState({
          isSubscribed: false,
          followedUploads: []
        })
      )
    );
    await finishWrites();
    expect(shownIds()).toEqual([videoId(3)]);
  });

  it("drops a write the latest state no longer asks for", async () => {
    pushState(FOLLOWING);
    await page.decode.reached;
    pushState(SUBSCRIBED);
    await finishWrites();
    expect(page.grid.writeCount).toBe(0);
  });

  it("goes on with a write a later state still asks for", async () => {
    pushState(FOLLOWING);
    await page.decode.reached;
    pushState({
      ...FOLLOWING,
      aiVerdicts: {
        unrelated: {}
      }
    });
    await finishWrites();
    expect(page.grid.writeCount).toBe(1);
    expect(shownIds()).toContain(FOLLOWED_VIDEO.videoId);
  });

  it("never writes once YouTube Auto Feed is switched on", async () => {
    pushState(FOLLOWING);
    await page.decode.reached;
    page.isYtafActive = true;
    for (const listener of page.ytafListeners) {
      listener();
    }
    await finishWrites();
    expect(page.grid.writeCount).toBe(0);
  });

  it("holds a write back while the tab is hidden, and makes it once it shows", async () => {
    pushState(FOLLOWING);
    await page.decode.reached;
    setVisibility("hidden");
    await finishWrites();
    expect(page.grid.writeCount).toBe(0);

    setVisibility("visible");
    await finishWrites();
    expect(shownIds()).toContain(FOLLOWED_VIDEO.videoId);
  });

  it("plans from the state at hand when the grid shows, not the one it started waiting with", async () => {
    const { contents } = page.grid;
    page.grid.contents = null;
    pushState(FOLLOWING);
    await nextMacrotask();
    pushState(SUBSCRIBED);
    page.grid.contents = contents;
    for (const listener of page.domListeners) {
      listener();
    }
    await finishWrites();
    expect(page.nativeLoads.size).toBe(0);
  });
});

describe("the live feed after its oldest video was hidden", () => {
  it("still takes a followed video as old as the feed was loaded", async () => {
    const hidden = semiChannelItem({
      index: 9,
      title: "Hide me"
    });
    page.grid.contents = [
      desktopFeedItem({
        index: 1,
        published: "1 hour ago"
      }),
      hidden
    ];
    const hideFilter = {
      kind: FilterKind.REGEX,
      pattern: "^hide",
      flags: "i"
    } as const;
    const hiding = pageState({
      isSubscribed: true,
      followedUploads: [],
      hideFilter
    });
    pushState(hiding);
    await finishWrites();
    expect(shownIds()).toEqual([videoId(1)]);

    const { subscriptions } = hiding;
    pushState({
      ...hiding,
      subscriptions: {
        ...subscriptions,
        [OTHER_CHANNEL_ID]: {
          channelId: OTHER_CHANNEL_ID,
          title: "Followed Channel",
          followFilter: {
            kind: FilterKind.REGEX,
            pattern: "",
            flags: ""
          },
          hideFilter: null,
          createdAt: 1,
          isSubscribed: false
        }
      },
      followedUploads: [
        {
          ...FOLLOWED_VIDEO,
          channelId: OTHER_CHANNEL_ID,
          publishedAt: NOW - 2.5 * MILLISECONDS_PER_HOUR
        }
      ]
    });
    await finishWrites();
    expect(shownIds()).toEqual([videoId(1), FOLLOWED_VIDEO.videoId]);
  });
});

describe("the live feed of a channel the user unsubscribed from, while YouTube Auto Feed runs", () => {
  const rejectedItem = semiChannelItem({
    index: 2,
    title: "Nothing follows this"
  });
  const RESUMED = pageState({
    isSubscribed: false,
    followedUploads: []
  });

  function switchYtaf(isActive: boolean) {
    page.isYtafActive = isActive;
    for (const listener of page.ytafListeners) {
      listener();
    }
  }

  beforeEach(async () => {
    page.grid.contents = [
      rejectedItem,
      desktopFeedItem({
        index: 3,
        published: "1 day ago"
      })
    ];
    page.isYtafActive = true;
    pushState(SUBSCRIBED);
    await nextMacrotask();
    page.nudgeCount = 0;
    pushState(RESUMED);
    await nextMacrotask();
  });

  it("asks for one refetch, not one per state", async () => {
    expect(page.nudgeCount).toBe(1);
    pushState({ ...RESUMED });
    await nextMacrotask();
    expect(page.nudgeCount).toBe(1);
  });

  it("asks again when the user subscribes and unsubscribes once more", async () => {
    pushState(SUBSCRIBED);
    await nextMacrotask();
    page.nudgeCount = 0;
    pushState({ ...RESUMED });
    await nextMacrotask();
    expect(page.nudgeCount).toBe(1);
  });

  it("takes the rejected videos out itself when it is switched off before it refetched", async () => {
    switchYtaf(false);
    await finishWrites();
    expect(shownIds()).toEqual([videoId(3)]);
  });
});
