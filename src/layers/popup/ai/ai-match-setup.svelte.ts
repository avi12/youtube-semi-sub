import { downloadBuiltInModel } from "#ai-match";
import {
  type AiDownload,
  AiEngine,
  type AiStatus,
  isAiEngineAvailable,
  isAiModelReady,
  ModelDownloadOutcome
} from "@/lib/ai/ai-status";
import { MessageType, onMessage, sendMessage } from "@/lib/messaging/extension-messaging";
import { createLatestOperation } from "@/lib/state/latest-operation";
import { isAiEnabledItem } from "@/lib/storage";

// The popup's one AI match opt-in flow, shared by the settings card and the filter editor's "turn it on" prompt, so
// both show the same download and never start a second one

export const aiMatchSetup = $state<{
  status: AiStatus | null;
  download: AiDownload | null;
  isFailed: boolean;
}>({
  status: null,
  download: null,
  isFailed: false
});

const PERCENT = 100;

/** What this popup is doing about the opt-in right now - while it does, it alone decides the download shown */
enum OptInStep {
  NONE = "none",
  TURNING_ON = "turning-on",
  TURNING_OFF = "turning-off"
}

let optInStep = OptInStep.NONE;
/** Turning AI match on or off takes over from whichever was under way; its signal also cancels the built-in download */
const optIn = createLatestOperation();
const statusRead = createLatestOperation();

/** A download's progress as the popup shows it, a whole percentage */
export function toDownloadPercent(fraction: number) {
  return Math.round(fraction * PERCENT);
}

export async function refreshAiStatus() {
  const signal = statusRead.begin();
  const status = await sendMessage(MessageType.GET_AI_STATUS).catch(() => null);
  if (signal.aborted) {
    return;
  }

  aiMatchSetup.status = status;
  // A download that outlived an earlier popup (or runs in the browser) shows up here when this one opens
  const isDownloadReported = isAiEngineAvailable(status) && optInStep === OptInStep.NONE;
  if (isDownloadReported) {
    aiMatchSetup.download = status.download;
  }
}

/** The local model's progress, broadcast by the page downloading it; null means it ended */
export function followModelDownload() {
  return onMessage(MessageType.AI_MODEL_DOWNLOAD_CHANGED, ({ fraction }) => {
    // Still about the download being cancelled
    if (optInStep === OptInStep.TURNING_OFF) {
      return;
    }

    if (fraction !== null) {
      aiMatchSetup.download = { fraction };
      return;
    }

    // May be the end of one cancelled before; this popup's own ends with the reply it waits for
    if (optInStep === OptInStep.TURNING_ON) {
      return;
    }

    aiMatchSetup.download = null;
    void refreshAiStatus();
  });
}

/** The browser's own model is downloaded here, so a failure is this popup's to switch back off for */
async function downloadBuiltIn(signal: AbortSignal) {
  const [isDownloaded] = await Promise.all([
    downloadBuiltInModel({
      signal,
      onProgress(fraction) {
        if (!signal.aborted) {
          aiMatchSetup.download = { fraction };
        }
      }
    }),
    isAiEnabledItem.setValue(true)
  ]);
  if (isDownloaded) {
    return ModelDownloadOutcome.DOWNLOADED;
  }

  if (signal.aborted) {
    return ModelDownloadOutcome.CANCELLED;
  }

  await isAiEnabledItem.setValue(false);
  return ModelDownloadOutcome.FAILED;
}

/** Null when the background stopped while this waited, which says nothing about the download */
async function downloadLocal(signal: AbortSignal) {
  // The background only downloads for a user who has switched AI match on - so the switch is stored first
  await isAiEnabledItem.setValue(true);

  if (signal.aborted) {
    return ModelDownloadOutcome.CANCELLED;
  }

  return await sendMessage(MessageType.DOWNLOAD_AI_MODEL).catch(() => null);
}

/**
 * Turns AI match on, downloading the model when it isn't on disk. Call it synchronously from the click: the built-in
 * model's create() needs that gesture, so it starts before anything is awaited. A download that fails turns the
 * switch back off: here for the built-in model, in the background for the local one
 */
export async function turnOnAiMatch() {
  const { status } = aiMatchSetup;
  const isTurnable = isAiEngineAvailable(status) && !aiMatchSetup.download;
  if (!isTurnable) {
    return;
  }

  const signal = optIn.begin();
  aiMatchSetup.isFailed = false;

  if (status.isModelReady) {
    optInStep = OptInStep.NONE;
    await isAiEnabledItem.setValue(true);
    // Turning it off a moment ago may have deleted the model since this status was read
    await refreshAiStatus();
    return;
  }

  optInStep = OptInStep.TURNING_ON;
  aiMatchSetup.download = { fraction: 0 };
  const startDownload = status.engine === AiEngine.BUILT_IN ? downloadBuiltIn : downloadLocal;
  const outcome = await startDownload(signal).catch(() => ModelDownloadOutcome.FAILED);
  if (signal.aborted) {
    return;
  }

  optInStep = OptInStep.NONE;
  aiMatchSetup.download = null;
  aiMatchSetup.isFailed = outcome === ModelDownloadOutcome.FAILED;
  // Also shows a download that goes on without the background that was waiting for it
  await refreshAiStatus();
  const isNothingLeft = outcome === null && !aiMatchSetup.download && !isAiModelReady(aiMatchSetup.status);
  if (isNothingLeft && !signal.aborted) {
    aiMatchSetup.isFailed = true;
  }
}

/** Off, and cancel: AI filters pause, and the background stops and deletes the local model */
export async function turnOffAiMatch() {
  const signal = optIn.begin();
  optInStep = OptInStep.TURNING_OFF;
  aiMatchSetup.download = null;
  aiMatchSetup.isFailed = false;
  await isAiEnabledItem.setValue(false).catch(console.error);

  if (signal.aborted) {
    return;
  }

  optInStep = OptInStep.NONE;
  await refreshAiStatus();
}
