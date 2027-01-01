<script lang="ts">
  import { DELETE_ICON } from "./icons";
  import { isVideoFilterValid } from "@/lib/filter/schema/filter-validity";
  import { DEFAULT_TITLE_FILTER, type VideoFilter } from "@/lib/filter/schema/video-filter-schema";
  import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
  import type { FeedVideo } from "@/lib/schemas/feed-video";
  import { getModeFilter, type SemiSubscription } from "@/lib/schemas/semi-subscription";
  import type { SubscriptionMode } from "@/lib/schemas/subscription-mode";
  import { setSemiSubscriptionFilter } from "@/lib/semi-subscription-storage";
  import { createSubmission, FilterEditor, FOCUSED_ON_OPEN_SELECTOR } from "#filter-editor";
  import AiSetupAction from "#popup/ai/AiSetupAction.svelte";
  import Button from "#popup/ui/buttons/Button.svelte";
  import ConnectedButtons from "#popup/ui/buttons/ConnectedButtons.svelte";
  import { showFailure } from "#popup/ui/feedback/snackbar-state.svelte";
  import Icon from "#popup/ui/Icon.svelte";
  import { onDestroy, onMount, untrack } from "svelte";

  interface Props {
    id: string;
    subscription: SemiSubscription;
    /** The mode whose filter this edits - the one that applies when the editor opens */
    mode: SubscriptionMode;
    videos: FeedVideo[];
    isCached: boolean;
    onClose: () => void;
    /** Reports its own outcome, a failed removal included */
    onRemove: () => Promise<void>;
  }

  const { id, subscription, mode: currentMode, videos, isCached, onClose, onRemove }: Props = $props();

  /** The user may subscribe or unsubscribe meanwhile; the draft still belongs to the mode it was opened in */
  const mode = untrack(() => currentMode);
  const submission = createSubmission({
    onUnseenFailure: () => showFailure(`Couldn't save your change to ${subscription.title} - try again`)
  });
  onDestroy(submission.dispose);

  let draftFilter = $state<VideoFilter>(
    untrack(() => ({
      ...getModeFilter({
        subscription,
        mode
      }) ?? DEFAULT_TITLE_FILTER
    }))
  );
  let isFetching = $state(false);
  /** Undefined until the user sets it, so a save leaves one changed elsewhere meanwhile alone */
  let editedMembership = $state<boolean>();
  const isDraftValid = $derived(isVideoFilterValid(draftFilter));

  onMount(async () => {
    if (isCached) {
      return;
    }

    isFetching = true;
    await sendMessage(MessageType.REFRESH_CHANNEL, { channelId: subscription.channelId }).catch(() => {});
    isFetching = false;
  });

  function focusFilterInput(elForm: HTMLFormElement) {
    elForm.querySelector<HTMLElement>(FOCUSED_ON_OPEN_SELECTOR)?.focus();
  }
</script>

<form
  {id}
  class="editor"
  {@attach focusFilterInput}
  aria-label="Filter for {subscription.title}"
  onsubmit={async e => {
    e.preventDefault();

    if (!isDraftValid) {
      return;
    }

    const isSaved = await submission.run(() =>
      setSemiSubscriptionFilter({
        channelId: subscription.channelId,
        mode,
        filter: $state.snapshot(draftFilter),
        isMember: editedMembership
      }));
    if (isSaved) {
      onClose();
    }
  }}>
  <FilterEditor
    isLoading={isFetching && videos.length === 0}
    {mode}
    {videos}
    bind:filter={draftFilter}
    bind:isMember={() => editedMembership ?? subscription.isMember ?? false, isMember => {
      editedMembership = isMember;
    }}>
    {#snippet aiSetup({ isAiEnabled })}
      <AiSetupAction {isAiEnabled} />
    {/snippet}
  </FilterEditor>
  {#if submission.isFailed}
    <p class="editor__error" role="alert">Couldn't save your change - try again</p>
  {/if}
  <footer class="editor__actions">
    <Button disabled={submission.isRunning} onclick={() => submission.run(onRemove)} size="s" variant="text">
      <Icon path={DELETE_ICON} />
      Remove
    </Button>
    <ConnectedButtons>
      <Button onclick={onClose} size="s" variant="tonal">Cancel</Button>
      <Button disabled={!isDraftValid || submission.isRunning} size="s" type="submit" variant="filled">Save</Button>
    </ConnectedButtons>
  </footer>
</form>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding-block: 16px 4px;

    @media (prefers-reduced-motion: no-preference) {
      @starting-style {
        opacity: 0;
        translate: 0 -6px;
      }

      transition:
        opacity var(--m3-easing),
        translate var(--m3-easing-spatial);
    }
  }

  .editor__error {
    margin: 0;
    color: var(--m3c-error);
    font-weight: 500;
    font-size: 13px;
  }

  .editor__actions {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    align-items: center;
  }
</style>
