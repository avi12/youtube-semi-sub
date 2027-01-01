import { classifyPendingVideos } from "#ai-match/background/classification";
import {
  handleAiTurnedOff,
  readSettledAiStatus,
  recoverLocalModel,
  requestLocalModel,
  settleAnnouncedDownload
} from "#ai-match/background/local-model-lifecycle";
import { browser } from "#imports";
import { MessageType, onMessage } from "@/lib/messaging/extension-messaging";
import { channelVideosItem, isAiEnabledItem, semiSubscriptionsItem } from "@/lib/storage";

/** Fire and forget: a pass reports its own errors and the triggers don't wait on it */
function scheduleClassification() {
  void classifyPendingVideos();
}

async function openAiSettings() {
  await browser.action.openPopup().catch(() => browser.tabs.create({ url: browser.runtime.getURL("/popup.html") }));
}

/**
 * Background: answers the popup's and the editor's AI questions and keeps verdicts current. Every trigger runs a pass
 * that does nothing unless AI match is on and its model is on disk. The built-in model is never downloaded from here;
 * the local one only when the user asks for it right after opting in
 */
export function startAiMatch() {
  onMessage(MessageType.GET_AI_STATUS, () => readSettledAiStatus());
  onMessage(MessageType.DOWNLOAD_AI_MODEL, () => requestLocalModel());
  onMessage(MessageType.OPEN_AI_SETTINGS, () => openAiSettings());

  onMessage(MessageType.CLASSIFY_VIDEOS, request => {
    // Answered at once: the preview watches the verdict cache rather than waiting on this message
    void classifyPendingVideos(request);
  });

  // Chromium's offscreen page announces the end of a download, which also wakes a worker that stopped meanwhile
  onMessage(MessageType.AI_MODEL_DOWNLOAD_CHANGED, async ({ fraction }) => {
    const isDownloadEnded = fraction === null;
    if (isDownloadEnded) {
      await settleAnnouncedDownload();
    }
  });

  isAiEnabledItem.watch(isAiEnabled => {
    if (isAiEnabled) {
      scheduleClassification();
      return;
    }

    handleAiTurnedOff().catch(console.error);
  });
  // New uploads were cached, or a filter was added or edited
  channelVideosItem.watch(scheduleClassification);
  semiSubscriptionsItem.watch(scheduleClassification);

  // Picks up whatever an earlier pass left pending (the worker was stopped, the model wasn't ready yet)
  scheduleClassification();
  recoverLocalModel().catch(console.error);
}
