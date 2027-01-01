import { expect, it } from "vitest";

import { dismissSnackbar, getSnackbar, showSnackbar, type SnackbarRequest } from "./snackbar-state.svelte";

const TIMEOUT_MS = 1000;

it("keeps a newer request when the one before it times out or is dismissed", () => {
  const older: SnackbarRequest = {
    message: "Removed one",
    timeoutMs: TIMEOUT_MS
  };
  const newer: SnackbarRequest = {
    message: "Removed two",
    timeoutMs: TIMEOUT_MS
  };
  showSnackbar(older);
  showSnackbar(newer);

  dismissSnackbar(older);
  expect(getSnackbar()).toBe(newer);

  dismissSnackbar(newer);
  expect(getSnackbar()).toBeNull();
});
