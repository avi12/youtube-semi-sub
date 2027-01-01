import { isRequest, isUrl } from "@/lib/dom-guards";
import { type OfficialSubscriptionChange, PageMessage, pageMessenger } from "@/lib/messaging/page-messaging";
import { whenPageStateKnown } from "@/lib/page/page-state";
import { channelIdSchema } from "@/lib/schemas/channel";
import { createStore } from "@/lib/state/store";
import { parseJson } from "@/lib/utils/json";
import { InnerTubePath } from "@/lib/youtube/site";
import { z } from "@/lib/zod";

// MAIN world: what this tab saw the user do with YouTube's own Subscribe button, newest first in line

const SUBSCRIPTION_ENDPOINT_PATHS: ReadonlySet<string> = new Set([InnerTubePath.SUBSCRIBE, InnerTubePath.UNSUBSCRIBE]);

const subscriptionRequestSchema = z.looseObject({
  channelIds: z.array(channelIdSchema).min(1)
});

const observedStore = createStore<ReadonlyMap<string, boolean>>(new Map());
const MAX_KEPT_SNAPSHOTS = 20;
/** The server snapshots this tab read, newest first - they name channels the user never semi-subscribed to as well */
const snapshotReadersStore = createStore<readonly ((channelId: string) => boolean | undefined)[]>([]);

let requestCount = 0;
/** The newest Subscribe or Unsubscribe request of each channel, by issue order, until it fails */
const newestRequestByChannel = new Map<string, number>();
/** What YouTube last accepted for each channel, by the order the requests were issued - never the responses' order */
const acceptedByChannel = new Map<
  string,
  {
    order: number;
    isSubscribed: boolean;
  }
>();
/** What the bridge was last told, which the page state only shows once the bridge has stored it */
const reportedByChannel = new Map<string, boolean>();

/**
 * Whether the user is subscribed to a channel on YouTube, as far as this tab knows: what it saw the user do, else the
 * newest snapshot that names the channel; undefined when none does
 */
export function readOfficialSubscription(channelId: string) {
  const observed = observedStore.get().get(channelId);
  if (observed !== undefined) {
    return observed;
  }

  for (const readIsSubscribed of snapshotReadersStore.get()) {
    const isSubscribed = readIsSubscribed(channelId);
    if (isSubscribed !== undefined) {
      return isSubscribed;
    }
  }
  return undefined;
}

export function setObservedOfficialSubscription({ channelId, isSubscribed }: OfficialSubscriptionChange) {
  const isUnchanged = observedStore.get().get(channelId) === isSubscribed;
  if (isUnchanged) {
    return;
  }

  observedStore.set(new Map(observedStore.get()).set(channelId, isSubscribed));
}

function forgetObservedOfficialSubscription(channelId: string) {
  const isObserved = observedStore.get().has(channelId);
  if (!isObserved) {
    return;
  }

  const observed = new Map(observedStore.get());
  observed.delete(channelId);
  observedStore.set(observed);
}

/** Calls back whenever `readOfficialSubscription` may answer differently */
export function onOfficialSubscriptionChange(listener: () => void) {
  const stopFollowingObserved = observedStore.subscribe(listener);
  const stopFollowingSnapshots = snapshotReadersStore.subscribe(listener);
  return () => {
    stopFollowingObserved();
    stopFollowingSnapshots();
  };
}

/** The bridge switches the channel's semi-subscription to hiding on a subscribe, and to following on an unsubscribe */
function reportOfficialSubscription(change: OfficialSubscriptionChange) {
  reportedByChannel.set(change.channelId, change.isSubscribed);
  pageMessenger.sendMessage(PageMessage.OFFICIAL_SUBSCRIPTION_CHANGED, change).catch(() => {});
}

/**
 * Lines the stored subscription states up with a server snapshot of the user's official subscriptions (the guide, a
 * channel or watch page), so subscribing or unsubscribing elsewhere - another device, the app - switches modes too. A
 * snapshot is applied once, as soon as the extension state is known, never again on later state changes - so tabs
 * holding snapshots of different ages can't flip a channel back and forth. What this tab saw the user do outranks any
 * snapshot
 */
export function applySubscriptionSnapshot(readIsSubscribed: (channelId: string) => boolean | undefined) {
  snapshotReadersStore.set([readIsSubscribed, ...snapshotReadersStore.get()].slice(0, MAX_KEPT_SNAPSHOTS));
  whenPageStateKnown(({ subscriptions }) => {
    for (const { channelId, isSubscribed: isStoredSubscribed } of Object.values(subscriptions)) {
      const isSubscribed = readIsSubscribed(channelId);
      const isSkipped = isSubscribed === undefined || observedStore.get().has(channelId);
      if (isSkipped) {
        continue;
      }

      // An older snapshot's report may still be on its way to storage, so the stored state alone can't tell
      const reported = reportedByChannel.get(channelId) ?? isStoredSubscribed;
      const isUnchanged = isSubscribed === isStoredSubscribed && isSubscribed === reported;
      if (isUnchanged) {
        continue;
      }

      reportOfficialSubscription({
        channelId,
        isSubscribed
      });
    }
  });
}

function getRequestUrl(input: RequestInfo | URL) {
  if (isRequest(input)) {
    return input.url;
  }

  return isUrl(input) ? input.href : input;
}

function getSubscriptionEndpointPath(input: RequestInfo | URL) {
  try {
    const { pathname } = new URL(getRequestUrl(input), location.origin);
    return SUBSCRIPTION_ENDPOINT_PATHS.has(pathname) ? pathname : null;
  } catch {
    // Left for fetch itself to reject
    return null;
  }
}

/** Must run before the request is handed on - fetch consumes a Request's body */
function readRequestBody({ input, init }: { input: RequestInfo | URL; init: RequestInit | undefined }) {
  const body = init?.body;
  if (typeof body === "string") {
    return Promise.resolve(body);
  }

  const isBodyInRequest = isRequest(input) && body === undefined;
  if (isBodyInRequest) {
    return input.clone().text();
  }

  return Promise.resolve(null);
}

/**
 * Responses can arrive in another order than the presses: of the accepted requests the one issued last counts, and a
 * failed one leaves the channel as the last accepted one did
 */
function settleSubscriptionRequest({
  channelId,
  isSubscribed,
  order,
  isAccepted
}: OfficialSubscriptionChange & {
  order: number;
  isAccepted: boolean;
}) {
  const isNewestAccepted = isAccepted && order > (acceptedByChannel.get(channelId)?.order ?? 0);
  if (isNewestAccepted) {
    acceptedByChannel.set(channelId, {
      order,
      isSubscribed
    });
    reportOfficialSubscription({
      channelId,
      isSubscribed
    });
  }

  const isNewerRequestStanding = order < (newestRequestByChannel.get(channelId) ?? 0);
  if (isNewerRequestStanding) {
    return;
  }

  if (!isAccepted) {
    newestRequestByChannel.delete(channelId);
  }

  const accepted = acceptedByChannel.get(channelId);
  if (!accepted) {
    forgetObservedOfficialSubscription(channelId);
    return;
  }

  setObservedOfficialSubscription({
    channelId,
    isSubscribed: accepted.isSubscribed
  });
}

async function followSubscriptionRequest({
  order,
  endpointPath,
  requestBody,
  response
}: {
  order: number;
  endpointPath: string;
  requestBody: Promise<string | null>;
  response: Promise<Response>;
}) {
  const acceptance = response.then(
    ({ ok }) => ok,
    () => false
  );
  const requestText = await requestBody;
  if (requestText === null) {
    return;
  }

  const parsed = subscriptionRequestSchema.safeParse(parseJson(requestText));
  if (!parsed.success) {
    return;
  }

  const { channelIds } = parsed.data;
  for (const channelId of channelIds) {
    newestRequestByChannel.set(channelId, Math.max(order, newestRequestByChannel.get(channelId) ?? 0));
  }

  const isAccepted = await acceptance;
  for (const channelId of channelIds) {
    settleSubscriptionRequest({
      channelId,
      isSubscribed: endpointPath === InnerTubePath.SUBSCRIBE,
      order,
      isAccepted
    });
  }
}

/** Wraps fetch transparently: every call goes to the previous fetch untouched and gets its exact promise back */
export function installSubscriptionWatch() {
  const previousFetch = globalThis.fetch;

  globalThis.fetch = function watchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const endpointPath = getSubscriptionEndpointPath(input);
    if (!endpointPath) {
      return previousFetch(input, init);
    }

    const requestBody = readRequestBody({
      input,
      init
    }).catch(() => null);
    const response = previousFetch(input, init);
    requestCount++;
    followSubscriptionRequest({
      order: requestCount,
      endpointPath,
      requestBody,
      response
    }).catch(() => {});
    return response;
  };
}
