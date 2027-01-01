import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TITLE_FILTER } from "@/lib/filter/schema/video-filter-schema";
import { PageMessage, pageMessenger, type PageState } from "@/lib/messaging/page-messaging";
import type { SemiSubscription } from "@/lib/schemas/semi-subscription";

import {
  applySubscriptionSnapshot,
  installSubscriptionWatch,
  readOfficialSubscription,
  setObservedOfficialSubscription
} from "./official-subscription";

vi.mock("@/lib/messaging/page-messaging", () => ({
  PageMessage: {
    officialSubscriptionChanged: "officialSubscriptionChanged"
  },
  pageMessenger: {
    sendMessage: vi.fn(() => Promise.resolve())
  }
}));

const pageStateListeners: ((state: PageState) => void)[] = [];

vi.mock("@/lib/page/page-state", () => ({
  whenPageStateKnown: (listener: (state: PageState) => void) => pageStateListeners.push(listener)
}));

const SUBSCRIBE_URL = "/youtubei/v1/subscription/subscribe?prettyPrint=false";
const UNSUBSCRIBE_URL = "https://www.youtube.com/youtubei/v1/subscription/unsubscribe?prettyPrint=false";
const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const OTHER_CHANNEL_ID = "UCuAXFkgsw1L7xaCfnd5JJOw";
const HTTP_FORBIDDEN = 403;

function buildBody(channelIds: string[]) {
  return JSON.stringify({
    context: {},
    channelIds,
    params: "EgIIAhgA"
  });
}

async function flushReports() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe("installSubscriptionWatch", () => {
  const previousFetch = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(new Response("{}")));

  beforeEach(() => {
    vi.stubGlobal("location", { origin: "https://www.youtube.com" });
    vi.stubGlobal("fetch", previousFetch);
    installSubscriptionWatch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("hands every other request to the previous fetch and returns its exact promise", () => {
    const response = Promise.resolve(new Response("feed"));
    previousFetch.mockReturnValueOnce(response);
    const init = { method: "POST" };
    expect(fetch("/youtubei/v1/browse", init)).toBe(response);
    expect(previousFetch).toHaveBeenCalledWith("/youtubei/v1/browse", init);
  });

  it("reports a successful Subscribe without touching the response body", async () => {
    const response = await fetch(SUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([CHANNEL_ID])
    });
    await flushReports();
    expect(response.bodyUsed).toBe(false);
    expect(readOfficialSubscription(CHANNEL_ID)).toBe(true);
    expect(pageMessenger.sendMessage).toHaveBeenCalledWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId: CHANNEL_ID,
      isSubscribed: true
    });
  });

  it("reads the channel ids of an Unsubscribe sent as a Request", async () => {
    await fetch(
      new Request(UNSUBSCRIBE_URL, {
        method: "POST",
        body: buildBody([OTHER_CHANNEL_ID])
      })
    );
    await flushReports();
    expect(readOfficialSubscription(OTHER_CHANNEL_ID)).toBe(false);
    expect(pageMessenger.sendMessage).toHaveBeenCalledWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId: OTHER_CHANNEL_ID,
      isSubscribed: false
    });
  });

  it("ignores a failed request", async () => {
    previousFetch.mockResolvedValueOnce(new Response("{}", { status: HTTP_FORBIDDEN }));
    await fetch(UNSUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([CHANNEL_ID])
    });
    await flushReports();
    expect(pageMessenger.sendMessage).not.toHaveBeenCalled();
  });

  /** Issues both requests at once; each is answered when its gate opens */
  function pressTwice() {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    previousFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    return {
      first,
      second
    };
  }

  it("keeps the later press when the responses arrive in reverse", async () => {
    const channelId = "UCsBjURrPoezykLs9EqgamOA";
    const { first, second } = pressTwice();
    void fetch(SUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    void fetch(UNSUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    second.resolve(new Response("{}"));
    await flushReports();
    first.resolve(new Response("{}"));
    await flushReports();
    expect(readOfficialSubscription(channelId)).toBe(false);
    expect(pageMessenger.sendMessage).toHaveBeenCalledExactlyOnceWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId,
      isSubscribed: false
    });
  });

  it("counts an earlier press accepted after the later one failed", async () => {
    const channelId = "UC-lHJZR3Gqxm24_Vd_AJ5Yw";
    const { first, second } = pressTwice();
    void fetch(SUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    void fetch(UNSUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    setObservedOfficialSubscription({
      channelId,
      isSubscribed: false
    });
    second.resolve(new Response("{}", { status: HTTP_FORBIDDEN }));
    await flushReports();
    first.resolve(new Response("{}"));
    await flushReports();
    expect(readOfficialSubscription(channelId)).toBe(true);
  });

  it("goes back to the last accepted press when the later one fails after it", async () => {
    const channelId = "UCHnyfMqiRRG1u-2MsSQLbXA";
    const { first, second } = pressTwice();
    void fetch(SUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    void fetch(UNSUBSCRIBE_URL, {
      method: "POST",
      body: buildBody([channelId])
    });
    setObservedOfficialSubscription({
      channelId,
      isSubscribed: false
    });
    first.resolve(new Response("{}"));
    await flushReports();
    expect(readOfficialSubscription(channelId)).toBe(false);
    second.resolve(new Response("{}", { status: HTTP_FORBIDDEN }));
    await flushReports();
    expect(readOfficialSubscription(channelId)).toBe(true);
  });

  it("ignores a body without channel ids", async () => {
    await fetch(SUBSCRIBE_URL, {
      method: "POST",
      body: "not json"
    });
    await flushReports();
    expect(pageMessenger.sendMessage).not.toHaveBeenCalled();
  });
});

describe("applySubscriptionSnapshot", () => {
  const followedChannelId = "UCX6OQ3DkcsbYNE6H8uQQuVA";
  const subscribedChannelId = "UCBR8-60-B28hp2BmDPdntcQ";
  const unmentionedChannelId = "UC4REwc30LXHzKSkpqSwhR-Q";
  const observedChannelId = "UCjkyfFH-MWZhasolgds05EA";

  function buildSubscription({ channelId, isSubscribed }: Pick<SemiSubscription, "channelId" | "isSubscribed">) {
    const subscription: SemiSubscription = {
      channelId,
      title: channelId,
      followFilter: DEFAULT_TITLE_FILTER,
      hideFilter: DEFAULT_TITLE_FILTER,
      createdAt: 1,
      isSubscribed
    };
    return subscription;
  }

  function deliverPageState(subscriptions: SemiSubscription[]) {
    const state: PageState = {
      isExtensionEnabled: true,
      isAnimationsEnabled: true,
      isAiEnabled: false,
      aiVerdicts: {},
      subscriptions: Object.fromEntries(subscriptions.map(subscription => [subscription.channelId, subscription])),
      followedUploads: [],
      hiddenVideoIds: []
    };
    for (const listener of pageStateListeners.splice(0)) {
      listener(state);
    }
  }

  afterEach(() => {
    pageStateListeners.length = 0;
    vi.clearAllMocks();
  });

  it("switches what the snapshot shows subscribed to hiding and the rest to following, once the state is known", () => {
    const snapshot = new Map([
      [followedChannelId, true],
      [subscribedChannelId, false]
    ]);
    applySubscriptionSnapshot(channelId => snapshot.get(channelId));
    expect(pageMessenger.sendMessage).not.toHaveBeenCalled();

    deliverPageState([
      buildSubscription({
        channelId: followedChannelId,
        isSubscribed: false
      }),
      buildSubscription({
        channelId: subscribedChannelId,
        isSubscribed: true
      }),
      buildSubscription({
        channelId: unmentionedChannelId,
        isSubscribed: true
      })
    ]);
    expect(pageMessenger.sendMessage).toHaveBeenCalledTimes(2);
    expect(pageMessenger.sendMessage).toHaveBeenCalledWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId: followedChannelId,
      isSubscribed: true
    });
    expect(pageMessenger.sendMessage).toHaveBeenCalledWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId: subscribedChannelId,
      isSubscribed: false
    });
  });

  it("ends on the newest snapshot when an older one's switch isn't stored yet", () => {
    const channelId = "UCY1kMZp36IQSyNx_9h4mpCg";
    applySubscriptionSnapshot(() => true);
    applySubscriptionSnapshot(() => false);
    deliverPageState([
      buildSubscription({
        channelId,
        isSubscribed: false
      })
    ]);
    expect(pageMessenger.sendMessage).toHaveBeenLastCalledWith(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, {
      channelId,
      isSubscribed: false
    });
  });

  it("leaves channels that already match, and those this tab saw the user subscribe to or leave", () => {
    const matchingChannelId = "UC29ju8bIPH5as8OGnQzwJyA";
    setObservedOfficialSubscription({
      channelId: observedChannelId,
      isSubscribed: false
    });
    applySubscriptionSnapshot(() => true);
    deliverPageState([
      buildSubscription({
        channelId: matchingChannelId,
        isSubscribed: true
      }),
      buildSubscription({
        channelId: observedChannelId,
        isSubscribed: false
      })
    ]);
    expect(pageMessenger.sendMessage).not.toHaveBeenCalled();
  });
});
