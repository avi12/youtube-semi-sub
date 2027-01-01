import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { MessageType } from "@/lib/messaging/extension-messaging";
import { isAiEnabledItem } from "@/lib/storage";

import { downloadLocalModel } from "./litert-client";

const { sendMessage } = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string) => Promise<boolean>>()
}));

vi.mock("@/lib/messaging/extension-messaging", async importOriginal => ({
  ...(await importOriginal<object>()),
  sendMessage
}));

vi.mock("@/lib/offscreen/offscreen-document", () => ({
  // Retries a failed message once, like the real one
  sendToOffscreenDocument: (send: () => Promise<unknown>) => send().catch(() => send())
}));

describe("downloadLocalModel through the offscreen page", () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    sendMessage.mockReset();
    await isAiEnabledItem.setValue(true);
  });

  it("doesn't start over when turning AI match off closed the page", async () => {
    sendMessage.mockImplementationOnce(async () => {
      await isAiEnabledItem.setValue(false);
      throw new Error("The message port closed");
    });
    sendMessage.mockResolvedValue(true);

    expect(await downloadLocalModel()).toBe(false);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(MessageType.OFFSCREEN_AI_DOWNLOAD);
  });

  it("retries a message the page missed while it was loading", async () => {
    sendMessage.mockRejectedValueOnce(new Error("No receiver"));
    sendMessage.mockResolvedValue(true);
    expect(await downloadLocalModel()).toBe(true);
  });
});
