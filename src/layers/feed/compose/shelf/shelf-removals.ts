import { readShelf, videoIdFromShelfItem } from "#feed/items/feed-items";

// Removed videos leave every shelf YouTube put in the feed, such as "Most relevant", not only the Latest band and the
// Shorts shelf. Only the Shorts shelf ever takes semi-subscribed videos in; the others only lose videos, and stay where
// they are even when emptied

/** Every root-level shelf but the one at `iSkipped` that holds a removed video, with its remaining items */
export function planShelfRemovals({
  contents,
  removedVideoIds,
  iSkipped
}: {
  contents: readonly unknown[];
  removedVideoIds: ReadonlySet<string>;
  iSkipped: number;
}) {
  return [...contents.entries()].flatMap(([iItem, item]) => {
    const shelf = iItem === iSkipped ? null : readShelf(item);
    if (!shelf) {
      return [];
    }

    function isRemoved(shelfItem: unknown) {
      return removedVideoIds.has(videoIdFromShelfItem(shelfItem) ?? "");
    }

    const removedIds = shelf.items.filter(isRemoved).flatMap(shelfItem => videoIdFromShelfItem(shelfItem) ?? []);
    if (removedIds.length === 0) {
      return [];
    }

    return [
      {
        iItem,
        removedIds,
        item: shelf.withItems(shelf.items.filter(shelfItem => !isRemoved(shelfItem)))
      }
    ];
  });
}
