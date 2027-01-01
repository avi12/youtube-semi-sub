import type { VideoFilter } from "@/lib/filter/schema/video-filter-schema";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import type { ChannelInfo } from "@/lib/schemas/channel";
import { type SemiSubscription, type SemiSubscriptions, withModeFilter } from "@/lib/schemas/semi-subscription";
import { type SubscriptionCommand, SubscriptionCommandType } from "@/lib/schemas/subscription-command";
import { SubscriptionMode } from "@/lib/schemas/subscription-mode";
import { mutateStorageItem, semiSubscriptionsItem } from "@/lib/storage";

// Every write to the semi-subscriptions goes through here: each kind of change is a command any context sends and only
// the background stores, one after another, through one pure reducer

export async function readSemiSubscription(channelId: string) {
  const subscriptions = await semiSubscriptionsItem.getValue();
  return subscriptions[channelId] ?? null;
}

/** The optional fields a save keeps from what was stored when the page that opened it doesn't say */
function readCarriedFields({
  previous,
  channel,
  isMember
}: Pick<Parameters<typeof mergeSemiSubscription>[0], "previous" | "channel" | "isMember">) {
  const handle = channel.handle ?? previous?.handle;
  const avatarUrl = channel.avatarUrl ?? previous?.avatarUrl;
  const isMemberSet = isMember ?? previous?.isMember;
  return {
    ...(handle && {
      handle
    }),
    ...(avatarUrl && {
      avatarUrl
    }),
    ...(isMemberSet && {
      isMember: isMemberSet
    })
  };
}

/**
 * The stored entry after a save of one mode's filter: `createdAt`, the subscription state and the other mode's filter
 * survive an edit, and a channel opened from a page that lacks its avatar or handle keeps the ones stored before - as
 * does the membership, unless the save sets it. A new entry starts subscribed when it is saved in hide mode, with the
 * other mode's filter unset (`isFilterInert`)
 */
export function mergeSemiSubscription({
  previous,
  channel,
  mode,
  filter,
  isMember,
  now
}: Partial<Pick<SemiSubscription, "isMember">> & {
  previous: SemiSubscription | undefined;
  channel: ChannelInfo;
  mode: SubscriptionMode;
  filter: VideoFilter;
  now: number;
}) {
  const base: SemiSubscription = {
    channelId: channel.channelId,
    title: channel.title || previous?.title || "",
    followFilter: previous?.followFilter ?? null,
    hideFilter: previous?.hideFilter ?? null,
    createdAt: previous?.createdAt ?? now,
    isSubscribed: previous?.isSubscribed ?? mode === SubscriptionMode.HIDE,
    ...readCarriedFields({
      previous,
      channel,
      isMember
    })
  };
  return withModeFilter({
    subscription: base,
    mode,
    filter
  });
}

/** Replaces one mode's filter of a channel that is still semi-subscribed; the membership stays unless it is given */
function replaceModeFilter({
  current,
  mode,
  filter,
  isMember
}: Pick<Parameters<typeof mergeSemiSubscription>[0], "mode" | "filter" | "isMember"> & {
  current: SemiSubscription;
}) {
  const { isMember: previousMembership, ...rest } = withModeFilter({
    subscription: current,
    mode,
    filter
  });
  const isMemberSet = isMember ?? previousMembership;
  const next: SemiSubscription = {
    ...rest,
    ...(isMemberSet && {
      isMember: isMemberSet
    })
  };
  return next;
}

/** The semi-subscriptions after one command - the very same object when it changes nothing, so nothing is written */
export function reduceSubscriptions({
  subscriptions,
  command,
  now
}: {
  subscriptions: SemiSubscriptions;
  command: SubscriptionCommand;
  now: number;
}) {
  switch (command.type) {
    case SubscriptionCommandType.SAVE: {
      const { channel, mode, filter, isMember } = command;
      return {
        ...subscriptions,
        [channel.channelId]: mergeSemiSubscription({
          previous: subscriptions[channel.channelId],
          channel,
          mode,
          filter,
          isMember,
          now
        })
      };
    }

    case SubscriptionCommandType.REMOVE: {
      if (!Object.hasOwn(subscriptions, command.channelId)) {
        return subscriptions;
      }

      const { [command.channelId]: removed, ...rest } = subscriptions;
      return rest;
    }

    case SubscriptionCommandType.RESTORE: {
      const { subscription } = command;
      // Semi-subscribed again since the removal: what the user set up last stays
      if (Object.hasOwn(subscriptions, subscription.channelId)) {
        return subscriptions;
      }

      return {
        ...subscriptions,
        [subscription.channelId]: subscription
      };
    }

    case SubscriptionCommandType.SET_FILTER: {
      const { channelId, mode, filter, isMember } = command;
      const current = subscriptions[channelId];
      // A removed one stays removed
      if (!current) {
        return subscriptions;
      }

      return {
        ...subscriptions,
        [channelId]: replaceModeFilter({
          current,
          mode,
          filter,
          isMember
        })
      };
    }

    case SubscriptionCommandType.SET_SUBSCRIBED: {
      const { channelId, isSubscribed } = command;
      const current = subscriptions[channelId];
      const isUnchanged = !current || current.isSubscribed === isSubscribed;
      if (isUnchanged) {
        return subscriptions;
      }

      return {
        ...subscriptions,
        [channelId]: {
          ...current,
          isSubscribed
        }
      };
    }
  }
}

/** Background only: stores one command's change, after every command before it */
export function commitSubscriptionCommand(command: SubscriptionCommand) {
  return mutateStorageItem({
    item: semiSubscriptionsItem,
    mutator: subscriptions =>
      reduceSubscriptions({
        subscriptions,
        command,
        now: Date.now()
      })
  });
}

function changeSubscriptions(command: SubscriptionCommand) {
  return sendMessage(MessageType.CHANGE_SUBSCRIPTIONS, command);
}

export function saveSemiSubscription({
  channel,
  mode,
  filter,
  isMember
}: Pick<Parameters<typeof mergeSemiSubscription>[0], "channel" | "mode" | "filter" | "isMember">) {
  return changeSubscriptions({
    type: SubscriptionCommandType.SAVE,
    channel,
    mode,
    filter,
    isMember
  });
}

export function removeSemiSubscription(channelId: string) {
  return changeSubscriptions({
    type: SubscriptionCommandType.REMOVE,
    channelId
  });
}

/** Puts back a removed semi-subscription exactly as it was (the popup's undo) */
export function restoreSemiSubscription(subscription: SemiSubscription) {
  return changeSubscriptions({
    type: SubscriptionCommandType.RESTORE,
    subscription
  });
}

/** Replaces one mode's filter of a channel that is still semi-subscribed, and whether the user is its member */
export function setSemiSubscriptionFilter({
  channelId,
  mode,
  filter,
  isMember
}: Pick<SemiSubscription, "channelId"> &
  Pick<Parameters<typeof mergeSemiSubscription>[0], "mode" | "filter" | "isMember">) {
  return changeSubscriptions({
    type: SubscriptionCommandType.SET_FILTER,
    channelId,
    mode,
    filter,
    isMember
  });
}

/**
 * Switches a semi-subscription to hiding while the user is subscribed to its channel on YouTube, and back to following
 * once they unsubscribe. Both filters are kept either way; a channel that isn't semi-subscribed is left alone
 */
export function setSemiSubscriptionSubscribed({
  channelId,
  isSubscribed
}: Pick<SemiSubscription, "channelId" | "isSubscribed">) {
  return changeSubscriptions({
    type: SubscriptionCommandType.SET_SUBSCRIBED,
    channelId,
    isSubscribed
  });
}
