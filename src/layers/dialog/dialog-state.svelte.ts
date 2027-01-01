import { createSubmission } from "#filter-editor";
import { DEFAULT_TITLE_FILTER, type VideoFilter } from "@/lib/filter/schema/video-filter-schema";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import type { FeedVideo } from "@/lib/schemas/feed-video";
import { getModeFilter, getSubscriptionMode, type SemiSubscription } from "@/lib/schemas/semi-subscription";
import type { SubscriptionMode } from "@/lib/schemas/subscription-mode";
import { readSemiSubscription } from "@/lib/semi-subscription-storage";
import { createLatestOperation } from "@/lib/state/latest-operation";

enum VideosStatus {
  LOADING = "loading",
  LOADED = "loaded",
  FAILED = "failed"
}

/**
 * What the dialog shows: the user's own edits over what is stored over the defaults. The edits are kept apart from the
 * stored semi-subscription, so one that is read late never overwrites them
 */
export function createDialogState({
  channelId,
  isSubscribed
}: Pick<SemiSubscription, "channelId"> & {
  /** What the page shows outranks what is stored, which follows it a moment later */
  isSubscribed: boolean | undefined;
}) {
  let storedSubscription = $state.raw<SemiSubscription | null>(null);
  let isStoredSubscriptionRead = $state(false);
  let pickedMode = $state<SubscriptionMode | null>(null);
  let editedFilter = $state.raw<VideoFilter | null>(null);
  let editedMembership = $state<boolean | null>(null);
  let videos = $state.raw<FeedVideo[]>([]);
  let videosStatus = $state(VideosStatus.LOADING);

  const activeMode = $derived(
    getSubscriptionMode({
      isSubscribed: isSubscribed ?? storedSubscription?.isSubscribed ?? false
    })
  );
  const mode = $derived(pickedMode ?? activeMode);
  const filter = $derived.by(() => {
    const storedFilter =
      storedSubscription &&
      getModeFilter({
        subscription: storedSubscription,
        mode
      });
    return editedFilter ?? storedFilter ?? DEFAULT_TITLE_FILTER;
  });

  const submission = createSubmission();
  const videosLoad = createLatestOperation();
  const storedRead = createLatestOperation();

  async function loadVideos() {
    const signal = videosLoad.begin();
    videosStatus = VideosStatus.LOADING;
    const loadedVideos = await sendMessage(MessageType.REFRESH_CHANNEL, { channelId }).catch(() => null);
    if (signal.aborted) {
      return;
    }

    if (!loadedVideos) {
      videosStatus = VideosStatus.FAILED;
      return;
    }

    videos = loadedVideos;
    videosStatus = VideosStatus.LOADED;
  }

  async function readStored() {
    const signal = storedRead.begin();
    const stored = await readSemiSubscription(channelId).catch(() => null);
    if (signal.aborted) {
      return;
    }

    storedSubscription = stored;
    isStoredSubscriptionRead = true;
  }

  return {
    submission,
    get mode() {
      return mode;
    },
    get isModeActive() {
      return mode === activeMode;
    },
    get filter() {
      return filter;
    },
    get isMember() {
      return editedMembership ?? storedSubscription?.isMember ?? false;
    },
    /** Undefined until the user sets it, so a save leaves the stored one alone */
    get editedMembership() {
      return editedMembership ?? undefined;
    },
    get isEditing() {
      return storedSubscription !== null;
    },
    get isStoredSubscriptionRead() {
      return isStoredSubscriptionRead;
    },
    get videos() {
      return videos;
    },
    get isLoadingVideos() {
      return videosStatus === VideosStatus.LOADING;
    },
    get isVideosLoadFailed() {
      return videosStatus === VideosStatus.FAILED;
    },
    loadVideos,
    readStored,
    pickMode(picked: SubscriptionMode) {
      pickedMode = picked;
      editedFilter = null;
    },
    editFilter(edited: VideoFilter) {
      // Written for the mode on screen, so a stored subscription read later must not move it to the other one
      pickedMode = mode;
      editedFilter = edited;
    },
    editMembership(isMember: boolean) {
      editedMembership = isMember;
    },
    /** The dialog is gone: whatever still runs changes nothing anymore */
    dispose() {
      videosLoad.cancel();
      storedRead.cancel();
      submission.dispose();
    }
  };
}
