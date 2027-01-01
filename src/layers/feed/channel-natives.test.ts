import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  CHANNEL_ID,
  channelVideosTabResponse,
  desktopChannelTabLockup,
  feedVideo,
  NOW,
  richItem
} from "#feed/fixtures/feed-fixtures";
import { MILLISECONDS_PER_MINUTE } from "@/lib/utils/time";

const requests: PromiseWithResolvers<unknown>[] = [];

vi.mock("@/lib/youtube/page/innertube", () => ({
  InnerTubeEndpoint: {
    BROWSE: "browse"
  },
  postInnerTube() {
    const request = Promise.withResolvers<unknown>();
    requests.push(request);
    return request.promise;
  }
}));

const PAST_CACHE_TTL_MS = 6 * MILLISECONDS_PER_MINUTE;
const video = feedVideo({
  index: 50,
  hours: 3,
  channelId: CHANNEL_ID
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.resetModules();
  requests.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

it("joins a tab request still running however old it is, so its result is the one that counts", async () => {
  const { findNativeRenderer, loadChannelNatives } = await import("./channel-natives");
  const firstLoad = loadChannelNatives([video]);
  vi.setSystemTime(NOW + PAST_CACHE_TTL_MS);
  const secondLoad = loadChannelNatives([video]);
  requests[0]?.resolve(channelVideosTabResponse([richItem({ lockupViewModel: desktopChannelTabLockup(50) })]));
  await firstLoad;
  expect(findNativeRenderer(video)).not.toBeNull();

  await secondLoad;
  expect(requests).toHaveLength(1);
});

it("keeps serving what it loaded while a refetch runs, and after the refetch fails", async () => {
  const { findNativeRenderer, loadChannelNatives } = await import("./channel-natives");
  const firstLoad = loadChannelNatives([video]);
  requests[0]?.resolve(channelVideosTabResponse([richItem({ lockupViewModel: desktopChannelTabLockup(50) })]));
  await firstLoad;

  vi.setSystemTime(NOW + PAST_CACHE_TTL_MS);
  const refetch = loadChannelNatives([video]);
  expect(findNativeRenderer(video)).not.toBeNull();

  requests[1]?.reject(new Error("offline"));
  await refetch;
  expect(findNativeRenderer(video)).not.toBeNull();
});

it("retries a failed refetch soon, though what it loaded before still serves", async () => {
  const { loadChannelNatives } = await import("./channel-natives");
  const firstLoad = loadChannelNatives([video]);
  requests[0]?.resolve(channelVideosTabResponse([richItem({ lockupViewModel: desktopChannelTabLockup(50) })]));
  await firstLoad;

  vi.setSystemTime(NOW + PAST_CACHE_TTL_MS);
  const refetch = loadChannelNatives([video]);
  requests[1]?.reject(new Error("offline"));
  await refetch;

  vi.setSystemTime(NOW + PAST_CACHE_TTL_MS + MILLISECONDS_PER_MINUTE);
  void loadChannelNatives([video]);
  expect(requests).toHaveLength(3);
});
