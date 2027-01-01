import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TITLE_FILTER, FilterKind, type VideoFilter } from "@/lib/filter/schema/video-filter-schema";
import { sendMessage } from "@/lib/messaging/extension-messaging";
import type { FeedVideo } from "@/lib/schemas/feed-video";
import type { SemiSubscription } from "@/lib/schemas/semi-subscription";
import { SubscriptionMode } from "@/lib/schemas/subscription-mode";
import { readSemiSubscription } from "@/lib/semi-subscription-storage";

import { createDialogState } from "./dialog-state.svelte";

vi.mock(import("@/lib/messaging/extension-messaging"), async importOriginal => ({
  ...(await importOriginal()),
  sendMessage: vi.fn()
}));
vi.mock(import("@/lib/semi-subscription-storage"), async importOriginal => ({
  ...(await importOriginal()),
  readSemiSubscription: vi.fn()
}));

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const FOLLOW_FILTER: VideoFilter = {
  kind: FilterKind.AI_MATCH,
  description: "only reviews"
};
const HIDE_FILTER: VideoFilter = {
  kind: FilterKind.AI_MATCH,
  description: "vlogs"
};
const TYPED_FILTER: VideoFilter = {
  kind: FilterKind.AI_MATCH,
  description: "typed meanwhile"
};
const STORED: SemiSubscription = {
  channelId: CHANNEL_ID,
  title: "Channel",
  followFilter: FOLLOW_FILTER,
  hideFilter: HIDE_FILTER,
  createdAt: 0,
  isSubscribed: true,
  isMember: true
};
const VIDEO: FeedVideo = {
  videoId: "aaaaaaaaaaa",
  channelId: CHANNEL_ID,
  channelTitle: "Channel",
  title: "Review",
  publishedAt: 0,
  thumbnailUrl: "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg",
  isShort: false
};

function createState() {
  return createDialogState({
    channelId: CHANNEL_ID,
    isSubscribed: undefined
  });
}

describe("createDialogState", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("shows what is stored once it is read", async () => {
    vi.mocked(readSemiSubscription).mockResolvedValueOnce(STORED);
    const state = createState();
    expect(state.filter).toEqual(DEFAULT_TITLE_FILTER);

    await state.readStored();
    expect(state.mode).toBe(SubscriptionMode.HIDE);
    expect(state.filter).toEqual(HIDE_FILTER);
    expect(state.isMember).toBe(true);
    expect(state.editedMembership).toBeUndefined();
  });

  it("keeps the filter, its mode and the membership the user set before the stored ones were read", async () => {
    const gate = Promise.withResolvers<SemiSubscription | null>();
    vi.mocked(readSemiSubscription).mockReturnValueOnce(gate.promise);
    const state = createState();
    const read = state.readStored();
    state.editFilter(TYPED_FILTER);
    state.editMembership(false);

    gate.resolve(STORED);
    await read;
    expect(state.mode).toBe(SubscriptionMode.FOLLOW);
    expect(state.filter).toEqual(TYPED_FILTER);
    expect(state.isMember).toBe(false);
  });

  it("fills in the stored filter of a mode picked before it was read", async () => {
    const gate = Promise.withResolvers<SemiSubscription | null>();
    vi.mocked(readSemiSubscription).mockReturnValueOnce(gate.promise);
    const state = createState();
    const read = state.readStored();
    state.pickMode(SubscriptionMode.FOLLOW);

    gate.resolve(STORED);
    await read;
    expect(state.filter).toEqual(FOLLOW_FILTER);
  });

  it("lets only the newest load of the videos decide", async () => {
    const older = Promise.withResolvers<FeedVideo[]>();
    vi.mocked(sendMessage).mockReturnValueOnce(older.promise).mockResolvedValueOnce([VIDEO]);
    const state = createState();
    const olderLoad = state.loadVideos();
    await state.loadVideos();

    older.reject(new Error("failed"));
    await olderLoad;
    expect(state.isVideosLoadFailed).toBe(false);
    expect(state.videos).toEqual([VIDEO]);
  });

  it("changes nothing once the dialog is gone", async () => {
    const videosGate = Promise.withResolvers<FeedVideo[]>();
    const storedGate = Promise.withResolvers<SemiSubscription | null>();
    vi.mocked(sendMessage).mockReturnValueOnce(videosGate.promise);
    vi.mocked(readSemiSubscription).mockReturnValueOnce(storedGate.promise);
    const state = createState();
    const loads = [state.loadVideos(), state.readStored()];
    state.dispose();

    videosGate.resolve([VIDEO]);
    storedGate.resolve(STORED);
    await Promise.all(loads);
    expect(state.videos).toEqual([]);
    expect(state.isStoredSubscriptionRead).toBe(false);
  });
});
