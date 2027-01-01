import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import {
  closeOffscreenDocument,
  hasOffscreenDocument,
  sendRepeatablyToOffscreenDocument,
  sendToOffscreenDocument
} from "./offscreen-document";

const OFFSCREEN_CONTEXT = {
  contextId: "offscreen",
  contextType: "OFFSCREEN_DOCUMENT",
  frameId: -1,
  incognito: false,
  tabId: -1,
  windowId: -1
} as const;
const REPLY = "reply";

const getContexts = vi.spyOn(fakeBrowser.runtime, "getContexts");
const createDocument = vi.spyOn(fakeBrowser.offscreen, "createDocument");
const closeDocument = vi.spyOn(fakeBrowser.offscreen, "closeDocument");

let isPageOpen = false;

/** Answers only while the page is there, like the browser's own messaging */
async function sendToPage() {
  if (!isPageOpen) {
    throw new Error("Receiving end does not exist");
  }

  return REPLY;
}

/** A message the page never answers, failing once the page is closed */
function createUnansweredSend() {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<string>();
  const send = vi.fn(async () => {
    started.resolve();
    return await answer.promise;
  });
  return {
    send,
    started: started.promise,
    fail() {
      answer.reject(new Error("The message channel closed"));
    }
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  isPageOpen = false;
  getContexts.mockImplementation(async () => (isPageOpen ? [OFFSCREEN_CONTEXT] : []));
  createDocument.mockReset().mockImplementation(async () => {
    isPageOpen = true;
  });
  closeDocument.mockReset().mockImplementation(async () => {
    isPageOpen = false;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the offscreen page's lifecycle", () => {
  it("creates one page for concurrent sends", async () => {
    expect(await Promise.all([sendToOffscreenDocument(sendToPage), sendToOffscreenDocument(sendToPage)])).toEqual([
      REPLY,
      REPLY
    ]);
    expect(createDocument).toHaveBeenCalledTimes(1);
  });

  it("closes a page that was still being created", async () => {
    const creationStarted = Promise.withResolvers<void>();
    const creation = Promise.withResolvers<void>();
    createDocument.mockImplementationOnce(async () => {
      creationStarted.resolve();
      await creation.promise;
      isPageOpen = true;
    });
    const sent = sendToOffscreenDocument(sendToPage).catch(() => null);
    await creationStarted.promise;
    const closed = closeOffscreenDocument();
    // Turns for a close that doesn't wait to find no page yet
    await vi.advanceTimersByTimeAsync(0);
    creation.resolve();
    await closed;
    await vi.runAllTimersAsync();
    await sent;

    expect(await hasOffscreenDocument()).toBe(false);
  });

  it("creates a new page for a send made while the old one was closing", async () => {
    isPageOpen = true;
    const closingStarted = Promise.withResolvers<void>();
    const closing = Promise.withResolvers<void>();
    closeDocument.mockImplementationOnce(async () => {
      closingStarted.resolve();
      await closing.promise;
      isPageOpen = false;
    });
    const closed = closeOffscreenDocument();
    await closingStarted.promise;
    const send = vi.fn(sendToPage);
    const sent = sendToOffscreenDocument(send);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).not.toHaveBeenCalled();
    closing.resolve();
    await closed;

    expect(await sent).toBe(REPLY);
  });
});

describe("a send the page was closed under", () => {
  it("is repeated to a new page when it has nothing to do with the close", async () => {
    const unanswered = createUnansweredSend();
    const send = vi.fn(sendToPage).mockImplementationOnce(unanswered.send);
    const sent = sendRepeatablyToOffscreenDocument(send);
    await unanswered.started;
    await closeOffscreenDocument();
    unanswered.fail();
    await vi.runAllTimersAsync();

    expect(await sent).toBe(REPLY);
    expect(createDocument).toHaveBeenCalledTimes(2);
  });

  it("ends there when the close cancelled it, so an opted-out download never starts over", async () => {
    const unanswered = createUnansweredSend();
    const sent = sendToOffscreenDocument(unanswered.send).catch(() => null);
    await unanswered.started;
    await closeOffscreenDocument();
    unanswered.fail();
    await vi.runAllTimersAsync();

    expect(await sent).toBeNull();
    expect(unanswered.send).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledTimes(1);
  });
});
