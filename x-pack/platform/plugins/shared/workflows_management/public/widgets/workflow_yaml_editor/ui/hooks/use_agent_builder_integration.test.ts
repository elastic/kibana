/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { BehaviorSubject, Subject } from 'rxjs';
import type { ActiveConversation, BrowserChatEvent } from '@kbn/agent-builder-browser';
import type {
  ConversationAttachment,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import { useUiSetting } from '@kbn/kibana-react-plugin/public';
import { WORKFLOW_YAML_ATTACHMENT_TYPE } from '@kbn/workflows/common/constants';
import { modifyStepProperty } from '@kbn/workflows-yaml';
import { useAgentBuilderIntegration } from './use_agent_builder_integration';
import { useKibana } from '../../../../hooks/use_kibana';

const mockDispatch = jest.fn();
jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useDispatch: () => mockDispatch,
}));
jest.mock('../../../../hooks/use_kibana');
const mockTelemetry = {
  reportWorkflowAiChatOpened: jest.fn(),
  reportWorkflowAiSessionCompleted: jest.fn(),
  reportAiProposalReceived: jest.fn(),
  reportAiProposalResolved: jest.fn(),
};
jest.mock('../../../../hooks/use_telemetry', () => ({
  useTelemetry: () => mockTelemetry,
}));
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  ...jest.requireActual('@kbn/kibana-react-plugin/public'),
  useUiSetting: jest.fn(),
}));
const useUiSettingMock = useUiSetting as jest.MockedFunction<typeof useUiSetting>;
jest.mock('uuid', () => ({ v4: () => 'mock-uuid-1234' }));
jest.mock('../../../../features/ai_integration', () => ({
  AttachmentBridge: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    setAttachmentId: jest.fn(),
    applyDeferred: jest.fn(),
    hasDeferred: jest.fn().mockReturnValue(true),
  })),
  ProposalManager: jest.fn().mockImplementation(() => ({
    initialize: jest.fn(),
    dispose: jest.fn(),
    getDiffHunks: jest.fn().mockReturnValue([]),
    hasPendingProposals: jest.fn().mockReturnValue(false),
    getOriginalContent: jest.fn(),
    getCurrentContent: jest.fn(),
    acceptAll: jest.fn(),
    rejectAll: jest.fn(),
    suspend: jest.fn(),
    resume: jest.fn(),
    hasSuspendedProposals: jest.fn().mockReturnValue(false),
  })),
  setActiveProposalManager: jest.fn(),
  setLastCreateSessionId: jest.fn(),
  setSidebarOpen: jest.fn(),
  watchAgentRound: jest.fn(),
  consumeSidebarRestoreFor: jest.fn().mockReturnValue(false),
  hasPersistedConversation: jest.fn().mockReturnValue(false),
  findLinkedWorkflowAttachment: jest.requireActual('../../../../features/ai_integration')
    .findLinkedWorkflowAttachment,
  WORKFLOW_EDITOR_ATTACHMENT_ID: jest.requireActual('../../../../features/ai_integration')
    .WORKFLOW_EDITOR_ATTACHMENT_ID,
}));

type AiIntegrationModule = typeof import('../../../../features/ai_integration');
const {
  setLastCreateSessionId: mockSetLastCreateSessionId,
  setSidebarOpen: mockSetSidebarOpen,
  consumeSidebarRestoreFor: mockConsumeSidebarRestoreFor,
  hasPersistedConversation: mockHasPersistedConversation,
  watchAgentRound: mockWatchAgentRound,
} = jest.requireMock('../../../../features/ai_integration') as {
  watchAgentRound: jest.MockedFunction<AiIntegrationModule['watchAgentRound']>;
  setLastCreateSessionId: jest.MockedFunction<AiIntegrationModule['setLastCreateSessionId']>;
  setSidebarOpen: jest.MockedFunction<AiIntegrationModule['setSidebarOpen']>;
  consumeSidebarRestoreFor: jest.MockedFunction<AiIntegrationModule['consumeSidebarRestoreFor']>;
  hasPersistedConversation: jest.MockedFunction<AiIntegrationModule['hasPersistedConversation']>;
};
const { AttachmentBridge: mockAttachmentBridge, ProposalManager: mockProposalManager } =
  jest.requireMock('../../../../features/ai_integration') as {
    AttachmentBridge: jest.Mock;
    ProposalManager: jest.Mock;
  };
jest.mock('../../../../features/ai_integration/proposal_tracker', () => ({
  ProposalTracker: jest.fn().mockImplementation(() => ({
    onAllResolved: jest.fn().mockReturnValue(jest.fn()),
    updateStatus: jest.fn(),
    cascadeDecline: jest.fn().mockReturnValue([]),
    clearAll: jest.fn(),
    getAllRecords: jest.fn().mockReturnValue([]),
  })),
}));

const useKibanaMock = useKibana as jest.MockedFunction<typeof useKibana>;

type ContentChangeCallback = () => void;

const createMockModel = (value = 'name: test-workflow') => {
  let contentChangeCallback: ContentChangeCallback | null = null;
  return {
    getValue: jest.fn().mockReturnValue(value),
    onDidChangeContent: jest.fn((cb: ContentChangeCallback) => {
      contentChangeCallback = cb;
      return { dispose: jest.fn() };
    }),
    simulateContentChange: (newValue?: string) => {
      if (newValue) {
        (mockModel.getValue as jest.Mock).mockReturnValue(newValue);
      }
      contentChangeCallback?.();
    },
  };
};

let mockModel: ReturnType<typeof createMockModel>;

const createMockEditor = (model: ReturnType<typeof createMockModel>) =>
  ({ getModel: jest.fn().mockReturnValue(model) }) as any;

const embeddableChatAccessReady = {
  hasRequiredLicense: true,
  hasLlmConnector: true,
} as const;

const createMockAgentBuilder = () => ({
  addAttachment: jest.fn(),
  removeAttachment: jest.fn(),
  setChatConfig: jest.fn(),
  clearChatConfig: jest.fn(),
  openChat: jest.fn().mockReturnValue({ chatRef: { close: jest.fn() } }),
  getAgentBuilderAccess: jest.fn().mockResolvedValue(embeddableChatAccessReady),
  events: {
    chat$: new Subject<BrowserChatEvent>(),
    getChatEvents$: jest.fn(() => new Subject<BrowserChatEvent>().asObservable()),
    ui: { activeConversation$: new BehaviorSubject<ActiveConversation | null>(null) },
  },
  updateAttachmentOrigin: jest.fn().mockResolvedValue(undefined),
  tools: {},
  attachments: {},
});

const flushChatAccessCheck = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const mockAddWarning = jest.fn();

const setupKibanaMock = (
  agentBuilder?: ReturnType<typeof createMockAgentBuilder>,
  options: { hasShowPrivilege?: boolean } = {}
) => {
  const { hasShowPrivilege = true } = options;
  useKibanaMock.mockReturnValue({
    services: {
      notifications: { toasts: { addWarning: mockAddWarning } },
      workflowsManagement: {
        agentBuilder,
      },
      application: {
        capabilities: {
          agentBuilder: { show: hasShowPrivilege },
        },
      },
    },
  } as any);
};

const INITIAL_YAML = 'name: test-workflow';

const MOCK_UUID = 'mock-uuid-1234';

// The editor's attachment id is fixed; only the chat session tag follows the route.
const ATTACHMENT_ID = 'workflow-yaml-editor';

const expectedAttachment = (yaml: string, overrides?: { workflowId?: string; name?: string }) => ({
  id: ATTACHMENT_ID,
  type: WORKFLOW_YAML_ATTACHMENT_TYPE,
  ...(overrides?.workflowId ? { origin: overrides.workflowId } : {}),
  data: {
    yaml,
    workflowId: overrides?.workflowId,
    name: overrides?.name,
    clientDiagnostics: undefined,
  },
});

const WORKFLOW_EDITOR_GREETING = 'What do you want to automate?';

const expectedChatConfig = (
  attachment: ReturnType<typeof expectedAttachment>,
  attachmentId: string = MOCK_UUID
) => ({
  sessionTag: `workflow-editor:${attachmentId}`,
  greetingMessage: WORKFLOW_EDITOR_GREETING,
  attachments: [attachment],
});

describe('useAgentBuilderIntegration', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockModel = createMockModel(INITIAL_YAML);
    mockConsumeSidebarRestoreFor.mockReturnValue(false);
    mockHasPersistedConversation.mockReturnValue(false);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('attachment sync on mount', () => {
    it('calls setChatConfig and addAttachment when editor is mounted and chat access resolves', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      const expected = expectedAttachment(INITIAL_YAML);
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(expectedChatConfig(expected));
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(expected);
    });

    it('propagates the workflow-editor greetingMessage in the chat config', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expect.objectContaining({ greetingMessage: WORKFLOW_EDITOR_GREETING })
      );
    });

    it('does not sync when editor is not mounted', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: false,
        })
      );

      expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();
      expect(agentBuilder.addAttachment).not.toHaveBeenCalled();
    });

    it('does not sync when agentBuilder is not available', () => {
      setupKibanaMock(undefined);
      const editor = createMockEditor(mockModel);

      expect(() =>
        renderHook(() =>
          useAgentBuilderIntegration({
            editorRef: { current: editor },
            isEditorMounted: true,
          })
        )
      ).not.toThrow();
    });

    it('does not sync when editor ref is null', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: null },
          isEditorMounted: true,
        })
      );

      expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();
      expect(agentBuilder.addAttachment).not.toHaveBeenCalled();
    });

    it('includes workflowId and workflowName in the attachment', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-123',
          workflowName: 'My Workflow',
        })
      );

      await flushChatAccessCheck();

      const expected = expectedAttachment(INITIAL_YAML, {
        workflowId: 'wf-123',
        name: 'My Workflow',
      });
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expectedChatConfig(expected, 'wf-123')
      );
    });

    it('does not tear down the effect when workflowName changes', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const editorRef = { current: editor } as any;

      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: {
          editorRef,
          isEditorMounted: true,
          workflowName: 'Original Name',
        },
      });

      await flushChatAccessCheck();

      agentBuilder.clearChatConfig.mockClear();
      agentBuilder.setChatConfig.mockClear();
      agentBuilder.addAttachment.mockClear();

      rerender({
        editorRef,
        isEditorMounted: true,
        workflowName: 'Updated Name',
      });

      expect(agentBuilder.clearChatConfig).not.toHaveBeenCalled();

      mockModel.simulateContentChange('name: changed');
      act(() => {
        jest.advanceTimersByTime(500);
      });

      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expectedChatConfig(expectedAttachment('name: changed', { name: 'Updated Name' }))
      );
    });

    it('uses the fixed attachment id and a generated session tag on the create route', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionTag: `workflow-editor:${MOCK_UUID}`,
          attachments: [expect.objectContaining({ id: ATTACHMENT_ID })],
        })
      );
    });
  });

  describe('the document a proposal is applied to', () => {
    // The editor is hidden while the graph shows, and its model trails the store by a moment.
    const startBridge = async (getLatestYaml?: () => string | undefined) => {
      setupKibanaMock(createMockAgentBuilder());
      const model = Object.assign(createMockModel(INITIAL_YAML), { setValue: jest.fn() });
      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: createMockEditor(model) },
          isEditorMounted: true,
          getLatestYaml,
        })
      );
      await flushChatAccessCheck();
      const { start } = mockAttachmentBridge.mock.results[0].value;
      return { model, beforeApply: start.mock.calls[0][3].beforeApply as () => void };
    };

    it('is brought up to date with the store right before a proposal is shown', async () => {
      const { model, beforeApply } = await startBridge(() => 'name: edited-on-the-canvas');

      beforeApply();

      expect(model.setValue).toHaveBeenCalledWith('name: edited-on-the-canvas');
    });

    it('is left alone when it already holds the latest document', async () => {
      const { model, beforeApply } = await startBridge(() => INITIAL_YAML);

      beforeApply();

      expect(model.setValue).not.toHaveBeenCalled();
    });

    it('is left alone when there is no latest document to compare with', async () => {
      const { model, beforeApply } = await startBridge();

      beforeApply();

      expect(model.setValue).not.toHaveBeenCalled();
    });
  });

  describe('attachment sync on content change', () => {
    it('syncs attachment after debounce when content changes', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      agentBuilder.setChatConfig.mockClear();
      agentBuilder.addAttachment.mockClear();

      const updatedYaml = 'name: updated-workflow';
      mockModel.simulateContentChange(updatedYaml);

      expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(500);
      });

      const expected = expectedAttachment(updatedYaml);
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(expectedChatConfig(expected));
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(expected);
    });

    it('debounces rapid content changes', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      agentBuilder.setChatConfig.mockClear();
      agentBuilder.addAttachment.mockClear();

      mockModel.simulateContentChange('change-1');
      act(() => {
        jest.advanceTimersByTime(200);
      });

      mockModel.simulateContentChange('change-2');
      act(() => {
        jest.advanceTimersByTime(200);
      });

      mockModel.simulateContentChange('change-3');

      expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(500);
      });

      expect(agentBuilder.setChatConfig).toHaveBeenCalledTimes(1);
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expectedChatConfig(expectedAttachment('change-3'))
      );
    });
  });

  describe('cleanup on unmount', () => {
    it('calls clearChatConfig on unmount', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      unmount();

      expect(agentBuilder.clearChatConfig).toHaveBeenCalled();
    });

    it('does not fire pending debounced sync after unmount', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      agentBuilder.setChatConfig.mockClear();
      agentBuilder.addAttachment.mockClear();

      mockModel.simulateContentChange('pending-change');
      unmount();

      act(() => {
        jest.advanceTimersByTime(500);
      });

      expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();
    });
  });

  describe('auto-open on editor mount', () => {
    it('opens the sidebar exactly once on the create route when autoOpenAgentChat is set', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { rerender } = renderHook(
        (props: {
          editorRef: React.MutableRefObject<any>;
          isEditorMounted: boolean;
          workflowName?: string;
          autoOpenAgentChat?: boolean;
        }) => useAgentBuilderIntegration(props),
        {
          initialProps: {
            editorRef: { current: editor },
            isEditorMounted: true,
            workflowName: 'Original Name',
            autoOpenAgentChat: true,
          },
        }
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({ greetingMessage: WORKFLOW_EDITOR_GREETING })
      );

      // Re-render with prop changes must not re-fire the auto-open.
      rerender({
        editorRef: { current: editor },
        isEditorMounted: true,
        workflowName: 'Updated Name',
        autoOpenAgentChat: true,
      });
      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
    });

    it('sends the landing prompt with its attachments next to the workflow YAML', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);
      const imageAttachment = {
        id: 'image-1',
        type: 'image',
        data: { fileId: 'file-1' },
      } as unknown as ConversationAttachment;

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          autoOpenAgentChat: true,
          initialAgentMessage: 'Build a workflow from this screenshot',
          initialAgentAttachments: [imageAttachment],
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
      const { initialMessage, autoSendInitialMessage, attachments } =
        agentBuilder.openChat.mock.calls[0][0];
      expect(initialMessage).toBe('Build a workflow from this screenshot');
      expect(autoSendInitialMessage).toBe(true);
      expect(attachments).toEqual([imageAttachment, expectedAttachment(INITIAL_YAML)]);
    });

    it('does NOT auto-open on the create route without autoOpenAgentChat ("Start manually")', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
    });

    it('does NOT auto-open on an existing workflow detail view', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-1',
        })
      );

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
      expect(mockTelemetry.reportWorkflowAiChatOpened).not.toHaveBeenCalled();
    });

    it('restores the sidebar on mount when the save thunk requested it', async () => {
      // Simulates create → save → detail: save thunk called
      // requestSidebarRestore(workflowId) before navigateToApp, and the
      // remount consumes it here.
      mockConsumeSidebarRestoreFor.mockImplementation((id: string) => id === 'wf-just-saved');
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-just-saved',
        })
      );

      await flushChatAccessCheck();

      expect(mockConsumeSidebarRestoreFor).toHaveBeenCalledWith('wf-just-saved');
      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
    });

    it('does NOT restore when the pending id belongs to a different workflow', () => {
      mockConsumeSidebarRestoreFor.mockImplementation((id: string) => id === 'wf-A');
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-B',
        })
      );

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
    });

    it('does not auto-open when the editor is not yet mounted', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: false,
        })
      );

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
    });

    it('tags chat-opened and session-completed telemetry with autoOpened=true on auto-open', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          autoOpenAgentChat: true,
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.reportWorkflowAiChatOpened).toHaveBeenCalledWith({
        entryPoint: 'workflow_editor',
        sessionType: 'create',
        workflowId: undefined,
        autoOpened: true,
      });

      unmount();
      expect(mockTelemetry.reportWorkflowAiSessionCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ autoOpened: true })
      );
    });

    it('tags chat-opened and session-completed telemetry with autoOpened=true on restore', async () => {
      mockConsumeSidebarRestoreFor.mockImplementation((id: string) => id === 'wf-restored');
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-restored',
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.reportWorkflowAiChatOpened).toHaveBeenCalledWith({
        entryPoint: 'workflow_editor',
        sessionType: 'edit',
        workflowId: 'wf-restored',
        autoOpened: true,
      });

      unmount();
      expect(mockTelemetry.reportWorkflowAiSessionCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ autoOpened: true })
      );
    });

    it('does not re-emit chat-opened when the user opens the chat after a restore', async () => {
      mockConsumeSidebarRestoreFor.mockImplementation((id: string) => id === 'wf-restored');
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-restored',
        })
      );

      await flushChatAccessCheck();

      expect(mockTelemetry.reportWorkflowAiChatOpened).toHaveBeenCalledTimes(1);

      act(() => {
        result.current.openAgentChat();
      });

      expect(mockTelemetry.reportWorkflowAiChatOpened).toHaveBeenCalledTimes(1);
    });

    it('does not auto-open when no LLM connector is configured', async () => {
      const agentBuilder = createMockAgentBuilder();
      agentBuilder.getAgentBuilderAccess.mockResolvedValue({
        hasRequiredLicense: true,
        hasLlmConnector: false,
      });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
      expect(mockTelemetry.reportWorkflowAiChatOpened).not.toHaveBeenCalled();
    });
  });

  describe('cleanup closes the chat sidebar', () => {
    it('closes the chat sidebar on unmount (leaves the workflow app)', async () => {
      const agentBuilder = createMockAgentBuilder();
      const chatRef = { close: jest.fn() };
      agentBuilder.openChat.mockReturnValue({ chatRef });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result, unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          autoOpenAgentChat: true,
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      unmount();

      expect(chatRef.close).toHaveBeenCalled();
    });

    it('does NOT close the sidebar when workflowId flips (create → saved detail)', async () => {
      // Repro of the bug the initial fix caused: after Save the sidebar was
      // closing because the effect cleanup ran on workflowId change and
      // called chatRef.close(). The close is now scoped to true unmount.
      const agentBuilder = createMockAgentBuilder();
      const chatRef = { close: jest.fn() };
      agentBuilder.openChat.mockReturnValue({ chatRef });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      interface Props {
        editorRef: React.MutableRefObject<any>;
        isEditorMounted: boolean;
        workflowId?: string;
      }
      const { result, rerender } = renderHook((props: Props) => useAgentBuilderIntegration(props), {
        initialProps: {
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: undefined,
        } as Props,
      });

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      // Flip from create (no id) to saved detail (real id). The main effect
      // cleanup+rerun fires; the sidebar close must NOT.
      rerender({
        editorRef: { current: editor },
        isEditorMounted: true,
        workflowId: 'wf-just-saved',
      });

      expect(chatRef.close).not.toHaveBeenCalled();
    });

    it('does NOT close the sidebar when workflowName changes (unrelated dep churn)', async () => {
      const agentBuilder = createMockAgentBuilder();
      const chatRef = { close: jest.fn() };
      agentBuilder.openChat.mockReturnValue({ chatRef });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result, rerender } = renderHook(
        (props: {
          editorRef: React.MutableRefObject<any>;
          isEditorMounted: boolean;
          workflowName?: string;
        }) => useAgentBuilderIntegration(props),
        {
          initialProps: {
            editorRef: { current: editor },
            isEditorMounted: true,
            workflowName: 'Old Name',
          },
        }
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      rerender({
        editorRef: { current: editor },
        isEditorMounted: true,
        workflowName: 'New Name',
      });

      expect(chatRef.close).not.toHaveBeenCalled();
    });
  });

  describe('sidebar-open state tracking', () => {
    it('marks the sidebar open when openChat runs and closed via the onClose callback', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          autoOpenAgentChat: true,
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      expect(mockSetSidebarOpen).toHaveBeenCalledWith(true);

      // Simulate the user closing the sidebar from its own chrome — the
      // agent-builder plugin invokes the onClose callback we passed.
      const openChatArgs = agentBuilder.openChat.mock.calls[0][0];
      openChatArgs.onClose();
      expect(mockSetSidebarOpen).toHaveBeenLastCalledWith(false);
    });

    it('marks the sidebar closed on unmount', () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { unmount } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      mockSetSidebarOpen.mockClear();
      unmount();
      expect(mockSetSidebarOpen).toHaveBeenCalledWith(false);
    });
  });

  describe('conversation handoff registration', () => {
    it('registers the unsaved session id when there is no workflowId', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      // The chat session tag is built from this, so it must be the session id
      // and not the (fixed) attachment id.
      expect(mockSetLastCreateSessionId).toHaveBeenCalledWith(MOCK_UUID);
    });

    it('does NOT register or clear the create-attachment when a workflowId is present', () => {
      // The module-level value is single-shot — consumed by
      // carryConversationToWorkflow in the save thunk. Clearing here would
      // race the thunk's carry call after `dispatch(setWorkflow(...))`, since
      // the resulting re-render re-fires this effect with workflowId set.
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-abc',
        })
      );

      expect(mockSetLastCreateSessionId).not.toHaveBeenCalled();
    });
  });

  describe('openAgentChat', () => {
    it('calls openChat with workflow attachment and session tag', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-456',
          workflowName: 'Test Flow',
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      expect(agentBuilder.openChat).toHaveBeenCalledWith({
        sessionTag: 'workflow-editor:wf-456',
        greetingMessage: WORKFLOW_EDITOR_GREETING,
        initialMessage: undefined,
        autoSendInitialMessage: undefined,
        newConversation: undefined,
        attachments: [
          expectedAttachment(INITIAL_YAML, { workflowId: 'wf-456', name: 'Test Flow' }),
        ],
        onClose: expect.any(Function),
      });
    });

    it('passes initialMessage and autoSendInitialMessage options', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat({
          initialMessage: 'Fix this workflow',
          autoSendInitialMessage: true,
          newConversation: true,
        });
      });

      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({
          initialMessage: 'Fix this workflow',
          autoSendInitialMessage: true,
          newConversation: true,
        })
      );
    });

    describe('onRoundSettled', () => {
      const openHook = async (agentBuilder = createMockAgentBuilder()) => {
        setupKibanaMock(agentBuilder);
        const editor = createMockEditor(mockModel);
        const hook = renderHook(() =>
          useAgentBuilderIntegration({
            editorRef: { current: editor },
            isEditorMounted: true,
            workflowId: 'wf-456',
          })
        );
        await flushChatAccessCheck();
        return { agentBuilder, ...hook };
      };
      const watchers: Array<{ end: jest.Mock }> = [];

      beforeEach(() => {
        watchers.length = 0;
        mockWatchAgentRound.mockImplementation(() => {
          const watcher = { end: jest.fn() };
          watchers.push(watcher);
          return watcher;
        });
      });

      it.each([
        ['section-only', 'name: demo', true],
        ['out-of-section', 'name: renamed', false],
      ])('handles a %s proposal from the section chat', async (_scenario, proposedName, scoped) => {
        const { agentBuilder, result } = await openHook();
        const manager = mockProposalManager.mock.results.at(-1)?.value;
        const bridge = mockAttachmentBridge.mock.results.at(-1)?.value;
        const { onDiffChange } = manager.initialize.mock.calls[0][1];
        const { onProposalReceived } = bridge.start.mock.calls[0][3];
        const beforeYaml =
          'name: demo\nsteps:\n  - name: ingest\n    type: section\n    steps: []\n';
        const proposal = modifyStepProperty(beforeYaml, 'ingest', 'steps', [
          { name: 'capture_alert', type: 'console', with: { message: 'Capture the alert' } },
          { name: 'log_alert', type: 'console', with: { message: 'Log the alert' } },
        ]);
        expect(proposal.success).toBe(true);
        manager.getOriginalContent.mockReturnValue(beforeYaml);
        manager.getCurrentContent.mockReturnValue(
          proposal.yaml.replace('name: demo', proposedName)
        );

        act(() => {
          agentBuilder.events.ui.activeConversation$.next({ id: 'previous' });
          result.current.openAgentChat({ newConversation: true, sectionName: 'ingest' });
          manager.hasPendingProposals.mockReturnValue(true);
          onProposalReceived({ proposalId: 'previous-proposal', toolId: 'edit' });
        });
        expect(result.current.sectionProposal).toBeUndefined();

        act(() => {
          agentBuilder.events.ui.activeConversation$.next({ id: 'generate-ingest' });
          onProposalReceived({ proposalId: 'section-proposal', toolId: 'edit' });
        });

        if (scoped) {
          expect(result.current.sectionProposal?.sectionName).toBe('ingest');
          result.current.sectionProposal?.onReject();
          result.current.sectionProposal?.onAccept();
          expect(manager.rejectAll).toHaveBeenCalledTimes(1);
          expect(manager.acceptAll).toHaveBeenCalledTimes(1);
          act(() => {
            manager.hasPendingProposals.mockReturnValue(false);
            onDiffChange();
          });
          expect(result.current.sectionProposal).toBeUndefined();
        } else {
          expect(result.current.sectionProposal).toBeUndefined();
          expect(mockAddWarning).toHaveBeenCalledWith(
            'Review the full AI proposal in the YAML view.'
          );
        }
      });

      it('watches the round of a new conversation, before the chat opens', async () => {
        const onRoundSettled = jest.fn();
        const { agentBuilder, result } = await openHook();
        const order: string[] = [];
        mockWatchAgentRound.mockImplementation(() => {
          order.push('watch');
          return { end: jest.fn() };
        });
        agentBuilder.openChat.mockImplementation(() => {
          order.push('open');
          return { chatRef: { close: jest.fn() } };
        });

        act(() => {
          result.current.openAgentChat({
            initialMessage: 'Go',
            newConversation: true,
            onRoundSettled,
          });
        });

        expect(order).toEqual(['watch', 'open']);
        expect(mockWatchAgentRound).toHaveBeenCalledWith(
          expect.objectContaining({ onSettled: onRoundSettled })
        );
      });

      it('does not watch a conversation that is not new, which it could not tell apart', async () => {
        const { result } = await openHook();

        act(() => {
          result.current.openAgentChat({ onRoundSettled: jest.fn() });
        });

        expect(mockWatchAgentRound).not.toHaveBeenCalled();
      });

      it('does not watch when nobody asked', async () => {
        const { result } = await openHook();

        act(() => {
          result.current.openAgentChat({ newConversation: true });
        });

        expect(mockWatchAgentRound).not.toHaveBeenCalled();
      });

      it('stops watching when the chat is closed', async () => {
        const { agentBuilder, result } = await openHook();
        act(() => {
          result.current.openAgentChat({ newConversation: true, onRoundSettled: jest.fn() });
        });

        const { onClose } = agentBuilder.openChat.mock.calls[0][0];
        act(() => onClose());

        expect(watchers[0].end).toHaveBeenCalledTimes(1);
      });

      it('settles the previous round when another chat starts', async () => {
        const { result } = await openHook();
        act(() => {
          result.current.openAgentChat({ newConversation: true, onRoundSettled: jest.fn() });
        });
        expect(watchers[0].end).not.toHaveBeenCalled();

        act(() => {
          result.current.openAgentChat({ newConversation: true, onRoundSettled: jest.fn() });
        });

        expect(watchers[0].end).toHaveBeenCalledTimes(1);
        expect(watchers[1].end).not.toHaveBeenCalled();
      });

      it('stops watching on unmount', async () => {
        const { result, unmount } = await openHook();
        act(() => {
          result.current.openAgentChat({ newConversation: true, onRoundSettled: jest.fn() });
        });

        unmount();

        expect(watchers[0].end).toHaveBeenCalledTimes(1);
      });
    });

    it('attaches the current workflow YAML when a new conversation replaces a persisted one', async () => {
      const agentBuilder = createMockAgentBuilder();
      mockHasPersistedConversation.mockReturnValue(true);
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          workflowId: 'wf-456',
          workflowName: 'Test Flow',
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat({
          initialMessage: 'Fix this workflow',
          newConversation: true,
        });
      });

      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({
          newConversation: true,
          attachments: [
            expectedAttachment(INITIAL_YAML, { workflowId: 'wf-456', name: 'Test Flow' }),
          ],
        })
      );
    });

    it('does not call openChat when agentBuilder is not available', () => {
      setupKibanaMock(undefined);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      act(() => {
        result.current.openAgentChat();
      });

      // No error thrown
    });

    it('includes validation errors as clientDiagnostics', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const validationErrors = [
        {
          id: 'err-1',
          severity: 'error' as const,
          message: 'Invalid step',
          owner: 'yaml' as const,
          ruleId: 'schemaViolation' as const,
          hoverMessage: null,
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 10,
        },
        {
          id: 'err-2',
          severity: 'warning' as const,
          message: 'Missing field',
          owner: 'variable-validation' as const,
          ruleId: 'invalidVariableReference' as const,
          hoverMessage: null,
          startLineNumber: 2,
          startColumn: 1,
          endLineNumber: 2,
          endColumn: 15,
        },
      ];

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          validationErrors,
        })
      );

      await flushChatAccessCheck();

      act(() => {
        result.current.openAgentChat();
      });

      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: [
            expect.objectContaining({
              data: expect.objectContaining({
                clientDiagnostics: [
                  { severity: 'error', message: 'Invalid step', source: 'yaml' },
                  { severity: 'warning', message: 'Missing field', source: 'variable-validation' },
                ],
              }),
            }),
          ],
        })
      );
    });
  });

  describe('isAgentBuilderAvailable', () => {
    it('returns true when agentBuilder is available', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await waitFor(() => {
        expect(result.current.isAgentBuilderAvailable).toBe(true);
      });
    });

    it('returns false when no LLM connector is configured', async () => {
      const agentBuilder = createMockAgentBuilder();
      agentBuilder.getAgentBuilderAccess.mockResolvedValue({
        hasRequiredLicense: true,
        hasLlmConnector: false,
      });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(result.current.isAgentBuilderAvailable).toBe(false);
    });

    it('returns false when show privilege is missing', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder, { hasShowPrivilege: false });
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(result.current.isAgentBuilderAvailable).toBe(false);
    });

    it('returns false when enterprise license is missing', async () => {
      const agentBuilder = createMockAgentBuilder();
      agentBuilder.getAgentBuilderAccess.mockResolvedValue({
        hasRequiredLicense: false,
        hasLlmConnector: true,
      });
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(result.current.isAgentBuilderAvailable).toBe(false);
    });

    it('returns false when agentBuilder is not available', () => {
      setupKibanaMock(undefined);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      expect(result.current.isAgentBuilderAvailable).toBe(false);
    });
  });

  describe('no advanced-setting gate', () => {
    it('wires up attachment sync, chat config and auto-open on a default deployment', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editor = createMockEditor(mockModel);

      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
          autoOpenAgentChat: true,
        })
      );

      await flushChatAccessCheck();

      const expected = expectedAttachment(INITIAL_YAML);
      expect(result.current.isAgentBuilderAvailable).toBe(true);
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(expected);
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(expectedChatConfig(expected));
      expect(agentBuilder.openChat).toHaveBeenCalled();
    });

    it('never reads a ui setting', async () => {
      setupKibanaMock(createMockAgentBuilder());
      const editor = createMockEditor(mockModel);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: editor },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      expect(useUiSettingMock).not.toHaveBeenCalled();
    });
  });

  describe('proposal telemetry conversation id', () => {
    const getOnProposalReceived = () => {
      const bridge = mockAttachmentBridge.mock.results.at(-1)?.value;
      return bridge.start.mock.calls.at(-1)[3].onProposalReceived;
    };

    it('reports the conversation id on a resumed conversation', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: createMockEditor(mockModel) },
          isEditorMounted: true,
        })
      );

      await flushChatAccessCheck();

      act(() => {
        agentBuilder.events.ui.activeConversation$.next({ id: 'conv-resumed' });
      });

      getOnProposalReceived()({ proposalId: 'proposal-1', toolId: 'edit-tool' });

      expect(mockTelemetry.reportAiProposalReceived).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: 'conv-resumed', proposalId: 'proposal-1' })
      );
    });
  });

  describe('attachment linking across the first save', () => {
    // The editor's own attachment id changes on save, so syncing under it adds
    // a second workflow.yaml attachment to the same conversation.
    const DRAFT_ID = 'draft-uuid';

    const workflowAttachment = (id: string, origin?: string): VersionedAttachment => ({
      id,
      type: WORKFLOW_YAML_ATTACHMENT_TYPE,
      versions: [],
      current_version: 1,
      origin,
    });

    const activeConversation = (attachments?: VersionedAttachment[]) =>
      ({
        id: 'conv-1',
        ...(attachments ? { conversation: { attachments } } : {}),
      }) as ActiveConversation;

    const renderSavedEditor = async (agentBuilder: ReturnType<typeof createMockAgentBuilder>) => {
      setupKibanaMock(agentBuilder);
      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: createMockEditor(mockModel) },
          isEditorMounted: true,
          workflowId: 'workflow-a',
        })
      );
      await flushChatAccessCheck();
    };

    it('adds nothing until a restored conversation reveals its attachment', async () => {
      // The sidebar restores this session's last conversation on open, so the
      // editor cannot know its attachment id at mount.
      const agentBuilder = createMockAgentBuilder();
      mockHasPersistedConversation.mockReturnValue(true);
      await renderSavedEditor(agentBuilder);

      expect(agentBuilder.addAttachment).not.toHaveBeenCalled();

      act(() => {
        agentBuilder.events.ui.activeConversation$.next(
          activeConversation([workflowAttachment(DRAFT_ID, 'workflow-a')])
        );
      });

      expect(agentBuilder.addAttachment).toHaveBeenCalledTimes(1);
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: DRAFT_ID })
      );
    });

    it('opens the chat without an attachment while a restored conversation loads', async () => {
      const agentBuilder = createMockAgentBuilder();
      mockHasPersistedConversation.mockReturnValue(true);
      setupKibanaMock(agentBuilder);
      const { result } = renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: createMockEditor(mockModel) },
          isEditorMounted: true,
          workflowId: 'workflow-a',
        })
      );
      await flushChatAccessCheck();

      act(() => result.current.openAgentChat());

      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({ attachments: [] })
      );
    });

    it('uses the fixed id for the very first sync after a save', async () => {
      // The editor pushes an attachment at mount, before the conversation
      // loads, so the id has to hold without consulting the conversation.
      const agentBuilder = createMockAgentBuilder();
      await renderSavedEditor(agentBuilder);

      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: ATTACHMENT_ID })
      );
      // The session tag still keys off the workflow, so the handoff holds.
      expect(agentBuilder.setChatConfig).toHaveBeenCalledWith(
        expect.objectContaining({ sessionTag: 'workflow-editor:workflow-a' })
      );
    });

    it('holds the sync until a bound conversation has loaded', async () => {
      const agentBuilder = createMockAgentBuilder();
      agentBuilder.events.ui.activeConversation$.next(activeConversation());
      await renderSavedEditor(agentBuilder);

      expect(agentBuilder.addAttachment).not.toHaveBeenCalled();

      act(() => {
        agentBuilder.events.ui.activeConversation$.next(
          activeConversation([workflowAttachment(DRAFT_ID, 'workflow-a')])
        );
      });

      expect(agentBuilder.addAttachment).toHaveBeenCalledTimes(1);
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: DRAFT_ID })
      );
    });

    it('reuses the draft attachment id when the conversation links it to this workflow', async () => {
      const agentBuilder = createMockAgentBuilder();
      await renderSavedEditor(agentBuilder);

      act(() => {
        agentBuilder.events.ui.activeConversation$.next(
          activeConversation([workflowAttachment(DRAFT_ID, 'workflow-a')])
        );
      });

      agentBuilder.addAttachment.mockClear();
      act(() => {
        mockModel.simulateContentChange('name: edited');
        jest.advanceTimersByTime(1000);
      });

      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: DRAFT_ID })
      );
    });

    it('links the create session attachment to the workflow after the first save', async () => {
      const agentBuilder = createMockAgentBuilder();
      await renderSavedEditor(agentBuilder);

      act(() => {
        // Added while the workflow was still unsaved, so it has no origin yet.
        agentBuilder.events.ui.activeConversation$.next(
          activeConversation([workflowAttachment(ATTACHMENT_ID)])
        );
      });

      expect(agentBuilder.updateAttachmentOrigin).toHaveBeenCalledWith(
        'conv-1',
        ATTACHMENT_ID,
        'workflow-a'
      );
    });

    it('does not re-link an attachment whose origin is already set', async () => {
      const agentBuilder = createMockAgentBuilder();
      await renderSavedEditor(agentBuilder);

      act(() => {
        agentBuilder.events.ui.activeConversation$.next(
          activeConversation([workflowAttachment(DRAFT_ID, 'workflow-a')])
        );
      });

      expect(agentBuilder.updateAttachmentOrigin).not.toHaveBeenCalled();
    });

    it('keeps its own attachment id when the conversation holds none', async () => {
      const agentBuilder = createMockAgentBuilder();
      await renderSavedEditor(agentBuilder);

      act(() => {
        agentBuilder.events.ui.activeConversation$.next(activeConversation([]));
      });

      agentBuilder.addAttachment.mockClear();
      act(() => {
        mockModel.simulateContentChange('name: edited');
        jest.advanceTimersByTime(1000);
      });

      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: ATTACHMENT_ID, origin: 'workflow-a' })
      );
    });
  });

  describe('read-only editor', () => {
    it('sends the read-only reason and re-syncs it when the reason changes', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editorRef = { current: createMockEditor(mockModel) };

      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: {
          editorRef,
          isEditorMounted: true,
          workflowId: 'workflow-a',
          readOnlyReason: 'executions_tab' as const,
        } as Parameters<typeof useAgentBuilderIntegration>[0],
      });
      await flushChatAccessCheck();

      expect(agentBuilder.addAttachment).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ readOnlyReason: 'executions_tab' }),
        })
      );

      agentBuilder.addAttachment.mockClear();
      rerender({
        editorRef,
        isEditorMounted: true,
        workflowId: 'workflow-a',
        readOnlyReason: undefined,
      });

      expect(agentBuilder.addAttachment).toHaveBeenCalledTimes(1);
      expect(agentBuilder.addAttachment.mock.calls[0][0].data.readOnlyReason).toBeUndefined();
    });

    it('holds proposals while it cannot apply them and shows them once it can', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editorRef = { current: createMockEditor(mockModel) };

      const onProposalDeferred = jest.fn();
      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: {
          editorRef,
          isEditorMounted: true,
          workflowId: 'workflow-a',
          canApplyProposals: false,
          onProposalDeferred,
        },
      });
      await flushChatAccessCheck();

      const bridge = mockAttachmentBridge.mock.results.at(-1)?.value;
      const startOptions = bridge.start.mock.calls[0][3];
      expect(startOptions.isReadOnly()).toBe(true);

      startOptions.onProposalDeferred();
      expect(onProposalDeferred).toHaveBeenCalledTimes(1);
      expect(bridge.applyDeferred).not.toHaveBeenCalled();

      rerender({
        editorRef,
        isEditorMounted: true,
        workflowId: 'workflow-a',
        canApplyProposals: true,
        onProposalDeferred,
      });

      expect(startOptions.isReadOnly()).toBe(false);
      expect(bridge.applyDeferred).toHaveBeenCalledTimes(1);
    });

    it('sends the Workflow tab YAML while the user is on the Executions tab', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editorRef = { current: createMockEditor(mockModel) };

      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: {
          editorRef,
          isEditorMounted: true,
          workflowId: 'workflow-a',
          readOnlyReason: 'executions_tab',
          workflowTabYaml: 'name: current',
        } as Parameters<typeof useAgentBuilderIntegration>[0],
      });
      await flushChatAccessCheck();

      expect(agentBuilder.addAttachment).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ yaml: 'name: current' }),
        })
      );

      agentBuilder.addAttachment.mockClear();
      rerender({
        editorRef,
        isEditorMounted: true,
        workflowId: 'workflow-a',
        workflowTabYaml: 'name: current',
      });

      expect(agentBuilder.addAttachment.mock.calls[0][0].data.yaml).toBe(INITIAL_YAML);
    });

    it('waits for the editor to show the workflow YAML before it shows a held proposal', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editorRef = { current: createMockEditor(mockModel) };
      const baseProps = { editorRef, isEditorMounted: true, workflowId: 'workflow-a' };

      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: { ...baseProps, canApplyProposals: false, workflowTabYaml: 'name: workflow' },
      });
      await flushChatAccessCheck();
      const bridge = mockAttachmentBridge.mock.results.at(-1)?.value;

      // The editor model still holds the execution YAML for one render.
      rerender({ ...baseProps, canApplyProposals: true, workflowTabYaml: 'name: workflow' });
      expect(bridge.applyDeferred).not.toHaveBeenCalled();

      act(() => {
        mockModel.simulateContentChange('name: workflow');
      });
      // Not inside the editor's value write, where `onChange` is muted.
      expect(bridge.applyDeferred).not.toHaveBeenCalled();

      act(() => {
        jest.runOnlyPendingTimers();
      });
      expect(bridge.applyDeferred).toHaveBeenCalledTimes(1);
    });

    it('suspends pending proposals while it cannot apply them and resumes them after', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);
      const editorRef = { current: createMockEditor(mockModel) };
      const baseProps = { editorRef, isEditorMounted: true, workflowId: 'workflow-a' };

      const { rerender } = renderHook((props) => useAgentBuilderIntegration(props), {
        initialProps: { ...baseProps, canApplyProposals: true },
      });
      await flushChatAccessCheck();
      const manager = mockProposalManager.mock.results.at(-1)?.value;
      const bridge = mockAttachmentBridge.mock.results.at(-1)?.value;
      bridge.hasDeferred.mockReturnValue(false);

      rerender({ ...baseProps, canApplyProposals: false });
      expect(manager.suspend).toHaveBeenCalledTimes(1);

      manager.hasSuspendedProposals.mockReturnValue(true);
      rerender({ ...baseProps, canApplyProposals: true });
      expect(manager.resume).toHaveBeenCalledTimes(1);
    });

    it('does not send diagnostics of the past run with the Workflow tab YAML', async () => {
      const agentBuilder = createMockAgentBuilder();
      setupKibanaMock(agentBuilder);

      renderHook(() =>
        useAgentBuilderIntegration({
          editorRef: { current: createMockEditor(mockModel) },
          isEditorMounted: true,
          workflowId: 'workflow-a',
          readOnlyReason: 'executions_tab',
          workflowTabYaml: 'name: current',
          validationErrors: [
            {
              id: 'schema-1',
              owner: 'yaml',
              ruleId: 'schemaViolation',
              severity: 'error',
              message: 'Error in the past run',
              startLineNumber: 1,
              startColumn: 1,
              endLineNumber: 1,
              endColumn: 2,
              hoverMessage: null,
            },
          ],
        })
      );
      await flushChatAccessCheck();

      expect(agentBuilder.addAttachment).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ yaml: 'name: current', clientDiagnostics: undefined }),
        })
      );
    });
  });
});
