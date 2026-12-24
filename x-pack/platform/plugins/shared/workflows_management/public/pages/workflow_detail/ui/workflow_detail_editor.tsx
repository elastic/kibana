/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiToolTip,
  useEuiShadow,
} from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux-v7';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import type { monaco } from '@kbn/monaco';
import { isMac } from '@kbn/shared-ux-utility';
import { WORKFLOWS_UI_EXECUTION_GRAPH_SETTING_ID } from '@kbn/workflows';
import type { WorkflowGraphSectionProposal } from '@kbn/workflows-ui';
import {
  preloadWorkflowGraphCanvas,
  ReactFlowProvider,
  useWorkflowsCapabilities,
  WorkflowDetailBottomBar,
} from '@kbn/workflows-ui';
import { useContextOverrideData } from './use_context_override_data';
import { useRunWorkflowWithConfirmation } from './use_run_workflow_with_confirmation';
import { WorkflowDetailConnectorFlyout } from './workflow_detail_connector_flyout';
import { WORKFLOWS_DOCUMENTATION_URL } from '../../../../common';
import { useWorkflowActions } from '../../../entities/workflows/model/use_workflow_actions';
import {
  selectFocusedStepId,
  selectFocusedTriggerId,
  selectIsExecutionsTab,
  selectIsSavingYaml,
  selectIsYamlSyntaxValid,
  selectWorkflow,
  selectWorkflowId,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  addTreeRun,
  openTestModalInEditor,
  openTestStepModalInEditor,
  setHighlightedStepId,
  setIsTestModalOpen,
  setTestStepModalOpenStepId,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { ExecutionGraph } from '../../../features/debug_graph/execution_graph';
import type { SectionAiRequest } from '../../../features/workflow_visual_editor';
import { useKibana } from '../../../hooks/use_kibana';
import { useWorkflowEditorReadOnly } from '../../../hooks/use_workflow_editor_read_only';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';
import { useWorkflowsExperimentalUiSetting } from '../../../hooks/use_workflows_experimental_ui_setting';
import {
  getStoredHideControlsMenu,
  setStoredHideControlsMenu,
} from '../../../lib/workflow_editor_preferences';
import { getTestRunTooltipContent } from '../../../shared/ui';
import { EditorSettingsPopover } from '../../../widgets/workflow_yaml_editor/ui/editor_settings_popover';
import {
  type ExtraAction,
  ExtraActionsBar,
} from '../../../widgets/workflow_yaml_editor/ui/extra_actions_bar';
import type { OpenAgentChatOptions } from '../../../widgets/workflow_yaml_editor/ui/hooks/use_agent_builder_integration';
import { KeyboardShortcutsPopover } from '../../../widgets/workflow_yaml_editor/ui/keyboard_shortcuts_popover';

const WorkflowYAMLEditor = React.lazy(() =>
  import('../../../widgets/workflow_yaml_editor').then((module) => ({
    default: module.WorkflowYAMLEditor,
  }))
);

const WorkflowVisualEditor = React.lazy(() =>
  Promise.all([
    import('../../../features/workflow_visual_editor'),
    // The editor renders the canvas, a lazy chunk of its own: fetch it alongside the editor chunk
    // instead of after it. A failed preload is harmless, the canvas requests its chunk again.
    preloadWorkflowGraphCanvas().catch(() => undefined),
  ]).then(([module]) => ({ default: module.WorkflowVisualEditor }))
);

interface WorkflowDetailEditorProps {
  highlightDiff?: boolean;
  onAgentProposalHeld?: () => void;
  /** Prompt from the agentic-first landing, sent when the chat auto-opens. */
  initialAgentMessage?: string;
  /** Attachments of that prompt (e.g. pasted images). */
  initialAgentAttachments?: ConversationAttachment[];
  /** Opens the Agent Builder sidebar on mount for an unsaved workflow. */
  autoOpenAgentChat?: boolean;
}

export const WorkflowDetailEditor = React.memo<WorkflowDetailEditorProps>((props) => {
  const {
    highlightDiff,
    onAgentProposalHeld,
    initialAgentMessage,
    initialAgentAttachments,
    autoOpenAgentChat,
  } = props;
  const styles = useMemoCss(componentStyles);
  const readOnlyBadgeShadow = useEuiShadow('xl');
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const openActionsRef = useRef<(() => void) | null>(null);
  const agentChatRef = useRef<((options?: OpenAgentChatOptions) => void) | null>(null);
  const [isAgentChatAvailable, setIsAgentChatAvailable] = useState(false);
  const [sectionProposal, setSectionProposal] = useState<WorkflowGraphSectionProposal>();

  // "Hide controls menu" toggle (settings popover). When ON the bottom bar
  // auto-collapses to the small pill after 5s; when OFF it stays expanded.
  // Persisted in localStorage so the choice sticks across reloads.
  const [hideControlsMenu, setHideControlsMenu] = useState<boolean>(
    () => getStoredHideControlsMenu() ?? false
  );
  const handleHideControlsMenuChange = useCallback((next: boolean) => {
    setStoredHideControlsMenu(next);
    setHideControlsMenu(next);
  }, []);

  const dispatch = useDispatch();

  const workflowYaml = useSelector(selectYamlString) ?? '';
  const workflowId = useSelector(selectWorkflowId);
  const workflow = useSelector(selectWorkflow);
  const isExecutionsTab = useSelector(selectIsExecutionsTab);
  const isReadOnly = useWorkflowEditorReadOnly();
  const isSyntaxValid = useSelector(selectIsYamlSyntaxValid);
  const isSaving = useSelector(selectIsSavingYaml);
  const getContextOverrideData = useContextOverrideData();
  const { runIndividualStep } = useWorkflowActions();
  const { notifications } = useKibana().services;
  const { selectEditorRun } = useWorkflowUrlState();
  const { canExecuteWorkflow: hasExecutePrivilege } = useWorkflowsCapabilities();
  const canExecuteWorkflow = hasExecutePrivilege && workflow?.permissions?.execute !== false;
  const canTestStep = canExecuteWorkflow && workflow?.permissions?.edit !== false;

  const handleStepRun = useCallback(
    async (params: { stepId: string; actionType: string; stayInEditor?: boolean }) => {
      if (params.actionType !== 'run') {
        return;
      }

      // Guard: the run-step handler uses the draft workflow YAML and context, which
      // differ from the execution snapshot shown on the Executions tab. Bail out to
      // prevent running the wrong version.
      if (isExecutionsTab) {
        return;
      }

      if (!canTestStep) {
        return;
      }

      const contextOverrideData = getContextOverrideData(params.stepId);
      if (!contextOverrideData) {
        return;
      }

      if (!Object.keys(contextOverrideData.stepContext).length) {
        try {
          const response = await runIndividualStep.mutateAsync({
            workflowId,
            stepId: params.stepId,
            workflowYaml,
            contextOverride: {},
          });
          if (params.stayInEditor) {
            dispatch(
              addTreeRun({ executionId: response.workflowExecutionId, stepId: params.stepId })
            );
          } else {
            selectEditorRun(response.workflowExecutionId);
          }
        } catch (error) {
          const errorMessage =
            (error as { body?: { message?: string }; message?: string })?.body?.message ||
            (error as Error)?.message ||
            'An unexpected error occurred while running the step';
          notifications.toasts.addError(new Error(errorMessage), {
            title: i18n.translate('workflows.detail.submitStepRun.error', {
              defaultMessage: 'Failed to run step',
            }),
          });
        }
        return;
      }

      dispatch(
        params.stayInEditor
          ? openTestStepModalInEditor(params.stepId)
          : setTestStepModalOpenStepId(params.stepId)
      );
    },
    [
      isExecutionsTab,
      workflowId,
      getContextOverrideData,
      runIndividualStep,
      workflowYaml,
      selectEditorRun,
      dispatch,
      notifications.toasts,
      canTestStep,
    ]
  );

  const isExecutionGraphEnabled = useWorkflowsExperimentalUiSetting(
    WORKFLOWS_UI_EXECUTION_GRAPH_SETTING_ID
  );

  const { editorView, setEditorView, graphDirection, setGraphDirection } = useWorkflowUrlState();
  // The graph is available with the experimental features off too, where it is read only.
  const showGraph = editorView === 'graph';

  const focusedStepId = useSelector(selectFocusedStepId);
  const focusedTriggerId = useSelector(selectFocusedTriggerId);

  const handleEditorViewChange = useCallback(
    (next: 'yaml' | 'graph') => {
      // When switching to graph, focus it on whichever step or trigger block
      // the cursor is currently in — derived entirely from Redux state.
      if (next === 'graph') {
        const target = focusedTriggerId ?? focusedStepId;
        if (target) {
          dispatch(setHighlightedStepId({ stepId: target }));
        }
      }
      setEditorView(next);
    },
    [dispatch, focusedStepId, focusedTriggerId, setEditorView]
  );

  const askAgentToFillSection = useMemo(
    () =>
      isAgentChatAvailable
        ? ({ sectionName, message, onSettled }: SectionAiRequest) => {
            const openAgentChat = agentChatRef.current;
            if (!openAgentChat) {
              onSettled('ended');
              return;
            }
            openAgentChat({
              initialMessage: message,
              autoSendInitialMessage: true,
              // `initialMessage` only applies to a new conversation
              newConversation: true,
              sectionName,
              onRoundSettled: onSettled,
            });
          }
        : undefined,
    [isAgentChatAvailable]
  );

  const openTestModal = useCallback(() => {
    dispatch(setIsTestModalOpen(true));
  }, [dispatch]);

  // Reference-tree runs: the unsaved-changes confirmation is skipped on purpose, the user is
  // mid-edit and the run uses their draft, like the step run does.
  const handleRunWorkflowInEditor = useCallback(() => {
    dispatch(openTestModalInEditor());
  }, [dispatch]);

  const canRunStepDirectly = useCallback(
    (stepId: string) => Object.keys(getContextOverrideData(stepId)?.stepContext ?? {}).length === 0,
    [getContextOverrideData]
  );

  const { handleRunClick: handleRunClickWithUnsavedCheck, runConfirmationModal } =
    useRunWorkflowWithConfirmation(openTestModal);

  const runWorkflowTooltipContent = useMemo(
    () =>
      getTestRunTooltipContent({
        isExecutionsTab,
        isValid: Boolean(isSyntaxValid),
        canRunWorkflow: hasExecutePrivilege,
        hasWorkflowAccess: workflow?.permissions?.execute !== false,
        isSaving: Boolean(isSaving),
      }),
    [isExecutionsTab, isSyntaxValid, hasExecutePrivilege, workflow, isSaving]
  );

  const runDisabled =
    isExecutionsTab ||
    !canExecuteWorkflow ||
    !isSyntaxValid ||
    isSaving ||
    Boolean(sectionProposal);

  const testWorkflowButton = useMemo(
    () => (
      <EuiToolTip content={runWorkflowTooltipContent}>
        <EuiButton
          color="success"
          iconType="play"
          size="m"
          onClick={handleRunClickWithUnsavedCheck}
          isDisabled={runDisabled}
          data-test-subj="workflowBottomBarRunButton"
        >
          {i18n.translate('workflows.workflowDetailEditor.runWorkflow', {
            defaultMessage: 'Run workflow',
          })}
        </EuiButton>
      </EuiToolTip>
    ),
    [runWorkflowTooltipContent, handleRunClickWithUnsavedCheck, runDisabled]
  );

  const testWorkflowButtonCompact = useMemo(
    () => (
      <EuiToolTip content={runWorkflowTooltipContent} disableScreenReaderOutput>
        <EuiButtonIcon
          color="success"
          display="base"
          iconType="play"
          size="s"
          onClick={handleRunClickWithUnsavedCheck}
          disabled={runDisabled}
          aria-label={i18n.translate('workflows.workflowDetailEditor.runWorkflow', {
            defaultMessage: 'Run workflow',
          })}
          data-test-subj="workflowBottomBarRunButtonCompact"
        />
      </EuiToolTip>
    ),
    [runWorkflowTooltipContent, handleRunClickWithUnsavedCheck, runDisabled]
  );

  // Shared Actions menu + Documentation controls for both Graph and YAML views.
  const yamlActionsSlot = useMemo(() => {
    const documentationLabel = i18n.translate(
      'workflows.workflowDetailEditor.tools.documentation',
      {
        defaultMessage: 'Documentation',
      }
    );

    const commandKey = isMac ? '⌘' : 'Ctrl';
    const actionsMenuLabel = i18n.translate('workflows.workflowDetailEditor.tools.actionsMenu', {
      defaultMessage: 'Actions menu',
    });
    const actions: ExtraAction[] = [
      {
        id: 'actions-menu',
        content: (
          <EuiToolTip content={`${actionsMenuLabel} (${commandKey}+K)`}>
            <EuiButtonIcon
              iconType="plus"
              color="text"
              size="s"
              onClick={() => openActionsRef.current?.()}
              aria-label={actionsMenuLabel}
              data-test-subj="workflowBottomBarActionsMenu"
            />
          </EuiToolTip>
        ),
        showInReadOnly: false,
      },
      {
        id: 'documentation',
        content: (
          <EuiToolTip
            content={
              <span
                css={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                {documentationLabel}
                <EuiIcon type="external" size="s" aria-hidden />
              </span>
            }
            disableScreenReaderOutput
          >
            <EuiButtonIcon
              iconType="documentation"
              href={WORKFLOWS_DOCUMENTATION_URL}
              target="_blank"
              color="text"
              size="s"
              aria-label={documentationLabel}
              data-test-subj="workflowBottomBarDocumentation"
            />
          </EuiToolTip>
        ),
        showInReadOnly: true,
      },
    ];

    // The Actions menu drives the YAML editor, which is hidden in graph view; only the
    // documentation link stays there.
    return <ExtraActionsBar actions={actions} isReadOnly={isReadOnly || showGraph} />;
  }, [isReadOnly, showGraph]);

  const toolsSlot = useMemo(
    () => (
      <EuiFlexGroup alignItems="center" gutterSize="none" responsive={false} wrap={false}>
        <EuiFlexItem grow={false}>
          <KeyboardShortcutsPopover isReadOnly={isReadOnly} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EditorSettingsPopover
            editorRef={editorRef}
            graphDirection={graphDirection}
            onGraphDirectionChange={setGraphDirection}
            hideControlsMenu={hideControlsMenu}
            onHideControlsMenuChange={handleHideControlsMenuChange}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
    [graphDirection, handleHideControlsMenuChange, hideControlsMenu, isReadOnly, setGraphDirection]
  );

  // Mount the graph on first open and keep it alive so YAML↔graph toggles are
  // instant (no remount / Suspense flash / fade).
  const [renderGraph, setRenderGraph] = useState(showGraph);
  // The floating bottom bar would otherwise cover the validation panel docked under the YAML editor.
  const [validationPanelHeight, setValidationPanelHeight] = useState(0);
  useEffect(() => {
    if (showGraph) setRenderGraph(true);
  }, [showGraph]);

  return (
    <ReactFlowProvider>
      <EuiFlexGroup gutterSize="none" style={{ height: '100%' }}>
        <EuiFlexItem css={styles.yamlEditor} data-test-subj="workflowDetailEditor">
          {/*
           * Two peer layers, both absolutely positioned inside the
           * position:relative yamlEditor flex item:
           *  - Layer 1 (YAML): always mounted so validation keeps running.
           *  - Layer 2 (Graph): mounted after first visit; toggled via visibility.
           * The bottom bar floats (position:absolute) and overlays both layers.
           */}
          <div css={[styles.editorLayer, styles.yamlLayer]} {...(showGraph ? { inert: '' } : {})}>
            <React.Suspense fallback={<EuiLoadingSpinner />}>
              <WorkflowYAMLEditor
                highlightDiff={highlightDiff}
                onStepRun={handleStepRun}
                editorRef={editorRef}
                isActive={!showGraph}
                hideEditorTools
                onValidationPanelHeightChange={setValidationPanelHeight}
                openActionsRef={openActionsRef}
                onToggleEditorMode={() => handleEditorViewChange(showGraph ? 'yaml' : 'graph')}
                onAgentProposalHeld={onAgentProposalHeld}
                initialAgentMessage={initialAgentMessage}
                initialAgentAttachments={initialAgentAttachments}
                autoOpenAgentChat={autoOpenAgentChat}
                agentChatRef={agentChatRef}
                onAgentChatAvailabilityChange={setIsAgentChatAvailable}
                onSectionProposalChange={setSectionProposal}
              />
            </React.Suspense>
          </div>
          {renderGraph && (
            <div
              css={[
                styles.editorLayer,
                styles.graphLayer,
                showGraph ? styles.layerVisible : styles.layerHidden,
              ]}
              {...(showGraph ? {} : { inert: '' })}
            >
              <React.Suspense fallback={<EuiLoadingSpinner />}>
                <WorkflowVisualEditor
                  // Without the permission to test a step the visual editor offers no Run controls.
                  onStepRun={canTestStep ? handleStepRun : undefined}
                  onRunWorkflow={handleRunWorkflowInEditor}
                  canRunStepDirectly={canRunStepDirectly}
                  direction={graphDirection}
                  editorRef={editorRef}
                  onCreateSectionWithAi={askAgentToFillSection}
                  sectionProposal={sectionProposal}
                />
              </React.Suspense>
            </div>
          )}
          {isReadOnly && (
            <EuiBadge
              color="warning"
              css={[styles.readOnlyBadge, css(readOnlyBadgeShadow)]}
              data-test-subj="workflowEditorReadOnlyBadge"
            >
              {i18n.translate('workflows.workflowDetailEditor.readOnlyBadge', {
                defaultMessage: 'Read only',
              })}
            </EuiBadge>
          )}
          <WorkflowDetailBottomBar
            editorView={editorView}
            onEditorViewChange={handleEditorViewChange}
            yamlActionsSlot={yamlActionsSlot}
            toolsSlot={toolsSlot}
            testWorkflowButton={testWorkflowButton}
            testWorkflowButtonCompact={testWorkflowButtonCompact}
            disableAutoCollapse={!hideControlsMenu}
            bottomOffset={showGraph ? 0 : validationPanelHeight}
          />
        </EuiFlexItem>
        {isExecutionGraphEnabled && (
          <EuiFlexItem css={styles.visualEditor}>
            <React.Suspense fallback={<EuiLoadingSpinner />}>
              <ExecutionGraph />
            </React.Suspense>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>

      <WorkflowDetailConnectorFlyout editorRef={editorRef} />
      {runConfirmationModal}
    </ReactFlowProvider>
  );
});
WorkflowDetailEditor.displayName = 'WorkflowDetailEditor';

const componentStyles = {
  yamlEditor: css({
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  }),
  /** Absolutely-positioned peer layer shared by both the YAML and graph editors. */
  editorLayer: css({
    position: 'absolute',
    inset: 0,
    // display:flex so the YAML editor's internal flex:1 root stretches to fill
    display: 'flex',
    flexDirection: 'column',
  }),
  yamlLayer: css({
    zIndex: 0,
  }),
  graphLayer: ({ euiTheme }: UseEuiTheme) =>
    css({
      zIndex: 1,
      background: euiTheme.colors.backgroundBaseSubdued,
    }),
  layerVisible: css({
    opacity: 1,
    pointerEvents: 'auto',
  }),
  layerHidden: css({
    opacity: 0,
    pointerEvents: 'none',
  }),
  readOnlyBadge: ({ euiTheme }: UseEuiTheme) =>
    css({
      position: 'absolute',
      insetBlockStart: euiTheme.size.base,
      insetInlineStart: '50%',
      transform: 'translateX(-50%)',
      zIndex: 2,
      paddingInline: euiTheme.size.l,
    }),
  visualEditor: ({ euiTheme }: UseEuiTheme) =>
    css({
      flex: 1,
      overflow: 'hidden',
      borderLeft: `1px solid ${euiTheme.colors.borderBasePlain}`,
    }),
};
