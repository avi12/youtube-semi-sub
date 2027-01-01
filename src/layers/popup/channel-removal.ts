import { showFailure, showSnackbar } from "#popup/ui/feedback/snackbar-state.svelte";
import type { SemiSubscription } from "@/lib/schemas/semi-subscription";
import { removeSemiSubscription, restoreSemiSubscription } from "@/lib/semi-subscription-storage";

const UNDO_SNACKBAR_TIMEOUT_MS = 10_000;

function isStored(change: Promise<void>) {
  return change.then(
    () => true,
    () => false
  );
}

async function restoreRemoved({ subscription, onAnnounce }: Parameters<typeof removeWithUndo>[0]) {
  const isRestored = await isStored(restoreSemiSubscription(subscription));
  if (!isRestored) {
    showFailure(`Couldn't restore ${subscription.title} - try again`);
    return;
  }

  onAnnounce(`Restored ${subscription.title}`);
}

/** Resolves to whether the channel was removed - only then is an undo offered */
export async function removeWithUndo({
  subscription,
  onAnnounce
}: {
  subscription: SemiSubscription;
  onAnnounce: (announcement: string) => void;
}) {
  const isRemoved = await isStored(removeSemiSubscription(subscription.channelId));
  if (!isRemoved) {
    showFailure(`Couldn't remove ${subscription.title} - try again`);
    return false;
  }

  const message = `Removed ${subscription.title}`;
  onAnnounce(message);
  showSnackbar({
    message,
    action: {
      label: "Undo",
      onClick() {
        void restoreRemoved({
          subscription,
          onAnnounce
        });
      }
    },
    timeoutMs: UNDO_SNACKBAR_TIMEOUT_MS
  });
  return true;
}
