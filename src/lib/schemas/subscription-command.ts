import { videoFilterSchema } from "@/lib/filter/schema/video-filter-schema";
import { channelIdSchema, channelInfoSchema } from "@/lib/schemas/channel";
import { semiSubscriptionSchema } from "@/lib/schemas/semi-subscription";
import { SubscriptionMode } from "@/lib/schemas/subscription-mode";
import { z } from "@/lib/zod";

/** Every way the semi-subscriptions can change */
export enum SubscriptionCommandType {
  SAVE = "save",
  REMOVE = "remove",
  RESTORE = "restore",
  SET_FILTER = "set-filter",
  SET_SUBSCRIBED = "set-subscribed"
}

const modeFilterSchema = z.object({
  mode: z.enum(SubscriptionMode),
  filter: videoFilterSchema,
  isMember: z.boolean().optional()
});

export const subscriptionCommandSchema = z.discriminatedUnion("type", [
  modeFilterSchema.extend({
    type: z.literal(SubscriptionCommandType.SAVE),
    channel: channelInfoSchema
  }),
  z.object({
    type: z.literal(SubscriptionCommandType.REMOVE),
    channelId: channelIdSchema
  }),
  z.object({
    type: z.literal(SubscriptionCommandType.RESTORE),
    subscription: semiSubscriptionSchema
  }),
  modeFilterSchema.extend({
    type: z.literal(SubscriptionCommandType.SET_FILTER),
    channelId: channelIdSchema
  }),
  z.object({
    type: z.literal(SubscriptionCommandType.SET_SUBSCRIBED),
    channelId: channelIdSchema,
    isSubscribed: z.boolean()
  })
]);
export type SubscriptionCommand = z.infer<typeof subscriptionCommandSchema>;
