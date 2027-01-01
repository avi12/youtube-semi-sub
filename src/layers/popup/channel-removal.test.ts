import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSnackbar } from "#popup/ui/feedback/snackbar-state.svelte";
import type { SemiSubscription } from "@/lib/schemas/semi-subscription";
import { removeSemiSubscription, restoreSemiSubscription } from "@/lib/semi-subscription-storage";

import { removeWithUndo } from "./channel-removal";

vi.mock(import("@/lib/semi-subscription-storage"), async importOriginal => ({
  ...(await importOriginal()),
  removeSemiSubscription: vi.fn(),
  restoreSemiSubscription: vi.fn()
}));

const SUBSCRIPTION: SemiSubscription = {
  channelId: "UCBJycsmduvYEL83R_U4JriQ",
  title: "Channel",
  followFilter: null,
  hideFilter: null,
  createdAt: 0,
  isSubscribed: false
};

describe("removeWithUndo", () => {
  const onAnnounce = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("offers no undo when the removal failed", async () => {
    vi.mocked(removeSemiSubscription).mockRejectedValueOnce(new Error("failed"));
    const isRemoved = await removeWithUndo({
      subscription: SUBSCRIPTION,
      onAnnounce
    });
    expect(isRemoved).toBe(false);
    expect(getSnackbar()?.message).toBe("Couldn't remove Channel - try again");
    expect(getSnackbar()?.action).toBeUndefined();
    expect(onAnnounce).not.toHaveBeenCalled();
  });

  it("announces the undo only once it is stored", async () => {
    const gate = Promise.withResolvers<void>();
    vi.mocked(removeSemiSubscription).mockResolvedValueOnce();
    vi.mocked(restoreSemiSubscription).mockReturnValueOnce(gate.promise);
    await removeWithUndo({
      subscription: SUBSCRIPTION,
      onAnnounce
    });

    getSnackbar()?.action?.onClick();
    expect(restoreSemiSubscription).toHaveBeenCalledExactlyOnceWith(SUBSCRIPTION);
    expect(onAnnounce).not.toHaveBeenCalledWith("Restored Channel");

    gate.resolve();
    await vi.waitFor(() => expect(onAnnounce).toHaveBeenLastCalledWith("Restored Channel"));
  });
});
