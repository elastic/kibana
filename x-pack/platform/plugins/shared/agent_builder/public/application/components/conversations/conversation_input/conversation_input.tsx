/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiFlexItem,
  EuiIcon,
  EuiText,
  euiCanAnimate,
  euiShadow,
  euiShadowHover,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { CHAT_MESSAGE_MAX_LENGTH, STEER_MESSAGE_MAX_LENGTH } from '@kbn/agent-builder-common';
import { AttachmentType, type ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { i18n } from '@kbn/i18n';
import type { PropsWithChildren } from 'react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CONVERSATION_INPUT_SHELL_RADIUS,
  ConversationInputShell,
  formatAgentBuilderErrorMessage,
} from '@kbn/agent-builder-browser';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useConversationId } from '../../../context/conversation/use_conversation_id';
import { useConversationStream } from '../../../hooks/use_conversation_stream';
import { useCurrentUser } from '../../../hooks/use_current_user';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';
import { labels } from '../../../utils/i18n';
import { useInputDraft } from '../../../hooks/use_input_draft';
import { useActiveSpaceId } from '../../../context/active_space_context';
import { useSubmitMessage } from '../../../hooks/use_submit_message';
import { useSendUserMessage } from '../../../hooks/use_send_user_message';
import { useSendSteer } from '../../../hooks/use_send_steer';
import { ChatTriggerMode } from '../../../../../common/http_api/chat';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { useAgentBuilderAgentById } from '../../../hooks/agents/use_agent_by_id';
import { useValidateAgentId } from '../../../hooks/agents/use_validate_agent_id';
import { useAgentModel } from '../../../hooks/agents/use_agent_model';
import {
  useAgentId,
  useConversationReadOnly,
  useConversationTitle,
  useHasActiveConversation,
} from '../../../hooks/use_conversation';
import { useIsThread } from '../../../hooks/threads/use_thread';
import { useIsAwaitingPrompt } from '../../../hooks/use_is_awaiting_prompt';
import { MessageEditor, useMessageEditor, CommandBadgeSerializationError } from './message_editor';
import { getLeadingMention } from './mentions/get_leading_mention';
import { useCanMention } from './mentions/use_can_mention';
import { useTriggerMode } from './use_trigger_mode';
import { useToasts } from '../../../hooks/use_toasts';
import { InputActions } from './input_actions';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { removeMatchingAttachments } from '../../../context/conversation/remove_matching_attachments';
import { AttachmentPillsRow } from './attachment_pills_row';
import { useAttachmentUploads } from './use_attachment_uploads';
import { useSlashCommands } from './slash_commands/use_slash_commands';
import { FileDropZone } from './file_drop/file_drop_zone';
import { attachFiles } from './message_editor/attach_files';
import { ATTACHMENT_KINDS } from './message_editor/attachment_placeholder';
import { getFileMimeType, getFilePickerAccept } from './file_type';
import { reportFileRejected } from './file_events';
import { useKibana } from '../../../hooks/use_kibana';
import { useModelSupportsImages } from '../../../hooks/chat/use_model_supports_images';
import { useConnectorSelection } from '../../../hooks/chat/use_connector_selection';

const containerAriaLabel = i18n.translate('xpack.agentBuilder.conversationInput.container.label', {
  defaultMessage: 'Message input form',
});

const postToTeamLabel = i18n.translate('xpack.agentBuilder.conversationInput.postToTeam.label', {
  defaultMessage: "Agent won't respond to this message.",
});

const getMessageTooLongLabel = (characterCount: number): string =>
  i18n.translate('xpack.agentBuilder.conversationInput.messageTooLong', {
    defaultMessage:
      'Message is too long ({characterCount, number} / {maxLength, number} characters). Shorten it to send.',
    values: {
      characterCount,
      maxLength: CHAT_MESSAGE_MAX_LENGTH,
    },
  });

const wrapperStyles = ({ euiTheme }: UseEuiTheme) => css`
  flex-grow: 0;
  width: 100%;
  border-radius: ${CONVERSATION_INPUT_SHELL_RADIUS}px;
  ${euiCanAnimate} {
    transition:
      background-color ${euiTheme.animation.fast} ease-out,
      box-shadow 250ms;
  }
`;

// The shell's shadow would stop at the input and leave the post-to-team bar outside it.
const composerShadowStyles = (euiThemeContext: UseEuiTheme) => css`
  ${euiShadow(euiThemeContext, 's')}
  &:hover {
    ${euiShadowHover(euiThemeContext, 's')}
  }
`;

const composerFocusShadowStyles = (euiThemeContext: UseEuiTheme) => css`
  &:focus-within {
    ${euiShadow(euiThemeContext, 'xl')}
    &:hover {
      ${euiShadowHover(euiThemeContext, 'xl')}
    }
  }
`;

// In dark mode the wrapper's shadow draws a border overlay over the shell, hiding its focus border.
const shellStyles = ({ euiTheme }: UseEuiTheme) => css`
  position: relative;
  z-index: ${Number(euiTheme.levels.content) + 1};
`;

const wrapperWithHeaderStyles = ({ euiTheme }: UseEuiTheme) => css`
  background-color: ${euiTheme.colors.backgroundBaseDisabled};
`;

// The header stays mounted so it can slide back behind the input on the way out;
// visibility is delayed on exit so it only leaves the accessibility tree once collapsed.
// Animating the grid row lets the height follow the label, which can wrap when translated.
const headerStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: grid;
  grid-template-rows: 0fr;
  visibility: hidden;
  ${euiCanAnimate} {
    transition:
      grid-template-rows ${euiTheme.animation.fast} ease-out,
      visibility 0s linear ${euiTheme.animation.fast};
  }
`;

const headerVisibleStyles = css`
  grid-template-rows: 1fr;
  visibility: visible;
  ${euiCanAnimate} {
    transition-delay: 0s;
  }
`;

// Padding lives one level down: a padded grid item cannot collapse to a zero-height row.
const headerClipStyles = css`
  min-height: 0;
  overflow: hidden;
`;

const headerContentStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: flex;
  align-items: center;
  gap: ${euiTheme.size.xs};
  padding: ${euiTheme.size.xs} ${euiTheme.size.base};
`;

const InputContainer: React.FC<
  PropsWithChildren<{ isDisabled: boolean; isCollapsed: boolean; triggerMode: ChatTriggerMode }>
> = ({ children, isDisabled, isCollapsed, triggerMode }) => {
  const showHeader = triggerMode === ChatTriggerMode.Never;

  return (
    <div
      css={[
        wrapperStyles,
        composerShadowStyles,
        !isDisabled && composerFocusShadowStyles,
        showHeader && wrapperWithHeaderStyles,
      ]}
    >
      <div
        css={[headerStyles, showHeader && headerVisibleStyles]}
        aria-hidden={!showHeader}
        data-test-subj="agentBuilderConversationInputPostToTeamHeader"
      >
        <div css={headerClipStyles}>
          <div css={headerContentStyles}>
            <EuiIcon type="megaphone" size="s" aria-hidden={true} />
            <EuiText size="xs">{postToTeamLabel}</EuiText>
          </div>
        </div>
      </div>
      <ConversationInputShell
        isDisabled={isDisabled}
        isCollapsed={isCollapsed}
        suppressShadow
        css={shellStyles}
        data-test-subj="agentBuilderConversationInputForm"
        aria-label={containerAriaLabel}
      >
        {children}
      </ConversationInputShell>
    </div>
  );
};

interface ConversationInputProps {
  onSubmit?: () => void;
  onEditorFocus?: () => void;
  onSubmitOverride?: (message: string) => void;
}

// A steer carries text only.
const fileInSteerMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.fileNotSent',
  {
    defaultMessage:
      "Files can't be sent to a running agent. Remove the file, or wait for the agent to finish.",
  }
);
const steerTooLongMessage = i18n.translate('xpack.agentBuilder.conversationInput.steer.tooLong', {
  defaultMessage:
    'A message to a running agent can be at most {max} characters. Shorten it, or wait for the agent to finish.',
  values: { max: STEER_MESSAGE_MAX_LENGTH },
});
const filePasteWhileRunningMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.filePasteRefused',
  {
    defaultMessage:
      "Files can't be sent to a running agent. Wait for it to finish, then attach the file again.",
  }
);

const imagesNotSupportedTitle = i18n.translate(
  'xpack.agentBuilder.conversationInput.imagesNotSupported.title',
  {
    defaultMessage: "The selected model doesn't support images",
  }
);
const imagesNotSupportedText = i18n.translate(
  'xpack.agentBuilder.conversationInput.imagesNotSupported.text',
  {
    defaultMessage: 'Remove the images or choose a model that supports images to send the message.',
  }
);
// For when the model is set by the agent or the admin, and the picker is locked.
const imagesNotSupportedRemoveText = i18n.translate(
  'xpack.agentBuilder.conversationInput.imagesNotSupported.removeText',
  {
    defaultMessage: 'Remove the images to send the message.',
  }
);

const hasImageAttachment = (attachments: readonly ConversationAttachment[] = []): boolean =>
  attachments.some((attachment) =>
    'items' in attachment
      ? attachment.items.some(({ type }) => type === AttachmentType.image)
      : attachment.type === AttachmentType.image
  );

const disabledPlaceholder = (agentId?: string) =>
  i18n.translate('xpack.agentBuilder.conversationInput.textArea.disabledPlaceholder', {
    defaultMessage: 'Agent "{agentId}" has been deleted. Please start a new conversation.',
    values: {
      agentId,
    },
  });
const enabledPlaceholder = i18n.translate(
  'xpack.agentBuilder.conversationInput.textArea.enabledPlaceholder',
  {
    defaultMessage: 'Ask anything',
  }
);

const getMessageEditorAriaLabel = ({
  isNewConversation,
  isThread,
  conversationTitle,
}: {
  isNewConversation: boolean;
  isThread: boolean;
  conversationTitle: string;
}): string => {
  if (isNewConversation) {
    return i18n.translate(
      'xpack.agentBuilder.conversationInput.messageEditor.newConversationLabel',
      { defaultMessage: 'New conversation, Message input' }
    );
  }
  if (!conversationTitle) {
    return isThread
      ? i18n.translate('xpack.agentBuilder.conversationInput.messageEditor.newThreadLabel', {
          defaultMessage: 'New thread, Message input',
        })
      : i18n.translate('xpack.agentBuilder.conversationInput.messageEditor.newConversationLabel', {
          defaultMessage: 'New conversation, Message input',
        });
  }
  return i18n.translate('xpack.agentBuilder.conversationInput.messageEditor.conversationLabel', {
    defaultMessage: '{title} conversation, Message input',
    values: { title: conversationTitle },
  });
};

// Narrow to editable controls: after a sidebar click focus sits on the conversation row button,
// so a broader "focus moved elsewhere" check would suppress the auto-focus in the normal case.
const isEditableElementFocused = (): boolean => {
  const { activeElement } = document;
  return (
    activeElement instanceof HTMLElement &&
    (activeElement.isContentEditable || activeElement.matches('input, textarea'))
  );
};

const ConversationInputComponent: React.FC<ConversationInputProps> = ({
  onSubmit,
  onEditorFocus,
  onSubmitOverride,
}) => {
  const [hoveredAttachmentName, setHoveredAttachmentName] = useState<string | null>(null);

  const { isResponseLoading, canCancel, unsentInput, setUnsentInput, clearUnsentInput } =
    useConversationStream();
  const { isFetched } = useAgentBuilderAgents();
  const agentId = useAgentId();
  const conversationId = useConversationId();

  const { currentUser } = useCurrentUser();
  const username = currentUser?.user.username;
  const spaceId = useActiveSpaceId();
  const { sessionTag } = useConversationContext();

  const { draft, saveDraft, clearDraft, keepUnsentFor } = useInputDraft({
    spaceId,
    sessionTag,
    username,
    agentId,
    conversationId,
  });

  const canMention = useCanMention();
  const {
    triggerMode,
    setTriggerMode,
    isSelectable: isTriggerModeSelectable,
    updateLeadingMention,
    markSent,
    markCleared,
  } = useTriggerMode({ canMention });

  const messageEditorControllerRef = useRef<
    ReturnType<typeof useMessageEditor>['controller'] | null
  >(null);
  const saveDraftDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEditorContentRef = useRef('');
  // A late failure must find out where the composer is by then, and whether it still exists.
  const shownRef = useRef({ agentId, conversationId });
  shownRef.current = { agentId, conversationId };
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const handleContentChange = useCallback(() => {
    try {
      const content = messageEditorControllerRef.current?.getContent() ?? '';
      lastEditorContentRef.current = content;
      updateLeadingMention(getLeadingMention(content));
      if (saveDraftDebounceRef.current) clearTimeout(saveDraftDebounceRef.current);
      saveDraftDebounceRef.current = setTimeout(() => {
        saveDraft(lastEditorContentRef.current);
      }, 300);
    } catch (err) {
      if (!(err instanceof CommandBadgeSerializationError)) throw err;
    }
  }, [saveDraft, updateLeadingMention]);

  const {
    messageEditor,
    controller: messageEditorController,
    overLimitCharacterCount,
  } = useMessageEditor({
    onEditorFocus,
    onContentChange: handleContentChange,
    maxLength: CHAT_MESSAGE_MAX_LENGTH,
  });
  messageEditorControllerRef.current = messageEditorController;

  useEffect(() => {
    return () => {
      if (saveDraftDebounceRef.current) {
        clearTimeout(saveDraftDebounceRef.current);
        saveDraftDebounceRef.current = null;
        saveDraft(lastEditorContentRef.current);
      }
    };
  }, [agentId, conversationId, saveDraft]);

  const { addErrorToast } = useToasts();
  const { services } = useKibana();
  const hasActiveConversation = useHasActiveConversation();
  const isAwaitingPrompt = useIsAwaitingPrompt();
  const { isReadOnly: isConversationReadOnly, isLoading: isConversationReadOnlyLoading } =
    useConversationReadOnly();
  const {
    attachments,
    upsertAttachments,
    removeAttachments,
    initialMessage,
    autoSendInitialMessage,
    resetInitialMessage,
  } = useConversationContext();
  const { submitMessage, isCreatingConversation } = useSubmitMessage();
  const { mutateAsync: sendUserMessage, isLoading: isSendingUserMessage } = useSendUserMessage();
  const { sendSteer, steerIfBusy, isUnansweredSteer, isSending: isSendingSteer } = useSendSteer();
  const { runSlashCommand, isRunningSlashCommand } = useSlashCommands();
  const canSteer = canCancel && Boolean(conversationId) && !isAwaitingPrompt;
  // Never mode posts to the team instead of steering, attachments included. Files cannot reach a
  // running agent, so they are refused from the moment of send, before the run can be steered.
  const shouldRefuseFiles = isResponseLoading && triggerMode !== ChatTriggerMode.Never;
  // No model runs a post to the team, so it can carry images whatever model is selected.
  const modelSupportsImages = useModelSupportsImages() || triggerMode === ChatTriggerMode.Never;
  // Images added before the user switched to a model that cannot read them. During a run they are
  // the sent ones, and a steer carries text only.
  const hasImagesModelCannotRead =
    !modelSupportsImages && !isResponseLoading && hasImageAttachment(attachments);

  const {
    uploadingNames,
    loadingFiles,
    uploadingChipNames,
    isUploading,
    acceptedFileMimeTypes,
    handlePasteFile,
    handleUnsupportedFile,
    handleAfterInput,
    handleRemoveAttachment,
    handleRemoveLoadingFile,
    adoptAttachments,
  } = useAttachmentUploads({
    addErrorToast,
    messageEditorController,
    modelSupportsImages,
  });
  const refuseFilePaste = (file: File): undefined => {
    addErrorToast(filePasteWhileRunningMessage);
    reportFileRejected(services.analytics.reportEvent, {
      file,
      mimeType: getFileMimeType(file) ?? file.type,
      reason: 'agent_running',
    });
    return undefined;
  };
  const onPasteFile = shouldRefuseFiles ? refuseFilePaste : handlePasteFile;

  const validateAgentId = useValidateAgentId();
  const isAgentIdValid = validateAgentId(agentId);
  const { isLoading: isAgentModelLoading, isLocked: isModelSetByAgent } = useAgentModel(agentId);
  const { defaultConnectorOnly } = useConnectorSelection();
  const canChangeModel = !isModelSetByAgent && !defaultConnectorOnly;

  const { agent: agentById, isLoading: isLoadingAgentById } = useAgentBuilderAgentById(
    !isAgentIdValid && isFetched && Boolean(agentId) ? agentId : undefined
  );
  const agentExists = isAgentIdValid || Boolean(agentById);

  // An agent bound to a service account can only be invoked with the dedicated privilege; the
  // server refuses the request, so the composer says why up front instead of failing on send.
  const { invokeBoundAgents } = useUiPrivileges();
  const { agent: currentAgent } = useAgentBuilderAgentById(isAgentIdValid ? agentId : undefined);
  const isBoundAgentForbidden = Boolean(currentAgent?.service_account_id) && !invokeBoundAgents;

  const isAgentDeleted = !agentExists && !isLoadingAgentById && isFetched && Boolean(agentId);
  const isInputDisabled =
    isAgentDeleted ||
    isBoundAgentForbidden ||
    isAwaitingPrompt ||
    isCreatingConversation ||
    isSendingUserMessage ||
    isRunningSlashCommand;
  const isMessageTooLong = overLimitCharacterCount > 0;
  const isSubmitDisabled =
    messageEditorController.isEmpty ||
    isMessageTooLong ||
    (isResponseLoading && !canSteer) ||
    isSendingSteer ||
    isSendingUserMessage ||
    isCreatingConversation ||
    isRunningSlashCommand ||
    !agentExists ||
    isBoundAgentForbidden ||
    isAgentModelLoading ||
    isAwaitingPrompt ||
    isUploading ||
    hasImagesModelCannotRead;

  const placeholder = isAgentDeleted
    ? disabledPlaceholder(agentId)
    : isBoundAgentForbidden
      ? labels.executionIdentity.chatForbiddenPlaceholder
      : enabledPlaceholder;

  const editorContainerStyles = css`
    display: flex;
    flex-direction: column;
    height: 100%;
  `;
  // Hide attachments while the message that carries them is being sent
  const shouldHideAttachments = isResponseLoading;

  const shouldCollapseInput = isResponseLoading || hasActiveConversation;

  const visibleAttachments = useMemo(() => {
    if (!attachments || shouldHideAttachments) return [];
    return attachments.filter((attachment) => {
      if ('items' in attachment) return true; // AttachmentGroup — always visible
      return !attachment.hidden;
    });
  }, [attachments, shouldHideAttachments]);

  const isNewConversation = !conversationId;
  const isThread = useIsThread();
  const { title: conversationTitle } = useConversationTitle();

  const messageEditorAriaLabel = getMessageEditorAriaLabel({
    isNewConversation,
    isThread,
    conversationTitle,
  });

  const draftHydratedRef = useRef(false);
  const isConvSwitchRef = useRef(false);
  useEffect(() => {
    if (isConvSwitchRef.current) {
      messageEditorControllerRef.current?.clear();
      lastEditorContentRef.current = '';
      markCleared();
    }
    isConvSwitchRef.current = true;
    draftHydratedRef.current = false;
  }, [agentId, conversationId, spaceId, sessionTag, markCleared]);

  // Set initial message in input when {autoSendInitialMessage} is false and {initialMessage} is provided
  useEffect(() => {
    if (isConversationReadOnly) return;

    if (initialMessage && !autoSendInitialMessage && isNewConversation && !isAwaitingPrompt) {
      messageEditorController.setContent(initialMessage);
      messageEditorController.focus();
      resetInitialMessage?.(); // Reset the initial message to avoid sending it again
    }
  }, [
    initialMessage,
    autoSendInitialMessage,
    isNewConversation,
    isAwaitingPrompt,
    isConversationReadOnly,
    messageEditorController,
    resetInitialMessage,
  ]);
  useEffect(() => {
    if (draftHydratedRef.current) return;
    if (!username) return;
    if (isConversationReadOnly || isConversationReadOnlyLoading) return;
    if (initialMessage) {
      draftHydratedRef.current = true;
      return;
    }
    draftHydratedRef.current = true;
    if (draft && !lastEditorContentRef.current) {
      messageEditorController.setContent(draft);
      updateLeadingMention(getLeadingMention(draft));
    }
  }, [
    draft,
    username,
    spaceId,
    sessionTag,
    agentId,
    conversationId,
    initialMessage,
    isConversationReadOnly,
    isConversationReadOnlyLoading,
    messageEditorController,
    updateLeadingMention,
  ]);

  // A refused send in a new chat is given back here: the input that sent it is gone by now, since
  // the page has moved to the conversation the send created.
  useEffect(() => {
    if (!unsentInput) return;
    if (isConversationReadOnly || isConversationReadOnlyLoading) return;
    clearUnsentInput();
    // Newer input wins. Its attachments would be left without chips, so they go as before.
    if (lastEditorContentRef.current !== '') {
      removeAttachments?.(unsentInput.attachments);
      return;
    }
    // The ones still pending (the embeddable keeps them) are not added twice.
    upsertAttachments?.(removeMatchingAttachments(unsentInput.attachments, attachments ?? []));
    lastEditorContentRef.current = unsentInput.message;
    messageEditorController.setContent(unsentInput.message);
    // This input did not add the files, so it must own them for their chips to drop them again.
    // Only files with a chip: attachments from other features stay.
    adoptAttachments(unsentInput.attachments);
    saveDraft(unsentInput.message);
  }, [
    unsentInput,
    clearUnsentInput,
    isConversationReadOnly,
    isConversationReadOnlyLoading,
    attachments,
    upsertAttachments,
    removeAttachments,
    adoptAttachments,
    messageEditorController,
    saveDraft,
  ]);

  // Skip auto-focus while a HITL prompt is open, or while another editable control already has
  // focus, since both should own focus instead
  useEffect(() => {
    if (isAwaitingPrompt || isConversationReadOnly) return;
    const timeoutId = setTimeout(() => {
      if (isEditableElementFocused()) return;
      messageEditorController.focus();
    }, 200);

    return () => {
      clearTimeout(timeoutId);
    };
  }, [conversationId, messageEditorController, isAwaitingPrompt, isConversationReadOnly]);

  const handleFiles = (files: File[]) => {
    attachFiles({
      files,
      acceptedFileMimeTypes,
      onPasteFile,
      onUnsupportedFile: handleUnsupportedFile,
      insertPlaceholder: messageEditorController.insertAttachmentPlaceholder,
    });
    handleAfterInput();
  };

  const handleMentionClick = useCallback(
    () => messageEditorController.insertText('@'),
    [messageEditorController]
  );

  const handleSubmit = () => {
    if (isSubmitDisabled) {
      return;
    }
    let content: string;
    try {
      content = messageEditorController.getContent();
    } catch (contentError) {
      if (contentError instanceof CommandBadgeSerializationError) {
        addErrorToast(
          i18n.translate('xpack.agentBuilder.conversationInput.invalidCommandBadge', {
            defaultMessage:
              'Your message contains an invalid command. Remove the command and try again.',
          })
        );
      }
      return;
    }
    if (saveDraftDebounceRef.current) {
      clearTimeout(saveDraftDebounceRef.current);
      saveDraftDebounceRef.current = null;
    }

    const sentFrom = shownRef.current;
    // Preserve newer drafts on failure.
    const restoreUnsent = (unsent: string): boolean => {
      const shown = shownRef.current;
      // The composer may show another conversation by now, or be gone: the text goes to the
      // draft of the conversation it was sent to.
      if (
        !mountedRef.current ||
        shown.conversationId !== sentFrom.conversationId ||
        shown.agentId !== sentFrom.agentId
      ) {
        keepUnsentFor(sentFrom, unsent);
        return false;
      }
      if (lastEditorContentRef.current !== '') {
        return false;
      }
      lastEditorContentRef.current = unsent;
      messageEditorControllerRef.current?.setContent(unsent);
      saveDraft(unsent);
      return true;
    };

    // The server refused the send: the input comes back as it was, attachments included.
    const sentAttachments = attachments ?? [];
    let isRefusalHandled = false;
    const restoreRefused = (sentTo: string | undefined) => {
      if (isRefusalHandled) return;
      isRefusalHandled = true;
      if (sentTo && sentTo !== sentFrom.conversationId) {
        // A new chat: the page moved to the conversation the send created, so another input
        // shows it. It takes the text and the attachments from there.
        setUnsentInput(sentTo, { message: content, attachments: sentAttachments });
        return;
      }
      // The attachments never left the composer. Without their chips they would only stay behind.
      if (!restoreUnsent(content)) {
        removeAttachments?.(sentAttachments);
      }
    };

    // A command is not a message: it is neither sent nor steered, and the text is kept when refused.
    if (
      runSlashCommand(content, {
        onBeforeRun: () => {
          lastEditorContentRef.current = '';
          clearDraft();
          messageEditorController.clear();
        },
        onRestore: restoreUnsent,
      })
    ) {
      return;
    }

    // Never mode bypasses steering.
    if (triggerMode === ChatTriggerMode.Never) {
      sendUserMessage(content)
        .then(() => {
          lastEditorContentRef.current = '';
          clearDraft();
          messageEditorController.clear();
          markSent();
          onSubmit?.();
        })
        .catch((sendError: unknown) => {
          lastEditorContentRef.current = content;
          addErrorToast({ title: formatAgentBuilderErrorMessage(sendError) });
        });
      return;
    }

    // Both steer paths carry bounded text only; a file would travel as a bare reference.
    const steerRefusal =
      content.length > STEER_MESSAGE_MAX_LENGTH
        ? steerTooLongMessage
        : ATTACHMENT_KINDS.some(
              (kind) => messageEditorController.getPlaceholderNames(kind).length > 0
            )
          ? fileInSteerMessage
          : undefined;

    // Retry uncertain sends through steering, also after the run ends.
    if (canSteer || isUnansweredSteer(content)) {
      if (steerRefusal) {
        addErrorToast(steerRefusal);
        return;
      }
      // Cleared at the submit, as for an ordinary send, so edits made during the request are kept.
      lastEditorContentRef.current = '';
      clearDraft();
      messageEditorController.clear();
      markSent();
      onSubmit?.();
      sendSteer(content, { onUnsent: restoreUnsent }).then((sent) => {
        if (!sent) {
          restoreUnsent(content);
        }
      });
      return;
    }
    lastEditorContentRef.current = '';
    if (onSubmitOverride) {
      onSubmitOverride(content);
    } else {
      // A send refused as busy is steered instead, unless it carries what a steer cannot.
      const steerable = steerRefusal === undefined && sentAttachments.length === 0;
      const steerRejected = steerIfBusy(content, {
        onUnsent: () => restoreRefused(sentFrom.conversationId),
        steerable,
      });
      submitMessage(content, {
        onRejected: (error, sentTo) => {
          if (steerRejected(error)) return true;
          restoreRefused(sentTo.conversationId);
          return false;
        },
      });
    }
    clearDraft();
    messageEditorController.clear();
    markSent();
    onSubmit?.();
  };

  if (isConversationReadOnly || isConversationReadOnlyLoading) {
    return null;
  }

  return (
    <InputContainer
      isDisabled={isInputDisabled}
      isCollapsed={shouldCollapseInput}
      triggerMode={triggerMode}
    >
      <FileDropZone
        disabled={!upsertAttachments || isInputDisabled}
        isRefused={shouldRefuseFiles}
        onDropFiles={handleFiles}
      />
      {(visibleAttachments.length > 0 || isUploading) && (
        <EuiFlexItem grow={false}>
          <AttachmentPillsRow
            attachments={visibleAttachments}
            uploadingNames={uploadingNames}
            loadingFiles={loadingFiles}
            onRemoveLoadingFile={handleRemoveLoadingFile}
            removable
            onRemoveAttachment={handleRemoveAttachment}
            hoveredAttachmentName={hoveredAttachmentName}
          />
        </EuiFlexItem>
      )}
      {hasImagesModelCannotRead && (
        <EuiFlexItem grow={false}>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={imagesNotSupportedTitle}
            text={canChangeModel ? imagesNotSupportedText : imagesNotSupportedRemoveText}
            data-test-subj="agentBuilderImagesNotSupportedCallout"
          />
        </EuiFlexItem>
      )}
      {isBoundAgentForbidden && (
        <EuiFlexItem grow={false}>
          <KbnInfoCallout
            announceOnMount
            size="s"
            title={labels.executionIdentity.chatForbiddenTitle}
            text={labels.executionIdentity.chatForbiddenDescription}
            data-test-subj="agentBoundForbiddenCallout"
          />
        </EuiFlexItem>
      )}
      <EuiFlexItem css={editorContainerStyles}>
        <MessageEditor
          messageEditor={messageEditor}
          onSubmit={handleSubmit}
          disabled={isInputDisabled}
          placeholder={placeholder}
          ariaLabel={messageEditorAriaLabel}
          data-test-subj="agentBuilderConversationInputEditor"
          onPasteFile={upsertAttachments ? onPasteFile : undefined}
          onUnsupportedFile={upsertAttachments ? handleUnsupportedFile : undefined}
          acceptedFileMimeTypes={acceptedFileMimeTypes}
          onAfterInput={handleAfterInput}
          onHoveredPlaceholderChange={setHoveredAttachmentName}
          uploadingNames={uploadingChipNames}
        />
      </EuiFlexItem>
      {isMessageTooLong && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="danger" data-test-subj="agentBuilderConversationInputTooLong">
            {getMessageTooLongLabel(overLimitCharacterCount)}
          </EuiText>
        </EuiFlexItem>
      )}
      {!isAgentDeleted && (
        <InputActions
          onSubmit={handleSubmit}
          isSubmitDisabled={isSubmitDisabled}
          isSubmitting={
            isCreatingConversation ||
            isSendingUserMessage ||
            isSendingSteer ||
            isRunningSlashCommand
          }
          showSubmitWhileRunning={canSteer}
          showTriggerModeSelector={isTriggerModeSelectable}
          triggerMode={triggerMode}
          onTriggerModeChange={setTriggerMode}
          onMentionClick={canMention ? handleMentionClick : undefined}
          isMentionDisabled={isInputDisabled}
          onAttachFiles={upsertAttachments ? handleFiles : undefined}
          attachAccept={getFilePickerAccept(acceptedFileMimeTypes)}
          isAttachDisabled={isInputDisabled}
        />
      )}
    </InputContainer>
  );
};

export const ConversationInput = React.memo(ConversationInputComponent);
ConversationInput.displayName = 'ConversationInput';
