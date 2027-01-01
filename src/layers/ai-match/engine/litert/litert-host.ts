import { Engine, getOrLoadGlobalLiteRtLm, unloadLiteRtLm } from "@litert-lm/core";

import type { ChatMessage } from "@/lib/ai/chat-message";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import { createSerialQueue } from "@/lib/state/serial-queue";
import { MILLISECONDS_PER_MINUTE } from "@/lib/utils/time";
import { z } from "@/lib/zod";

import {
  deleteLiteRtModelCache,
  isLiteRtModelCached,
  LITERT_MODEL_URL,
  openLiteRtModelCache,
  readLiteRtModelBlob
} from "./litert-model";

// Runs LiteRT-LM where there is a DOM and WebGPU: Firefox's background event page, or Chromium's offscreen page (its
// service worker has no document for the runtime's <script> loader)

/**
 * The one wasm build the extension ships (copied by wxt.config.ts): JSPI + relaxed SIMD. Loading the file directly
 * skips the runtime's own feature detection, which would otherwise ask for builds that aren't there; the engine
 * resolution only picks LiteRT when both features exist
 */
const LITERT_WASM_LOADER_PATH = "/litertlm-wasm/litertlm_wasm_internal.js";
/** The context window: the worked example plus a batch with descriptions, with room for the reply */
const MAX_CONTEXT_TOKENS = 4096;
/** The engine holds the model in GPU memory - give it back once the previews and passes go quiet */
const ENGINE_IDLE_RELEASE_MS = 60_000;
/** Far past what a full batch takes on a slow GPU: a run that long is stuck, and everything else waits behind it */
const INFERENCE_TIMEOUT_MS = 5 * MILLISECONDS_PER_MINUTE;
const PERCENT = 100;

const replyContentSchema = z.union([
  z.string(),
  z.array(
    z.looseObject({
      type: z.string(),
      text: z.string().optional()
    })
  )
]);

const replyMessageSchema = z.looseObject({
  content: replyContentSchema.optional()
});

enum EngineStatus {
  UNLOADED = "unloaded",
  LOADED = "loaded",
  /** It failed to load (an unsuitable GPU), which isn't retried until the model is downloaded again */
  BROKEN = "broken"
}

let engineState:
  | { status: EngineStatus.UNLOADED | EngineStatus.BROKEN }
  | {
      status: EngineStatus.LOADED;
      engine: Engine;
    } = { status: EngineStatus.UNLOADED };
let idleReleaseTimer: ReturnType<typeof setTimeout> | undefined;
/** Everything that loads, uses or frees the engine runs in here, so it is never freed under a running inference */
const enqueueEngineTask = createSerialQueue();
/** Aborted when the model is deleted: what runs on it is cut short, and what waits for a turn doesn't start */
let modelUse = new AbortController();
let activeDownload: {
  controller: AbortController;
  fraction: number;
  result: Promise<boolean>;
} | null = null;

/** 0..1 while a download runs here, null otherwise */
export function getLiteRtDownloadFraction() {
  return activeDownload?.fraction ?? null;
}

async function streamModelIntoCache({
  signal,
  onProgress
}: {
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}) {
  const response = await fetch(LITERT_MODEL_URL, { signal });
  if (!response.ok || !response.body) {
    return false;
  }

  const totalBytes = Number(response.headers.get("content-length")) || 0;
  let receivedBytes = 0;
  let reportedPercent = -1;
  const countingStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      receivedBytes += chunk.byteLength;
      const percent = totalBytes > 0 ? Math.floor((receivedBytes / totalBytes) * PERCENT) : 0;
      if (percent !== reportedPercent) {
        reportedPercent = percent;
        onProgress(Math.min(percent / PERCENT, 1));
      }

      controller.enqueue(chunk);
    }
  });
  // Piped straight into the cache, so the ~1.9 GB never sits in memory. An abort rejects the put: nothing partial
  // is ever committed
  const cache = await openLiteRtModelCache();
  await cache.put(
    LITERT_MODEL_URL,
    new Response(response.body.pipeThrough(countingStream), {
      headers: response.headers
    })
  );
  return true;
}

/** Tells every extension page (the popup, Chromium's service worker) how far the download got, null once it ended */
function announceDownloadChange(fraction: number | null) {
  sendMessage(MessageType.AI_MODEL_DOWNLOAD_CHANGED, { fraction }).catch(() => {});
}

async function runDownload(signal: AbortSignal) {
  if (await isLiteRtModelCached()) {
    return true;
  }

  try {
    return await streamModelIntoCache({
      signal,
      onProgress(fraction) {
        // A chunk still in the pipe after the download ended must not show up as progress of the next one
        if (activeDownload?.controller.signal !== signal) {
          return;
        }

        activeDownload.fraction = fraction;
        announceDownloadChange(fraction);
      }
    });
  } catch {
    // Cancelled or failed: drop whatever may have landed so "downloaded" never means half a model
    await deleteLiteRtModelCache();
    return false;
  }
}

/**
 * Downloads the model into the cache, announcing its progress (at most once per percent) and its end. A second call
 * while one runs joins it. Resolves to whether the model is on disk, including when it already was. The caller runs
 * deletions and starts in turn, so a call never finds a download that is being cancelled
 */
export function downloadLiteRtModel() {
  if (activeDownload) {
    return activeDownload.result;
  }

  const controller = new AbortController();
  // Claimed before anything is awaited, so two calls in a row share one download
  const result = runDownload(controller.signal).finally(() => {
    activeDownload = null;
    announceDownloadChange(null);
  });
  activeDownload = {
    controller,
    fraction: 0,
    result
  };
  return result;
}

async function createEngine(model: Blob) {
  await getOrLoadGlobalLiteRtLm(new URL(LITERT_WASM_LOADER_PATH, globalThis.location.origin).href);
  return await Engine.create({
    model,
    mainExecutorSettings: {
      maxNumTokens: MAX_CONTEXT_TOKENS
    }
  });
}

/** Only from within an engine task */
async function releaseEngine() {
  clearTimeout(idleReleaseTimer);

  if (engineState.status === EngineStatus.LOADED) {
    const { engine } = engineState;
    engineState = { status: EngineStatus.UNLOADED };
    await engine.delete().catch(() => {});
  }

  // The wasm module too, so a re-downloaded model starts clean
  try {
    unloadLiteRtLm();
  } catch {
    // Still loading - it's dropped with the page
  }
}

/** Only from within an engine task */
async function ensureEngine() {
  if (engineState.status === EngineStatus.LOADED) {
    return engineState.engine;
  }

  const model = await readLiteRtModelBlob();
  if (!model) {
    return null;
  }

  try {
    const engine = await createEngine(model);
    engineState = {
      status: EngineStatus.LOADED,
      engine
    };
    return engine;
  } catch (error) {
    engineState = { status: EngineStatus.BROKEN };
    throw error;
  }
}

function scheduleIdleRelease() {
  clearTimeout(idleReleaseTimer);

  if (engineState.status !== EngineStatus.LOADED) {
    return;
  }

  // The timer lives as long as this page; a page that goes away frees the engine with it anyway
  idleReleaseTimer = setTimeout(() => {
    enqueueEngineTask(releaseEngine).catch(console.error);
  }, ENGINE_IDLE_RELEASE_MS);
}

function readReplyText(reply: unknown) {
  const parsed = replyMessageSchema.safeParse(reply);
  const content = parsed.success ? parsed.data.content : undefined;
  if (typeof content === "string") {
    return content || null;
  }

  let text = "";
  for (const part of content ?? []) {
    if (part.text !== undefined) {
      text += part.text;
    }
  }
  return text || null;
}

async function runConversation({ messages, signal }: { messages: ChatMessage[]; signal: AbortSignal }) {
  const lastMessage = messages.at(-1);
  const isEngineBroken = engineState.status === EngineStatus.BROKEN;
  if (!lastMessage || isEngineBroken || signal.aborted) {
    return null;
  }

  const engine = await ensureEngine();
  if (!engine) {
    return null;
  }

  // A fresh conversation per batch: the worked example is its preface, so nothing carries over between batches
  const conversation = await engine.createConversation({
    preface: {
      messages: messages.slice(0, -1)
    }
  });
  const runSignal = AbortSignal.any([signal, AbortSignal.timeout(INFERENCE_TIMEOUT_MS)]);
  function cancelRun() {
    conversation.cancel();
  }

  runSignal.addEventListener("abort", cancelRun);

  // The model may have been deleted while the engine loaded
  if (signal.aborted) {
    cancelRun();
  }

  try {
    const reply = readReplyText(await conversation.sendMessage(lastMessage.content));
    // Cut short, it may still have answered with half a reply
    return runSignal.aborted ? null : reply;
  } finally {
    runSignal.removeEventListener("abort", cancelRun);
    await conversation.delete().catch(() => {});
  }
}

/**
 * One chat turn through the local model: the messages before the last are the preface, the last is the ask. LiteRT
 * runs one inference at a time, so calls queue behind each other. Null when the model is missing or the run fails
 */
export function inferWithLiteRt(messages: ChatMessage[]) {
  const { signal } = modelUse;
  return enqueueEngineTask(async () => {
    clearTimeout(idleReleaseTimer);
    try {
      return await runConversation({
        messages,
        signal
      });
    } catch {
      await releaseEngine();
      return null;
    } finally {
      scheduleIdleRelease();
    }
  });
}

/** Opt-out: stop any download and inference, free the engine, and drop the model from disk */
export async function deleteLiteRtModel() {
  modelUse.abort();
  modelUse = new AbortController();
  activeDownload?.controller.abort();
  await activeDownload?.result;
  // One task, so an inference waiting its turn can't load the engine again from a model about to be deleted
  await enqueueEngineTask(async () => {
    await releaseEngine();
    await deleteLiteRtModelCache();
    engineState = { status: EngineStatus.UNLOADED };
  });
}
