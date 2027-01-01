import { describe, expect, it } from "vitest";

import { FilterKind, type RegexFilter } from "@/lib/filter/schema/video-filter-schema";
import type { SemiSubscription } from "@/lib/schemas/semi-subscription";
import { type SubscriptionCommand, SubscriptionCommandType } from "@/lib/schemas/subscription-command";
import { SubscriptionMode } from "@/lib/schemas/subscription-mode";
import { mergeSemiSubscription, reduceSubscriptions } from "@/lib/semi-subscription-storage";

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const OTHER_CHANNEL_ID = "UCXuqSBlHAE6Xw-yeJA0Tunw";
const CREATED_AT = 1_700_000_000_000;
const NOW = 1_800_000_000_000;
const AVATAR_URL = "https://yt3.googleusercontent.com/avatar=s88-c-k-c0x00ffffff-no-rj";

const IPHONE_FILTER: RegexFilter = {
  kind: FilterKind.REGEX,
  pattern: "iphone",
  flags: "i"
};

const PREVIOUS: SemiSubscription = {
  channelId: CHANNEL_ID,
  title: "Marques Brownlee",
  handle: "@mkbhd",
  avatarUrl: AVATAR_URL,
  followFilter: IPHONE_FILTER,
  hideFilter: {
    kind: FilterKind.REGEX,
    pattern: "shorts",
    flags: "i"
  },
  createdAt: CREATED_AT,
  isSubscribed: false
};

const REVIEW_FILTER: RegexFilter = {
  kind: FilterKind.REGEX,
  pattern: "review",
  flags: ""
};

describe("mergeSemiSubscription", () => {
  it("creates a followed semi-subscription stamped now, with no hide filter set", () => {
    expect(
      mergeSemiSubscription({
        previous: undefined,
        channel: {
          channelId: CHANNEL_ID,
          title: "Marques Brownlee",
          handle: "@mkbhd"
        },
        mode: SubscriptionMode.FOLLOW,
        filter: REVIEW_FILTER,
        now: NOW
      })
    ).toEqual({
      channelId: CHANNEL_ID,
      title: "Marques Brownlee",
      handle: "@mkbhd",
      followFilter: REVIEW_FILTER,
      hideFilter: null,
      createdAt: NOW,
      isSubscribed: false
    });
  });

  it("creates a subscribed one when it is first saved in hide mode, with no follow filter set", () => {
    expect(
      mergeSemiSubscription({
        previous: undefined,
        channel: {
          channelId: CHANNEL_ID,
          title: "Marques Brownlee"
        },
        mode: SubscriptionMode.HIDE,
        filter: REVIEW_FILTER,
        now: NOW
      })
    ).toEqual({
      channelId: CHANNEL_ID,
      title: "Marques Brownlee",
      followFilter: null,
      hideFilter: REVIEW_FILTER,
      createdAt: NOW,
      isSubscribed: true
    });
  });

  it("edits only the given mode's filter, keeping createdAt, the avatar and the handle from before", () => {
    expect(
      mergeSemiSubscription({
        previous: PREVIOUS,
        channel: {
          channelId: CHANNEL_ID,
          title: "Marques Brownlee"
        },
        mode: SubscriptionMode.HIDE,
        filter: REVIEW_FILTER,
        now: NOW
      })
    ).toEqual({
      ...PREVIOUS,
      hideFilter: REVIEW_FILTER
    });
  });

  it("takes fresher channel details from the page", () => {
    const merged = mergeSemiSubscription({
      previous: PREVIOUS,
      channel: {
        channelId: CHANNEL_ID,
        title: "MKBHD",
        handle: "@marques",
        avatarUrl: "https://yt3.googleusercontent.com/new=s88"
      },
      mode: SubscriptionMode.FOLLOW,
      filter: IPHONE_FILTER,
      now: NOW
    });
    expect(merged).toMatchObject({
      title: "MKBHD",
      handle: "@marques",
      avatarUrl: "https://yt3.googleusercontent.com/new=s88",
      createdAt: CREATED_AT,
      isSubscribed: false
    });
  });

  it("keeps the subscription state when a filter is edited in the other mode", () => {
    expect(
      mergeSemiSubscription({
        previous: {
          ...PREVIOUS,
          isSubscribed: true
        },
        channel: PREVIOUS,
        mode: SubscriptionMode.FOLLOW,
        filter: REVIEW_FILTER,
        now: NOW
      }).isSubscribed
    ).toBe(true);
  });
});

describe("reduceSubscriptions", () => {
  const subscriptions = { [CHANNEL_ID]: PREVIOUS };

  function reduce(command: SubscriptionCommand) {
    return reduceSubscriptions({
      subscriptions,
      command,
      now: NOW
    });
  }

  it("switches to hiding on an official subscribe and back on an unsubscribe, keeping both filters", () => {
    const subscribed = reduce({
      type: SubscriptionCommandType.SET_SUBSCRIBED,
      channelId: CHANNEL_ID,
      isSubscribed: true
    });
    expect(subscribed).toEqual({
      [CHANNEL_ID]: {
        ...PREVIOUS,
        isSubscribed: true
      }
    });
    expect(
      reduceSubscriptions({
        subscriptions: subscribed,
        command: {
          type: SubscriptionCommandType.SET_SUBSCRIBED,
          channelId: CHANNEL_ID,
          isSubscribed: false
        },
        now: NOW
      })
    ).toEqual(subscriptions);
  });

  it("replaces one mode's filter and keeps the rest", () => {
    expect(
      reduce({
        type: SubscriptionCommandType.SET_FILTER,
        channelId: CHANNEL_ID,
        mode: SubscriptionMode.FOLLOW,
        filter: REVIEW_FILTER,
        isMember: true
      })
    ).toEqual({
      [CHANNEL_ID]: {
        ...PREVIOUS,
        followFilter: REVIEW_FILTER,
        isMember: true
      }
    });
  });

  it("removes a channel", () => {
    expect(
      reduce({
        type: SubscriptionCommandType.REMOVE,
        channelId: CHANNEL_ID
      })
    ).toEqual({});
  });

  it("returns the same object when a command changes nothing", () => {
    const unchanging: SubscriptionCommand[] = [
      {
        type: SubscriptionCommandType.SET_SUBSCRIBED,
        channelId: OTHER_CHANNEL_ID,
        isSubscribed: true
      },
      {
        type: SubscriptionCommandType.SET_SUBSCRIBED,
        channelId: CHANNEL_ID,
        isSubscribed: false
      },
      {
        type: SubscriptionCommandType.REMOVE,
        channelId: OTHER_CHANNEL_ID
      },
      {
        type: SubscriptionCommandType.SET_FILTER,
        channelId: OTHER_CHANNEL_ID,
        mode: SubscriptionMode.FOLLOW,
        filter: REVIEW_FILTER
      },
      // An undo after the channel was semi-subscribed again
      {
        type: SubscriptionCommandType.RESTORE,
        subscription: {
          ...PREVIOUS,
          followFilter: REVIEW_FILTER
        }
      }
    ];
    for (const command of unchanging) {
      expect(reduce(command)).toBe(subscriptions);
    }
  });
});
