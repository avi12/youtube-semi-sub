import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { ContentScriptContext } from "#imports";
import { PageMessage, pageMessenger } from "@/lib/messaging/page-messaging";

import { registerSemiSubDialog, showChangeFailure } from "./index";
import { showPageToast } from "./page-toast";
import { ToastMessage } from "./toast-message";

vi.mock(import("./page-toast"), () => ({
  showPageToast: vi.fn()
}));

const CHANNEL = {
  channelId: "UCsemisubscribedchannel1",
  title: "Semi",
  isSubscribed: false
};

/** Registers the dialog on a page holding `leftOvers`, and returns what the page's request to open it calls */
function register(leftOvers: { remove: () => void }[] = []) {
  // All the context and the dialog touch of a page when they start
  vi.stubGlobal("window", { postMessage() {} });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { querySelectorAll: () => leftOvers }));
  const stopListening = vi.fn();
  const onMessage = vi.spyOn(pageMessenger, "onMessage").mockReturnValue(stopListening);
  const context = new ContentScriptContext("bridge");
  registerSemiSubDialog(context);
  const requestOpen = onMessage.mock.calls.find(([type]) => type === PageMessage.OPEN_SEMI_SUB_DIALOG)?.[1];
  return {
    context,
    stopListening,
    requestOpen
  };
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.mocked(showPageToast).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stops opening dialogs once its content script is replaced", () => {
  const { context, stopListening } = register();
  expect(stopListening).not.toHaveBeenCalled();

  context.abort();
  expect(stopListening).toHaveBeenCalledTimes(1);
});

it("clears away what the content script of an updated extension left in the page", () => {
  const leftOver = { remove: vi.fn() };
  register([leftOver]);
  expect(leftOver.remove).toHaveBeenCalledTimes(1);
});

describe("once the extension was updated or turned off", () => {
  it("says to reload the page instead of opening a dialog that can't store anything, on every press", async () => {
    const { requestOpen } = register();
    vi.spyOn(fakeBrowser.runtime, "id", "get").mockReturnValue("");

    await requestOpen?.(CHANNEL);
    await requestOpen?.(CHANNEL);
    expect(vi.mocked(showPageToast).mock.calls).toEqual([
      [ToastMessage.EXTENSION_UNLOADED],
      [ToastMessage.EXTENSION_UNLOADED]
    ]);
  });

  it("tells a failed change apart from one worth trying again", () => {
    showChangeFailure();
    vi.spyOn(fakeBrowser.runtime, "id", "get").mockReturnValue("");
    showChangeFailure();
    expect(vi.mocked(showPageToast).mock.calls).toEqual([
      [ToastMessage.CHANGE_FAILED],
      [ToastMessage.EXTENSION_UNLOADED]
    ]);
  });
});
