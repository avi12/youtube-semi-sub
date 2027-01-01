import { on } from "svelte/events";

import { isElement } from "@/lib/dom-guards";
import { PageMessage, pageMessenger } from "@/lib/messaging/page-messaging";
import { focusPlayer } from "@/lib/page/focus-player";
import { channelInfoSchema } from "@/lib/schemas/channel";
import {
  type ButtonViewModelData,
  ButtonViewModelIcon,
  ButtonViewModelSize,
  ButtonViewModelState,
  ButtonViewModelStyle,
  ButtonViewModelType
} from "@/lib/youtube/page/elements/button-view-model";
import { z } from "@/lib/zod";
import { createGuard, VOID_METHOD_SCHEMA } from "@/lib/zod-guard";

// MAIN world: a collaboration's picker. YouTube's own Subscribe opens a "Collaborators" dialog with one Subscribe
// button per channel; this opens that same dialog with our button in every row

const collaboratorChoiceSchema = channelInfoSchema.extend({
  isSubscribed: z.boolean().optional(),
  label: z.string(),
  accessibilityText: z.string(),
  isActive: z.boolean()
});
export type CollaboratorChoice = z.infer<typeof collaboratorChoiceSchema>;

const APP_SELECTOR = "ytd-app";
const DIALOG_SELECTOR = "tp-yt-paper-dialog";
const ROW_SELECTOR = "yt-list-item-view-model";
const ROW_BUTTON_SELECTOR = "button";
const OPEN_POPUP_ACTION = "yt-open-popup-action";
const OVERLAY_OPENED_EVENT = "iron-overlay-opened";
const OVERLAY_CLOSED_EVENT = "iron-overlay-closed";
const YT_ACTION_EVENT = "yt-action";
const POPUP_TYPE_DIALOG = "DIALOG";
const DIALOG_TITLE = "Collaborators";
const AVATAR_SIZE_MEDIUM = "AVATAR_SIZE_M";

const isCloseable = createGuard(z.object({ close: VOID_METHOD_SCHEMA }));

let stopListeningForPick: (() => void) | null = null;

function buildButton({ label, accessibilityText, isActive }: CollaboratorChoice) {
  const data: ButtonViewModelData = {
    title: label,
    iconName: isActive ? ButtonViewModelIcon.FILTER : ButtonViewModelIcon.NONE,
    accessibilityText,
    style: ButtonViewModelStyle.MONO,
    type: isActive ? ButtonViewModelType.TONAL : ButtonViewModelType.FILLED,
    buttonSize: ButtonViewModelSize.DEFAULT,
    state: ButtonViewModelState.ACTIVE,
    isFullWidth: false
  };
  return { buttonViewModel: data };
}

function buildRow(choice: CollaboratorChoice) {
  return {
    listItemViewModel: {
      title: {
        content: choice.title
      },
      subtitle: {
        content: choice.handle ?? ""
      },
      leadingAccessory: {
        avatarViewModel: {
          image: {
            sources: choice.avatarUrl ? [{ url: choice.avatarUrl }] : [],
            processor: {
              borderImageProcessor: {
                circular: true
              }
            }
          },
          avatarImageSize: AVATAR_SIZE_MEDIUM
        }
      },
      trailingButtons: {
        buttons: [buildButton(choice)]
      }
    }
  };
}

function closeDialog(elDialog: Element) {
  if (isCloseable(elDialog)) {
    elDialog.close();
  }
}

function isDialog(target: EventTarget | null) {
  return isElement(target) && target.matches(DIALOG_SELECTOR);
}

/** Our buttons carry no command of their own: a press is told apart by its row and its accessible name */
function listenForPick(choices: CollaboratorChoice[]) {
  stopListeningForPick?.();
  let elOpenedDialog: EventTarget | null = null;
  const stopListeningForOpen = on(
    document,
    OVERLAY_OPENED_EVENT,
    event => {
      if (isDialog(event.target)) {
        elOpenedDialog = event.target;
      }
    },
    { capture: true }
  );
  const stopListeningForClose = on(
    document,
    OVERLAY_CLOSED_EVENT,
    event => {
      // An earlier popup's close event comes after its closing animation, when this one may be on its way already
      const isThisPopup = elOpenedDialog !== null && event.target === elOpenedDialog;
      if (!isThisPopup) {
        return;
      }

      stopListening();
      stopListeningForPick = null;
      focusPlayer();
    },
    { capture: true }
  );
  function stopListening() {
    stopListeningForOpen();
    stopListeningForClick();
    stopListeningForClose();
  }
  const stopListeningForClick = on(
    document,
    "click",
    event => {
      const elTarget = isElement(event.target) ? event.target : null;
      const elRow = elTarget?.closest(ROW_SELECTOR);
      const elDialog = elRow?.closest(DIALOG_SELECTOR);
      const elButton = elTarget?.closest(ROW_BUTTON_SELECTOR);
      const iRow = elRow?.parentElement ? Array.from(elRow.parentElement.children).indexOf(elRow) : -1;
      const choice = choices.at(iRow);
      const isOurButton = !!elDialog && !!choice && elButton?.getAttribute("aria-label") === choice.accessibilityText;
      if (!isOurButton) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      stopListening();
      stopListeningForPick = null;
      closeDialog(elDialog);
      pageMessenger
        .sendMessage(PageMessage.OPEN_SEMI_SUB_DIALOG, {
          channelId: choice.channelId,
          title: choice.title,
          handle: choice.handle,
          avatarUrl: choice.avatarUrl,
          isSubscribed: choice.isSubscribed
        })
        .catch(() => {});
    },
    { capture: true }
  );
  stopListeningForPick = stopListening;
}

/** False where YouTube has no popup container to open it in (m.youtube.com) */
export function openCollaboratorsPopup(choices: CollaboratorChoice[]) {
  const elApp = document.querySelector(APP_SELECTOR);
  if (!elApp) {
    return false;
  }

  listenForPick(choices);
  const dialogViewModel = {
    header: {
      dialogHeaderViewModel: {
        headline: {
          content: DIALOG_TITLE
        }
      }
    },
    customContent: {
      listViewModel: {
        listItems: choices.map(buildRow)
      }
    }
  };
  elApp.dispatchEvent(
    new CustomEvent(YT_ACTION_EVENT, {
      bubbles: true,
      composed: true,
      detail: {
        actionName: OPEN_POPUP_ACTION,
        args: [
          {
            openPopupAction: {
              popup: {
                dialogViewModel
              },
              popupType: POPUP_TYPE_DIALOG
            }
          },
          elApp
        ],
        optionalAction: false,
        returnValue: []
      }
    })
  );
  return true;
}
