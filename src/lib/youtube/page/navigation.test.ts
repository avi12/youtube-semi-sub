// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { onYouTubeNavigate } from "./navigation";

const FINISH_EVENT = "yt-navigate-finish";
const HOME_URL = "https://www.youtube.com/";
const CHANNEL_URL = "https://www.youtube.com/@channel";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("calls back once for a navigation both the document and the window hear of", () => {
  vi.stubGlobal("location", { href: HOME_URL });
  const callback = vi.fn();
  const stop = onYouTubeNavigate(callback);
  document.dispatchEvent(new Event(FINISH_EVENT, { bubbles: true }));
  dispatchEvent(new Event(FINISH_EVENT));
  expect(callback).toHaveBeenCalledOnce();
  stop();
});

it("calls back again when a step back finishes, since popstate comes before the page's data", () => {
  vi.stubGlobal("location", { href: CHANNEL_URL });
  let pageData = "home";
  const seenPageData: string[] = [];
  const stop = onYouTubeNavigate(() => seenPageData.push(pageData));
  dispatchEvent(new Event("popstate"));
  pageData = "channel";
  document.dispatchEvent(new Event(FINISH_EVENT, { bubbles: true }));
  dispatchEvent(new Event(FINISH_EVENT));
  expect(seenPageData).toEqual(["home", "channel"]);
  stop();
});

it("calls back for the finish of each of two quick steps back", () => {
  vi.stubGlobal("location", { href: CHANNEL_URL });
  const callback = vi.fn();
  const stop = onYouTubeNavigate(callback);
  dispatchEvent(new Event("popstate"));
  vi.stubGlobal("location", { href: HOME_URL });
  dispatchEvent(new Event("popstate"));
  callback.mockClear();

  document.dispatchEvent(new Event(FINISH_EVENT, { bubbles: true }));
  expect(callback).toHaveBeenCalledTimes(1);
  document.dispatchEvent(new Event(FINISH_EVENT, { bubbles: true }));
  expect(callback).toHaveBeenCalledTimes(2);
  stop();
});
