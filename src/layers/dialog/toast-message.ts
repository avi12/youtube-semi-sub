import { isExtensionUnloaded } from "@/lib/utils/extension-context";

export enum ToastMessage {
  SEMI_SUBSCRIBED = "Semi-subscribed - matching videos will show up in your feed",
  FILTER_SAVED = "Filter saved - your feed follows it right away",
  HIDE_FILTER_SAVED = "Filter saved - matching videos are hidden from your feed",
  REMOVED = "Semi-subscription removed",
  CHANGE_FAILED = "Couldn't save your change - try again",
  EXTENSION_UNLOADED = "YouTube Semi-Subscribe was updated or turned off - reload the page to keep using it",
  HIDE_FILTER_REMOVED = "Filter removed - you'll see all their videos again"
}

/** Why a change wasn't stored: trying again only helps while the extension is still there */
export function describeChangeFailure() {
  return isExtensionUnloaded() ? ToastMessage.EXTENSION_UNLOADED : ToastMessage.CHANGE_FAILED;
}

/** The values of `dir` m.youtube.com's stylesheet slides its `c3-toast` by */
export enum MobileToastDirection {
  ENTERING = "in",
  LEAVING = "out"
}
