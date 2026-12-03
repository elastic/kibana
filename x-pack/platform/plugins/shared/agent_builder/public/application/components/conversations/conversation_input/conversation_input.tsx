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
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { i18n } from '@kbn/i18n';
import type { PropsWithChildren } from 'react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CONVERSATION_INPUT_SHELL_RADIUS,
  ConversationInputShell,
  formatAgentBuilderErrorMessage,
} from '@kbn/agent-builder-browser';
import { KbnInfoCallout } from '@kbn/ui-callout';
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
import { useIsAwaitingPrompt } from '../../../hooks/use_is_awaiting_prompt';
import { MessageEditor, useMessageEditor, CommandBadgeSerializationError } from './message_editor';
import { getLeadingMention } from './mentions/get_leading_mention';
import { useCanMention } from './mentions/use_can_mention';
import { useTriggerMode } from './use_trigger_mode';
import { useToasts } from '../../../hooks/use_toasts';
import { InputActions } from './input_actions';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { AttachmentPillsRow } from './attachment_pills_row';
import { useImageUpload } from './use_image_upload';
import { useTextFileUpload } from './use_text_file_upload';
import type { FileDropHandlers } from './use_file_drop';
import { useFileDrop } from './use_file_drop';
import { getFileQuestionDropTarget } from '../timeline/prompts/file_question_drop_target';

const containerAriaLabel = i18n.translate('xpack.agentBuilder.conversationInput.container.label', {
  defaultMessage: 'Message input form',
});

const postToTeamLabel = i18n.translate('xpack.agentBuilder.conversationInput.postToTeam.label', {
  defaultMessage: "Agent won't respond to this message.",
});

const dropOverlayLabel = i18n.translate('xpack.agentBuilder.conversationInput.dropOverlay.label', {
  defaultMessage: 'Drop files to attach them',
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
  position: relative;
  border-radius: ${CONVERSATION_INPUT_SHELL_RADIUS}px;
  ${euiCanAnimate} {
    transition: background-color ${euiTheme.animation.fast} ease-out, box-shadow 250ms;
  }
`;

// Covers the composer while a file drags over it. pointer-events: none keeps the drag events
// on the container, so the depth counter never sees the overlay come and go.
const dropOverlayStyles = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  inset: 0;
  z-index: ${Number(euiTheme.levels.content) + 2};
  display: flex;
  align-items: center;
  justify-content: center;
  gap: ${euiTheme.size.s};
  background-color: ${euiTheme.colors.backgroundBasePrimary};
  border: ${euiTheme.border.width.thick} dashed ${euiTheme.colors.primary};
  border-radius: ${CONVERSATION_INPUT_SHELL_RADIUS}px;
  pointer-events: none;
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
    transition: grid-template-rows ${euiTheme.animation.fast} ease-out,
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
  PropsWithChildren<{
    isDisabled: boolean;
    isCollapsed: boolean;
    triggerMode: ChatTriggerMode;
    dropHandlers?: FileDropHandlers;
    isDragging?: boolean;
  }>
> = ({ children, isDisabled, isCollapsed, triggerMode, dropHandlers, isDragging = false }) => {
  const showHeader = triggerMode === ChatTriggerMode.Never;

  return (
    <div
      css={[
        wrapperStyles,
        composerShadowStyles,
        !isDisabled && composerFocusShadowStyles,
        showHeader && wrapperWithHeaderStyles,
      ]}
      {...dropHandlers}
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
      {isDragging && (
        <div css={dropOverlayStyles} data-test-subj="agentBuilderConversationInputDropOverlay">
          <EuiIcon type="download" size="l" color="primary" aria-hidden={true} />
          <EuiText size="s">{dropOverlayLabel}</EuiText>
        </div>
      )}
    </div>
  );
};

interface ConversationInputProps {
  onSubmit?: () => void;
  onEditorFocus?: () => void;
  onSubmitOverride?: (message: string) => void;
}

// A steer carries text only.
const imageInSteerMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.imageNotSent',
  {
    defaultMessage:
      "Images can't be sent to a running agent. Remove the image, or wait for the agent to finish.",
  }
);
const steerTooLongMessage = i18n.translate('xpack.agentBuilder.conversationInput.steer.tooLong', {
  defaultMessage:
    'A message to a running agent can be at most {max} characters. Shorten it, or wait for the agent to finish.',
  values: { max: STEER_MESSAGE_MAX_LENGTH },
});
const imagePasteWhileRunningMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.imagePasteRefused',
  {
    defaultMessage:
      "Images can't be sent to a running agent. Wait for it to finish, then paste the image again.",
  }
);
const fileInSteerMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.fileNotSent',
  {
    defaultMessage:
      "Files can't be sent to a running agent. Remove the file, or wait for the agent to finish.",
  }
);
const filePasteWhileRunningMessage = i18n.translate(
  'xpack.agentBuilder.conversationInput.steer.filePasteRefused',
  {
    defaultMessage:
      "Files can't be sent to a running agent. Wait for it to finish, then add the file again.",
  }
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
  conversationTitle,
}: {
  isNewConversation: boolean;
  conversationTitle: string;
}): string | undefined => {
  if (isNewConversation) {
    return i18n.translate(
      'xpack.agentBuilder.conversationInput.messageEditor.newConversationLabel',
      { defaultMessage: 'New conversation, Message input' }
    );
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
  const [hoveredImageName, setHoveredImageName] = useState<string | null>(null);

  const { isResponseLoading, canCancel } = useConversationStream();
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
  const hasActiveConversation = useHasActiveConversation();
  const isAwaitingPrompt = useIsAwaitingPrompt();
  const { isReadOnly: isConversationReadOnly, isLoading: isConversationReadOnlyLoading } =
    useConversationReadOnly();
  const {
    attachments,
    upsertAttachments,
    initialMessage,
    autoSendInitialMessage,
    resetInitialMessage,
  } = useConversationContext();
  const { submitMessage, isCreatingConversation } = useSubmitMessage();
  const { mutateAsync: sendUserMessage, isLoading: isSendingUserMessage } = useSendUserMessage();
  const { sendSteer, steerIfBusy, isUnansweredSteer, isSending: isSendingSteer } = useSendSteer();
  const canSteer = canCancel && Boolean(conversationId) && !isAwaitingPrompt;
  // Never mode posts to the team instead of steering, attachments included.
  const willSteer = canSteer && triggerMode !== ChatTriggerMode.Never;

  const { uploadingNames, handlePasteFile, handleAfterInput, handleRemoveAttachment } =
    useImageUpload({
      addErrorToast,
      messageEditorController,
    });
  const refuseImagePaste = useCallback((): undefined => {
    addErrorToast(imagePasteWhileRunningMessage);
    return undefined;
  }, [addErrorToast]);
  const refuseFilePaste = useCallback((): undefined => {
    addErrorToast(filePasteWhileRunningMessage);
    return undefined;
  }, [addErrorToast]);

  const {
    uploadingFileNames,
    handleTextFile,
    handleRemoveAttachment: handleRemoveTextFileAttachment,
  } = useTextFileUpload({ addErrorToast });

  const handleRemoveAnyAttachment = useCallback(
    (attachment: ConversationAttachment) => {
      if (!('items' in attachment) && attachment.type === AttachmentType.textFile) {
        handleRemoveTextFileAttachment(attachment);
        return;
      }
      handleRemoveAttachment?.(attachment);
    },
    [handleRemoveTextFileAttachment, handleRemoveAttachment]
  );

  const validateAgentId = useValidateAgentId();
  const isAgentIdValid = validateAgentId(agentId);
  const { isLoading: isAgentModelLoading } = useAgentModel(agentId);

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
    isSendingUserMessage;

  // Paste dispatch: images keep the inline-chip flow; everything else goes to the file flow,
  // which toasts and stages nothing for unsupported types. A steer carries text only, so no
  // file of any kind is staged while the agent runs.
  const handlePasteFileDispatch = useCallback(
    (file: File): string | undefined => {
      if (file.type.startsWith('image/')) {
        return willSteer ? refuseImagePaste() : handlePasteFile?.(file);
      }
      if (willSteer) return refuseFilePaste();
      handleTextFile(file);
      return undefined;
    },
    [willSteer, refuseImagePaste, refuseFilePaste, handlePasteFile, handleTextFile]
  );

  const handleDroppedFiles = useCallback(
    (files: File[]) => {
      // A pending `file` question owns every drop while it waits for its pick.
      const fileQuestionDropTarget = getFileQuestionDropTarget();
      for (const file of files) {
        if (fileQuestionDropTarget) {
          fileQuestionDropTarget(file);
          continue;
        }
        if (isInputDisabled) continue;
        if (file.type.startsWith('image/')) {
          if (willSteer) {
            refuseImagePaste();
            continue;
          }
          const label = handlePasteFile?.(file);
          if (label) {
            messageEditorController.insertImagePlaceholder(label);
          }
          continue;
        }
        if (willSteer) {
          refuseFilePaste();
          continue;
        }
        handleTextFile(file);
      }
    },
    [
      isInputDisabled,
      willSteer,
      refuseImagePaste,
      refuseFilePaste,
      handlePasteFile,
      handleTextFile,
      messageEditorController,
    ]
  );

  const { isDragging, dropHandlers } = useFileDrop({ onFilesDropped: handleDroppedFiles });

  // A staged file sends without any text; only the editor's own emptiness gates the submit.
  const hasStagedTextFiles = (attachments ?? []).some(
    (attachment) => !('items' in attachment) && attachment.type === AttachmentType.textFile
  );
  const isMessageTooLong = overLimitCharacterCount > 0;
  const isSubmitDisabled =
    (messageEditorController.isEmpty && !hasStagedTextFiles) ||
    isMessageTooLong ||
    (isResponseLoading && !canSteer) ||
    isSendingSteer ||
    isSendingUserMessage ||
    isCreatingConversation ||
    !agentExists ||
    isBoundAgentForbidden ||
    isAgentModelLoading ||
    isAwaitingPrompt ||
    uploadingNames.size > 0 ||
    uploadingFileNames.size > 0;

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
  const { title: conversationTitle } = useConversationTitle();

  const messageEditorAriaLabel = getMessageEditorAriaLabel({
    isNewConversation,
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

    const sentFrom = shownRef.current;
    // Preserve newer drafts on failure.
    const restoreUnsent = (unsent: string) => {
      const shown = shownRef.current;
      // The composer may show another conversation by now, or be gone: the text goes to the
      // draft of the conversation it was sent to.
      if (
        !mountedRef.current ||
        shown.conversationId !== sentFrom.conversationId ||
        shown.agentId !== sentFrom.agentId
      ) {
        keepUnsentFor(sentFrom, unsent);
        return;
      }
      if (lastEditorContentRef.current !== '') {
        return;
      }
      lastEditorContentRef.current = unsent;
      messageEditorControllerRef.current?.setContent(unsent);
    };
    // Both steer paths carry bounded text only; an image would travel as a bare reference and a
    // staged file would stay behind unsent.
    const steerRefusal =
      content.length > STEER_MESSAGE_MAX_LENGTH
        ? steerTooLongMessage
        : messageEditorController.getPlaceholderNames().length > 0
        ? imageInSteerMessage
        : hasStagedTextFiles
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
      const steerable = steerRefusal === undefined && (attachments?.length ?? 0) === 0;
      submitMessage(content, {
        onRejected: steerIfBusy(content, { onUnsent: restoreUnsent, steerable }),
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
      dropHandlers={dropHandlers}
      isDragging={isDragging}
    >
      {(visibleAttachments.length > 0 ||
        uploadingNames.size > 0 ||
        uploadingFileNames.size > 0) && (
        <EuiFlexItem grow={false}>
          <AttachmentPillsRow
            attachments={visibleAttachments}
            uploadingNames={uploadingNames}
            uploadingFileNames={uploadingFileNames}
            removable
            onRemoveAttachment={handleRemoveAnyAttachment}
            hoveredImageName={hoveredImageName}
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
          onPasteFile={upsertAttachments ? handlePasteFileDispatch : undefined}
          onAfterInput={handleAfterInput}
          onHoveredPlaceholderChange={setHoveredImageName}
          uploadingNames={uploadingNames}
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
          isSubmitting={isCreatingConversation || isSendingUserMessage || isSendingSteer}
          showSubmitWhileRunning={canSteer}
          showTriggerModeSelector={isTriggerModeSelectable}
          triggerMode={triggerMode}
          onTriggerModeChange={setTriggerMode}
          onMentionClick={canMention ? handleMentionClick : undefined}
          isMentionDisabled={isInputDisabled}
        />
      )}
    </InputContainer>
  );
};

export const ConversationInput = React.memo(ConversationInputComponent);
ConversationInput.displayName = 'ConversationInput';
