import type { composeFeedContents } from "#feed/compose/feed-compose";

/** The videos this page session manages: it put them in the feed, or took them over, so it may take them out */
const insertedVideoIds = new Set<string>();

export function listInsertedVideoIds() {
  return [...insertedVideoIds];
}

/** Called in the same turn as the write it records, so a subscribe right after finds the videos it hands over */
export function recordFeedChange({
  insertedIds,
  removedIds
}: Pick<NonNullable<ReturnType<typeof composeFeedContents>>, "insertedIds" | "removedIds">) {
  for (const videoId of insertedIds) {
    insertedVideoIds.add(videoId);
  }

  for (const videoId of removedIds) {
    insertedVideoIds.delete(videoId);
  }
}

export function isInsertedVideo(videoId: string) {
  return insertedVideoIds.has(videoId);
}

/** Manages a video YouTube put in the feed like an inserted one */
export function takeOverVideo(videoId: string) {
  insertedVideoIds.add(videoId);
}

/** Leaves a video to YouTube; whether it was managed until now */
export function handOverVideo(videoId: string) {
  return insertedVideoIds.delete(videoId);
}
