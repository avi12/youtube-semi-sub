import { afterEach, expect, it, vi } from "vitest";

import { ContentScriptContext } from "#imports";
import { pageMessenger } from "@/lib/messaging/page-messaging";

import { registerSemiSubDialog } from "./index";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stops opening dialogs once its content script is replaced", () => {
  // All the context touches of a page when it starts
  vi.stubGlobal("window", { postMessage() {} });
  vi.stubGlobal("document", new EventTarget());
  const stopListening = vi.fn();
  vi.spyOn(pageMessenger, "onMessage").mockReturnValue(stopListening);
  const context = new ContentScriptContext("bridge");
  registerSemiSubDialog(context);
  expect(stopListening).not.toHaveBeenCalled();

  context.abort();
  expect(stopListening).toHaveBeenCalledTimes(1);
});
