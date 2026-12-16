/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux-v7';
import { v4 } from 'uuid';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { monaco } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import {
  WORKFLOW_YAML_ATTACHMENT_TYPE,
  type WorkflowEditorReadOnlyReason,
} from '@kbn/workflows/common/constants';
import type { WorkflowGraphSectionProposal } from '@kbn/workflows-ui';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import {
  applyYamlEdit,
  setAiAssisted,
} from '../../../../entities/workflows/store/workflow_detail/slice';
import type { AgentRoundOutcome } from '../../../../features/ai_integration';
import {
  AttachmentBridge,
  consumeSidebarRestoreFor,
  findLinkedWorkflowAttachment,
  hasPersistedConversation,
  ProposalManager,
  setActiveProposalManager,
  setLastCreateSessionId,
  setSidebarOpen,
  watchAgentRound,
  WORKFLOW_EDITOR_ATTACHMENT_ID,
} from '../../../../features/ai_integration';
import { isSectionOnlyProposal } from '../../../../features/ai_integration/is_section_only_proposal';
import { ProposalTracker } from '../../../../features/ai_integration/proposal_tracker';
import { useKibana } from '../../../../hooks/use_kibana';
import { useTelemetry } from '../../../../hooks/use_telemetry';

interface UseAgentBuilderIntegrationParams {
  editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | null>;
  isEditorMounted?: boolean;
  workflowId?: string;
  workflowName?: string;
  validationErrors?: YamlValidationResult[] | null;
  /** Why the editor cannot apply changes; undefined when the user can edit. */
  readOnlyReason?: WorkflowEditorReadOnlyReason;
  /**
   * False while the editor cannot take agent proposals. Proposals wait until
   * it turns true. Defaults to true.
   */
  canApplyProposals?: boolean;
  /** Called when a proposal arrives while `canApplyProposals` is false. */
  onProposalDeferred?: () => void;
  /**
   * YAML of the Workflow tab. On the Executions tab the agent gets it instead of
   * the past run's YAML, because proposals apply there. Held proposals wait
   * until the editor shows it.
   */
  workflowTabYaml?: string;
  /**
   * The latest document, read right before a proposal is shown. The editor can be hidden while
   * another view shows, and then its model trails the store: without this, a proposal would be
   * diffed against older text and replace the newest edit.
   */
  getLatestYaml?: () => string | undefined;
  /** Prompt from the agentic-first landing, sent when the chat auto-opens. */
  initialAgentMessage?: string;
  /** Attachments of that prompt (e.g. pasted images), added when the chat auto-opens. */
  initialAgentAttachments?: ConversationAttachment[];
  /**
   * Opens the sidebar on mount for an unsaved workflow. Set when the user
   * chose AI on the landing or remixed a library template.
   */
  autoOpenAgentChat?: boolean;
}

export interface OpenAgentChatOptions {
  initialMessage?: string;
  autoSendInitialMessage?: boolean;
  /**
   * Required for `initialMessage` to take effect: Agent Builder ignores
   * initial messages when restoring a persisted conversation.
   */
  newConversation?: boolean;
  /** Section to review in the graph when this new conversation proposes a change. */
  sectionName?: string;
  // Internal: auto-open path from the mount effect. Tags the chat-opened /
  // session-completed events with `autoOpened: true` so analysts can filter
  // out non-deliberate opens when measuring engagement.
  isAutoOpen?: boolean;
  /** Added to the chat next to the workflow attachment. */
  attachments?: ConversationAttachment[];
  /**
   * Called once when the round this chat starts settles. Needs `newConversation`, which is
   * what tells the round's conversation from the one that was open. Starting another chat
   * with this option settles the previous one as `ended`.
   */
  onRoundSettled?: (outcome: AgentRoundOutcome) => void;
}

interface UseAgentBuilderIntegrationReturn {
  openAgentChat: (options?: OpenAgentChatOptions) => void;
  isAgentBuilderAvailable: boolean;
  proposalManager: ProposalManager | null;
  sectionProposal?: WorkflowGraphSectionProposal;
}

const ATTACHMENT_SYNC_DEBOUNCE_TIME = 500;

const WORKFLOW_EDITOR_GREETING = i18n.translate('workflows.agentBuilder.workflowEditorGreeting', {
  defaultMessage: 'What do you want to automate?',
});

export const useAgentBuilderIntegration = ({
  editorRef,
  isEditorMounted,
  workflowId,
  workflowName,
  validationErrors,
  readOnlyReason,
  canApplyProposals = true,
  onProposalDeferred,
  workflowTabYaml,
  getLatestYaml,
  initialAgentMessage,
  initialAgentAttachments,
  autoOpenAgentChat = false,
}: UseAgentBuilderIntegrationParams): UseAgentBuilderIntegrationReturn => {
  const { workflowsManagement, application, notifications } = useKibana().services;
  const agentBuilder = workflowsManagement?.agentBuilder;
  const hasShowPrivilege = application.capabilities.agentBuilder?.show === true;
  const telemetry = useTelemetry();
  const dispatch = useDispatch();
  const proposalManagerRef = useRef<ProposalManager | null>(null);
  const attachmentBridgeRef = useRef<AttachmentBridge | null>(null);
  const trackerRef = useRef<ProposalTracker | null>(null);
  const chatOpenedReportedRef = useRef(false);
  const sessionAutoOpenedRef = useRef(false);
  const conversationIdRef = useRef<string | undefined>(undefined);
  const syncAttachmentIdRef = useRef<string | undefined>(undefined);
  const attachmentTargetResolvedRef = useRef(true);
  const validationErrorsRef = useRef(validationErrors);
  validationErrorsRef.current = validationErrors;
  const readOnlyReasonRef = useRef(readOnlyReason);
  readOnlyReasonRef.current = readOnlyReason;
  const syncAttachmentRef = useRef<((yaml: string) => void) | null>(null);
  const canApplyProposalsRef = useRef(canApplyProposals);
  canApplyProposalsRef.current = canApplyProposals;
  const onProposalDeferredRef = useRef(onProposalDeferred);
  onProposalDeferredRef.current = onProposalDeferred;
  const workflowTabYamlRef = useRef(workflowTabYaml);
  workflowTabYamlRef.current = workflowTabYaml;
  const getLatestYamlRef = useRef(getLatestYaml);
  getLatestYamlRef.current = getLatestYaml;
  const executionsTabYaml = readOnlyReason === 'executions_tab' ? workflowTabYaml : undefined;
  const executionsTabYamlRef = useRef(executionsTabYaml);
  executionsTabYamlRef.current = executionsTabYaml;
  const chatRefHandle = useRef<{ close: () => void } | null>(null);
  const sectionChatRef = useRef<{
    name: string;
    previousConversationId?: string;
    conversationId?: string;
  }>();
  const [sectionProposal, setSectionProposal] = useState<WorkflowGraphSectionProposal>();
  const roundWatcherRef = useRef<{ end: () => void } | null>(null);
  const hasAutoOpenedRef = useRef(false);
  const unsavedWorkflowIdRef = useRef<string>(v4());
  const workflowNameRef = useRef(workflowName);
  workflowNameRef.current = workflowName;
  const [isChatAccessible, setIsChatAccessible] = useState(false);

  // Drives the chat session tag, which `carryConversationToWorkflow` rewrites
  // onto the saved workflow across the first save.
  const sessionId = workflowId ?? unsavedWorkflowIdRef.current;

  // Fixed, so saving a new workflow cannot move the attachment the conversation
  // is already writing into.
  const attachmentId = WORKFLOW_EDITOR_ATTACHMENT_ID;

  useEffect(() => {
    if (!agentBuilder || !hasShowPrivilege) {
      setIsChatAccessible(false);
      return;
    }

    let cancelled = false;

    void agentBuilder
      .getAgentBuilderAccess()
      .then((access) => {
        if (!cancelled) {
          setIsChatAccessible(access.hasRequiredLicense && access.hasLlmConnector);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsChatAccessible(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [agentBuilder, hasShowPrivilege]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!isEditorMounted || !editor || !agentBuilder || !hasShowPrivilege || !isChatAccessible) {
      return;
    }

    const tracker = new ProposalTracker();
    trackerRef.current = tracker;

    const sessionType = workflowId ? 'edit' : 'create';

    const manager = new ProposalManager();
    let proposalSection: string | undefined;
    const updateSectionProposal = (): boolean => {
      const before = proposalSection ? manager.getOriginalContent() : undefined;
      const after = proposalSection ? manager.getCurrentContent() : undefined;
      if (
        !proposalSection ||
        !manager.hasPendingProposals() ||
        before === undefined ||
        after === undefined ||
        !isSectionOnlyProposal(before, after, proposalSection)
      ) {
        setSectionProposal(undefined);
        return false;
      }

      setSectionProposal({
        sectionName: proposalSection,
        onAccept: () => manager.acceptAll(),
        onReject: () => {
          manager.rejectAll();
          const yaml = manager.getCurrentContent();
          if (yaml !== undefined) dispatch(applyYamlEdit(yaml));
        },
      });
      return true;
    };
    manager.initialize(editor, {
      onDiffChange: updateSectionProposal,
      onHunkAccepted: () => {
        dispatch(setAiAssisted(true));
        const pending = tracker.getAllRecords().find((r) => r.status === 'pending');
        if (pending) {
          tracker.updateStatus(pending.proposalId, 'accepted');
          telemetry.reportAiProposalResolved({
            workflowId,
            conversationId: conversationIdRef.current,
            proposalId: pending.proposalId,
            resolution: 'accepted',
            toolId: pending.toolId,
            isBulkAction: false,
          });
        }
      },
      onHunkRejected: () => {
        const pending = tracker.getAllRecords().find((r) => r.status === 'pending');
        if (pending) {
          tracker.cascadeDecline(pending.proposalId);
          telemetry.reportAiProposalResolved({
            workflowId,
            conversationId: conversationIdRef.current,
            proposalId: pending.proposalId,
            resolution: 'rejected',
            toolId: pending.toolId,
            isBulkAction: false,
          });
        }
      },
      onAccept: ({ isBulkAction }) => {
        const pendingRecords = tracker.getAllRecords().filter((r) => r.status === 'pending');

        if (pendingRecords.length > 0) {
          dispatch(setAiAssisted(true));
        }

        for (const record of pendingRecords) {
          tracker.updateStatus(record.proposalId, 'accepted');

          telemetry.reportAiProposalResolved({
            workflowId,
            conversationId: conversationIdRef.current,
            proposalId: record.proposalId,
            resolution: 'accepted',
            toolId: record.toolId,
            isBulkAction,
          });
        }
      },
      onReject: ({ isBulkAction }) => {
        const pendingRecords = tracker.getAllRecords().filter((r) => r.status === 'pending');

        for (const record of pendingRecords) {
          tracker.cascadeDecline(record.proposalId);

          telemetry.reportAiProposalResolved({
            workflowId,
            conversationId: conversationIdRef.current,
            proposalId: record.proposalId,
            resolution: 'rejected',
            toolId: record.toolId,
            isBulkAction,
          });
        }
      },
    });

    proposalManagerRef.current = manager;
    setActiveProposalManager(manager);

    // Only set on the create route — the value is consumed by
    // `carryConversationToWorkflow` in the save thunk. Clearing here on
    // workflowId presence would race that consume after setWorkflow re-fires
    // this effect.
    if (!workflowId) {
      setLastCreateSessionId(sessionId);
    }

    const bridge = new AttachmentBridge();
    bridge.start(manager, editorRef, tracker, {
      activeConversation$: agentBuilder.events.ui.activeConversation$,
      getChatEvents$: agentBuilder.events.getChatEvents$.bind(agentBuilder.events),
      attachmentId,
      workflowId,
      isReadOnly: () => !canApplyProposalsRef.current,
      onProposalDeferred: () => onProposalDeferredRef.current?.(),
      beforeApply: () => {
        const model = editorRef.current?.getModel();
        const latest = getLatestYamlRef.current?.();
        if (model && latest !== undefined && model.getValue() !== latest) model.setValue(latest);
      },
      onProposalReceived: ({ proposalId, toolId }) => {
        const sectionChat = sectionChatRef.current;
        proposalSection =
          sectionChat?.conversationId && sectionChat.conversationId === conversationIdRef.current
            ? sectionChat.name
            : undefined;
        const canReviewInGraph = updateSectionProposal();
        if (canReviewInGraph) {
          const yaml = manager.getCurrentContent();
          if (yaml !== undefined) dispatch(applyYamlEdit(yaml));
        } else if (proposalSection && manager.hasPendingProposals()) {
          notifications.toasts.addWarning(
            i18n.translate('workflows.agentBuilder.sectionProposalRequiresYamlDescription', {
              defaultMessage: 'Review the full AI proposal in the YAML view.',
            })
          );
        }
        telemetry.reportAiProposalReceived({
          workflowId,
          conversationId: conversationIdRef.current,
          proposalId,
          toolId,
          sessionType,
        });
      },
    });
    attachmentBridgeRef.current = bridge;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__wfTestBridge = {
      injectYamlChange: (afterYaml: string) => bridge.injectYamlChange(afterYaml),
      getEditorValue: () => editorRef.current?.getModel()?.getValue() ?? '',
      revealNextProposal: () => {
        const hunks = manager.getDiffHunks();
        if (hunks.length > 0 && editorRef.current) {
          editorRef.current.setPosition({ lineNumber: hunks[0].modifiedStartLine, column: 1 });
          editorRef.current.revealLineInCenter(hunks[0].modifiedStartLine);
        }
      },
    };

    const buildAttachment = (editorYaml: string) =>
      buildWorkflowAttachment({
        yaml: executionsTabYamlRef.current ?? editorYaml,
        attachmentId: syncAttachmentIdRef.current ?? attachmentId,
        workflowId,
        workflowName: workflowNameRef.current,
        // Editor diagnostics describe the past run's YAML, not the one sent here.
        diagnostics:
          executionsTabYamlRef.current === undefined
            ? serializeClientDiagnostics(validationErrorsRef.current)
            : undefined,
        readOnlyReason: readOnlyReasonRef.current,
      });

    const unsubAllResolved = tracker.onAllResolved(() => {
      const yaml = editorRef.current?.getModel()?.getValue();
      if (yaml) {
        agentBuilder.addAttachment(buildAttachment(yaml));
      }
    });

    const syncAttachment = (yaml: string) => {
      if (!attachmentTargetResolvedRef.current) return;
      const attachment = buildAttachment(yaml);
      agentBuilder.setChatConfig({
        sessionTag: `workflow-editor:${sessionId}`,
        greetingMessage: WORKFLOW_EDITOR_GREETING,
        attachments: [attachment],
      });
      agentBuilder.addAttachment(attachment);
    };
    syncAttachmentRef.current = syncAttachment;

    // The sidebar restores this session's last conversation, which may already
    // hold the attachment to write into. Adding one before it loads makes a
    // second.
    attachmentTargetResolvedRef.current = !hasPersistedConversation(sessionId);
    let originLinkRequested = false;

    // The chat UI publishes the conversation for every surface it renders, and
    // mints the id before the first request, so this covers new and resumed
    // conversations alike.
    const activeConversationSub = agentBuilder.events.ui.activeConversation$.subscribe(
      (activeConversation) => {
        // `null` means no chat surface is bound, which says nothing about the
        // conversation the sidebar will restore.
        if (!activeConversation) return;
        if (activeConversation.id) {
          conversationIdRef.current = activeConversation.id;
          const sectionChat = sectionChatRef.current;
          if (
            sectionChat &&
            !sectionChat.conversationId &&
            activeConversation.id !== sectionChat.previousConversationId
          ) {
            sectionChat.conversationId = activeConversation.id;
          }
        }

        if (activeConversation.id && !activeConversation.conversation) {
          attachmentTargetResolvedRef.current = false;
          return;
        }

        const linked = findLinkedWorkflowAttachment({
          attachments: activeConversation.conversation?.attachments,
          attachmentId,
          workflowId,
        });
        const previousAttachmentId = syncAttachmentIdRef.current ?? attachmentId;
        const linkedAttachmentChanged = linked !== undefined && linked.id !== previousAttachmentId;
        if (linked) {
          if (linkedAttachmentChanged) {
            agentBuilder.removeAttachment(previousAttachmentId);
          }
          syncAttachmentIdRef.current = linked.id;
          bridge.setAttachmentId(linked.id);
        }

        if (!attachmentTargetResolvedRef.current || linkedAttachmentChanged) {
          attachmentTargetResolvedRef.current = true;
          const yaml = editorRef.current?.getModel()?.getValue();
          if (yaml !== undefined) syncAttachment(yaml);
        }

        // A create-session attachment predates the workflow, so nothing has
        // pointed it at one yet.
        const conversationId = activeConversation.id;
        if (!conversationId || !workflowId || originLinkRequested) return;
        if (!linked || linked.origin === workflowId) return;
        originLinkRequested = true;
        void agentBuilder
          .updateAttachmentOrigin(conversationId, linked.id, workflowId)
          .catch(() => {
            originLinkRequested = false;
          });
      }
    );

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let modelListener: monaco.IDisposable | null = null;
    const model = editor.getModel();
    if (model) {
      syncAttachment(model.getValue());

      modelListener = model.onDidChangeContent(() => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          syncAttachment(model.getValue());
        }, ATTACHMENT_SYNC_DEBOUNCE_TIME);
      });
    }

    return () => {
      if (chatOpenedReportedRef.current) {
        const records = tracker.getAllRecords();
        telemetry.reportWorkflowAiSessionCompleted({
          sessionType,
          workflowId,
          conversationId: conversationIdRef.current,
          proposalsAccepted: records.filter((r) => r.status === 'accepted').length,
          proposalsDeclined: records.filter((r) => r.status === 'declined').length,
          proposalsPending: records.filter((r) => r.status === 'pending').length,
          autoOpened: sessionAutoOpenedRef.current,
        });
      }
      chatOpenedReportedRef.current = false;
      sessionAutoOpenedRef.current = false;
      conversationIdRef.current = undefined;
      syncAttachmentIdRef.current = undefined;
      attachmentTargetResolvedRef.current = true;

      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      modelListener?.dispose();
      syncAttachmentRef.current = null;
      activeConversationSub.unsubscribe();
      // Don't close the sidebar here — this runs on every deps change
      // (including the workflowId flip after Save). Close lives in the
      // unmount-only effect below.
      agentBuilder.clearChatConfig();
      bridge.stop();
      attachmentBridgeRef.current = null;
      setActiveProposalManager(null);
      manager.dispose();
      proposalManagerRef.current = null;
      unsubAllResolved();
      tracker.clearAll();
      trackerRef.current = null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).__wfTestBridge;
    };
  }, [
    isEditorMounted,
    editorRef,
    agentBuilder,
    hasShowPrivilege,
    isChatAccessible,
    attachmentId,
    sessionId,
    workflowId,
    telemetry,
    dispatch,
    notifications,
  ]);

  // Proposals are diffed against the editor content, so they pause while the
  // editor shows a past execution and come back with the Workflow tab YAML.
  useEffect(() => {
    const bridge = attachmentBridgeRef.current;
    const manager = proposalManagerRef.current;
    const model = editorRef.current?.getModel();
    if (!bridge || !manager || !model) return;

    if (!canApplyProposals) {
      manager.suspend();
      return;
    }
    if (!bridge.hasDeferred() && !manager.hasSuspendedProposals()) return;

    const showProposals = () => {
      manager.resume();
      bridge.applyDeferred();
    };
    if (workflowTabYaml === undefined || model.getValue() === workflowTabYaml) {
      showProposals();
      return;
    }
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    const listener = model.onDidChangeContent(() => {
      if (model.getValue() !== workflowTabYaml) return;
      listener.dispose();
      // Editing the model inside its own change event is a nested edit, and the
      // code editor mutes `onChange` during its value write. Apply after the event.
      showTimer = setTimeout(showProposals);
    });
    return () => {
      listener.dispose();
      clearTimeout(showTimer);
    };
  }, [canApplyProposals, workflowTabYaml, editorRef]);

  const openAgentChat = useCallback(
    (options?: OpenAgentChatOptions) => {
      if (!agentBuilder || !isChatAccessible) {
        return;
      }

      if (options?.sectionName && proposalManagerRef.current?.hasPendingProposals()) {
        notifications.toasts.addWarning(
          i18n.translate(
            'workflows.agentBuilder.resolveProposalBeforeGeneratingSectionDescription',
            {
              defaultMessage: 'Review the pending AI proposal before generating another section.',
            }
          )
        );
        options.onRoundSettled?.('ended');
        return;
      }

      if (options?.newConversation) {
        sectionChatRef.current = options.sectionName
          ? { name: options.sectionName, previousConversationId: conversationIdRef.current }
          : undefined;
      }

      const currentYaml =
        executionsTabYaml ??
        (options?.sectionName ? workflowTabYamlRef.current : undefined) ??
        editorRef.current?.getModel()?.getValue() ??
        '';
      // A new conversation has no restored attachment to wait for, so attach the YAML now.
      // Otherwise the active-conversation subscription adds it once it knows which
      // conversation this session shares.
      const shouldAttachNow =
        attachmentTargetResolvedRef.current || options?.newConversation === true;

      // Watch before opening: the chat binds its conversation as it opens.
      roundWatcherRef.current?.end();
      roundWatcherRef.current = null;
      const { onRoundSettled } = options ?? {};
      const roundWatcher =
        onRoundSettled && options?.newConversation
          ? watchAgentRound({
              activeConversation$: agentBuilder.events.ui.activeConversation$,
              getChatEvents$: agentBuilder.events.getChatEvents$.bind(agentBuilder.events),
              previousConversationId: conversationIdRef.current,
              onSettled: onRoundSettled,
            })
          : null;
      roundWatcherRef.current = roundWatcher;

      const { chatRef } = agentBuilder.openChat({
        sessionTag: `workflow-editor:${sessionId}`,
        greetingMessage: WORKFLOW_EDITOR_GREETING,
        initialMessage: options?.initialMessage,
        autoSendInitialMessage: options?.autoSendInitialMessage,
        newConversation: options?.newConversation,
        attachments: [
          ...(options?.attachments ?? []),
          ...(shouldAttachNow
            ? [
                buildWorkflowAttachment({
                  yaml: currentYaml,
                  attachmentId: syncAttachmentIdRef.current ?? attachmentId,
                  workflowId,
                  workflowName,
                  diagnostics:
                    executionsTabYaml === undefined
                      ? serializeClientDiagnostics(validationErrors)
                      : undefined,
                  readOnlyReason,
                }),
              ]
            : []),
        ],
        onClose: () => {
          setSidebarOpen(false);
          roundWatcher?.end();
        },
      });
      chatRefHandle.current = chatRef;
      setSidebarOpen(true);

      if (!chatOpenedReportedRef.current) {
        sessionAutoOpenedRef.current = options?.isAutoOpen === true;
        telemetry.reportWorkflowAiChatOpened({
          entryPoint: 'workflow_editor',
          sessionType: workflowId ? 'edit' : 'create',
          workflowId,
          autoOpened: sessionAutoOpenedRef.current,
        });
        chatOpenedReportedRef.current = true;
      }
    },
    [
      agentBuilder,
      isChatAccessible,
      editorRef,
      attachmentId,
      sessionId,
      workflowId,
      workflowName,
      validationErrors,
      readOnlyReason,
      executionsTabYaml,
      telemetry,
      notifications,
    ]
  );

  // The model listener misses changes that leave the editor content as is, such
  // as a tab switch. Re-sync so the agent sees the current state.
  const isFirstStateSyncRef = useRef(true);
  useEffect(() => {
    if (isFirstStateSyncRef.current) {
      isFirstStateSyncRef.current = false;
      return;
    }
    const yaml = editorRef.current?.getModel()?.getValue();
    if (yaml !== undefined) syncAttachmentRef.current?.(yaml);
  }, [readOnlyReason, executionsTabYaml, editorRef]);

  // Auto-open only on an unsaved workflow that asked for it, or on a saved
  // workflow whose sidebar the save thunk requested we restore. Plain /create
  // never auto-opens. Never on an existing workflow the user navigated to directly. Guarded
  // per-mount so a manual close stays.
  useEffect(() => {
    if (!isEditorMounted || !agentBuilder || !isChatAccessible) return;
    if (hasAutoOpenedRef.current) return;

    const shouldRestoreForSavedWorkflow =
      workflowId != null && consumeSidebarRestoreFor(workflowId);

    const shouldOpenForNewWorkflow = workflowId == null && autoOpenAgentChat;

    if (!shouldOpenForNewWorkflow && !shouldRestoreForSavedWorkflow) return;

    hasAutoOpenedRef.current = true;
    openAgentChat({
      isAutoOpen: true,
      initialMessage: initialAgentMessage,
      autoSendInitialMessage: Boolean(initialAgentMessage),
      attachments: initialAgentAttachments,
    });
  }, [
    isEditorMounted,
    agentBuilder,
    isChatAccessible,
    workflowId,
    openAgentChat,
    initialAgentMessage,
    initialAgentAttachments,
    autoOpenAgentChat,
  ]);

  // Close the sidebar on unmount (leaving the workflow scope). Empty deps so
  // it does not fire on prop changes. `application.navigateToApp` remounts
  // the tree, so create → detail also fires this — the save thunk handles
  // that case via `requestSidebarRestore`.
  useEffect(() => {
    return () => {
      roundWatcherRef.current?.end();
      roundWatcherRef.current = null;
      chatRefHandle.current?.close();
      chatRefHandle.current = null;
      setSidebarOpen(false);
    };
  }, []);

  return {
    openAgentChat,
    isAgentBuilderAvailable: agentBuilder != null && isChatAccessible,
    proposalManager: proposalManagerRef.current,
    sectionProposal,
  };
};

const serializeClientDiagnostics = (
  errors: YamlValidationResult[] | null | undefined
): Array<{ severity: string; message: string; source: string }> | undefined => {
  if (!errors || errors.length === 0) return undefined;
  const relevant = errors.filter(
    (e): e is YamlValidationResult & { severity: 'error' | 'warning'; message: string } =>
      (e.severity === 'error' || e.severity === 'warning') && e.message != null
  );
  if (relevant.length === 0) return undefined;
  return relevant.map((e) => ({
    severity: e.severity,
    message: e.message,
    source: e.owner,
  }));
};

const buildWorkflowAttachment = ({
  yaml,
  attachmentId,
  workflowId,
  workflowName,
  diagnostics,
  readOnlyReason,
}: {
  yaml: string;
  attachmentId: string;
  workflowId?: string;
  workflowName?: string;
  diagnostics: ReturnType<typeof serializeClientDiagnostics>;
  readOnlyReason?: WorkflowEditorReadOnlyReason;
}) => ({
  id: attachmentId,
  type: WORKFLOW_YAML_ATTACHMENT_TYPE,
  // Lets a later session find this attachment. A workflow being created has no
  // id yet; `updateAttachmentOrigin` links it after the first save.
  ...(workflowId ? { origin: workflowId } : {}),
  data: {
    yaml,
    workflowId,
    name: workflowName,
    clientDiagnostics: diagnostics,
    readOnlyReason,
  },
});
