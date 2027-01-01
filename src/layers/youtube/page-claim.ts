const MAIN_WORLD_MARK = Symbol.for("youtube-semi-sub/main-world");

/**
 * False when a main-world script of ours already runs in this page. Firefox runs the content scripts again in every open
 * tab when the extension updates, and the page's own world outlives the update: the script already there carries on with
 * the new bridge, where a second one would hook every response twice and add a second button
 */
export function claimPage() {
  if (Object.hasOwn(globalThis, MAIN_WORLD_MARK)) {
    return false;
  }

  Object.defineProperty(globalThis, MAIN_WORLD_MARK, { value: true });
  return true;
}
