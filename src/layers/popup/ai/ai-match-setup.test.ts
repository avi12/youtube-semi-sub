import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { downloadBuiltInModel } from "#ai-match";
import { AiEngine, type AiStatus, ModelDownloadOutcome } from "@/lib/ai/ai-status";
import { MessageType, onMessage, sendMessage } from "@/lib/messaging/extension-messaging";
import { isAiEnabledItem } from "@/lib/storage";

import {
  aiMatchSetup,
  followModelDownload,
  refreshAiStatus,
  turnOffAiMatch,
  turnOnAiMatch
} from "./ai-match-setup.svelte";

vi.mock(import("#ai-match"), async importOriginal => ({
  ...(await importOriginal()),
  downloadBuiltInModel: vi.fn()
}));
vi.mock(import("@/lib/messaging/extension-messaging"), async importOriginal => ({
  ...(await importOriginal()),
  onMessage: vi.fn(),
  sendMessage: vi.fn()
}));

const BUILT_IN_STATUS: AiStatus = {
  engine: AiEngine.BUILT_IN,
  isModelReady: false,
  download: null
};
const LOCAL_STATUS: AiStatus = {
  ...BUILT_IN_STATUS,
  engine: AiEngine.LITE_RT
};

/** Every download started, settled by hand */
function gateDownloads() {
  const gates: PromiseWithResolvers<boolean>[] = [];
  vi.mocked(downloadBuiltInModel).mockImplementation(() => {
    const gate = Promise.withResolvers<boolean>();
    gates.push(gate);
    return gate.promise;
  });
  return gates;
}

function readDownloadOptions(i: number) {
  return vi.mocked(downloadBuiltInModel).mock.calls[i]?.[0];
}

describe("the AI match opt-in", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    fakeBrowser.reset();
    vi.mocked(sendMessage).mockResolvedValue(BUILT_IN_STATUS);
    await turnOffAiMatch();
  });

  it("starts the built-in download inside the click", () => {
    gateDownloads();
    void turnOnAiMatch();
    expect(downloadBuiltInModel).toHaveBeenCalledTimes(1);
  });

  it("leaves a second opt-in alone when the cancelled first one ends", async () => {
    const gates = gateDownloads();
    const first = turnOnAiMatch();
    const off = turnOffAiMatch();
    const second = turnOnAiMatch();
    expect(readDownloadOptions(0)?.signal.aborted).toBe(true);
    readDownloadOptions(1)?.onProgress(0.5);
    readDownloadOptions(0)?.onProgress(0.9);

    gates[0]?.resolve(false);
    await Promise.all([first, off]);
    expect(aiMatchSetup.download).toEqual({ fraction: 0.5 });
    expect(aiMatchSetup.isFailed).toBe(false);
    await expect(isAiEnabledItem.getValue()).resolves.toBe(true);

    // The second is still the one a cancel reaches
    const offAgain = turnOffAiMatch();
    expect(readDownloadOptions(1)?.signal.aborted).toBe(true);
    gates[1]?.resolve(false);
    await Promise.all([second, offAgain]);
    expect(aiMatchSetup.isFailed).toBe(false);
  });

  it("switches back off and says so when the download fails", async () => {
    const gates = gateDownloads();
    const on = turnOnAiMatch();
    gates[0]?.resolve(false);
    await on;
    expect(aiMatchSetup.isFailed).toBe(true);
    expect(aiMatchSetup.download).toBeNull();
    await expect(isAiEnabledItem.getValue()).resolves.toBe(false);
  });

  it("says a local download failed even when the background switched AI match off first", async () => {
    vi.mocked(sendMessage).mockResolvedValue(LOCAL_STATUS);
    await refreshAiStatus();
    vi.mocked(sendMessage).mockImplementation(async type => {
      if (type === MessageType.DOWNLOAD_AI_MODEL) {
        await isAiEnabledItem.setValue(false);
        return ModelDownloadOutcome.FAILED;
      }

      return LOCAL_STATUS;
    });

    await turnOnAiMatch();
    expect(aiMatchSetup.isFailed).toBe(true);
  });

  /** A local opt-in whose download request is answered by `reply`, with `status` what the background reports after */
  async function turnOnLocal({ reply, status }: { reply: Promise<ModelDownloadOutcome>; status: AiStatus }) {
    vi.mocked(sendMessage).mockResolvedValue(LOCAL_STATUS);
    await refreshAiStatus();
    vi.mocked(sendMessage).mockImplementation(type =>
      type === MessageType.DOWNLOAD_AI_MODEL ? reply : Promise.resolve(status)
    );
    await turnOnAiMatch();
  }

  it("shows no failure for a local download another popup cancelled", async () => {
    await turnOnLocal({
      reply: Promise.resolve(ModelDownloadOutcome.CANCELLED),
      status: LOCAL_STATUS
    });
    expect(aiMatchSetup.isFailed).toBe(false);
    expect(aiMatchSetup.download).toBeNull();
  });

  it("keeps showing a local download that goes on after the background stopped", async () => {
    await turnOnLocal({
      reply: Promise.reject(new Error("Worker stopped")),
      status: {
        ...LOCAL_STATUS,
        download: {
          fraction: 0.4
        }
      }
    });
    expect(aiMatchSetup.download).toEqual({ fraction: 0.4 });
    expect(aiMatchSetup.isFailed).toBe(false);
    await expect(isAiEnabledItem.getValue()).resolves.toBe(true);
  });

  it("drops a status reply that a newer one overtook", async () => {
    const older = Promise.withResolvers<AiStatus>();
    const readyStatus: AiStatus = {
      ...BUILT_IN_STATUS,
      isModelReady: true
    };
    vi.mocked(sendMessage).mockReturnValueOnce(older.promise).mockResolvedValueOnce(readyStatus);
    const olderRefresh = refreshAiStatus();
    await refreshAiStatus();
    older.resolve(BUILT_IN_STATUS);
    await olderRefresh;
    expect(aiMatchSetup.status).toEqual(readyStatus);
  });

  it("doesn't let the end of a cancelled local download clear the next one's progress", async () => {
    vi.mocked(sendMessage).mockResolvedValue(LOCAL_STATUS);
    await refreshAiStatus();
    const gate = Promise.withResolvers<ModelDownloadOutcome>();
    vi.mocked(sendMessage).mockImplementation(type =>
      type === MessageType.DOWNLOAD_AI_MODEL ? gate.promise : Promise.resolve(LOCAL_STATUS)
    );
    followModelDownload();
    const announce = vi.mocked(onMessage).mock.calls[0]?.[1];

    const off = turnOffAiMatch();
    void announce?.({ fraction: 0.4 });
    expect(aiMatchSetup.download).toBeNull();

    const on = turnOnAiMatch();
    void announce?.({ fraction: null });
    expect(aiMatchSetup.download).toEqual({ fraction: 0 });

    gate.resolve(ModelDownloadOutcome.DOWNLOADED);
    await Promise.all([off, on]);
    expect(aiMatchSetup.download).toBeNull();
    expect(aiMatchSetup.isFailed).toBe(false);
  });

  it("finds out that turning off a moment ago deleted the model a stale status called ready", async () => {
    vi.mocked(sendMessage).mockResolvedValue({
      ...LOCAL_STATUS,
      isModelReady: true
    });
    await refreshAiStatus();
    vi.mocked(sendMessage).mockResolvedValue(LOCAL_STATUS);

    await turnOnAiMatch();
    expect(aiMatchSetup.status).toEqual(LOCAL_STATUS);
  });
});
