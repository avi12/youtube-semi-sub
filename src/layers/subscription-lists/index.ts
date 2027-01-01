import { startChannelsPageList } from "#subscription-lists/channels-page/channels-page";
import { startGuideEntries } from "#subscription-lists/guide/guide";
import { installGuideResponseHook } from "#subscription-lists/guide/guide-response-hook";
import { startMobileLists } from "#subscription-lists/mobile/mobile-lists";
import { getYouTubeSite, YouTubeSite } from "@/lib/youtube/site";

import { startListsView } from "./lists-view.svelte";

/** MAIN world, document_start: patch guide responses before YouTube reads them (m.youtube.com has no guide) */
export function installSubscriptionListsHook() {
  const isDesktop = getYouTubeSite() === YouTubeSite.DESKTOP;
  if (isDesktop) {
    installGuideResponseHook();
  }
}

/** MAIN world, document_start: keep semi-subscribed channels listed in the sidebar and on /feed/channels */
export function startSubscriptionLists() {
  startListsView();

  const isDesktop = getYouTubeSite() === YouTubeSite.DESKTOP;
  if (!isDesktop) {
    startMobileLists();
    return;
  }

  void startGuideEntries();
  startChannelsPageList();
}
