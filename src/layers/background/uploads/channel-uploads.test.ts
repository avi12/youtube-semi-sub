import { describe, expect, it } from "vitest";

import type { FeedVideo } from "@/lib/schemas/feed-video";

import { collectTabDetails, withKnownTabDetails } from "./channel-uploads";

const CHANNEL_ID = "UCBJycsmduvYEL83R_U4JriQ";
const VIDEO_ID = "F5o6BPkrn7w";
const DURATION_SECONDS = 776;

const RSS_VIDEO: FeedVideo = {
  videoId: VIDEO_ID,
  channelId: CHANNEL_ID,
  channelTitle: "Channel",
  title: "Video",
  publishedAt: 0,
  thumbnailUrl: "https://i.ytimg.com/vi/F5o6BPkrn7w/hqdefault.jpg",
  isShort: false
};

describe("withKnownTabDetails", () => {
  it("fills in whether an upload is a live stream, as its tab tells", () => {
    const [filled] = withKnownTabDetails({
      videos: [RSS_VIDEO],
      detailsById: collectTabDetails([
        {
          ...RSS_VIDEO,
          durationSeconds: DURATION_SECONDS,
          isMembersOnly: false,
          isLiveStream: false
        }
      ])
    });

    expect(filled).toMatchObject({
      durationSeconds: DURATION_SECONDS,
      isMembersOnly: false,
      isLiveStream: false
    });
  });
});
