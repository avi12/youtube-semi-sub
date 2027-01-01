import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { PageMessage, pageMessenger, type PageStateSnapshot } from "@/lib/messaging/page-messaging";
import { isExtensionEnabledItem } from "@/lib/storage";

import { startStateBridge } from "./state-bridge";

vi.mock(import("@/lib/messaging/extension-messaging"), async importOriginal => ({
  ...(await importOriginal()),
  sendMessage: vi.fn(() => Promise.reject(new Error("No background here")))
}));
vi.mock(import("@/lib/utils/motion"), () => ({
  prefersReducedMotion: () => false
}));

const LISTENED_MESSAGES = [
  PageMessage.GET_PAGE_STATE,
  PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED,
  PageMessage.SEMI_UNSUBSCRIBE
];

/** Returns what its content script's invalidation aborts */
function startBridge() {
  const invalidation = new AbortController();
  startStateBridge({
    onInvalidated(callback) {
      invalidation.signal.addEventListener("abort", callback);
      return () => {};
    }
  });
  return invalidation;
}

describe("startStateBridge", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    fakeBrowser.reset();
  });

  it("gives every state a higher revision, also when the clock hasn't moved", async () => {
    vi.spyOn(performance, "now").mockReturnValue(100);
    vi.spyOn(pageMessenger, "onMessage").mockReturnValue(() => {});
    const snapshots: PageStateSnapshot[] = [];
    vi.spyOn(pageMessenger, "sendMessage").mockImplementation(async (_type, snapshot) => {
      if (snapshot && "revision" in snapshot) {
        snapshots.push(snapshot);
      }
    });
    const invalidation = startBridge();
    await vi.waitFor(() => expect(snapshots).toHaveLength(1));

    await isExtensionEnabledItem.setValue(false);
    await vi.waitFor(() => expect(snapshots.at(-1)?.state.isExtensionEnabled).toBe(false));
    const [first, second] = snapshots;
    expect(second?.revision).toBeGreaterThan(first?.revision ?? Infinity);
    invalidation.abort();
  });

  it("stops answering the page once its content script is replaced", () => {
    const stopped: PageMessage[] = [];
    vi.spyOn(pageMessenger, "sendMessage").mockResolvedValue(undefined);
    vi.spyOn(pageMessenger, "onMessage").mockImplementation(type => () => {
      stopped.push(type);
    });
    const invalidation = startBridge();
    expect(stopped).toEqual([]);

    invalidation.abort();
    expect(stopped).toEqual(LISTENED_MESSAGES);
  });
});
