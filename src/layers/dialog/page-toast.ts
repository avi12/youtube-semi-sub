import { mount, unmount } from "svelte";

import SemiSubSnackbar from "./SemiSubSnackbar.svelte";
import type { ToastMessage } from "./toast-message";

let dismissCurrentToast: (() => void) | null = null;

/** YouTube's own toast without a dialog behind it; a new one takes the place of the one still showing */
export function showPageToast(message: ToastMessage) {
  dismissCurrentToast?.();

  function dismiss() {
    if (dismissCurrentToast === dismiss) {
      dismissCurrentToast = null;
    }

    unmount(toast).catch(() => {});
  }

  const toast = mount(SemiSubSnackbar, {
    target: document.body,
    props: {
      message,
      onDone: dismiss
    }
  });
  dismissCurrentToast = dismiss;
}
