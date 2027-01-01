import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatRole } from "@/lib/ai/chat-message";

import { deleteLiteRtModel, downloadLiteRtModel, inferWithLiteRt } from "./litert-host";

const ASK = [
  {
    role: ChatRole.USER,
    content: "Judge these"
  }
];
const ENGINE_IDLE_MS = 60_000;

const fake = vi.hoisted(() => ({
  events: new Array<string>(),
  isCached: true,
  createEngine: vi.fn(),
  cancel: vi.fn(),
  sendMessage: vi.fn<() => Promise<{ content: string }>>()
}));

vi.mock("@litert-lm/core", () => ({
  Engine: {
    create: fake.createEngine
  },
  async getOrLoadGlobalLiteRtLm() {},
  unloadLiteRtLm() {}
}));

vi.mock("@/lib/messaging/extension-messaging", async importOriginal => ({
  ...(await importOriginal<object>()),
  async sendMessage() {}
}));

vi.mock("./litert-model", () => ({
  LITERT_MODEL_URL: "https://example.com/model",
  isLiteRtModelCached: async () => fake.isCached,
  readLiteRtModelBlob: async () => (fake.isCached ? new Blob() : null),
  openLiteRtModelCache: async () => ({
    async put() {}
  }),
  async deleteLiteRtModelCache() {
    fake.isCached = false;
    fake.events.push("model deleted");
  }
}));

describe("the LiteRT-LM host", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { origin: "chrome-extension://id" });
    fake.events.length = 0;
    fake.isCached = true;
    fake.sendMessage.mockReset();
    fake.createEngine.mockReset();
    fake.cancel.mockReset();
    fake.createEngine.mockImplementation(async () => ({
      createConversation: async () => ({
        sendMessage: fake.sendMessage,
        cancel: fake.cancel,
        async delete() {}
      }),
      async delete() {
        fake.events.push("engine freed");
      }
    }));
  });

  afterEach(async () => {
    await deleteLiteRtModel();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("cuts a running inference short, then frees the engine and deletes the model", async () => {
    const reply = Promise.withResolvers<{ content: string }>();
    fake.sendMessage.mockReturnValueOnce(reply.promise);
    const inference = inferWithLiteRt(ASK);
    const waitingInference = inferWithLiteRt(ASK);
    await vi.waitFor(() => expect(fake.sendMessage).toHaveBeenCalled());

    const deletion = deleteLiteRtModel();
    expect(fake.cancel).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.events).toEqual([]);

    reply.resolve({ content: "half a rep" });
    expect(await Promise.all([inference, waitingInference])).toEqual([null, null]);
    await deletion;
    expect(fake.sendMessage).toHaveBeenCalledOnce();
    expect(fake.events).toEqual(["engine freed", "model deleted"]);
  });

  it("cancels an inference that is stuck, so the next one gets its turn", async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timeout.signal);
    const stuck = Promise.withResolvers<{ content: string }>();
    fake.sendMessage.mockReturnValueOnce(stuck.promise).mockResolvedValue({ content: "done" });
    fake.cancel.mockImplementation(() => stuck.reject(new Error("Cancelled")));
    const inference = inferWithLiteRt(ASK);
    await vi.waitFor(() => expect(fake.sendMessage).toHaveBeenCalled());
    timeout.abort();
    expect(await inference).toBeNull();
    expect(await inferWithLiteRt(ASK)).toBe("done");
  });

  it("gives an idle engine back, and loads it again for the next inference", async () => {
    fake.sendMessage.mockResolvedValue({ content: "done" });
    await inferWithLiteRt(ASK);
    await vi.advanceTimersByTimeAsync(ENGINE_IDLE_MS);
    expect(fake.events).toEqual(["engine freed"]);
    expect(await inferWithLiteRt(ASK)).toBe("done");
    expect(fake.createEngine).toHaveBeenCalledTimes(2);
  });

  it("doesn't retry an engine that failed to load until the model was deleted", async () => {
    fake.createEngine.mockRejectedValueOnce(new Error("No adapter"));
    fake.sendMessage.mockResolvedValue({ content: "done" });
    expect(await inferWithLiteRt(ASK)).toBeNull();
    expect(await inferWithLiteRt(ASK)).toBeNull();
    expect(fake.createEngine).toHaveBeenCalledOnce();

    await deleteLiteRtModel();
    fake.isCached = true;
    expect(await inferWithLiteRt(ASK)).toBe("done");
  });

  it("shares one download between two requests made at once", async () => {
    fake.isCached = false;
    const fetchModel = vi.fn(async () => new Response("model"));
    vi.stubGlobal("fetch", fetchModel);
    expect(await Promise.all([downloadLiteRtModel(), downloadLiteRtModel()])).toEqual([true, true]);
    expect(fetchModel).toHaveBeenCalledOnce();
  });
});
