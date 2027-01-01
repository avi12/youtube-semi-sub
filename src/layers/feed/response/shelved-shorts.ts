// The Shorts the current feed load put in a shelf, by the page that holds them: a later page takes only the Shorts no
// other page shelved. A page can be read more than once - by YouTube, and by YouTube Auto Feed from a clone - and each
// read has to come out the same, whatever was read in between

let firstPageKey: string | null = null;
const shelvedIdsByPage = new Map<string, readonly string[]>();

/** Every read of a page shares its last item: the token of the page after it, or a tile with its own tracking params */
function readPageKey(contents: readonly unknown[]) {
  return JSON.stringify(contents.at(-1)) ?? "";
}

/** A first page starts a new feed load, unless it is the current load's read again */
export function trackFirstPage(contents: readonly unknown[]) {
  const key = readPageKey(contents);
  if (key === firstPageKey) {
    return;
  }

  firstPageKey = key;
  shelvedIdsByPage.clear();
}

export function findIdsShelvedByOtherPages(contents: readonly unknown[]) {
  const key = readPageKey(contents);
  return new Set([...shelvedIdsByPage].flatMap(([pageKey, videoIds]) => (pageKey === key ? [] : videoIds)));
}

export function recordShelvedIds({
  contents,
  videoIds
}: {
  contents: readonly unknown[];
  videoIds: readonly string[];
}) {
  shelvedIdsByPage.set(readPageKey(contents), videoIds);
}
