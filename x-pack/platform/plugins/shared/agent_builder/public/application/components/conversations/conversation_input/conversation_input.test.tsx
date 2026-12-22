/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { AGENT_BUILDER_EVENT_TYPES, CHAT_MESSAGE_MAX_LENGTH } from '@kbn/agent-builder-common';
import { ConversationInput } from './conversation_input';
import { useConversationStream } from '../../../hooks/use_conversation_stream';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { useValidateAgentId } from '../../../hooks/agents/use_validate_agent_id';
import { useAgentModel } from '../../../hooks/agents/use_agent_model';
import { useAgentBuilderAgentById } from '../../../hooks/agents/use_agent_by_id';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';
import {
  useAgentId,
  useConversationReadOnly,
  useConversationTitle,
  useHasActiveConversation,
  useIsSharedConversation,
} from '../../../hooks/use_conversation';
import { useIsThread } from '../../../hooks/threads/use_thread';
import { useExperimentalFeatures } from '../../../hooks/use_experimental_features';
import { useIsAwaitingPrompt } from '../../../hooks/use_is_awaiting_prompt';
import { useIsSendLockedByRun } from '../../../hooks/use_is_send_locked_by_run';
import { useConversationId } from '../../../context/conversation/use_conversation_id';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useSubmitMessage } from '../../../hooks/use_submit_message';
import { useSendUserMessage } from '../../../hooks/use_send_user_message';
import { useToasts } from '../../../hooks/use_toasts';
import { useMessageEditor } from './message_editor';
import type { PlaceholderKind } from './message_editor/attachment_placeholder';
import { useBinaryUpload } from './use_binary_upload';
import { useTextFileUpload } from './use_text_file_upload';
import { useSupportedBinaryTypes } from '../../../hooks/use_supported_binary_types';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { ChatTriggerMode } from '../../../../../common/http_api/chat';
import { useInputDraft } from '../../../hooks/use_input_draft';
import { useSlashCommands } from './slash_commands/use_slash_commands';
import { useModelSupportsImages } from '../../../hooks/chat/use_model_supports_images';

jest.mock('./slash_commands/use_slash_commands', () => ({
  useSlashCommands: jest.fn(),
}));
jest.mock('../../../hooks/use_conversation_stream', () => ({
  useConversationStream: jest.fn(),
}));
jest.mock('../../../hooks/agents/use_agents', () => ({
  useAgentBuilderAgents: jest.fn(),
}));
jest.mock('../../../hooks/agents/use_validate_agent_id', () => ({
  useValidateAgentId: jest.fn(),
}));
jest.mock('../../../hooks/agents/use_agent_model', () => ({
  useAgentModel: jest.fn(),
}));
jest.mock('../../../hooks/use_ui_privileges', () => ({
  useUiPrivileges: jest.fn(),
}));
jest.mock('../../../hooks/agents/use_agent_by_id', () => ({
  useAgentBuilderAgentById: jest.fn(),
}));
jest.mock('../../../hooks/use_conversation', () => ({
  useAgentId: jest.fn(),
  useConversationReadOnly: jest.fn(),
  useConversationTitle: jest.fn(),
  useHasActiveConversation: jest.fn(),
  useIsSharedConversation: jest.fn(),
}));
jest.mock('../../../hooks/threads/use_thread', () => ({
  useIsThread: jest.fn(),
}));
jest.mock('../../../hooks/use_experimental_features', () => ({
  useExperimentalFeatures: jest.fn(),
}));
jest.mock('../../../hooks/use_is_awaiting_prompt', () => ({
  useIsAwaitingPrompt: jest.fn(),
}));
jest.mock('../../../hooks/use_is_send_locked_by_run', () => ({
  useIsSendLockedByRun: jest.fn(),
}));
jest.mock('../../../context/conversation/use_conversation_id', () => ({
  useConversationId: jest.fn(),
}));
jest.mock('../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../../../hooks/use_submit_message', () => ({
  useSubmitMessage: jest.fn(),
}));
const mockSendSteer = jest.fn();
const mockSteerIfBusy = jest.fn();
const mockIsUnansweredSteer = jest.fn();
jest.mock('../../../hooks/use_send_steer', () => ({
  useSendSteer: () => ({
    sendSteer: mockSendSteer,
    steerIfBusy: mockSteerIfBusy,
    isUnansweredSteer: mockIsUnansweredSteer,
    isSending: false,
  }),
}));
jest.mock('../../../hooks/use_send_user_message', () => ({
  useSendUserMessage: jest.fn(),
}));
jest.mock('../../../hooks/use_toasts', () => ({
  useToasts: jest.fn(),
}));
const steerIfBusyHandler = jest.fn();
const mockOnEditorRender = jest.fn();
const mockHandlePasteImage = jest.fn();
jest.mock('./use_image_upload', () => {
  const actual = jest.requireActual('./use_image_upload');
  return {
    ...actual,
    useImageUpload: (params: unknown) => ({
      ...actual.useImageUpload(params),
      handlePasteFile: mockHandlePasteImage,
    }),
  };
});
jest.mock('../../../hooks/chat/use_model_supports_images', () => ({
  useModelSupportsImages: jest.fn(),
}));
jest.mock('./use_binary_upload', () => ({ useBinaryUpload: jest.fn() }));
jest.mock('./use_text_file_upload', () => ({ useTextFileUpload: jest.fn() }));
jest.mock('../../../hooks/use_supported_binary_types', () => ({
  useSupportedBinaryTypes: jest.fn(),
}));
let mockMessageEditorProps: {
  ariaLabel?: string;
  onSubmit?: () => void;
  onPasteFile?: (file: File) => string | undefined;
  onUnsupportedFile?: (file: File) => void;
  onAfterInput?: () => void;
  acceptedFileMimeTypes?: readonly string[];
  uploadingNames?: ReadonlySet<string>;
} = {};
jest.mock('./message_editor', () => ({
  useMessageEditor: jest.fn(),
  MessageEditor: (props: typeof mockMessageEditorProps) => {
    mockMessageEditorProps = props;
    mockOnEditorRender();
    return (
      <button data-test-subj="mock-message-editor-submit" type="button" onClick={props.onSubmit}>
        submit
      </button>
    );
  },
  CommandBadgeSerializationError: class extends Error {},
}));
let mockFileDropParams: { onDropFiles: (files: File[]) => void; disabled?: boolean } | undefined;
jest.mock('./file_drop/use_file_drop', () => {
  const actual = jest.requireActual('./file_drop/use_file_drop');
  return {
    ...actual,
    useFileDrop: (params: NonNullable<typeof mockFileDropParams>) => {
      mockFileDropParams = params;
      return actual.useFileDrop(params);
    },
  };
});
jest.mock('./input_actions/connector_selector', () => ({
  ConnectorSelector: () => <div data-test-subj="mockConnectorSelector" />,
}));
jest.mock('@kbn/ebt-click', () => ({ getEbtProps: () => ({}) }));
jest.mock('./input_actions', () => ({
  InputActions: ({
    showTriggerModeSelector,
    triggerMode,
    onTriggerModeChange,
    onMentionClick,
    onAttachFiles,
    attachAccept,
    isAttachDisabled,
  }: {
    showTriggerModeSelector: boolean;
    triggerMode: string;
    onTriggerModeChange: (mode: string) => void;
    onMentionClick?: () => void;
    onAttachFiles?: (files: File[]) => void;
    attachAccept?: string;
    isAttachDisabled?: boolean;
  }) => (
    <>
      {onAttachFiles && (
        <input
          type="file"
          data-test-subj="mock-attach-input"
          accept={attachAccept}
          disabled={isAttachDisabled}
          onChange={(event) => onAttachFiles(Array.from(event.target.files ?? []))}
        />
      )}
      {onMentionClick && (
        <button type="button" data-test-subj="mock-mention-button" onClick={onMentionClick} />
      )}
      {showTriggerModeSelector && (
        <select
          data-test-subj="mock-trigger-mode-selector"
          value={triggerMode}
          onChange={(event) => onTriggerModeChange(event.target.value)}
        >
          <option value="always">Ask agent</option>
          <option value="never">Skip agent</option>
        </select>
      )}
    </>
  ),
}));
jest.mock('./attachment_pill', () => ({
  AttachmentPill: ({
    attachment,
    onRemoveAttachment,
  }: {
    attachment: { id: string };
    onRemoveAttachment?: () => void;
  }) => (
    <button
      data-test-subj={`mock-remove-attachment-${attachment.id}`}
      type="button"
      onClick={onRemoveAttachment}
    />
  ),
}));
jest.mock('./attachment_group_pill', () => ({
  AttachmentGroupPill: () => null,
}));
const mockReportEvent = jest.fn();
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { analytics: { reportEvent: mockReportEvent } } }),
}));
jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: jest.fn(),
}));
jest.mock('../../../hooks/use_current_user', () => ({
  useCurrentUser: jest
    .fn()
    .mockReturnValue({ currentUser: { user: { username: 'test-user' } }, isLoading: false }),
}));
jest.mock('../../../hooks/use_input_draft', () => ({
  useInputDraft: jest.fn().mockReturnValue({
    draft: null,
    saveDraft: jest.fn(),
    clearDraft: jest.fn(),
    keepUnsentFor: jest.fn(),
  }),
}));
jest.mock('../../../context/active_space_context', () => ({
  useActiveSpaceId: jest.fn().mockReturnValue('default'),
}));
jest.mock('@kbn/agent-builder-browser', () => ({
  CONVERSATION_INPUT_SHELL_RADIUS: 16,
  ConversationInputShell: ({
    children,
    isDisabled,
    'data-test-subj': testSubj,
  }: {
    children: React.ReactNode;
    isDisabled?: boolean;
    'data-test-subj'?: string;
  }) => (
    <div data-test-subj={testSubj} aria-disabled={isDisabled}>
      {children}
    </div>
  ),
  formatAgentBuilderErrorMessage: (error: Error) => error.message,
}));

const mockedUseConversationStream = jest.mocked(useConversationStream);
const mockedUseAgentBuilderAgents = jest.mocked(useAgentBuilderAgents);
const mockedUseValidateAgentId = jest.mocked(useValidateAgentId);
const mockedUseAgentModel = jest.mocked(useAgentModel);
const mockedUseAgentBuilderAgentById = jest.mocked(useAgentBuilderAgentById);
const mockedUseUiPrivileges = jest.mocked(useUiPrivileges);
const mockedUseAgentId = jest.mocked(useAgentId);
const mockedUseConversationReadOnly = jest.mocked(useConversationReadOnly);
const mockedUseConversationTitle = jest.mocked(useConversationTitle);
const mockedUseHasActiveConversation = jest.mocked(useHasActiveConversation);
const mockedUseIsSharedConversation = jest.mocked(useIsSharedConversation);
const mockedUseIsThread = jest.mocked(useIsThread);
const mockedUseExperimentalFeatures = jest.mocked(useExperimentalFeatures);
const mockedUseIsAwaitingPrompt = jest.mocked(useIsAwaitingPrompt);
const mockedUseIsSendLockedByRun = jest.mocked(useIsSendLockedByRun);
const mockedUseConversationId = jest.mocked(useConversationId);
const mockedUseConversationContext = jest.mocked(useConversationContext);
const mockedUseSubmitMessage = jest.mocked(useSubmitMessage);
const mockedUseSendUserMessage = jest.mocked(useSendUserMessage);
const mockedUseToasts = jest.mocked(useToasts);
const mockedUseMessageEditor = jest.mocked(useMessageEditor);
const mockedUseAgentBuilderServices = jest.mocked(useAgentBuilderServices);
const mockedUseInputDraft = jest.mocked(useInputDraft);
const mockedUseBinaryUpload = jest.mocked(useBinaryUpload);
const mockedUseTextFileUpload = jest.mocked(useTextFileUpload);
const mockedUseSupportedBinaryTypes = jest.mocked(useSupportedBinaryTypes);
const mockedUseSlashCommands = jest.mocked(useSlashCommands);
const mockedUseModelSupportsImages = jest.mocked(useModelSupportsImages);

const submitMessage = jest.fn();
// Like the real hooks, a started upload or read is in flight at once, before the state shows it.
const binaryNamesInFlight = new Set<string>();
const textFileNamesInFlight = new Set<string>();
const handlePasteBinary = jest.fn((_file: File, name: string) => {
  binaryNamesInFlight.add(name);
});
const handleAfterBinaryInput = jest.fn();
const handleRemoveBinary = jest.fn();
const adoptBinary = jest.fn();
const binaryUploadState = ({
  loadingBinaryNames = new Set<string>(),
}: { loadingBinaryNames?: Set<string> } = {}): ReturnType<typeof useBinaryUpload> => ({
  loadingBinaryNames,
  getUploadingNames: () => [...loadingBinaryNames, ...binaryNamesInFlight],
  handlePasteBinary,
  handleAfterInput: handleAfterBinaryInput,
  handleRemoveBinary,
  adopt: adoptBinary,
});
const handlePasteTextFile = jest.fn((_file: File, name: string) => {
  textFileNamesInFlight.add(name);
});
const handleAfterTextFileInput = jest.fn();
const handleRemoveTextFile = jest.fn();
const adoptTextFile = jest.fn();
const textFileUploadState = ({
  loadingTextFileNames = new Set<string>(),
}: { loadingTextFileNames?: Set<string> } = {}): ReturnType<typeof useTextFileUpload> => ({
  loadingTextFileNames,
  getReadingNames: () => [...loadingTextFileNames, ...textFileNamesInFlight],
  handlePasteTextFile,
  handleAfterInput: handleAfterTextFileInput,
  handleRemoveTextFile,
  adopt: adoptTextFile,
});
const sendUserMessage = jest.fn();
const addErrorToast = jest.fn();
const mockKeepUnsentFor = jest.fn();
const editorController = {
  focus: jest.fn(),
  getContent: jest.fn().mockReturnValue('hello agent'),
  setContent: jest.fn(),
  clear: jest.fn(),
  isEmpty: false,
  getPlaceholderNames: jest.fn((_kind: PlaceholderKind): string[] => []),
  removePlaceholderByName: jest.fn(),
  setPlaceholderAttachmentId: jest.fn(),
  insertText: jest.fn(),
  insertAttachmentPlaceholder: jest.fn(),
};

const renderInput = (ui: React.ReactElement) => render(ui, { wrapper: EuiProvider });

// The editor holds `names` as chips of `kind` and no chips of other kinds.
const givenChips = (kind: PlaceholderKind, names: string[]) =>
  editorController.getPlaceholderNames.mockImplementation((asked: PlaceholderKind) =>
    asked === kind ? names : []
  );

/**
 * `ConversationInput` is memoized, so `rerender` with the same props is skipped. A new callback
 * makes it render again and read the changed hook mocks, as a real hook update would.
 */
const rerenderInput = (rerender: (ui: React.ReactElement) => void) =>
  rerender(<ConversationInput onEditorFocus={jest.fn()} />);

// ConversationInput replaces this bar with a fake selector. These cases render the real one.
const { InputActions } = jest.requireActual('./input_actions') as typeof import('./input_actions');

describe('ConversationInput', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    editorController.getContent.mockReturnValue('hello agent');
    editorController.getPlaceholderNames.mockImplementation(() => []);
    editorController.isEmpty = false;

    mockedUseConversationStream.mockReturnValue({
      pendingMessage: undefined,
      isResuming: false,
      isResponseLoading: false,
      inFlightAttachments: [],
    } as never);
    mockedUseAgentBuilderAgents.mockReturnValue({ isFetched: true } as never);
    mockedUseValidateAgentId.mockReturnValue(((agentId?: string): agentId is string =>
      Boolean(agentId)) as never);
    mockedUseAgentModel.mockReturnValue({ isLoading: false, isLocked: false });
    mockedUseModelSupportsImages.mockReturnValue(true);
    mockedUseAgentBuilderAgentById.mockReturnValue({ agent: undefined, isLoading: false } as never);
    mockedUseUiPrivileges.mockReturnValue({ invokeBoundAgents: false } as never);
    mockedUseAgentId.mockReturnValue('elastic-ai-agent');
    mockedUseConversationReadOnly.mockReturnValue({ isReadOnly: false, isLoading: false });
    mockedUseConversationTitle.mockReturnValue({ title: '', isLoading: false } as never);
    mockedUseHasActiveConversation.mockReturnValue(false);
    mockedUseIsSharedConversation.mockReturnValue(false);
    mockedUseIsThread.mockReturnValue(false);
    mockedUseExperimentalFeatures.mockReturnValue(false);
    mockedUseIsAwaitingPrompt.mockReturnValue(false);
    mockedUseIsSendLockedByRun.mockReturnValue(false);
    mockedUseConversationId.mockReturnValue(undefined);
    mockedUseConversationContext.mockReturnValue({
      attachments: [],
      upsertAttachments: jest.fn(),
      removeAttachment: jest.fn(),
      resetAttachments: jest.fn(),
      isEmbeddedContext: false,
      conversationActions: {} as never,
    });
    mockedUseAgentBuilderServices.mockReturnValue({
      filesClient: {
        create: jest.fn().mockResolvedValue({ file: { id: 'test-file-id' } }),
        upload: jest.fn().mockResolvedValue(undefined),
      },
    } as never);
    mockedUseSubmitMessage.mockReturnValue({
      submitMessage,
      isCreatingConversation: false,
    });
    mockedUseSupportedBinaryTypes.mockReturnValue(['application/pdf']);
    binaryNamesInFlight.clear();
    textFileNamesInFlight.clear();
    mockedUseBinaryUpload.mockReturnValue(binaryUploadState());
    mockedUseTextFileUpload.mockReturnValue(textFileUploadState());
    sendUserMessage.mockResolvedValue({ id: 'conv-1' });
    mockSendSteer.mockResolvedValue(true);
    mockIsUnansweredSteer.mockReturnValue(false);
    mockSteerIfBusy.mockReturnValue(steerIfBusyHandler);
    mockedUseSendUserMessage.mockReturnValue({
      mutateAsync: sendUserMessage,
      isLoading: false,
    } as never);
    mockedUseToasts.mockReturnValue({
      addErrorToast,
      addSuccessToast: jest.fn(),
    } as never);
    mockedUseMessageEditor.mockReturnValue({
      messageEditor: {} as never,
      controller: editorController,
      overLimitCharacterCount: 0,
    } as never);
    mockedUseSlashCommands.mockReturnValue({
      runSlashCommand: jest.fn().mockReturnValue(false),
      isRunningSlashCommand: false,
    });
  });

  it('calls onSubmitOverride with editor content and skips submitMessage when override is provided', () => {
    const onSubmitOverride = jest.fn();

    renderInput(<ConversationInput onSubmitOverride={onSubmitOverride} />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(onSubmitOverride).toHaveBeenCalledTimes(1);
    expect(onSubmitOverride).toHaveBeenCalledWith('hello agent');
    expect(submitMessage).not.toHaveBeenCalled();
    expect(editorController.clear).toHaveBeenCalledTimes(1);
  });

  it('uses "New thread, Message input" as the editor label for an untitled thread', () => {
    mockedUseConversationId.mockReturnValue('thread-1');
    mockedUseIsThread.mockReturnValue(true);
    mockedUseConversationTitle.mockReturnValue({ title: '', isLoading: false });

    renderInput(<ConversationInput />);

    expect(mockMessageEditorProps.ariaLabel).toBe('New thread, Message input');
  });

  it('uses "New conversation, Message input" as the editor label for a saved conversation without a title', () => {
    mockedUseConversationId.mockReturnValue('conv-1');
    mockedUseIsThread.mockReturnValue(false);
    mockedUseConversationTitle.mockReturnValue({ title: '', isLoading: false });

    renderInput(<ConversationInput />);

    expect(mockMessageEditorProps.ariaLabel).toBe('New conversation, Message input');
  });

  it('routes to submitMessage when no override is provided', () => {
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(submitMessage).toHaveBeenCalledTimes(1);
    expect(submitMessage).toHaveBeenCalledWith('hello agent', { onRejected: expect.any(Function) });
    expect(editorController.clear).toHaveBeenCalledTimes(1);
  });

  it('lets a send refused as busy steer the run that took the conversation', () => {
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockSteerIfBusy).toHaveBeenCalledWith('hello agent', {
      onUnsent: expect.any(Function),
      steerable: true,
    });
    const { onUnsent } = mockSteerIfBusy.mock.calls[0][1];
    act(() => onUnsent('hello agent'));
    expect(editorController.setContent).toHaveBeenCalledWith('hello agent');
  });

  it('does not steer a busy run with a send that carries attachments', () => {
    mockedUseConversationContext.mockReturnValue({
      attachments: [{ id: 'a1', type: 'text', data: {} }],
      upsertAttachments: jest.fn(),
      removeAttachment: jest.fn(),
      resetAttachments: jest.fn(),
      isEmbeddedContext: false,
      conversationActions: {} as never,
    } as never);
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockSteerIfBusy).toHaveBeenCalledWith('hello agent', {
      onUnsent: expect.any(Function),
      steerable: false,
    });
  });

  it('does not steer a busy run with a send that carries a pasted image', () => {
    givenChips('image', ['shot.png']);
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockSteerIfBusy).toHaveBeenCalledWith('hello agent', {
      onUnsent: expect.any(Function),
      steerable: false,
    });
  });

  it('does not steer a busy run with a send that carries a pasted PDF, and gives the text back', () => {
    mockedUseConversationContext.mockReturnValue({
      attachments: [{ type: 'binary', origin: 'file-1', description: 'invoice.pdf' }],
      upsertAttachments: jest.fn(),
      removeAttachment: jest.fn(),
      resetAttachments: jest.fn(),
      isEmbeddedContext: false,
      conversationActions: {} as never,
    } as never);
    givenChips('binary', ['invoice.pdf']);
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockSteerIfBusy).toHaveBeenCalledWith('hello agent', {
      onUnsent: expect.any(Function),
      steerable: false,
    });
    const { onUnsent } = mockSteerIfBusy.mock.calls[0][1];
    act(() => onUnsent('hello agent'));
    expect(editorController.setContent).toHaveBeenCalledWith('hello agent');
  });

  describe('a send the server refused', () => {
    const pdf = { type: 'binary', origin: 'file-1', description: 'invoice.pdf' };
    const content = 'check [invoice.pdf](binary://invoice.pdf)';
    const refusal = new Error('Attachment validation failed');
    const removeAttachments = jest.fn();
    const upsertAttachments = jest.fn();
    const setUnsentInput = jest.fn();
    const clearUnsentInput = jest.fn();

    const givenUnsentInput = (unsentInput?: { message: string; attachments: unknown[] }) =>
      mockedUseConversationStream.mockReturnValue({
        pendingMessage: undefined,
        isResuming: false,
        isResponseLoading: false,
        inFlightAttachments: [],
        unsentInput,
        setUnsentInput,
        clearUnsentInput,
      } as never);

    const givenPending = (attachments: unknown[]) =>
      mockedUseConversationContext.mockReturnValue({
        attachments,
        upsertAttachments,
        removeAttachments,
        removeAttachment: jest.fn(),
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);

    const sendAndGetRejectionHandler = () => {
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      const { onRejected } = submitMessage.mock.calls[0][1] as {
        onRejected: (error: Error, sentTo: { conversationId: string }) => boolean;
      };
      return (error: Error, sentTo: { conversationId: string }): boolean => {
        let handled = false;
        act(() => {
          handled = onRejected(error, sentTo);
        });
        return handled;
      };
    };

    const typeMeanwhile = (typed: string) => {
      editorController.getContent.mockReturnValue(typed);
      const lastOptions =
        mockedUseMessageEditor.mock.calls[mockedUseMessageEditor.mock.calls.length - 1][0];
      act(() => lastOptions?.onContentChange?.());
    };

    beforeEach(() => {
      steerIfBusyHandler.mockReset();
      editorController.getContent.mockReturnValue(content);
      givenChips('binary', ['invoice.pdf']);
      givenPending([pdf]);
      givenUnsentInput(undefined);
    });

    afterEach(() => steerIfBusyHandler.mockReset());

    describe('in an existing conversation', () => {
      beforeEach(() => mockedUseConversationId.mockReturnValue('conv-1'));

      it('puts the text with its chips back and keeps the attachments', () => {
        renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();

        expect(onRejected(refusal, { conversationId: 'conv-1' })).toBe(false);

        expect(editorController.setContent).toHaveBeenCalledWith(content);
        expect(removeAttachments).not.toHaveBeenCalled();
        expect(upsertAttachments).not.toHaveBeenCalled();
        expect(setUnsentInput).not.toHaveBeenCalled();
      });

      it('does not overwrite what the user typed meanwhile, and drops the attachments as before', () => {
        renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();
        typeMeanwhile('a second thought');

        onRejected(refusal, { conversationId: 'conv-1' });

        expect(editorController.setContent).not.toHaveBeenCalled();
        expect(removeAttachments).toHaveBeenCalledWith([pdf]);
      });

      it('keeps the text for the conversation it was sent to when the user has moved on, and drops the attachments', () => {
        mockedUseInputDraft.mockReturnValue({
          draft: null,
          saveDraft: jest.fn(),
          clearDraft: jest.fn(),
          keepUnsentFor: mockKeepUnsentFor,
        });
        const { rerender } = renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();
        mockedUseConversationId.mockReturnValue('conv-2');
        rerenderInput(rerender);

        onRejected(refusal, { conversationId: 'conv-1' });

        expect(mockKeepUnsentFor).toHaveBeenCalledWith(
          { agentId: 'elastic-ai-agent', conversationId: 'conv-1' },
          content
        );
        expect(removeAttachments).toHaveBeenCalledWith([pdf]);
      });

      it('leaves a send that is steered alone', () => {
        steerIfBusyHandler.mockReturnValue(true);
        renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();

        expect(onRejected(refusal, { conversationId: 'conv-1' })).toBe(true);

        expect(editorController.setContent).not.toHaveBeenCalled();
        expect(removeAttachments).not.toHaveBeenCalled();
      });

      it('restores a busy send that cannot be steered once, with its attachments', () => {
        steerIfBusyHandler.mockImplementation(() => {
          mockSteerIfBusy.mock.calls[0][1].onUnsent(content);
          return false;
        });
        renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();

        expect(onRejected(refusal, { conversationId: 'conv-1' })).toBe(false);

        expect(editorController.setContent).toHaveBeenCalledTimes(1);
        expect(editorController.setContent).toHaveBeenCalledWith(content);
        expect(removeAttachments).not.toHaveBeenCalled();
      });
    });

    describe('in a new chat', () => {
      beforeEach(() => mockedUseConversationId.mockReturnValue(undefined));

      it('hands the text and the attachments to the input of the conversation the send created', () => {
        renderInput(<ConversationInput />);
        const onRejected = sendAndGetRejectionHandler();

        expect(onRejected(refusal, { conversationId: 'conv-new' })).toBe(false);

        expect(setUnsentInput).toHaveBeenCalledWith('conv-new', {
          message: content,
          attachments: [pdf],
        });
        expect(editorController.setContent).not.toHaveBeenCalled();
        expect(mockKeepUnsentFor).not.toHaveBeenCalled();
      });

      describe('the input of the new conversation', () => {
        beforeEach(() => {
          mockedUseConversationId.mockReturnValue('conv-new');
          givenPending([]);
        });

        it('shows the text with its chips, brings the attachments back and takes the unsent input', () => {
          givenUnsentInput({ message: content, attachments: [pdf] });

          renderInput(<ConversationInput />);

          expect(editorController.setContent).toHaveBeenCalledWith(content);
          expect(upsertAttachments).toHaveBeenCalledWith([pdf]);
          expect(adoptBinary).toHaveBeenCalledWith([pdf]);
          expect(adoptTextFile).toHaveBeenCalledWith([pdf]);
          // The hooks adopt only files with a chip, so the chips must be in the editor first.
          expect(editorController.setContent.mock.invocationCallOrder[0]).toBeLessThan(
            adoptBinary.mock.invocationCallOrder[0]
          );
          expect(clearUnsentInput).toHaveBeenCalledTimes(1);
          expect(removeAttachments).not.toHaveBeenCalled();
        });

        it('shows it when the refusal arrives after the input is on screen', () => {
          const { rerender } = renderInput(<ConversationInput />);
          expect(editorController.setContent).not.toHaveBeenCalled();

          givenUnsentInput({ message: content, attachments: [pdf] });
          rerenderInput(rerender);

          expect(editorController.setContent).toHaveBeenCalledWith(content);
          expect(upsertAttachments).toHaveBeenCalledWith([pdf]);
        });

        it('does not add an attachment twice when it is still pending', () => {
          givenPending([pdf]);
          givenUnsentInput({ message: content, attachments: [pdf] });

          renderInput(<ConversationInput />);

          expect(editorController.setContent).toHaveBeenCalledWith(content);
          expect(upsertAttachments).toHaveBeenCalledWith([]);
          expect(adoptBinary).toHaveBeenCalledWith([pdf]);
          expect(adoptTextFile).toHaveBeenCalledWith([pdf]);
        });

        it('does not overwrite what the user typed meanwhile, and drops the attachments', () => {
          const { rerender } = renderInput(<ConversationInput />);
          typeMeanwhile('a second thought');

          givenUnsentInput({ message: content, attachments: [pdf] });
          rerenderInput(rerender);

          expect(editorController.setContent).not.toHaveBeenCalled();
          expect(upsertAttachments).not.toHaveBeenCalled();
          expect(adoptBinary).not.toHaveBeenCalled();
          expect(adoptTextFile).not.toHaveBeenCalled();
          expect(removeAttachments).toHaveBeenCalledWith([pdf]);
          expect(clearUnsentInput).toHaveBeenCalledTimes(1);
        });

        it('waits while the conversation is loading', () => {
          mockedUseConversationReadOnly.mockReturnValue({ isReadOnly: false, isLoading: true });
          givenUnsentInput({ message: content, attachments: [pdf] });

          renderInput(<ConversationInput />);

          expect(editorController.setContent).not.toHaveBeenCalled();
          expect(clearUnsentInput).not.toHaveBeenCalled();
        });
      });
    });
  });

  it('retries an unanswered steer through the steer path once the run has ended', async () => {
    mockedUseConversationId.mockReturnValue('conv-1');
    mockIsUnansweredSteer.mockImplementation((message: string) => message === 'hello agent');
    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockIsUnansweredSteer).toHaveBeenCalledWith('hello agent');
    expect(mockSendSteer).toHaveBeenCalledWith('hello agent', { onUnsent: expect.any(Function) });
    expect(submitMessage).not.toHaveBeenCalled();
    await waitFor(() => expect(editorController.clear).toHaveBeenCalledTimes(1));
  });

  it('holds the submit until it knows whether the agent picks its own model', () => {
    mockedUseAgentModel.mockReturnValue({ isLoading: true, isLocked: false });

    renderInput(<ConversationInput />);

    fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

    expect(mockedUseAgentModel).toHaveBeenCalledWith('elastic-ai-agent');
    expect(submitMessage).not.toHaveBeenCalled();
  });

  describe('agents bound to a service account', () => {
    const boundAgent = { id: 'elastic-ai-agent', service_account_id: 'kibana/sa-1' };

    it('blocks sending and explains why when the caller lacks the invoke privilege', () => {
      mockedUseAgentBuilderAgentById.mockReturnValue({
        agent: boundAgent,
        isLoading: false,
      } as never);

      renderInput(<ConversationInput />);

      expect(screen.getByTestId('agentBoundForbiddenCallout')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(submitMessage).not.toHaveBeenCalled();
    });

    it('lets a caller with the invoke privilege send', () => {
      mockedUseAgentBuilderAgentById.mockReturnValue({
        agent: boundAgent,
        isLoading: false,
      } as never);
      mockedUseUiPrivileges.mockReturnValue({ invokeBoundAgents: true } as never);

      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('agentBoundForbiddenCallout')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });

    it('does not gate an unbound agent', () => {
      mockedUseAgentBuilderAgentById.mockReturnValue({
        agent: { id: 'elastic-ai-agent' },
        isLoading: false,
      } as never);

      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('agentBoundForbiddenCallout')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('a model that cannot read images', () => {
    const removeAttachments = jest.fn();
    const givenAttachments = (attachments: unknown[]) =>
      mockedUseConversationContext.mockReturnValue({
        attachments,
        upsertAttachments: jest.fn(),
        removeAttachment: jest.fn(),
        removeAttachments,
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);
    const image = { type: 'image', data: { file_id: 'file-1', name: 'shot.png' } };
    const textAttachment = { id: 'a1', type: 'text', data: {} };

    beforeEach(() => {
      removeAttachments.mockClear();
    });

    it('removes the attached images and their chips, and explains why in a toast', () => {
      mockedUseModelSupportsImages.mockReturnValue(false);
      givenAttachments([image, textAttachment]);

      renderInput(<ConversationInput />);

      expect(removeAttachments).toHaveBeenCalledWith([image]);
      expect(editorController.removePlaceholderByName).toHaveBeenCalledWith('shot.png', 'image');
      expect(addErrorToast).toHaveBeenCalledWith({
        title: "The selected model doesn't support images",
        text: 'The attached images were removed.',
      });
    });

    it('keeps an image inside an attachment group', () => {
      mockedUseModelSupportsImages.mockReturnValue(false);
      givenAttachments([{ type: 'group', id: 'g1', label: '2 items', items: [image] }]);

      renderInput(<ConversationInput />);

      expect(removeAttachments).not.toHaveBeenCalled();
      expect(addErrorToast).not.toHaveBeenCalled();
    });

    it('sends a message without images and shows no toast', () => {
      mockedUseModelSupportsImages.mockReturnValue(false);
      givenAttachments([textAttachment]);

      renderInput(<ConversationInput />);

      expect(removeAttachments).not.toHaveBeenCalled();
      expect(addErrorToast).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });

    it('keeps images posted to the team when skipping the agent', () => {
      mockedUseModelSupportsImages.mockReturnValue(false);
      mockedUseConversationId.mockReturnValue('conv-1');
      mockedUseIsSharedConversation.mockReturnValue(true);
      givenAttachments([]);

      const { rerender } = renderInput(<ConversationInput />);
      fireEvent.change(screen.getByTestId('mock-trigger-mode-selector'), {
        target: { value: 'never' },
      });
      givenAttachments([image]);
      rerender(<ConversationInput />);

      expect(removeAttachments).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(sendUserMessage).toHaveBeenCalledWith('hello agent');
    });

    it('keeps the sent images while the agent runs', () => {
      mockedUseModelSupportsImages.mockReturnValue(false);
      mockedUseConversationId.mockReturnValue('conv-1');
      mockedUseConversationStream.mockReturnValue({
        pendingMessage: undefined,
        isResuming: false,
        isResponseLoading: true,
        inFlightAttachments: [],
        canCancel: true,
      } as never);
      givenAttachments([image]);

      renderInput(<ConversationInput />);

      expect(removeAttachments).not.toHaveBeenCalled();
      expect(addErrorToast).not.toHaveBeenCalled();
    });

    it('keeps images for a model that reads them', () => {
      givenAttachments([image]);

      renderInput(<ConversationInput />);

      expect(removeAttachments).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('rendering cost', () => {
    it('does not render again when its parent renders with the same props', () => {
      const onEditorFocus = jest.fn();
      const { rerender } = renderInput(<ConversationInput onEditorFocus={onEditorFocus} />);
      expect(mockOnEditorRender).toHaveBeenCalledTimes(1);

      rerender(<ConversationInput onEditorFocus={onEditorFocus} />);

      expect(mockOnEditorRender).toHaveBeenCalledTimes(1);
    });

    it('renders again when a prop changes', () => {
      const { rerender } = renderInput(<ConversationInput onEditorFocus={jest.fn()} />);

      rerender(<ConversationInput onEditorFocus={jest.fn()} />);

      expect(mockOnEditorRender).toHaveBeenCalledTimes(2);
    });
  });

  describe('message length limit', () => {
    it('does not show a warning for a message within the limit', () => {
      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('agentBuilderConversationInputTooLong')).not.toBeInTheDocument();
    });

    it('shows a warning and blocks submit when the message exceeds the limit', () => {
      mockedUseMessageEditor.mockReturnValue({
        messageEditor: {} as never,
        controller: editorController,
        overLimitCharacterCount: CHAT_MESSAGE_MAX_LENGTH + 1,
      } as never);

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(screen.getByTestId('agentBuilderConversationInputTooLong')).toHaveTextContent(
        'Message is too long'
      );
      expect(submitMessage).not.toHaveBeenCalled();
      expect(editorController.clear).not.toHaveBeenCalled();
    });
  });

  describe('trigger mode selector', () => {
    const selectTalkToUsers = () =>
      fireEvent.change(screen.getByTestId('mock-trigger-mode-selector'), {
        target: { value: 'never' },
      });

    beforeEach(() => {
      mockedUseConversationId.mockReturnValue('conv-1');
      mockedUseIsSharedConversation.mockReturnValue(true);
    });

    it('is not offered for a conversation that is not shared', () => {
      mockedUseIsSharedConversation.mockReturnValue(false);

      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('mock-trigger-mode-selector')).not.toBeInTheDocument();
    });

    it('is offered for a shared conversation', () => {
      renderInput(<ConversationInput />);

      expect(screen.getByTestId('mock-trigger-mode-selector')).toBeInTheDocument();
    });

    it('shows the post to team header only when talking to users', () => {
      renderInput(<ConversationInput />);

      const header = screen.getByTestId('agentBuilderConversationInputPostToTeamHeader');
      expect(header).toHaveAttribute('aria-hidden', 'true');

      selectTalkToUsers();

      expect(header).toHaveAttribute('aria-hidden', 'false');
      expect(header).toHaveTextContent("Agent won't respond to this message.");
    });

    it('falls back to running the agent once the conversation is no longer shared', () => {
      const { rerender } = renderInput(<ConversationInput />);

      selectTalkToUsers();
      mockedUseIsSharedConversation.mockReturnValue(false);
      rerenderInput(rerender);

      expect(screen.getByTestId('agentBuilderConversationInputPostToTeamHeader')).toHaveAttribute(
        'aria-hidden',
        'true'
      );

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(submitMessage).toHaveBeenCalledWith('hello agent', {
        onRejected: expect.any(Function),
      });
      expect(sendUserMessage).not.toHaveBeenCalled();
    });

    it('does not carry the choice over to another shared conversation', () => {
      const { rerender } = renderInput(<ConversationInput />);

      selectTalkToUsers();
      mockedUseConversationId.mockReturnValue('conv-2');
      rerenderInput(rerender);

      expect(screen.getByTestId('mock-trigger-mode-selector')).toHaveValue('always');
    });

    it('does not restore the choice once the conversation is shared again', () => {
      const { rerender } = renderInput(<ConversationInput />);

      selectTalkToUsers();
      mockedUseIsSharedConversation.mockReturnValue(false);
      rerenderInput(rerender);
      mockedUseIsSharedConversation.mockReturnValue(true);
      rerenderInput(rerender);

      expect(screen.getByTestId('mock-trigger-mode-selector')).toHaveValue('always');
    });

    it('sends without running the agent when talking to users and clears the editor on success', async () => {
      const onSubmit = jest.fn();

      renderInput(<ConversationInput onSubmit={onSubmit} />);

      selectTalkToUsers();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(sendUserMessage).toHaveBeenCalledWith('hello agent');
      expect(submitMessage).not.toHaveBeenCalled();
      await waitFor(() => expect(editorController.clear).toHaveBeenCalledTimes(1));
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('keeps the editor content and shows a toast when the send fails', async () => {
      sendUserMessage.mockRejectedValue(new Error('boom'));

      renderInput(<ConversationInput />);

      selectTalkToUsers();
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      await waitFor(() => expect(addErrorToast).toHaveBeenCalledWith({ title: 'boom' }));
      expect(editorController.clear).not.toHaveBeenCalled();
    });

    it('runs the agent when talking to agent and users', () => {
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(submitMessage).toHaveBeenCalledWith('hello agent', {
        onRejected: expect.any(Function),
      });
      expect(sendUserMessage).not.toHaveBeenCalled();
    });

    describe('while the agent runs', () => {
      beforeEach(() => {
        mockedUseConversationStream.mockReturnValue({
          pendingMessage: undefined,
          isResuming: false,
          isResponseLoading: true,
          inFlightAttachments: [],
          canCancel: true,
        } as never);
      });

      it('posts to the team instead of steering the running agent when skipping the agent', async () => {
        renderInput(<ConversationInput />);

        selectTalkToUsers();
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(sendUserMessage).toHaveBeenCalledWith('hello agent');
        expect(mockSendSteer).not.toHaveBeenCalled();
        expect(submitMessage).not.toHaveBeenCalled();
        await waitFor(() => expect(editorController.clear).toHaveBeenCalledTimes(1));
      });

      it('does not send while the agent runs for someone else', () => {
        mockedUseIsSendLockedByRun.mockReturnValue(true);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).not.toHaveBeenCalled();
        expect(sendUserMessage).not.toHaveBeenCalled();
        expect(submitMessage).not.toHaveBeenCalled();
      });

      it('still posts to the team when skipping the agent while the agent runs for someone else', () => {
        mockedUseIsSendLockedByRun.mockReturnValue(true);
        renderInput(<ConversationInput />);

        selectTalkToUsers();
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(sendUserMessage).toHaveBeenCalledWith('hello agent');
        expect(mockSendSteer).not.toHaveBeenCalled();
      });

      it('steers the running agent when asking the agent', async () => {
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).toHaveBeenCalledWith('hello agent', {
          onUnsent: expect.any(Function),
        });
        expect(sendUserMessage).not.toHaveBeenCalled();
        expect(submitMessage).not.toHaveBeenCalled();
        await waitFor(() => expect(editorController.clear).toHaveBeenCalledTimes(1));
      });

      it('steers while the attachments of the active turn are still staged in the composer', async () => {
        mockedUseConversationContext.mockReturnValue({
          attachments: [{ id: 'a1', type: 'text', data: {} }],
          upsertAttachments: jest.fn(),
          removeAttachment: jest.fn(),
          resetAttachments: jest.fn(),
          isEmbeddedContext: false,
          conversationActions: {} as never,
        } as never);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).toHaveBeenCalledWith('hello agent', {
          onUnsent: expect.any(Function),
        });
        expect(addErrorToast).not.toHaveBeenCalled();
        await waitFor(() => expect(editorController.clear).toHaveBeenCalledTimes(1));
      });

      it('refuses an image paste instead of uploading it', () => {
        renderInput(<ConversationInput />);

        const pasted = mockMessageEditorProps.onPasteFile?.(
          new File([''], 'shot.png', { type: 'image/png' })
        );

        expect(pasted).toBeUndefined();
        expect(addErrorToast).toHaveBeenCalledTimes(1);
        expect(mockHandlePasteImage).not.toHaveBeenCalled();
      });

      it('reports a refused paste with the file type the browser does not know', () => {
        renderInput(<ConversationInput />);

        mockMessageEditorProps.onPasteFile?.(new File(['# hi'], 'notes.md', { type: '' }));

        expect(mockReportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
          reason: 'agent_running',
          mime_type: 'text/markdown',
          file_size: 4,
        });
      });

      it('refuses an image paste before the run can be steered', () => {
        mockedUseConversationStream.mockReturnValue({
          pendingMessage: undefined,
          isResuming: false,
          isResponseLoading: true,
          inFlightAttachments: [],
          canCancel: false,
        } as never);
        renderInput(<ConversationInput />);

        const pasted = mockMessageEditorProps.onPasteFile?.(
          new File([''], 'shot.png', { type: 'image/png' })
        );

        expect(pasted).toBeUndefined();
        expect(addErrorToast).toHaveBeenCalledTimes(1);
        expect(mockHandlePasteImage).not.toHaveBeenCalled();
      });

      it('keeps the draft and refuses the steer when it holds a pasted image', () => {
        givenChips('image', ['shot.png']);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).not.toHaveBeenCalled();
        expect(editorController.clear).not.toHaveBeenCalled();
        expect(addErrorToast).toHaveBeenCalledTimes(1);
      });

      it('refuses a PDF paste and says files cannot be sent to a running agent', () => {
        renderInput(<ConversationInput />);

        const pasted = mockMessageEditorProps.onPasteFile?.(
          new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' })
        );

        expect(pasted).toBeUndefined();
        expect(handlePasteBinary).not.toHaveBeenCalled();
        expect(addErrorToast).toHaveBeenCalledWith(
          "Files can't be sent to a running agent. Wait for it to finish, then attach the file again."
        );
      });

      it('keeps the draft and refuses the steer when it holds a text file', () => {
        givenChips('text', ['notes.md']);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).not.toHaveBeenCalled();
        expect(editorController.clear).not.toHaveBeenCalled();
        expect(addErrorToast).toHaveBeenCalledWith(
          "Files can't be sent to a running agent. Remove the file, or wait for the agent to finish."
        );
      });

      it('keeps the draft and refuses the steer when it holds a pasted PDF', () => {
        givenChips('binary', ['invoice.pdf']);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(mockSendSteer).not.toHaveBeenCalled();
        expect(editorController.clear).not.toHaveBeenCalled();
        expect(addErrorToast).toHaveBeenCalledWith(
          "Files can't be sent to a running agent. Remove the file, or wait for the agent to finish."
        );
      });

      it('still uploads a pasted image when skipping the agent', () => {
        mockHandlePasteImage.mockReturnValue('shot.png');
        renderInput(<ConversationInput />);
        selectTalkToUsers();

        const file = new File([''], 'shot.png', { type: 'image/png' });
        const pasted = mockMessageEditorProps.onPasteFile?.(file);

        expect(pasted).toBe('shot.png');
        expect(mockHandlePasteImage).toHaveBeenCalledWith(file);
        expect(addErrorToast).not.toHaveBeenCalled();
      });

      it('puts the text back when the steer fails after the submit', () => {
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        const { onUnsent } = mockSendSteer.mock.calls[0][1];
        onUnsent('hello agent');

        expect(editorController.setContent).toHaveBeenCalledWith('hello agent');
      });

      it('keeps the text for the conversation it was sent to when the composer has moved on', () => {
        mockedUseConversationId.mockReturnValue('conv-1');
        mockedUseInputDraft.mockReturnValue({
          draft: null,
          saveDraft: jest.fn(),
          clearDraft: jest.fn(),
          keepUnsentFor: mockKeepUnsentFor,
        });
        const { rerender } = renderInput(<ConversationInput />);
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        const { onUnsent } = mockSendSteer.mock.calls[0][1];

        mockedUseConversationId.mockReturnValue('conv-2');
        rerenderInput(rerender);
        onUnsent('hello agent');

        expect(mockKeepUnsentFor).toHaveBeenCalledWith(
          { agentId: 'elastic-ai-agent', conversationId: 'conv-1' },
          'hello agent'
        );
        expect(editorController.setContent).not.toHaveBeenCalled();
      });

      it('keeps the text for its conversation when the composer is gone', () => {
        mockedUseConversationId.mockReturnValue('conv-1');
        mockedUseInputDraft.mockReturnValue({
          draft: null,
          saveDraft: jest.fn(),
          clearDraft: jest.fn(),
          keepUnsentFor: mockKeepUnsentFor,
        });
        const { unmount } = renderInput(<ConversationInput />);
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        const { onUnsent } = mockSendSteer.mock.calls[0][1];

        unmount();
        onUnsent('hello agent');

        expect(mockKeepUnsentFor).toHaveBeenCalledWith(
          { agentId: 'elastic-ai-agent', conversationId: 'conv-1' },
          'hello agent'
        );
      });

      it('puts the text back into an empty composer when the steer is refused', async () => {
        mockSendSteer.mockResolvedValue(false);
        renderInput(<ConversationInput />);

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        await waitFor(() =>
          expect(editorController.setContent).toHaveBeenCalledWith('hello agent')
        );
      });

      describe('with text typed while the steer is pending', () => {
        const typeMeanwhile = (content: string) => {
          editorController.getContent.mockReturnValue(content);
          const lastOptions =
            mockedUseMessageEditor.mock.calls[mockedUseMessageEditor.mock.calls.length - 1][0];
          act(() => lastOptions?.onContentChange?.());
        };

        it('clears the composer at the submit and keeps the newer text on success', async () => {
          let settle: (sent: boolean) => void = () => {};
          mockSendSteer.mockReturnValue(new Promise<boolean>((resolve) => (settle = resolve)));
          renderInput(<ConversationInput />);

          fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
          expect(editorController.clear).toHaveBeenCalledTimes(1);
          typeMeanwhile('a second thought');

          await act(async () => settle(true));

          expect(editorController.clear).toHaveBeenCalledTimes(1);
          expect(editorController.setContent).not.toHaveBeenCalled();
        });

        it('keeps the newer text when the steer fails', async () => {
          let settle: (sent: boolean) => void = () => {};
          mockSendSteer.mockReturnValue(new Promise<boolean>((resolve) => (settle = resolve)));
          renderInput(<ConversationInput />);

          fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
          typeMeanwhile('a second thought');

          await act(async () => settle(false));

          expect(editorController.setContent).not.toHaveBeenCalled();
          expect(editorController.clear).toHaveBeenCalledTimes(1);
        });
      });
    });
  });

  describe('mentions', () => {
    it('shows the mention button only in a shared chat with the experimental flag on', () => {
      const { rerender } = renderInput(<ConversationInput />);
      expect(screen.queryByTestId('mock-mention-button')).not.toBeInTheDocument();

      mockedUseIsSharedConversation.mockReturnValue(true);
      rerenderInput(rerender);
      expect(screen.queryByTestId('mock-mention-button')).not.toBeInTheDocument();

      mockedUseExperimentalFeatures.mockReturnValue(true);
      rerenderInput(rerender);
      expect(screen.getByTestId('mock-mention-button')).toBeInTheDocument();

      mockedUseIsSharedConversation.mockReturnValue(false);
      rerenderInput(rerender);
      expect(screen.queryByTestId('mock-mention-button')).not.toBeInTheDocument();
    });

    it('types an @ in the editor when the mention button is clicked', () => {
      mockedUseExperimentalFeatures.mockReturnValue(true);
      mockedUseIsSharedConversation.mockReturnValue(true);
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-mention-button'));

      expect(editorController.insertText).toHaveBeenCalledWith('@');
    });

    describe('switching the trigger mode with a mention at the start', () => {
      const julian = '[@Julian Rosado](mention://u_julian_0?kind=user)';
      const agent = '[@Elastic AI Agent](mention://elastic-ai-agent?kind=agent)';

      const modeValue = () => screen.getByTestId('mock-trigger-mode-selector');
      const type = (content: string) => {
        editorController.getContent.mockReturnValue(content);
        const lastOptions =
          mockedUseMessageEditor.mock.calls[mockedUseMessageEditor.mock.calls.length - 1][0];
        act(() => lastOptions?.onContentChange?.());
      };

      beforeEach(() => {
        mockedUseInputDraft.mockReturnValue({
          draft: null,
          saveDraft: jest.fn(),
          clearDraft: jest.fn(),
          keepUnsentFor: mockKeepUnsentFor,
        });
        mockedUseConversationId.mockReturnValue('conv-1');
        mockedUseExperimentalFeatures.mockReturnValue(true);
        mockedUseIsSharedConversation.mockReturnValue(true);
      });

      it('posts to the team when the message starts with a user', () => {
        renderInput(<ConversationInput />);

        type(`${julian} look`);

        expect(modeValue()).toHaveValue('never');
        expect(screen.getByTestId('agentBuilderConversationInputPostToTeamHeader')).toHaveAttribute(
          'aria-hidden',
          'false'
        );
      });

      it('lets a mention switch the mode again after a steered send', async () => {
        mockedUseConversationStream.mockReturnValue({
          pendingMessage: undefined,
          isResuming: false,
          isResponseLoading: true,
          inFlightAttachments: [],
          canCancel: true,
        } as never);
        renderInput(<ConversationInput />);
        fireEvent.change(modeValue(), { target: { value: 'always' } });
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        expect(mockSendSteer).toHaveBeenCalledTimes(1);

        type(`${julian} look`);

        expect(modeValue()).toHaveValue('never');
      });

      it('asks the agent when the message starts with the agent, also after skipping the agent', async () => {
        renderInput(<ConversationInput />);
        fireEvent.change(modeValue(), { target: { value: 'never' } });
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        await waitFor(() => expect(editorController.clear).toHaveBeenCalled());
        expect(modeValue()).toHaveValue('never');

        type(`${agent} summarize`);

        expect(modeValue()).toHaveValue('always');
      });

      it('ignores spaces and new lines before the mention', () => {
        renderInput(<ConversationInput />);

        type(`  \n${julian} look`);

        expect(modeValue()).toHaveValue('never');
      });

      it.each([
        ['text before it', `hey ${julian} look`],
        ['an image before it', `[photo.png](image://photo.png) ${julian}`],
        ['typed @name text', '@julian look'],
      ])('does not switch with %s', (_name, content) => {
        renderInput(<ConversationInput />);

        type(content);

        expect(modeValue()).toHaveValue('always');
      });

      it('goes back to the earlier mode once the message stops starting with a mention', () => {
        renderInput(<ConversationInput />);

        type(`${julian}, talk to ${agent} please`);
        expect(modeValue()).toHaveValue('never');

        type(`, talk to ${agent} please`);
        expect(modeValue()).toHaveValue('always');
      });

      it('stops switching once the user flips the toggle by hand, until the message is sent', async () => {
        renderInput(<ConversationInput />);

        fireEvent.change(modeValue(), { target: { value: 'always' } });
        type(`${julian} look`);
        expect(modeValue()).toHaveValue('always');

        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
        type(`${julian} look again`);
        expect(modeValue()).toHaveValue('never');
      });

      it('locks the toggle when it is flipped in an empty input', () => {
        renderInput(<ConversationInput />);

        fireEvent.change(modeValue(), { target: { value: 'never' } });
        type(`${agent} summarize`);

        expect(modeValue()).toHaveValue('never');
      });

      it('keeps the mode after the message is sent', async () => {
        renderInput(<ConversationInput />);

        type(`${julian} look`);
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        expect(sendUserMessage).toHaveBeenCalledWith(`${julian} look`);
        await waitFor(() => expect(editorController.clear).toHaveBeenCalled());
        expect(modeValue()).toHaveValue('never');
      });

      it('keeps the mention switch when the send fails', async () => {
        sendUserMessage.mockRejectedValue(new Error('boom'));
        renderInput(<ConversationInput />);

        type(`${julian} look`);
        fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

        await waitFor(() => expect(addErrorToast).toHaveBeenCalled());
        expect(modeValue()).toHaveValue('never');
      });

      it('checks a restored draft once, after it loads', () => {
        mockedUseInputDraft.mockReturnValue({
          draft: `${julian} look`,
          saveDraft: jest.fn(),
          clearDraft: jest.fn(),
          keepUnsentFor: mockKeepUnsentFor,
        });

        renderInput(<ConversationInput />);

        expect(editorController.setContent).toHaveBeenCalledWith(`${julian} look`);
        expect(modeValue()).toHaveValue('never');
      });

      it('does not carry the switch over to another conversation', () => {
        const { rerender } = renderInput(<ConversationInput />);
        type(`${julian} look`);

        mockedUseConversationId.mockReturnValue('conv-2');
        rerenderInput(rerender);

        expect(modeValue()).toHaveValue('always');
      });

      it('does not switch with the experimental flag off', () => {
        mockedUseExperimentalFeatures.mockReturnValue(false);
        renderInput(<ConversationInput />);

        type(`${julian} look`);

        expect(modeValue()).toHaveValue('always');
      });

      it('still lets the user flip the toggle by hand with the experimental flag off', () => {
        mockedUseExperimentalFeatures.mockReturnValue(false);
        renderInput(<ConversationInput />);

        fireEvent.change(modeValue(), { target: { value: 'never' } });

        expect(modeValue()).toHaveValue('never');
      });
    });
  });

  it('hides the message input for read-only conversations', () => {
    mockedUseConversationReadOnly.mockReturnValue({ isReadOnly: true, isLoading: false });

    renderInput(<ConversationInput />);

    expect(screen.queryByTestId('mock-message-editor-submit')).not.toBeInTheDocument();
  });

  it('hides the message input while the conversation is loading', () => {
    mockedUseConversationReadOnly.mockReturnValue({ isReadOnly: false, isLoading: true });

    renderInput(<ConversationInput />);

    expect(screen.queryByTestId('mock-message-editor-submit')).not.toBeInTheDocument();
  });

  describe('auto-focus', () => {
    it('focuses the editor shortly after mount', () => {
      jest.useFakeTimers();
      renderInput(<ConversationInput />);

      jest.advanceTimersByTime(200);
      expect(editorController.focus).toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('does not steal focus from an open HITL prompt', () => {
      jest.useFakeTimers();
      mockedUseIsAwaitingPrompt.mockReturnValue(true);
      renderInput(<ConversationInput />);

      jest.advanceTimersByTime(200);
      expect(editorController.focus).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('does not steal focus from an editable control the user is already in', () => {
      jest.useFakeTimers();
      const titleInput = document.createElement('input');
      document.body.appendChild(titleInput);
      titleInput.focus();
      renderInput(<ConversationInput />);

      jest.advanceTimersByTime(200);
      expect(editorController.focus).not.toHaveBeenCalled();

      titleInput.remove();
      jest.useRealTimers();
    });
  });

  describe('sending a message without the agent', () => {
    it('greys out and disables the input while the post is in flight', () => {
      mockedUseSendUserMessage.mockReturnValue({
        mutateAsync: sendUserMessage,
        isLoading: true,
      } as never);

      renderInput(<ConversationInput />);

      // The shell paints the disabled background off this attribute; the editor is mocked here.
      expect(screen.getByTestId('agentBuilderConversationInputForm')).toHaveAttribute(
        'aria-disabled',
        'true'
      );
    });
  });

  describe('file upload', () => {
    const pdfFile = new File([new Uint8Array(4)], 'invoice.pdf', { type: 'application/pdf' });
    const pngFile = new File([new Uint8Array(4)], 'photo.png', { type: 'image/png' });
    const markdownFile = new File(['# Notes'], 'notes.md', { type: '' });
    const binaryAttachment = {
      id: 'pdf-1',
      type: 'binary',
      origin: 'file-1',
      description: 'invoice.pdf',
    };
    const textFileAttachment = {
      id: 'txt-1',
      type: 'text',
      data: { content: '# Notes', name: 'notes.md' },
    };
    const setAttachments = (
      attachments: unknown[],
      removeAttachment = jest.fn(),
      removeAttachments = jest.fn()
    ) =>
      mockedUseConversationContext.mockReturnValue({
        attachments,
        upsertAttachments: jest.fn(),
        removeAttachment,
        removeAttachments,
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);

    it('gives a pasted PDF to the binary upload and a pasted image to the image upload', () => {
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(pdfFile)).toBe('invoice.pdf');
      expect(handlePasteBinary).toHaveBeenCalledWith(pdfFile, 'invoice.pdf', 'application/pdf');
      expect(handlePasteTextFile).not.toHaveBeenCalled();
      expect(mockHandlePasteImage).not.toHaveBeenCalled();

      mockMessageEditorProps.onPasteFile?.(pngFile);
      expect(mockHandlePasteImage).toHaveBeenCalledWith(pngFile);
      expect(handlePasteBinary).toHaveBeenCalledTimes(1);
    });

    it('gives a pasted Markdown file with an empty type to the text file upload', () => {
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(markdownFile)).toBe('notes.md');

      expect(handlePasteTextFile).toHaveBeenCalledWith(markdownFile, 'notes.md', 'text/markdown');
      expect(handlePasteBinary).not.toHaveBeenCalled();
      expect(mockHandlePasteImage).not.toHaveBeenCalled();
    });

    it('lets the editor accept the text types and the binary types the server supports', () => {
      renderInput(<ConversationInput />);
      expect(mockMessageEditorProps.acceptedFileMimeTypes).toEqual([
        'text/markdown',
        'text/plain',
        'text/csv',
        'application/pdf',
      ]);

      mockedUseSupportedBinaryTypes.mockReturnValue([]);
      renderInput(<ConversationInput />);
      expect(mockMessageEditorProps.acceptedFileMimeTypes).toEqual([
        'text/markdown',
        'text/plain',
        'text/csv',
      ]);
    });

    it('still reads a text file when the PDF type is not supported', () => {
      mockedUseSupportedBinaryTypes.mockReturnValue([]);
      renderInput(<ConversationInput />);

      mockMessageEditorProps.onPasteFile?.(markdownFile);

      expect(handlePasteTextFile).toHaveBeenCalledWith(markdownFile, 'notes.md', 'text/markdown');
    });

    it('leaves a file type that is not a PDF or text file to the image upload', () => {
      renderInput(<ConversationInput />);
      const docx = new File([new Uint8Array(4)], 'report.docx', { type: '' });

      mockMessageEditorProps.onPasteFile?.(docx);

      expect(mockHandlePasteImage).toHaveBeenCalledWith(docx);
      expect(handlePasteTextFile).not.toHaveBeenCalled();
      expect(handlePasteBinary).not.toHaveBeenCalled();
    });

    it('shows a toast and reports the type when a pasted file type is not supported', () => {
      renderInput(<ConversationInput />);

      mockMessageEditorProps.onUnsupportedFile?.(
        new File([new Uint8Array(4)], 'report.zip', { type: 'application/zip' })
      );

      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'This file type is not supported.',
        text: 'report.zip',
      });
      expect(mockReportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
        reason: 'invalid_type',
        mime_type: 'application/zip',
        file_size: 4,
      });
    });

    it('refuses a text file over 256 KB with a toast', () => {
      renderInput(<ConversationInput />);
      const bigFile = new File([new Uint8Array(257 * 1024)], 'big.txt', { type: 'text/plain' });

      mockMessageEditorProps.onPasteFile?.(bigFile);

      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'The text of the file is too long. Try a smaller file.',
        text: 'big.txt',
      });
      expect(handlePasteTextFile).not.toHaveBeenCalled();
    });

    it('counts PDFs and text files together against the limit of 10 files', () => {
      setAttachments([
        binaryAttachment,
        ...Array.from({ length: 9 }, (_, index) => ({
          id: `t${index}`,
          type: 'text',
          data: { content: '', name: `note-${index}.md` },
        })),
      ]);
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(markdownFile)).toBeUndefined();

      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'You can attach up to 10 files per message.',
        text: 'notes.md',
      });
      expect(handlePasteTextFile).not.toHaveBeenCalled();
    });

    it('counts the files of one paste before the state shows them', () => {
      renderInput(<ConversationInput />);
      const files = Array.from(
        { length: 11 },
        (_, index) => new File(['x'], `note-${index}.md`, { type: '' })
      );

      const labels = files.map((file) => mockMessageEditorProps.onPasteFile?.(file));

      expect(labels.filter(Boolean)).toHaveLength(10);
      expect(labels[10]).toBeUndefined();
      expect(handlePasteTextFile).toHaveBeenCalledTimes(10);
    });

    it('gives files with the same name in one paste unique names', () => {
      renderInput(<ConversationInput />);

      const first = mockMessageEditorProps.onPasteFile?.(markdownFile);
      const second = mockMessageEditorProps.onPasteFile?.(markdownFile);

      expect([first, second]).toEqual(['notes.md', 'notes 2.md']);
    });

    it('counts the files that are still loading', () => {
      mockedUseBinaryUpload.mockReturnValue(
        binaryUploadState({
          loadingBinaryNames: new Set(Array.from({ length: 5 }, (_, i) => `a${i}.pdf`)),
        })
      );
      mockedUseTextFileUpload.mockReturnValue(
        textFileUploadState({
          loadingTextFileNames: new Set(Array.from({ length: 5 }, (_, i) => `b${i}.md`)),
        })
      );
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(markdownFile)).toBeUndefined();

      expect(handlePasteTextFile).not.toHaveBeenCalled();
    });

    it('gives a second file with the same name a unique name', () => {
      setAttachments([textFileAttachment]);
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(markdownFile)).toBe('notes 2.md');

      expect(handlePasteTextFile).toHaveBeenCalledWith(markdownFile, 'notes 2.md', 'text/markdown');
    });

    it('does not reuse the name of a file that is still loading', () => {
      mockedUseTextFileUpload.mockReturnValue(
        textFileUploadState({ loadingTextFileNames: new Set(['notes.md']) })
      );
      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.onPasteFile?.(markdownFile)).toBe('notes 2.md');
    });

    it('syncs both file uploads after the text changes', () => {
      renderInput(<ConversationInput />);

      mockMessageEditorProps.onAfterInput?.();

      expect(handleAfterBinaryInput).toHaveBeenCalledTimes(1);
      expect(handleAfterTextFileInput).toHaveBeenCalledTimes(1);
    });

    it('passes the loading names of both uploads to the editor chips', () => {
      mockedUseBinaryUpload.mockReturnValue(
        binaryUploadState({ loadingBinaryNames: new Set(['invoice.pdf']) })
      );
      mockedUseTextFileUpload.mockReturnValue(
        textFileUploadState({ loadingTextFileNames: new Set(['notes.md']) })
      );

      renderInput(<ConversationInput />);

      expect(mockMessageEditorProps.uploadingNames).toEqual(new Set(['invoice.pdf', 'notes.md']));
    });

    it('holds the submit while a text file is read, and shows its pill', () => {
      mockedUseTextFileUpload.mockReturnValue(
        textFileUploadState({ loadingTextFileNames: new Set(['notes.md']) })
      );

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(submitMessage).not.toHaveBeenCalled();
      expect(screen.getByTestId('mock-remove-attachment-notes.md')).toBeInTheDocument();
    });

    it('holds the submit while a PDF is loading, and shows its pill', () => {
      mockedUseBinaryUpload.mockReturnValue(
        binaryUploadState({ loadingBinaryNames: new Set(['invoice.pdf']) })
      );

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(submitMessage).not.toHaveBeenCalled();
      expect(screen.getByTestId('mock-remove-attachment-invoice.pdf')).toBeInTheDocument();
    });

    it('cancels a loading PDF from its pill', () => {
      mockedUseBinaryUpload.mockReturnValue(
        binaryUploadState({ loadingBinaryNames: new Set(['invoice.pdf']) })
      );

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-remove-attachment-invoice.pdf'));

      expect(handleRemoveBinary).toHaveBeenCalledWith('invoice.pdf');
      expect(handleRemoveTextFile).not.toHaveBeenCalled();
    });

    it('cancels a loading text file from its pill', () => {
      mockedUseTextFileUpload.mockReturnValue(
        textFileUploadState({ loadingTextFileNames: new Set(['notes.md']) })
      );

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-remove-attachment-notes.md'));

      expect(handleRemoveTextFile).toHaveBeenCalledWith('notes.md');
      expect(handleRemoveBinary).not.toHaveBeenCalled();
    });

    it('removes an added PDF through the binary upload, not as a plain attachment', () => {
      const removeAttachment = jest.fn();
      const removeAttachments = jest.fn();
      setAttachments([binaryAttachment], removeAttachment, removeAttachments);

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-remove-attachment-pdf-1'));

      expect(handleRemoveBinary).toHaveBeenCalledWith('invoice.pdf');
      // A host may have added the PDF, so the pill removes that exact attachment too.
      expect(removeAttachments).toHaveBeenCalledWith([binaryAttachment]);
      expect(removeAttachment).not.toHaveBeenCalled();
    });

    it('removes an added text file through the text file upload', () => {
      const removeAttachment = jest.fn();
      setAttachments([textFileAttachment], removeAttachment);

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-remove-attachment-txt-1'));

      expect(handleRemoveTextFile).toHaveBeenCalledWith('notes.md');
      expect(removeAttachment).not.toHaveBeenCalled();
    });
  });

  describe('dropping files', () => {
    const image = (name: string) => new File([''], name, { type: 'image/png' });

    afterEach(() => {
      mockHandlePasteImage.mockReset();
    });

    it('uploads each dropped image and puts a placeholder for it in the editor', () => {
      mockHandlePasteImage.mockImplementation((file: File) => file.name);
      renderInput(<ConversationInput />);

      act(() => {
        mockFileDropParams?.onDropFiles([image('a.png'), image('b.png')]);
      });

      expect(editorController.insertAttachmentPlaceholder.mock.calls).toEqual([
        ['a.png', 'image'],
        ['b.png', 'image'],
      ]);
    });

    it('gives a dropped PDF to the binary upload and puts a file chip for it in the editor', () => {
      renderInput(<ConversationInput />);
      const pdf = new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' });

      act(() => {
        mockFileDropParams?.onDropFiles([pdf]);
      });

      expect(handlePasteBinary).toHaveBeenCalledWith(pdf, 'invoice.pdf', 'application/pdf');
      expect(editorController.insertAttachmentPlaceholder).toHaveBeenCalledWith(
        'invoice.pdf',
        'binary'
      );
    });

    it('tells the user when a dropped file type is not supported', () => {
      renderInput(<ConversationInput />);

      act(() => {
        mockFileDropParams?.onDropFiles([
          new File([''], 'report.docx', {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          }),
        ]);
      });

      expect(mockHandlePasteImage).not.toHaveBeenCalled();
      expect(handlePasteBinary).not.toHaveBeenCalled();
      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'This file type is not supported.',
        text: 'report.docx',
      });
      expect(mockReportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
        reason: 'invalid_type',
        mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        file_size: 0,
      });
    });

    it('refuses dropped images while the agent responds', () => {
      mockedUseConversationStream.mockReturnValue({
        pendingMessage: undefined,
        isResuming: false,
        isResponseLoading: true,
        inFlightAttachments: [],
        canCancel: false,
      } as never);
      renderInput(<ConversationInput />);

      act(() => {
        mockFileDropParams?.onDropFiles([image('a.png')]);
      });

      expect(mockHandlePasteImage).not.toHaveBeenCalled();
      expect(editorController.insertAttachmentPlaceholder).not.toHaveBeenCalled();
      expect(addErrorToast).toHaveBeenCalledTimes(1);
    });

    it('does not take drops while the input is disabled', () => {
      mockedUseIsAwaitingPrompt.mockReturnValue(true);
      renderInput(<ConversationInput />);

      expect(mockFileDropParams?.disabled).toBe(true);
    });
  });

  describe('attach button', () => {
    beforeEach(() => {
      mockedUseConversationContext.mockReturnValue({
        attachments: [],
        upsertAttachments: jest.fn(),
        removeAttachment: jest.fn(),
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);
    });

    afterEach(() => {
      mockHandlePasteImage.mockReset();
    });

    it('uploads the picked images and puts a placeholder for each in the editor', () => {
      mockHandlePasteImage.mockImplementation((file: File) => file.name);
      renderInput(<ConversationInput />);

      fireEvent.change(screen.getByTestId('mock-attach-input'), {
        target: { files: [new File([''], 'a.png', { type: 'image/png' })] },
      });

      expect(mockHandlePasteImage).toHaveBeenCalledTimes(1);
      expect(editorController.insertAttachmentPlaceholder).toHaveBeenCalledWith('a.png', 'image');
    });

    it('gives a picked Markdown file to the text file upload', () => {
      renderInput(<ConversationInput />);
      const markdown = new File(['# Notes'], 'notes.md', { type: '' });

      fireEvent.change(screen.getByTestId('mock-attach-input'), {
        target: { files: [markdown] },
      });

      expect(handlePasteTextFile).toHaveBeenCalledWith(markdown, 'notes.md', 'text/markdown');
      expect(editorController.insertAttachmentPlaceholder).toHaveBeenCalledWith('notes.md', 'text');
    });

    it('lets the picker offer images and the file types the server can read', () => {
      renderInput(<ConversationInput />);

      expect(screen.getByTestId('mock-attach-input')).toHaveAttribute(
        'accept',
        'image/png,image/jpeg,text/markdown,text/plain,text/csv,application/pdf,.pdf,.md,.markdown,.txt,.csv'
      );
    });

    it('refuses picked images while the agent responds', () => {
      mockedUseConversationStream.mockReturnValue({
        pendingMessage: undefined,
        isResuming: false,
        isResponseLoading: true,
        inFlightAttachments: [],
        canCancel: false,
      } as never);
      renderInput(<ConversationInput />);

      fireEvent.change(screen.getByTestId('mock-attach-input'), {
        target: { files: [new File([''], 'a.png', { type: 'image/png' })] },
      });

      expect(mockHandlePasteImage).not.toHaveBeenCalled();
      expect(addErrorToast).toHaveBeenCalledTimes(1);
    });

    it('is not offered when attachments cannot be added', () => {
      mockedUseConversationContext.mockReturnValue({
        attachments: [],
        upsertAttachments: undefined,
        removeAttachment: jest.fn(),
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);
      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('mock-attach-input')).not.toBeInTheDocument();
    });
  });

  describe('attachment removal', () => {
    const attachment = { id: 'a1', type: 'text', data: {} };

    it('removes a normal attachment via context', () => {
      const removeAttachment = jest.fn();
      mockedUseConversationContext.mockReturnValue({
        attachments: [attachment],
        upsertAttachments: jest.fn(),
        removeAttachment,
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-remove-attachment-a1'));

      expect(removeAttachment).toHaveBeenCalledWith(0);
    });
  });

  describe('attachments while the answer streams', () => {
    const sent = { id: 'sent', type: 'text', data: {} };
    const added = { id: 'added', type: 'text', data: {} };
    const givenAttachments = (attachments: unknown[]) =>
      mockedUseConversationContext.mockReturnValue({
        attachments,
        upsertAttachments: jest.fn(),
        removeAttachment: jest.fn(),
        removeAttachments: jest.fn(),
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
      } as never);
    const givenAnswerStreaming = (inFlightAttachments: unknown[]) =>
      mockedUseConversationStream.mockReturnValue({
        pendingMessage: undefined,
        isResuming: false,
        isResponseLoading: true,
        inFlightAttachments,
      } as never);

    it('hides the attachments of the message being answered and shows the ones added meanwhile', () => {
      givenAnswerStreaming([sent]);
      givenAttachments([sent, added]);

      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('mock-remove-attachment-sent')).not.toBeInTheDocument();
      expect(screen.getByTestId('mock-remove-attachment-added')).toBeInTheDocument();
    });

    it('shows an attachment that was staged before the answer, when no send carried it', () => {
      givenAnswerStreaming([]);
      givenAttachments([added]);

      renderInput(<ConversationInput />);

      expect(screen.getByTestId('mock-remove-attachment-added')).toBeInTheDocument();
    });

    it('shows all attachments again when the answer has ended', () => {
      givenAttachments([sent, added]);

      renderInput(<ConversationInput />);

      expect(screen.getByTestId('mock-remove-attachment-sent')).toBeInTheDocument();
      expect(screen.getByTestId('mock-remove-attachment-added')).toBeInTheDocument();
    });

    it('still hides them in an input that mounts after the send, as when a new chat starts', () => {
      givenAnswerStreaming([sent]);
      givenAttachments([sent]);

      renderInput(<ConversationInput />);

      expect(screen.queryByTestId('mock-remove-attachment-sent')).not.toBeInTheDocument();
    });
  });

  describe('draft persistence', () => {
    it('hydrates the editor with a saved draft on mount', () => {
      mockedUseInputDraft.mockReturnValue({
        draft: 'saved draft text',
        saveDraft: jest.fn(),
        clearDraft: jest.fn(),
        keepUnsentFor: mockKeepUnsentFor,
      });

      renderInput(<ConversationInput />);

      expect(editorController.setContent).toHaveBeenCalledWith('saved draft text');
    });

    it('does not hydrate draft when initialMessage is present', () => {
      mockedUseInputDraft.mockReturnValue({
        draft: 'stale draft',
        saveDraft: jest.fn(),
        clearDraft: jest.fn(),
        keepUnsentFor: mockKeepUnsentFor,
      });
      mockedUseConversationContext.mockReturnValue({
        attachments: [],
        upsertAttachments: jest.fn(),
        removeAttachment: jest.fn(),
        resetAttachments: jest.fn(),
        isEmbeddedContext: false,
        conversationActions: {} as never,
        initialMessage: 'pre-filled message',
        autoSendInitialMessage: false,
      } as never);

      renderInput(<ConversationInput />);

      expect(editorController.setContent).not.toHaveBeenCalledWith('stale draft');
    });

    it('clears the draft on submit via the default path', () => {
      const clearDraft = jest.fn();
      mockedUseInputDraft.mockReturnValue({
        draft: null,
        saveDraft: jest.fn(),
        clearDraft,
        keepUnsentFor: jest.fn(),
      });

      renderInput(<ConversationInput />);
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(clearDraft).toHaveBeenCalledTimes(1);
    });

    it('clears the draft on submit with trigger mode Never', async () => {
      const clearDraft = jest.fn();
      mockedUseConversationId.mockReturnValue('conv-1');
      mockedUseIsSharedConversation.mockReturnValue(true);
      mockedUseInputDraft.mockReturnValue({
        draft: null,
        saveDraft: jest.fn(),
        clearDraft,
        keepUnsentFor: jest.fn(),
      });

      renderInput(<ConversationInput />);
      fireEvent.change(screen.getByTestId('mock-trigger-mode-selector'), {
        target: { value: 'never' },
      });
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      await waitFor(() => expect(clearDraft).toHaveBeenCalledTimes(1));
    });

    it('clears the editor when switching to a conversation with no saved draft', () => {
      mockedUseInputDraft.mockReturnValue({
        draft: null,
        saveDraft: jest.fn(),
        clearDraft: jest.fn(),
        keepUnsentFor: mockKeepUnsentFor,
      });

      const { rerender } = renderInput(<ConversationInput />);
      editorController.clear.mockClear();

      mockedUseConversationId.mockReturnValue('conv-2');
      rerenderInput(rerender);

      expect(editorController.clear).toHaveBeenCalledTimes(1);
    });
  });

  describe('slash commands', () => {
    const runSlashCommand = jest.fn();
    const clearDraft = jest.fn();
    const saveDraft = jest.fn();

    beforeEach(() => {
      mockedUseConversationId.mockReturnValue('conv-1');
      runSlashCommand.mockReturnValue(true);
      mockedUseSlashCommands.mockReturnValue({
        runSlashCommand,
        isRunningSlashCommand: false,
      });
      mockedUseInputDraft.mockReturnValue({
        draft: null,
        saveDraft,
        clearDraft,
        keepUnsentFor: mockKeepUnsentFor,
      });
    });

    it('delegates to runSlashCommand instead of sending a message', () => {
      editorController.getContent.mockReturnValue('/thread dig into this');
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(runSlashCommand).toHaveBeenCalledWith('/thread dig into this', {
        onBeforeRun: expect.any(Function),
        onRestore: expect.any(Function),
      });
      expect(submitMessage).not.toHaveBeenCalled();
      expect(mockSendSteer).not.toHaveBeenCalled();
    });

    it('runs the command instead of steering a running agent', () => {
      mockedUseConversationStream.mockReturnValue({
        isResponseLoading: true,
        inFlightAttachments: [],
        canCancel: true,
      } as never);
      editorController.getContent.mockReturnValue('/thread dig into this');
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(runSlashCommand).toHaveBeenCalledTimes(1);
      expect(mockSendSteer).not.toHaveBeenCalled();
    });

    it('runs the command instead of posting to the team in trigger mode Never', () => {
      mockedUseIsSharedConversation.mockReturnValue(true);
      editorController.getContent.mockReturnValue('/thread dig into this');
      renderInput(<ConversationInput />);
      fireEvent.change(screen.getByTestId('mock-trigger-mode-selector'), {
        target: { value: 'never' },
      });

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(runSlashCommand).toHaveBeenCalledTimes(1);
      expect(sendUserMessage).not.toHaveBeenCalled();
    });

    it('clears the editor and draft in onBeforeRun and restores and persists them in onRestore', () => {
      editorController.getContent.mockReturnValue('/thread dig into this');
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      const { onBeforeRun, onRestore } = runSlashCommand.mock.calls[0][1];
      onBeforeRun();
      expect(editorController.clear).toHaveBeenCalledTimes(1);
      expect(clearDraft).toHaveBeenCalledTimes(1);

      onRestore('/thread dig into this');
      expect(editorController.setContent).toHaveBeenCalledWith('/thread dig into this');
      expect(saveDraft).toHaveBeenCalledWith('/thread dig into this');
    });

    it('holds further submits and disables the input while a slash command is running', () => {
      mockedUseSlashCommands.mockReturnValue({
        runSlashCommand,
        isRunningSlashCommand: true,
      });
      editorController.getContent.mockReturnValue('/thread dig into this');
      renderInput(<ConversationInput />);

      expect(screen.getByTestId('agentBuilderConversationInputForm')).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));
      expect(runSlashCommand).not.toHaveBeenCalled();
      expect(submitMessage).not.toHaveBeenCalled();
    });

    it('sends the text as a message when runSlashCommand does not match', () => {
      runSlashCommand.mockReturnValue(false);
      editorController.getContent.mockReturnValue('/threads are great');
      renderInput(<ConversationInput />);

      fireEvent.click(screen.getByTestId('mock-message-editor-submit'));

      expect(runSlashCommand).toHaveBeenCalledTimes(1);
      expect(submitMessage).toHaveBeenCalledWith('/threads are great', expect.anything());
    });
  });
});

describe('InputActions', () => {
  const renderActions = (props: Partial<React.ComponentProps<typeof InputActions>> = {}) =>
    renderInput(
      <InputActions
        onSubmit={jest.fn()}
        isSubmitDisabled={false}
        isSubmitting={false}
        showTriggerModeSelector
        triggerMode={ChatTriggerMode.Always}
        onTriggerModeChange={jest.fn()}
        {...props}
      />
    );

  beforeEach(() => {
    mockedUseConversationStream.mockReturnValue({
      canCancel: false,
      cancel: jest.fn(),
      isCancelling: false,
      pendingMessage: undefined,
      isResuming: false,
      isResponseLoading: false,
      inFlightAttachments: [],
      sendMessage: jest.fn(),
    } as never);
  });

  it('shows the connector selector when the agent is included', () => {
    renderInput(
      <InputActions
        onSubmit={jest.fn()}
        isSubmitDisabled={false}
        isSubmitting={false}
        showTriggerModeSelector
        triggerMode={ChatTriggerMode.Always}
        onTriggerModeChange={jest.fn()}
      />
    );

    expect(screen.getByTestId('mockConnectorSelector')).toBeInTheDocument();
  });

  it('hides the connector selector when the agent is skipped', () => {
    renderInput(
      <InputActions
        onSubmit={jest.fn()}
        isSubmitDisabled={false}
        isSubmitting={false}
        showTriggerModeSelector
        triggerMode={ChatTriggerMode.Never}
        onTriggerModeChange={jest.fn()}
      />
    );

    expect(screen.queryByTestId('mockConnectorSelector')).not.toBeInTheDocument();
  });

  describe('attach button', () => {
    it('is shown when files can be attached', () => {
      renderActions({ onAttachFiles: jest.fn(), attachAccept: 'image/png' });

      expect(screen.getByTestId('agentBuilderConversationInputAttachButton')).toBeInTheDocument();
    });

    it('is not shown without a handler', () => {
      renderActions();

      expect(
        screen.queryByTestId('agentBuilderConversationInputAttachButton')
      ).not.toBeInTheDocument();
    });

    it('is disabled when asked to be', () => {
      renderActions({ onAttachFiles: jest.fn(), isAttachDisabled: true });

      expect(screen.getByTestId('agentBuilderConversationInputAttachButton')).toBeDisabled();
    });

    it('sits before the mention button', () => {
      renderActions({ onAttachFiles: jest.fn(), onMentionClick: jest.fn() });

      const attach = screen.getByTestId('agentBuilderConversationInputAttachButton');
      const mention = screen.getByTestId('agentBuilderConversationInputMentionButton');

      expect(attach.compareDocumentPosition(mention)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
  });

  describe('mention button', () => {
    it('is hidden without onMentionClick', () => {
      renderActions();

      expect(
        screen.queryByTestId('agentBuilderConversationInputMentionButton')
      ).not.toBeInTheDocument();
    });

    it.each([ChatTriggerMode.Always, ChatTriggerMode.Never])(
      'is shown with onMentionClick, and calls it on click (%s)',
      (triggerMode) => {
        const onMentionClick = jest.fn();
        renderActions({ onMentionClick, triggerMode });

        fireEvent.click(screen.getByTestId('agentBuilderConversationInputMentionButton'));

        expect(onMentionClick).toHaveBeenCalledTimes(1);
      }
    );

    it('is disabled and does not call onMentionClick while isMentionDisabled', () => {
      const onMentionClick = jest.fn();
      renderActions({ onMentionClick, isMentionDisabled: true });

      const button = screen.getByTestId('agentBuilderConversationInputMentionButton');
      fireEvent.click(button);

      expect(button).toBeDisabled();
      expect(onMentionClick).not.toHaveBeenCalled();
    });

    it('is named for screen readers', () => {
      renderActions({ onMentionClick: jest.fn() });

      expect(screen.getByTestId('agentBuilderConversationInputMentionButton')).toHaveAccessibleName(
        'Mention a user or the agent'
      );
    });

    it('does not take the focus from the editor on mouse down', () => {
      renderActions({ onMentionClick: jest.fn() });

      const wasNotPrevented = fireEvent.mouseDown(
        screen.getByTestId('agentBuilderConversationInputMentionButton')
      );

      expect(wasNotPrevented).toBe(false);
    });

    it('sits before the connector selector', () => {
      renderActions({ onMentionClick: jest.fn() });

      const button = screen.getByTestId('agentBuilderConversationInputMentionButton');
      const connector = screen.getByTestId('mockConnectorSelector');

      expect(button.compareDocumentPosition(connector)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
  });
});
