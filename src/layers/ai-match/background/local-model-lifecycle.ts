import { classifyPendingVideos } from "#ai-match/background/classification";
import { enqueueModelStep } from "#ai-match/background/model-steps";
import { readAiStatus } from "#ai-match/background/read-ai-status";
import {
  deleteLocalModel,
  downloadLocalModel,
  readLocalModelDownloadFraction
} from "#ai-match/engine/litert/litert-client";
import { isLiteRtModelCached } from "#ai-match/engine/litert/litert-model";
import { AiEngine, ModelDownloadOutcome } from "@/lib/ai/ai-status";
import { createLatestOperation } from "@/lib/state/latest-operation";
import { isAiEnabledItem, isLocalModelUnsettledItem } from "@/lib/storage";

// Keeps the local model in line with the AI match switch: on, it is downloaded when asked for; off, it is gone. Every
// step takes its turn and reads the switch then, so a deletion never hits the download of a user who came back. Only
// a download's start takes a turn, not the download itself, which a deletion has to be able to stop.
// A download or a deletion under way is noted in storage, so a worker that starts after the browser closed on it knows
// the switch may be on with no model to come

/** The one download whose failure may turn the switch off: the newest, and only until the user turns it off */
const downloadAttempt = createLatestOperation();
/** Requests of this worker's own that wait for their download to end, and settle it themselves */
const waitingRequests = new Set<AbortSignal>();

async function readModelPresence() {
  // The download is read first: one that ends in between is found on disk
  const isDownloading = (await readLocalModelDownloadFraction()) !== null;
  return {
    isDownloading,
    isPresent: isDownloading || (await isLiteRtModelCached())
  };
}

/**
 * Only from within a model step. Someone who switched AI match back on during the deletion still saw the model as
 * ready, so nobody else asks for it again
 */
async function deleteModelWhileOff() {
  if (await isAiEnabledItem.getValue()) {
    return;
  }

  await isLocalModelUnsettledItem.setValue(true);
  await deleteLocalModel();

  if (await isAiEnabledItem.getValue()) {
    requestLocalModel().catch(console.error);
    return;
  }

  await isLocalModelUnsettledItem.setValue(false);
}

/** The switch went off. Deletes even what isn't visible yet, such as a download that is only starting */
export function handleAiTurnedOff() {
  downloadAttempt.cancel();
  return enqueueModelStep(deleteModelWhileOff);
}

/** Only from within a model step */
async function deleteLeftOverModel() {
  const isLeftOver = !(await isAiEnabledItem.getValue()) && (await readModelPresence()).isPresent;
  if (isLeftOver) {
    await deleteModelWhileOff();
  }
}

/**
 * Catches up on what an earlier worker didn't get to finish: a deletion, or a download that ended with the browser.
 * That one isn't started again by itself - 1.9 GB only ever downloads on a click - so the switch goes back off. One
 * still running in Chromium's offscreen page is left to the end it announces
 */
export function recoverLocalModel() {
  return enqueueModelStep(async () => {
    await deleteLeftOverModel();

    if (!(await isLocalModelUnsettledItem.getValue())) {
      return;
    }

    const { isDownloading, isPresent } = await readModelPresence();
    if (isDownloading) {
      return;
    }

    const isModelMissing = !isPresent && (await isAiEnabledItem.getValue());
    if (isModelMissing) {
      await isAiEnabledItem.setValue(false);
    }

    await isLocalModelUnsettledItem.setValue(false);
  });
}

/**
 * Answered after the steps before it, so a model about to be deleted is never reported as ready - nor when the
 * question arrives before the storage event of the opt-out that deletes it
 */
export function readSettledAiStatus() {
  return enqueueModelStep(async () => {
    await deleteLeftOverModel();
    return await readAiStatus();
  });
}

/** Only from within a model step */
async function settleModel(attempt: AbortSignal) {
  const isAiEnabled = await isAiEnabledItem.getValue();
  const { isDownloading, isPresent } = await readModelPresence();
  const isLeftOver = !isAiEnabled && isPresent;
  if (isLeftOver) {
    await deleteModelWhileOff();
    return ModelDownloadOutcome.CANCELLED;
  }

  // A newer request's download, which settles itself
  const isOvertaken = isAiEnabled && (isDownloading || (!isPresent && attempt.aborted));
  if (isOvertaken) {
    return ModelDownloadOutcome.CANCELLED;
  }

  const isOptInFailed = isAiEnabled && !isPresent;
  if (isOptInFailed) {
    await isAiEnabledItem.setValue(false);
  }

  await isLocalModelUnsettledItem.setValue(false);

  if (isOptInFailed) {
    return ModelDownloadOutcome.FAILED;
  }

  return isPresent ? ModelDownloadOutcome.DOWNLOADED : ModelDownloadOutcome.CANCELLED;
}

/**
 * After a download ended: a model nobody wants any more is deleted, and a switch left on without one goes back off
 * rather than promising matches that never come. With the model there, the AI filters waiting for it get judged
 */
async function settleAttempt(attempt: AbortSignal) {
  const outcome = await enqueueModelStep(() => settleModel(attempt));
  void classifyPendingVideos();
  return outcome;
}

/**
 * For the end of a download announced by Chromium's offscreen page, whose worker may have stopped meanwhile. A request
 * still waiting here settles its own download, and the announcement may even be about the one before it
 */
export async function settleAnnouncedDownload() {
  if (waitingRequests.size > 0) {
    return;
  }

  await settleAttempt(downloadAttempt.begin());
}

async function downloadForAttempt(attempt: AbortSignal) {
  const { engine } = await readAiStatus();
  if (engine !== AiEngine.LITE_RT) {
    if (!attempt.aborted) {
      await isAiEnabledItem.setValue(false);
    }

    return ModelDownloadOutcome.FAILED;
  }

  // Wrapped, as the queue would otherwise wait for the whole download
  const started = await enqueueModelStep(async () => {
    if (!(await isAiEnabledItem.getValue())) {
      return null;
    }

    await isLocalModelUnsettledItem.setValue(true);
    return { result: downloadLocalModel() };
  });
  if (!started) {
    return ModelDownloadOutcome.CANCELLED;
  }

  await started.result;
  return await settleAttempt(attempt);
}

/**
 * Only for a user who just switched AI match on, and only on a browser that resolves to the local model. Resolves
 * once the download ended, to how it ended
 */
export async function requestLocalModel() {
  const attempt = downloadAttempt.begin();
  waitingRequests.add(attempt);
  try {
    return await downloadForAttempt(attempt);
  } finally {
    waitingRequests.delete(attempt);
  }
}
