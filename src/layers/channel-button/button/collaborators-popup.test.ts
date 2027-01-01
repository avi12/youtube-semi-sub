// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { PageMessage, pageMessenger } from "@/lib/messaging/page-messaging";

import { type CollaboratorChoice, openCollaboratorsPopup } from "./collaborators-popup";

const OPENED_EVENT = "iron-overlay-opened";
const CLOSED_EVENT = "iron-overlay-closed";
const CHOICE: CollaboratorChoice = {
  channelId: "UCBJycsmduvYEL83R_U4JriQ",
  title: "Channel",
  label: "Semi-subscribe",
  accessibilityText: "Semi-subscribe to Channel",
  isActive: false
};

function fire({ elTarget, eventName }: { elTarget: Element; eventName: string }) {
  elTarget.dispatchEvent(
    new Event(eventName, {
      bubbles: true,
      composed: true
    })
  );
}

/** The dialog YouTube's popup container renders for the rows it was given */
function renderDialog() {
  const elDialog = document.createElement("tp-yt-paper-dialog");
  const elRow = document.createElement("yt-list-item-view-model");
  const elButton = document.createElement("button");
  elButton.setAttribute("aria-label", CHOICE.accessibilityText);
  elRow.append(elButton);
  elDialog.append(elRow);
  document.body.append(elDialog);
  return {
    elDialog,
    elButton
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("keeps listening for a pick when the earlier popup's close event arrives late", () => {
  const sendMessage = vi.spyOn(pageMessenger, "sendMessage").mockResolvedValue(undefined);
  document.body.append(document.createElement("ytd-app"));

  openCollaboratorsPopup([CHOICE]);
  const earlier = renderDialog();
  fire({
    elTarget: earlier.elDialog,
    eventName: OPENED_EVENT
  });
  earlier.elButton.click();
  expect(sendMessage).toHaveBeenCalledOnce();

  openCollaboratorsPopup([CHOICE]);
  fire({
    elTarget: earlier.elDialog,
    eventName: CLOSED_EVENT
  });
  const later = renderDialog();
  fire({
    elTarget: later.elDialog,
    eventName: OPENED_EVENT
  });
  later.elButton.click();
  expect(sendMessage).toHaveBeenCalledTimes(2);
  expect(sendMessage).toHaveBeenLastCalledWith(
    PageMessage.OPEN_SEMI_SUB_DIALOG,
    expect.objectContaining({ channelId: CHOICE.channelId })
  );

  openCollaboratorsPopup([CHOICE]);
  fire({
    elTarget: later.elDialog,
    eventName: OPENED_EVENT
  });
  fire({
    elTarget: later.elDialog,
    eventName: CLOSED_EVENT
  });
  later.elButton.click();
  expect(sendMessage).toHaveBeenCalledTimes(2);
});
