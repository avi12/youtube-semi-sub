<script lang="ts">
  import { DialogButtonVariant } from "./controls/dialog-button-variant";
  import DialogButton from "./controls/DialogButton.svelte";
  import DialogCloseButton from "./controls/DialogCloseButton.svelte";
  import { YOUTUBE_EDITOR_CONTROLS } from "#dialog/controls/editor/youtube-editor-controls";
  import ChannelIdentity from "#dialog/parts/ChannelIdentity.svelte";
  import DialogFooter from "#dialog/parts/DialogFooter.svelte";
  import DialogFrame from "#dialog/parts/DialogFrame.svelte";
  import DialogNotice from "#dialog/parts/DialogNotice.svelte";
  import { INACTIVE_NOTE, MODE_TEXT } from "#dialog/parts/mode-copy";
  import ModePicker from "#dialog/parts/ModePicker.svelte";
  import { createDialogState } from "./dialog-state.svelte";
  import SemiSubSnackbar from "./SemiSubSnackbar.svelte";
  import { describeChangeFailure, ToastMessage } from "./toast-message";
  import { isAiModelReady } from "@/lib/ai/ai-status";
  import { isVideoFilterValid } from "@/lib/filter/schema/filter-validity";
  import { MessageType, sendMessage } from "@/lib/messaging/extension-messaging";
  import { focusPlayer } from "@/lib/page/focus-player";
  import type { ChannelInfo } from "@/lib/schemas/channel";
  import { SUBSCRIPTION_MODE_NAME } from "@/lib/schemas/subscription-mode";
  import { removeSemiSubscription, saveSemiSubscription } from "@/lib/semi-subscription-storage";
  import { isAiEnabledItem } from "@/lib/storage";
  import { isExtensionUnloaded } from "@/lib/utils/extension-context";
  import { getYouTubeSite, YouTubeSite } from "@/lib/youtube/site";
  import { DEFAULT_EDITOR_CONTROLS, FilterEditor } from "#filter-editor";
  import { onMount, untrack } from "svelte";

  interface Props {
    channel: ChannelInfo;
    /** Whether the user is subscribed, as the page that opened the dialog shows it - else the stored mode decides */
    isSubscribed: boolean | undefined;
    /** Called once the dialog and its confirmation are gone */
    onDone: () => void;
  }

  const { channel, isSubscribed, onDone }: Props = $props();

  /** www's own Polymer chip and checkbox; m.youtube.com has no Polymer, so it keeps the editor's plain ones */
  const editorControls = getYouTubeSite() === YouTubeSite.DESKTOP ? YOUTUBE_EDITOR_CONTROLS : DEFAULT_EDITOR_CONTROLS;

  const id = $props.id();
  const TITLE_ID = `${id}-title`;
  const DESCRIPTION_ID = `${id}-description`;

  let elDialog = $state<HTMLDialogElement>();
  let toastMessage = $state<ToastMessage | null>(null);
  let failureMessage = $state<ToastMessage | null>(null);

  const dialogState = untrack(() => createDialogState({
    channelId: channel.channelId,
    isSubscribed
  }));
  const { submission } = dialogState;
  const { mode, filter, isEditing } = $derived(dialogState);

  const isFilterValid = $derived(isVideoFilterValid(filter));
  const canSave = $derived(dialogState.isStoredSubscriptionRead && isFilterValid && !submission.isRunning);
  const modeText = $derived(MODE_TEXT[mode]);
  const submitLabel = $derived.by(() => {
    if (isEditing) {
      return "Save";
    }

    return modeText.createLabel;
  });
  const savedMessage = $derived.by(() => {
    if (isEditing) {
      return modeText.savedMessage;
    }

    return modeText.createdMessage;
  });

  async function submit({ task, message }: {
    task: () => Promise<void>;
    message: ToastMessage;
  }) {
    failureMessage = null;
    const isDone = await submission.run(task);
    if (isDone) {
      toastMessage = message;
      elDialog?.close();
      return;
    }

    if (!submission.isFailed) {
      return;
    }

    failureMessage = describeChangeFailure();

    // Closed meanwhile, its own notice shows nowhere
    if (!elDialog?.open) {
      toastMessage = failureMessage;
    }
  }

  onMount(() => {
    void dialogState.loadVideos();
    void dialogState.readStored();
    return () => dialogState.dispose();
  });
</script>

<DialogFrame
  describedBy={DESCRIPTION_ID}
  labelledBy={TITLE_ID}
  onclose={() => {
    focusPlayer();

    // A change still being stored has its outcome to tell first
    const isOutcomeAwaited = toastMessage !== null || submission.isRunning;
    if (!isOutcomeAwaited) {
      onDone();
    }
  }}
  bind:elDialog>
  <form
    class="dialog__form"
    onsubmit={async e => {
      e.preventDefault();

      if (!canSave) {
        return;
      }

      await submit({
        task: () => saveSemiSubscription({
          channel: $state.snapshot(channel),
          mode,
          filter: $state.snapshot(filter),
          isMember: dialogState.editedMembership
        }),
        message: savedMessage
      });
    }}>
    <header class="dialog__header">
      <h2 id={TITLE_ID} class="dialog__title">{SUBSCRIPTION_MODE_NAME[mode]}</h2>
      <DialogCloseButton onclick={() => elDialog?.close()} />
    </header>

    <div class="dialog__body">
      <ChannelIdentity {channel} />

      <ModePicker
        controls={editorControls}
        {mode}
        onPick={dialogState.pickMode} />

      <p id={DESCRIPTION_ID} class="dialog__description">
        {modeText.description}
        {#if !dialogState.isModeActive}
          <span class="dialog__inactive">- {INACTIVE_NOTE[mode]}</span>
        {/if}
      </p>

      {#if dialogState.isVideosLoadFailed}
        <DialogNotice>
          <span>Couldn't load this channel's recent videos, so there's nothing to preview yet</span>
          <DialogButton label="Try again" onclick={() => dialogState.loadVideos()} variant={DialogButtonVariant.TEXT} />
        </DialogNotice>
      {/if}

      {#if failureMessage}
        <DialogNotice>{failureMessage}</DialogNotice>
      {/if}

      <FilterEditor
        controls={editorControls}
        isLoading={dialogState.isLoadingVideos}
        {mode}
        videos={dialogState.videos}
        bind:isMember={() => dialogState.isMember, dialogState.editMembership}
        bind:filter={() => filter, dialogState.editFilter}>
        {#snippet aiSetup({ isAiEnabled, aiStatus })}
          <!-- With the model on disk, one click here; a download goes through the popup, which explains its size -->
          {#if isAiModelReady(aiStatus) && !isAiEnabled}
            <DialogButton
              label="Turn on AI match"
              onclick={() => isAiEnabledItem.setValue(true).catch(() => {
                failureMessage = describeChangeFailure();
              })}
              variant={DialogButtonVariant.TONAL} />
          {:else}
            <DialogButton
              label="Set up AI match"
              onclick={() => sendMessage(MessageType.OPEN_AI_SETTINGS).catch(() => {
                if (isExtensionUnloaded()) {
                  failureMessage = ToastMessage.EXTENSION_UNLOADED;
                }
              })}
              variant={DialogButtonVariant.TONAL} />
          {/if}
        {/snippet}
      </FilterEditor>
    </div>

    <DialogFooter
      {canSave}
      {isEditing}
      isSaving={submission.isRunning}
      onCancel={() => elDialog?.close()}
      onRemove={() => submit({
        task: () => removeSemiSubscription(channel.channelId),
        message: modeText.removedMessage
      })}
      {submitLabel} />
  </form>
</DialogFrame>

{#if toastMessage}
  <SemiSubSnackbar message={toastMessage} {onDone} />
{/if}

<style>
  .dialog__form {
    display: flex;
    flex-direction: column;
    max-block-size: inherit;
  }

  .dialog__header {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    align-items: center;
    padding-block: 16px 4px;
    padding-inline: 24px 12px;
  }

  .dialog__title {
    margin: 0;
    font-weight: 700;
    font-size: 20px;
    line-height: 28px;
  }

  .dialog__body {
    display: flex;
    flex-direction: column;
    gap: 16px;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-block-size: 0;
    padding-block: 8px 16px;
    padding-inline: 24px;
  }

  .dialog__description {
    margin: 0;
    color: var(--text-secondary);
  }

  .dialog__inactive {
    color: var(--text);
  }
</style>
