import { expect, it, vi } from "vitest";

import { claimPage } from "./page-claim";

it("lets only the first main-world script of a page start, whichever version comes second", async () => {
  expect(claimPage()).toBe(true);
  expect(claimPage()).toBe(false);

  vi.resetModules();
  const updated = await import("./page-claim");
  expect(updated.claimPage()).toBe(false);
});
