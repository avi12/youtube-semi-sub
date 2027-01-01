import type { AiStatus } from "@/lib/ai/ai-status";
import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
import { createLatestOperation } from "@/lib/state/latest-operation";

/** Asks the background for the AI engine's status; only the newest question's answer is called back with */
export function createAiStatusRequest(onStatus: (status: AiStatus) => void) {
  const request = createLatestOperation();

  return {
    async refresh() {
      const signal = request.begin();
      const status = await sendMessage(MessageType.GET_AI_STATUS).catch(() => null);
      const isAnswered = status !== null && !signal.aborted;
      if (isAnswered) {
        onStatus(status);
      }
    },
    cancel() {
      request.cancel();
    }
  };
}
