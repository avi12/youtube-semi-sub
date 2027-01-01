import { browser } from "#imports";
import { createSerialQueue } from "@/lib/state/serial-queue";

// Chromium only: the MV3 service worker has no DOM - for LiteRT-LM's loader and for parsing RSS - and a 1.9 GB download
// would outlive its short lifetime, so they run in one offscreen page the worker talks to

const OFFSCREEN_DOCUMENT_PATH = "/offscreen-ai.html";
const OFFSCREEN_JUSTIFICATION =
  "Parses channel upload feeds, and downloads and runs the on-device AI model (LiteRT-LM on WebGPU) the user opted in to";
const SEND_ATTEMPTS = 3;
const SEND_RETRY_DELAY_MS = 250;

/** Creating and closing take turns, so each acts on what the one before it left */
const enqueueLifecycleStep = createSerialQueue();
let closeRequestCount = 0;

export async function hasOffscreenDocument() {
  const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  return contexts.length > 0;
}

function ensureOffscreenDocument() {
  return enqueueLifecycleStep(async () => {
    if (await hasOffscreenDocument()) {
      return;
    }

    await browser.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ["BLOBS", "DOM_PARSER"],
      justification: OFFSCREEN_JUSTIFICATION
    });
  });
}

/** Closing the page aborts its download and frees the engine with it */
export function closeOffscreenDocument() {
  closeRequestCount++;
  return enqueueLifecycleStep(async () => {
    if (await hasOffscreenDocument()) {
      await browser.offscreen.closeDocument().catch(() => {});
    }
  });
}

function delay(milliseconds: number) {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Sends to the offscreen page, creating it first. Its listeners register as it loads, which can lag the creation,
 * so a few early misses are retried before the error is passed on
 */
async function sendWithRetries<Result>({
  send,
  isRepeatedAfterClose
}: {
  send: () => Promise<Result>;
  isRepeatedAfterClose: boolean;
}) {
  const initialCloseRequestCount = closeRequestCount;

  async function attemptSend() {
    await ensureOffscreenDocument();
    return await send();
  }

  for (let attempt = 1; attempt < SEND_ATTEMPTS; attempt++) {
    const outcome = await attemptSend().then(
      value => ({ value }),
      (error: unknown) => ({ error })
    );
    if ("value" in outcome) {
      return outcome.value;
    }

    await delay(SEND_RETRY_DELAY_MS);
    const isCancelled = !isRepeatedAfterClose && closeRequestCount !== initialCloseRequestCount;
    if (isCancelled) {
      throw outcome.error;
    }
  }
  return await attemptSend();
}

/** For AI work: closing the page is how it is cancelled, so a close ends it rather than having it start over */
export function sendToOffscreenDocument<Result>(send: () => Promise<Result>) {
  return sendWithRetries({
    send,
    isRepeatedAfterClose: false
  });
}

/** For work that has nothing to do with why the page was closed: it is sent again to a new page */
export function sendRepeatablyToOffscreenDocument<Result>(send: () => Promise<Result>) {
  return sendWithRetries({
    send,
    isRepeatedAfterClose: true
  });
}
