import { browser } from "#imports";

/**
 * Whether the extension was updated, turned off or removed since this content script started. Chrome leaves the script
 * running on its page, but every extension API throws from then on, and only reloading the page brings a working one.
 * `runtime.id` goes missing then, which is how WXT's `ContentScriptContext.isInvalid` tells too - that one also retires
 * the script, which would leave nobody to tell the user
 */
export function isExtensionUnloaded() {
  return !browser.runtime?.id;
}
