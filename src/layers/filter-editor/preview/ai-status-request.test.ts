import { beforeEach, describe, expect, it, vi } from "vitest";

import { AiEngine, type AiStatus } from "@/lib/ai/ai-status";
import { sendMessage } from "@/lib/messaging/extension-messaging";

import { createAiStatusRequest } from "./ai-status-request";

vi.mock(import("@/lib/messaging/extension-messaging"), async importOriginal => ({
  ...(await importOriginal()),
  sendMessage: vi.fn()
}));

const MISSING_MODEL: AiStatus = {
  engine: AiEngine.LITE_RT,
  isModelReady: false,
  download: null
};
const READY_MODEL: AiStatus = {
  ...MISSING_MODEL,
  isModelReady: true
};

describe("createAiStatusRequest", () => {
  beforeEach(() => {
    vi.mocked(sendMessage).mockReset();
  });

  it("drops an answer that lands after a newer question was asked", async () => {
    const older = Promise.withResolvers<AiStatus>();
    vi.mocked(sendMessage).mockReturnValueOnce(older.promise).mockResolvedValueOnce(READY_MODEL);
    const onStatus = vi.fn();
    const request = createAiStatusRequest(onStatus);

    const olderRefresh = request.refresh();
    await request.refresh();
    older.resolve(MISSING_MODEL);
    await olderRefresh;
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(READY_MODEL);
  });

  it("drops an answer that lands after the editor is gone", async () => {
    const gate = Promise.withResolvers<AiStatus>();
    vi.mocked(sendMessage).mockReturnValueOnce(gate.promise);
    const onStatus = vi.fn();
    const request = createAiStatusRequest(onStatus);

    const refresh = request.refresh();
    request.cancel();
    gate.resolve(READY_MODEL);
    await refresh;
    expect(onStatus).not.toHaveBeenCalled();
  });
});
