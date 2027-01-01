import { mount, unmount } from "svelte";

import { type ContentScriptContext, createIntegratedUi, type IntegratedContentScriptUi } from "#imports";
import { PageMessage, pageMessenger } from "@/lib/messaging/page-messaging";
import type { ChannelInfo } from "@/lib/schemas/channel";
import { isExtensionUnloaded } from "@/lib/utils/extension-context";

import { showPageToast } from "./page-toast";
import SemiSubDialog from "./SemiSubDialog.svelte";
import { describeChangeFailure, ToastMessage } from "./toast-message";

const DIALOG_HOST_NAME = "yss-semi-sub-dialog";
/** What a content script of ours puts in the page: its dialog's host, and the toast it moves into YouTube's container */
const OWN_ELEMENTS_SELECTOR = `${DIALOG_HOST_NAME}, [data-yss-toast]`;

/** Firefox ends the content script with the extension it came from, mid-dialog too, and what it mounted stays behind dead */
function removeLeftOverElements() {
  for (const elLeftOver of document.querySelectorAll(OWN_ELEMENTS_SELECTOR)) {
    elLeftOver.remove();
  }
}

/** For a change made without the dialog, which has no other place to say that it failed */
export function showChangeFailure() {
  showPageToast(describeChangeFailure());
}

/** ISOLATED world: open the semi-subscribe dialog when the MAIN-world button asks for it */
export function registerSemiSubDialog(context: ContentScriptContext) {
  removeLeftOverElements();
  let currentUi: IntegratedContentScriptUi<ReturnType<typeof mount>> | null = null;

  async function openDialog({ channel, isSubscribed }: { channel: ChannelInfo; isSubscribed: boolean | undefined }) {
    // In the page's own DOM, not a shadow root: YouTube's Polymer components inside are styled by its document CSS.
    // The dialog itself keeps keys typed into the filter from reaching YouTube's player shortcuts
    const integratedUi = createIntegratedUi(context, {
      tag: DIALOG_HOST_NAME,
      position: "inline",
      anchor: "body",
      onMount(container) {
        return mount(SemiSubDialog, {
          target: container,
          props: {
            channel,
            isSubscribed,
            onDone() {
              integratedUi.remove();

              if (currentUi === integratedUi) {
                currentUi = null;
              }
            }
          }
        });
      },
      onRemove(dialog) {
        if (dialog) {
          unmount(dialog).catch(() => {});
        }
      }
    });
    currentUi?.remove();
    currentUi = integratedUi;
    integratedUi.mount();
  }

  const stopListening = pageMessenger.onMessage(PageMessage.OPEN_SEMI_SUB_DIALOG, ({ isSubscribed, ...channel }) => {
    // The dialog can neither read nor store anything then
    if (isExtensionUnloaded()) {
      showPageToast(ToastMessage.EXTENSION_UNLOADED);
      return;
    }

    openDialog({
      channel,
      isSubscribed
    }).catch(console.error);
  });
  // Else a retired content script would open a second dialog over its replacement's
  context.onInvalidated(stopListening);
}
