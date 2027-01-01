import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const OTHER_CHANNEL_ID = "UCXuqSBlHAE6Xw-yeJA0Tunw";
const CHECKED_AT = 1_800_000_000_000;

/** A v1 cache: from before Shorts were marked */
const V1_CHANNEL_VIDEOS = {
  [CHANNEL_ID]: {
    fetchedAt: CHECKED_AT,
    videos: [
      {
        videoId: "R6yNUnRXZ64",
        channelId: CHANNEL_ID,
        channelTitle: "Marques Brownlee",
        title: "iPhone Duo is here",
        publishedAt: CHECKED_AT,
        thumbnailUrl: "https://i3.ytimg.com/vi/R6yNUnRXZ64/hqdefault.jpg"
      }
    ]
  }
};

async function loadStorage() {
  vi.resetModules();
  return await import("@/lib/storage");
}

describe("the channel cache migration", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("drops a cache that can't tell Shorts apart, and its refresh throttle with it", async () => {
    await fakeBrowser.storage.local.set({
      channelVideos: V1_CHANNEL_VIDEOS,
      channelCheckedAt: {
        [CHANNEL_ID]: CHECKED_AT
      }
    });
    const { channelVideosItem, channelCheckedAtItem } = await loadStorage();
    expect(await channelVideosItem.getValue()).toEqual({});
    expect(await channelCheckedAtItem.getValue()).toEqual({});
    expect(await fakeBrowser.storage.local.get(["channelVideos$", "channelCheckedAt$"])).toEqual({
      channelVideos$: {
        v: 2
      },
      channelCheckedAt$: {
        v: 2
      }
    });
  });

  it("keeps a cache that already marks Shorts", async () => {
    const channelVideos = {
      [CHANNEL_ID]: {
        fetchedAt: CHECKED_AT,
        videos: [
          {
            ...V1_CHANNEL_VIDEOS[CHANNEL_ID].videos[0],
            isShort: true
          }
        ]
      }
    };
    await fakeBrowser.storage.local.set({
      channelVideos,
      channelVideos$: {
        v: 2
      },
      channelCheckedAt: {
        [CHANNEL_ID]: CHECKED_AT
      },
      channelCheckedAt$: {
        v: 2
      }
    });
    const { channelVideosItem, channelCheckedAtItem } = await loadStorage();
    expect(await channelVideosItem.getValue()).toEqual(channelVideos);
    expect(await channelCheckedAtItem.getValue()).toEqual({ [CHANNEL_ID]: CHECKED_AT });
  });
});

describe("the semi-subscriptions migration", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("gives a v3 store a mode per channel: a halted channel reads as subscribed, with no hide filter set", async () => {
    const filter = {
      kind: "regex",
      pattern: "review",
      flags: "i"
    };
    await fakeBrowser.storage.local.set({
      semiSubscriptions: {
        [CHANNEL_ID]: {
          channelId: CHANNEL_ID,
          title: "Marques Brownlee",
          filter,
          createdAt: CHECKED_AT,
          isHalted: true
        }
      },
      semiSubscriptions$: {
        v: 3
      }
    });
    const { semiSubscriptionsItem } = await loadStorage();
    expect(await semiSubscriptionsItem.getValue()).toEqual({
      [CHANNEL_ID]: {
        channelId: CHANNEL_ID,
        title: "Marques Brownlee",
        followFilter: filter,
        hideFilter: null,
        createdAt: CHECKED_AT,
        isSubscribed: true
      }
    });
    expect(await fakeBrowser.storage.local.get("semiSubscriptions$")).toEqual({
      semiSubscriptions$: {
        v: 4
      }
    });
  });
});

describe("the stored state", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads every setting and record, falling back where nothing is stored", async () => {
    const { isAiEnabledItem, readStoredState } = await loadStorage();
    await isAiEnabledItem.setValue(true);

    expect(await readStoredState()).toEqual({
      isExtensionEnabled: true,
      isAnimationsEnabled: true,
      isAiEnabled: true,
      subscriptions: {},
      channelVideos: {},
      aiVerdicts: {}
    });
  });

  it("delivers the current state, then the state after every change, until it is told to stop", async () => {
    const { isAnimationsEnabledItem, isExtensionEnabledItem, subscribeToStoredState } = await loadStorage();
    const callback = vi.fn();
    const stop = subscribeToStoredState(callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));

    await Promise.all([isExtensionEnabledItem.setValue(false), isAnimationsEnabledItem.setValue(false)]);
    await vi.waitFor(() =>
      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({
          isExtensionEnabled: false,
          isAnimationsEnabled: false
        })
      )
    );

    const { length: callCount } = callback.mock.calls;
    stop();
    await isExtensionEnabledItem.setValue(true);
    expect(callback).toHaveBeenCalledTimes(callCount);
  });
});

describe("an item's subscribe", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("drops the first read when a change overtook it", async () => {
    const { isAiEnabledItem } = await loadStorage();
    const seen: boolean[] = [];
    isAiEnabledItem.subscribe(isAiEnabled => seen.push(isAiEnabled));
    await isAiEnabledItem.setValue(true);
    await isAiEnabledItem.getValue();
    expect(seen.at(-1)).toBe(true);
  });
});

describe("mutateStorageItem", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("applies concurrent mutations one after another, async mutators too", async () => {
    const { channelCheckedAtItem, mutateStorageItem } = await loadStorage();
    await Promise.all(
      [CHANNEL_ID, OTHER_CHANNEL_ID].map(channelId =>
        mutateStorageItem({
          item: channelCheckedAtItem,
          async mutator(checkedAt) {
            await Promise.resolve();
            return {
              ...checkedAt,
              [channelId]: CHECKED_AT
            };
          }
        })
      )
    );
    expect(Object.keys(await channelCheckedAtItem.getValue())).toHaveLength(2);
  });

  it("writes nothing when the mutator returns what it was given", async () => {
    const { channelCheckedAtItem, mutateStorageItem } = await loadStorage();
    const onChange = vi.fn();
    channelCheckedAtItem.watch(onChange);
    const setValue = vi.spyOn(channelCheckedAtItem, "setValue");
    await mutateStorageItem({
      item: channelCheckedAtItem,
      mutator: checkedAt => checkedAt
    });
    expect(setValue).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
