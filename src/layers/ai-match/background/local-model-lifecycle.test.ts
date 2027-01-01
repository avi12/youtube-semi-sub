import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { AiEngine, type AiStatus, ModelDownloadOutcome } from "@/lib/ai/ai-status";
import { getAiFilterKey } from "@/lib/filter/ai-filter-key";
import { type AiFilter, FilterKind } from "@/lib/filter/schema/video-filter-schema";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import type { FeedVideo } from "@/lib/schemas/feed-video";
import { aiVerdictsItem, isAiEnabledItem, isLocalModelUnsettledItem } from "@/lib/storage";

import { recoverLocalModel } from "./local-model-lifecycle";
import { startAiMatch } from "./start-ai-match";

const PREVIEW_FILTER: AiFilter = {
  kind: FilterKind.AI_MATCH,
  description: "only reviews"
};
const PREVIEW_VIDEO: FeedVideo = {
  videoId: "aaaaaaaaaaa",
  channelId: "UCXuqSBlHAE6Xw-yeJA0Tunw",
  channelTitle: "Channel",
  title: "Review",
  publishedAt: 0,
  thumbnailUrl: "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg",
  isShort: false
};

/** Stands in for the page that holds the model: joins a running download, and a deletion cuts it short */
const model = vi.hoisted(() => {
  const state = {
    isCached: false,
    isDownloading: false,
    download: Promise.withResolvers<boolean>(),
    deletionGate: Promise.resolve(),
    fractionGate: Promise.resolve()
  };
  return {
    state,
    endDownload(isDownloaded: boolean) {
      state.isDownloading = false;
      state.isCached = isDownloaded;
      state.download.resolve(isDownloaded);
    }
  };
});

const client = vi.hoisted(() => ({
  downloadStarted: vi.fn(),
  deleteLocalModel: vi.fn(async () => {
    await model.state.deletionGate;
    model.endDownload(false);
  }),
  /** Like the engine, whose queue a deletion holds too: answers after it, and only from a model that is there */
  inferLocally: vi.fn(async () => {
    await model.state.deletionGate;
    return model.state.isCached ? '{"verdicts":[{"id":1,"match":true}]}' : null;
  }),
  readLocalModelDownloadFraction: vi.fn(async () => {
    await model.state.fractionGate;
    return model.state.isDownloading ? 0 : null;
  })
}));

vi.mock("#ai-match/engine/litert/litert-client", () => ({
  deleteLocalModel: client.deleteLocalModel,
  readLocalModelDownloadFraction: client.readLocalModelDownloadFraction,
  inferLocally: client.inferLocally,
  downloadLocalModel() {
    if (!model.state.isDownloading) {
      model.state.isDownloading = true;
      model.state.download = Promise.withResolvers<boolean>();
      client.downloadStarted();
    }

    return model.state.download.promise;
  }
}));

vi.mock("#ai-match/engine/litert/litert-model", () => ({
  isLiteRtModelCached: async () => model.state.isCached
}));

vi.mock("#ai-match/background/read-ai-status", () => ({
  async readAiStatus() {
    const status: AiStatus = {
      engine: AiEngine.LITE_RT,
      isModelReady: model.state.isCached,
      download: null
    };
    return status;
  }
}));

async function optInAndDownload() {
  client.downloadStarted.mockClear();
  await isAiEnabledItem.setValue(true);
  const reply = sendMessage(MessageType.DOWNLOAD_AI_MODEL);
  await vi.waitFor(() => expect(client.downloadStarted).toHaveBeenCalledOnce());
  return { reply };
}

/** Turns AI match off and holds the deletion that follows; returns what lets it go on */
async function optOutWithSlowDeletion() {
  const gate = Promise.withResolvers<void>();
  model.state.deletionGate = gate.promise;
  client.deleteLocalModel.mockClear();
  await isAiEnabledItem.setValue(false);
  await vi.waitFor(() => expect(client.deleteLocalModel).toHaveBeenCalledOnce());
  return gate.resolve;
}

describe("the local model's lifecycle", () => {
  beforeAll(() => {
    fakeBrowser.reset();
    startAiMatch();
  });

  beforeEach(async () => {
    model.state.deletionGate = Promise.resolve();
    model.state.fractionGate = Promise.resolve();
    await isAiEnabledItem.setValue(false);
    await sendMessage(MessageType.GET_AI_STATUS);
    model.endDownload(false);
    client.downloadStarted.mockClear();
    client.deleteLocalModel.mockClear();
  });

  it("starts a new download for a quick opt-in, after the deletion the opt-out started", async () => {
    await optInAndDownload();
    const finishDeletion = await optOutWithSlowDeletion();
    await isAiEnabledItem.setValue(true);
    const reply = sendMessage(MessageType.DOWNLOAD_AI_MODEL);
    finishDeletion();

    await vi.waitFor(() => expect(client.downloadStarted).toHaveBeenCalledTimes(2));
    model.endDownload(true);
    expect(await reply).toBe(ModelDownloadOutcome.DOWNLOADED);
    expect(await isAiEnabledItem.getValue()).toBe(true);
    expect(model.state.isCached).toBe(true);
  });

  it("downloads again when AI match was switched back on while its model was being deleted", async () => {
    model.state.isCached = true;
    await isAiEnabledItem.setValue(true);
    const finishDeletion = await optOutWithSlowDeletion();
    await isAiEnabledItem.setValue(true);
    finishDeletion();
    await vi.waitFor(() => expect(client.downloadStarted).toHaveBeenCalledOnce());
  });

  it("doesn't report a model as ready while it is being deleted", async () => {
    model.state.isCached = true;
    await isAiEnabledItem.setValue(true);
    const finishDeletion = await optOutWithSlowDeletion();
    const status = sendMessage(MessageType.GET_AI_STATUS);
    finishDeletion();
    expect(await status).toMatchObject({ isModelReady: false });
  });

  it("doesn't report a model as ready when asked before the opt-out's storage event", async () => {
    // Left behind with the switch off, and no event about it has arrived
    model.state.isCached = true;
    expect(await sendMessage(MessageType.GET_AI_STATUS)).toMatchObject({ isModelReady: false });
    expect(model.state.isCached).toBe(false);
  });

  it("judges a preview requested while its model was being deleted once it is downloaded again", async () => {
    model.state.isCached = true;
    await isAiEnabledItem.setValue(true);
    const finishDeletion = await optOutWithSlowDeletion();
    await isAiEnabledItem.setValue(true);
    await sendMessage(MessageType.CLASSIFY_VIDEOS, {
      filter: PREVIEW_FILTER,
      videos: [PREVIEW_VIDEO]
    });
    // One macrotask: a pass that doesn't wait for the deletion has taken the request by then
    await new Promise(resolve => setTimeout(resolve));
    finishDeletion();
    await vi.waitFor(() => expect(client.downloadStarted).toHaveBeenCalledOnce());
    model.endDownload(true);

    await vi.waitFor(async () => {
      expect((await aiVerdictsItem.getValue())[getAiFilterKey(PREVIEW_FILTER)]).toEqual({
        [PREVIEW_VIDEO.videoId]: true
      });
    });
  });

  it("turns the switch back off after a failed download", async () => {
    const { reply } = await optInAndDownload();
    model.endDownload(false);
    expect(await reply).toBe(ModelDownloadOutcome.FAILED);
    expect(await isAiEnabledItem.getValue()).toBe(false);
  });

  it("leaves a switch alone that was turned back on while a failed download was being settled", async () => {
    const { reply } = await optInAndDownload();
    const gate = Promise.withResolvers<void>();
    model.state.fractionGate = gate.promise;
    client.readLocalModelDownloadFraction.mockClear();
    model.endDownload(false);
    await vi.waitFor(() => expect(client.readLocalModelDownloadFraction).toHaveBeenCalled());

    await isAiEnabledItem.setValue(false);
    await isAiEnabledItem.setValue(true);
    gate.resolve();
    await reply;
    expect(await isAiEnabledItem.getValue()).toBe(true);
  });

  it("leaves a download's end to the request waiting for it, whichever download the announcement is about", async () => {
    const { reply } = await optInAndDownload();
    model.state.isDownloading = false;
    await sendMessage(MessageType.AI_MODEL_DOWNLOAD_CHANGED, { fraction: null });
    expect(await isAiEnabledItem.getValue()).toBe(true);

    model.endDownload(false);
    expect(await reply).toBe(ModelDownloadOutcome.FAILED);
    expect(await isAiEnabledItem.getValue()).toBe(false);
  });

  it("calls a download stopped by turning AI match off cancelled, not failed", async () => {
    const { reply } = await optInAndDownload();
    await isAiEnabledItem.setValue(false);
    expect(await reply).toBe(ModelDownloadOutcome.CANCELLED);
  });

  it("switches back off when the browser closed on a download, and not before", async () => {
    await isAiEnabledItem.setValue(true);
    await isLocalModelUnsettledItem.setValue(true);
    model.state.isDownloading = true;
    await recoverLocalModel();
    expect(await isAiEnabledItem.getValue()).toBe(true);

    model.state.isDownloading = false;
    await recoverLocalModel();
    expect(await isAiEnabledItem.getValue()).toBe(false);
    expect(await isLocalModelUnsettledItem.getValue()).toBe(false);
    expect(client.downloadStarted).not.toHaveBeenCalled();
  });

  it("leaves a switch alone whose model finished downloading before the worker stopped", async () => {
    await isAiEnabledItem.setValue(true);
    await isLocalModelUnsettledItem.setValue(true);
    model.state.isCached = true;
    await recoverLocalModel();
    expect(await isAiEnabledItem.getValue()).toBe(true);
    expect(await isLocalModelUnsettledItem.getValue()).toBe(false);
  });

  it("deletes a model whose download ended after AI match was turned off", async () => {
    model.state.isCached = true;
    await sendMessage(MessageType.AI_MODEL_DOWNLOAD_CHANGED, { fraction: null });
    expect(model.state.isCached).toBe(false);
  });

  it("stops a download an earlier worker left running after the opt-out", async () => {
    model.state.isDownloading = true;
    await recoverLocalModel();
    expect(model.state.isDownloading).toBe(false);
  });
});
