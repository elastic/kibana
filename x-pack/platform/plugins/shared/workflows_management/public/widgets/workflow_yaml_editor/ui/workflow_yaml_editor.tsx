/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, useEuiTheme, useResizeObserver } from '@elastic/eui';
import { css } from '@emotion/react';
import classnames from 'classnames';
import throttle from 'lodash/throttle';
import type { SchemasSettings } from 'monaco-yaml';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux-v7';
import type { Document } from 'yaml';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { monaco, YAML_LANG_ID } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { isMac } from '@kbn/shared-ux-utility';
import { isTriggerType, WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import {
  WORKFLOW_MONACO_LAYOUT_OPTIONS,
  type WorkflowGraphSectionProposal,
  workflowsEditorChromeOverrides,
} from '@kbn/workflows-ui';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { ActionsMenuButton } from './actions_menu_button';
import {
  type StepLineRange,
  useAlertTriggerDecorations,
  useConnectorTypeDecorations,
  useFocusedStepDecoration,
  useLineDifferencesDecorations,
  useStepDecorationsInExecution,
  useStepDurationDecorations,
  useTriggerTypeDecorations,
  useWorkflowEventsOnDecorations,
  useWorkflowIdDecorations,
} from './decorations';
import { useBreakpointDecorations } from './decorations/use_breakpoint_decorations';
import { useServiceAccountDecorations } from './decorations/use_service_account_decorations';
import { EditorSettingsPopover } from './editor_settings_popover';
import type { ExtraAction } from './extra_actions_bar';
import { ExtraActionsBar } from './extra_actions_bar';
import {
  type OpenAgentChatOptions,
  useAgentBuilderIntegration,
} from './hooks/use_agent_builder_integration';
import { useFixWithAi } from './hooks/use_fix_with_ai';
import { useSectionCodeActions } from './hooks/use_section_code_actions';
import { useWorkflowYamlCompletionProvider } from './hooks/use_workflow_yaml_completion_provider';
import { KeyboardShortcutsPopover } from './keyboard_shortcuts_popover';
import { ServiceAccountEditorWidgets } from './service_accounts/service_account_editor_widgets';
import { StepActions } from './step_actions';
import { WorkflowStepMinimap } from './workflow_step_minimap';
import { WorkflowYamlValidationAccordion } from './workflow_yaml_validation_accordion';
import { useAvailableConnectors } from '../../../entities/connectors/model/use_available_connectors';
import type { StepInfo } from '../../../entities/workflows/store';
import {
  selectEditorFocusedStepInfo,
  selectEditorYamlDocument,
  selectSchema,
  setCursorPosition,
  setIsYamlSynced,
  setYamlString,
} from '../../../entities/workflows/store';
import {
  selectEditorWorkflowLookup,
  selectEditorYaml,
  selectEditorYamlLineCounter,
  selectExecution,
  selectHasChanges,
  selectHighlightedStepId,
  selectIsExecutionsTab,
  selectIsSaveInProgress,
  selectStepExecutions,
  selectWorkflow,
  selectWorkflowDefinition,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  HIGHLIGHTED_STEP_TRIGGER,
  setHasYamlSchemaValidationErrors,
  setIsTestModalOpen,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { ActionsMenuPopover, useWarmActionsMenu } from '../../../features/actions_menu_popover';
import type {
  ActionOptionData,
  EditorCommand,
  JumpToStepEntry,
} from '../../../features/actions_menu_popover/types';
import { useDisableWorkflowsConfirmation } from '../../../features/linked_rules/model/use_disable_workflows_confirmation';
import { useSaveYamlWithConfirmation } from '../../../features/linked_rules/model/use_save_yaml_with_confirmation';
import { useMonacoMarkersChangedInterceptor } from '../../../features/validate_workflow_yaml/lib/use_monaco_markers_changed_interceptor';
import { useYamlValidation } from '../../../features/validate_workflow_yaml/lib/use_yaml_validation';
import { useWorkflowJsonSchema } from '../../../features/validate_workflow_yaml/model/use_workflow_json_schema';
import { useKibana } from '../../../hooks/use_kibana';
import { useWorkflowEditorReadOnlyReason } from '../../../hooks/use_workflow_editor_read_only';
import { useWorkflowsExperimentalUiSetting } from '../../../hooks/use_workflows_experimental_ui_setting';
import { UnsavedChangesPrompt, YamlEditor } from '../../../shared/ui';
import { triggerSchemas } from '../../../trigger_schemas';
import { interceptMonacoYamlProvider } from '../lib/autocomplete/intercept_monaco_yaml_provider';
import type { ExecutionContext } from '../lib/execution_context/build_execution_context';
import { buildExecutionContext } from '../lib/execution_context/build_execution_context';
import { useLazyStepExecutionFetcher } from '../lib/execution_context/use_lazy_step_execution_fetcher';
import { setStabilityBadgeThemeContext } from '../lib/get_stability_note';
import { interceptMonacoYamlHoverProvider } from '../lib/hover/intercept_monaco_yaml_hover_provider';
import {
  ElasticsearchMonacoConnectorHandler,
  FlowControlMonacoStepHandler,
  GenericMonacoConnectorHandler,
  HttpMonacoConnectorStepHandler,
  KibanaMonacoConnectorHandler,
  WorkflowAwaitExecutionsMonacoConnectorHandler,
  WorkflowExecuteMonacoConnectorHandler,
} from '../lib/monaco_connectors';
import { CustomMonacoStepHandler } from '../lib/monaco_connectors/custom_monaco_step_handler';
import {
  registerMonacoConnectorHandler,
  registerUnifiedHoverProvider,
} from '../lib/monaco_providers';
import { registerWorkflowDefinitionProvider } from '../lib/monaco_providers/workflow_definition_provider';
import { insertStepSnippet } from '../lib/snippets/insert_step_snippet';
import { insertTriggerSnippet } from '../lib/snippets/insert_trigger_snippet';
import { STEP_FRAGMENT_SCHEMA_FILE_MATCH_EXCLUSION } from '../lib/step_fragment/step_fragment_models';
import { useInactiveDebouncedValue } from '../lib/use_inactive_debounced_value';
import { useRegisterHoverCommands } from '../lib/use_register_hover_commands';
import { useRegisterKeyboardCommands } from '../lib/use_register_keyboard_commands';
import { navigateToErrorPosition } from '../lib/utils';
import { MINIMAP_HIDE_BREAKPOINT_PX, MINIMAP_RESERVE_PX } from '../styles/constants';
import { GlobalWorkflowEditorStyles } from '../styles/global_workflow_editor_styles';
import { useDynamicTypeIcons } from '../styles/use_dynamic_type_icons';
import {
  EXECUTION_YAML_SNAPSHOT_CLASS,
  useWorkflowEditorStyles,
} from '../styles/use_workflow_editor_styles';

// Monaco's default `scrollbar.verticalScrollbarSize`.
const MONACO_VERTICAL_SCROLLBAR_SIZE = 14;

// While the graph is showing, this editor is hidden and only mirrors the store. Pushing the whole
// document into it on every graph edit costs time and memory, so it catches up after this much quiet.
const HIDDEN_EDITOR_SYNC_DEBOUNCE_MS = 300;

/** Hidden from the actions menu once the workflow has a manual trigger (one is enough). */
const MANUAL_TRIGGER_IDS = ['manual'] as const;

const editorOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
  ...WORKFLOW_MONACO_LAYOUT_OPTIONS,
  quickSuggestions: {
    other: true,
    comments: false,
    strings: true,
  },
  suggest: {
    snippetsPreventQuickSuggestions: false,
    showSnippets: true,
    filterGraceful: true, // Better filtering
    localityBonus: true, // Prioritize matches near cursor
  },
  wordBasedSuggestions: 'off',
  hover: {
    enabled: 'on',
    delay: 300,
    sticky: true,
    above: false, // Force hover below cursor to avoid clipping
  },
  formatOnType: true,
  suggestLineHeight: 25, // default 21 + 4px for padding
};

const getWorkflowName = (
  workflow: { name?: string } | null | undefined,
  workflowDefinition: { name?: string } | null | undefined
) => workflow?.name ?? workflowDefinition?.name;

export interface WorkflowYAMLEditorProps {
  highlightDiff?: boolean;
  onStepRun: (params: { stepId: string; actionType: string }) => void;
  editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | null>;
  /**
   * When false, the editor is obscured by a peer layer (graph view). Used to
   * gate the highlighted-step scroll effect and skip accordion render work
   * while hidden. Defaults to true.
   */
  isActive?: boolean;
  /**
   * Optional ref the parent can use to open the actions menu popover from
   * outside the editor (e.g. a header shortcut).
   */
  openActionsRef?: React.MutableRefObject<(() => void) | null>;
  /**
   * If provided, the actions menu palette exposes a "Toggle editor mode"
   * command that calls this handler. Lets the parent switch between YAML
   * and graph views from the keyboard-driven palette.
   */
  onToggleEditorMode?: () => void;
  /**
   * When true, suppresses the extra-actions toolbar in the validation accordion
   * (keyboard shortcuts, settings, docs, actions menu). Use when an external
   * control bar (e.g. WorkflowDetailBottomBar) already owns those buttons.
   */
  hideEditorTools?: boolean;
  /**
   * Reports the height (px) of the validation panel docked below the editor, so an overlay
   * floating over the editor (e.g. WorkflowDetailBottomBar) can sit above it.
   */
  onValidationPanelHeightChange?: (height: number) => void;
  /**
   * Called when an agent proposal arrives while the user views a past
   * execution. The proposal shows once the parent opens the Workflow tab.
   */
  onAgentProposalHeld?: () => void;
  /** Prompt from the agentic-first landing, sent when the chat auto-opens. */
  initialAgentMessage?: string;
  /** Attachments of that prompt (e.g. pasted images). */
  initialAgentAttachments?: ConversationAttachment[];
  /** Opens the Agent Builder sidebar on mount for an unsaved workflow. */
  autoOpenAgentChat?: boolean;
  /**
   * Receives the function that opens an Agent Builder chat on this workflow, for a parent that
   * asks the agent from outside the editor (e.g. the graph). Null while the agent cannot edit it.
   */
  agentChatRef?: React.MutableRefObject<((options?: OpenAgentChatOptions) => void) | null>;
  /** Called when the agent becomes available to, or unavailable for, this workflow. */
  onAgentChatAvailabilityChange?: (isAvailable: boolean) => void;
  onSectionProposalChange?: (proposal: WorkflowGraphSectionProposal | undefined) => void;
}

export const WorkflowYAMLEditor = ({
  highlightDiff = false,
  onStepRun,
  editorRef: parentEditorRef,
  isActive = true,
  openActionsRef,
  onToggleEditorMode,
  hideEditorTools = false,
  onValidationPanelHeightChange,
  onAgentProposalHeld,
  initialAgentMessage,
  initialAgentAttachments,
  autoOpenAgentChat,
  agentChatRef,
  onAgentChatAvailabilityChange,
  onSectionProposalChange,
}: WorkflowYAMLEditorProps) => {
  const isVisualEditorEnabled = useWorkflowsExperimentalUiSetting(
    WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID,
    false
  );
  // Currently gates only the step minimap (and the hidden Monaco scrollbar it replaces); the
  // read-only graph view is GA. The setting is expected to gate the authoring graph view later.
  const { notifications, http } = useKibana().services;
  const euiThemeContext = useEuiTheme();
  const [editorAreaWrapper, setEditorAreaWrapper] = useState<HTMLDivElement | null>(null);
  const { width: editorAreaWidth } = useResizeObserver(editorAreaWrapper, 'width');
  // Width is 0 until the first measurement; keep the minimap until then to avoid a flash.
  const isMinimapVisible =
    isVisualEditorEnabled &&
    (editorAreaWidth === 0 || editorAreaWidth >= MINIMAP_HIDE_BREAKPOINT_PX);

  useEffect(() => {
    setStabilityBadgeThemeContext(euiThemeContext);
  }, [euiThemeContext]);

  const { confirmDisable, confirmModal: disableConfirmModal } = useDisableWorkflowsConfirmation();
  const saveYaml = useSaveYamlWithConfirmation(confirmDisable);
  const isSaving = useSelector(selectIsSaveInProgress);
  const dispatch = useDispatch();
  // The actions menu is a lazy chunk shared with the visual editor: fetch it while idle.
  useWarmActionsMenu();
  const workflow = useSelector(selectWorkflow);
  const isExecutionYaml = useSelector(selectIsExecutionsTab);
  const readOnlyReason = useWorkflowEditorReadOnlyReason();
  const isReadOnlyYaml = readOnlyReason !== undefined;
  const isReadOnlyYamlRef = useRef(isReadOnlyYaml);
  isReadOnlyYamlRef.current = isReadOnlyYaml;
  const onChange = useCallback(
    (yaml: string) => {
      if (isReadOnlyYaml) {
        return;
      }
      dispatch(setYamlString(yaml));
    },
    [dispatch, isReadOnlyYaml]
  );

  const onSyncStateChange = useCallback(
    (isSynced: boolean) => {
      dispatch(setIsYamlSynced(isSynced));
    },
    [dispatch]
  );

  const workflowYaml = useSelector(selectEditorYaml) ?? '';
  // The graph is editable only with the experimental features on; the read-only graph never
  // outruns the editor, so there it keeps following the store at once.
  const editorValue = useInactiveDebouncedValue(
    workflowYaml,
    isActive || !isVisualEditorEnabled,
    HIDDEN_EDITOR_SYNC_DEBOUNCE_MS
  );
  const hasChanges = useSelector(selectHasChanges);

  const originalValue = workflow?.yaml ?? '';

  // Refs
  // EuiFlexGroup forwards this ref to its outer div for ActionsMenuPopover anchoring.
  const containerRef = useRef<React.ElementRef<typeof EuiFlexGroup>>(null);
  const minimapContainerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

  const stepExecutions = useSelector(selectStepExecutions);

  const execution = useSelector(selectExecution);
  const executionContextRef = useRef<ExecutionContext | null>(null);

  // Build execution context when step executions are available
  // Steps will have status/error/state but no I/O - those are lazy-loaded on hover
  useEffect(() => {
    if (isExecutionYaml && stepExecutions) {
      executionContextRef.current = buildExecutionContext(stepExecutions, execution?.context);
    } else {
      executionContextRef.current = null;
    }
  }, [isExecutionYaml, stepExecutions, execution?.context]);

  const fetchStepExecutionDataRef = useLazyStepExecutionFetcher(execution?.id, stepExecutions);

  // Ref to track saving state for keyboard handlers
  const isSavingRef = useRef<boolean>(false);
  isSavingRef.current = isSaving;

  // Refs / Disposables for Monaco providers
  const disposablesRef = useRef<monaco.IDisposable[]>([]);
  const workflowYamlSchema = useSelector(selectSchema);
  const workflowDefinition = useSelector(selectWorkflowDefinition);
  // The current yaml document in the editor (could be unsaved)
  const yamlDocument = useSelector(selectEditorYamlDocument);
  const yamlLineCounter = useSelector(selectEditorYamlLineCounter);
  const yamlDocumentRef = useRef<Document | null>(yamlDocument ?? null);
  yamlDocumentRef.current = yamlDocument || null;

  const focusedStepInfo = useSelector(selectEditorFocusedStepInfo);
  const focusedStepInfoRef = useRef<StepInfo | undefined>(focusedStepInfo);
  focusedStepInfoRef.current = focusedStepInfo;
  const [validationPanel, setValidationPanel] = useState<HTMLDivElement | null>(null);
  const { height: validationPanelHeight } = useResizeObserver(validationPanel);
  useEffect(() => {
    onValidationPanelHeightChange?.(validationPanel ? validationPanelHeight : 0);
  }, [onValidationPanelHeightChange, validationPanel, validationPanelHeight]);

  const [insertedStepRange, setInsertedStepRange] = useState<StepLineRange | null>(null);

  const highlightedStepId = useSelector(selectHighlightedStepId);
  const workflowLookup = useSelector(selectEditorWorkflowLookup);
  const workflowLookupRef = useRef(workflowLookup);
  workflowLookupRef.current = workflowLookup;

  // Data
  const connectorsData = useAvailableConnectors();

  // Styles
  const styles = useWorkflowEditorStyles();
  const [positionStyles, setPositionStyles] = useState<{ top: string; right: string } | null>(null);
  const { styles: stepExecutionStyles } = useStepDecorationsInExecution(editorRef.current);
  const { styles: stepDurationStyles } = useStepDurationDecorations(editorRef.current);

  useDynamicTypeIcons(connectorsData);

  // Lifecycle
  const [isEditorMounted, setIsEditorMounted] = useState(false);
  const { styles: breakpointStyles } = useBreakpointDecorations(editorRef.current, isEditorMounted);
  // Mounted editor instance exposed to the minimap as state (null until handleEditorDidMount).
  // Using state (rather than editorRef + isEditorMounted) gives the minimap a single prop with
  // well-defined null/non-null semantics and avoids the ref-then-boolean timing pattern.
  const [mountedEditor, setMountedEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(
    null
  );

  // Initialize monkey-patch to intercept monaco-yaml's provider BEFORE it loads
  useEffect(() => {
    interceptMonacoYamlProvider();
    interceptMonacoYamlHoverProvider();
  }, []);

  // Validation
  const { jsonSchema: workflowJsonSchemaStrict, uri: workflowSchemaUriStrict } =
    useWorkflowJsonSchema({ loose: false });
  const schemas: SchemasSettings[] = useMemo(() => {
    if (!workflowSchemaUriStrict || !workflowJsonSchemaStrict) {
      return [];
    }
    return [
      {
        // Step-fragment editors (the graph flyout's YAML tab) show a single
        // de-indented step, not a full workflow — they validate against a
        // hidden full-document shadow model instead (see
        // `attachStepFragmentYamlSupport`), so they're excluded here.
        fileMatch: ['*', STEP_FRAGMENT_SCHEMA_FILE_MATCH_EXCLUSION],
        // casting here because zod-to-json-schema returns a more complex type than JSONSchema7 expected by monaco-yaml
        schema: workflowJsonSchemaStrict as SchemasSettings['schema'],
        uri: workflowSchemaUriStrict,
      },
    ];
  }, [workflowJsonSchemaStrict, workflowSchemaUriStrict]);

  const {
    error: errorValidating,
    isLoading: isLoadingValidation,
    validationResults: customValidationResults,
  } = useYamlValidation(editorRef.current, editorValue === workflowYaml);

  const {
    validationErrors: interceptorValidationErrors,
    transformMonacoMarkers,
    handleMarkersChanged,
  } = useMonacoMarkersChangedInterceptor({
    yamlDocumentRef,
    workflowYamlSchema: workflowYamlSchema as z.ZodSchema,
  });

  const transformMonacoMarkersRef = useRef(transformMonacoMarkers);
  transformMonacoMarkersRef.current = transformMonacoMarkers;
  const handleMarkersChangedRef = useRef(handleMarkersChanged);
  handleMarkersChangedRef.current = handleMarkersChanged;

  // Custom validations from the hook are the source of truth; add Monaco YAML schema errors from the interceptor
  const validationErrors = useMemo(
    () => [
      ...customValidationResults,
      ...(interceptorValidationErrors?.filter((e) => e.owner === 'yaml') ?? []),
    ],
    [customValidationResults, interceptorValidationErrors]
  );

  // The executions tab shows a historical snapshot. Publishing "no errors" from that
  // snapshot turns the enable switch on for a workflow whose saved YAML is invalid.
  const workflowValidationErrors = useMemo(
    () => (isExecutionYaml ? [] : validationErrors),
    [isExecutionYaml, validationErrors]
  );

  // Sync validation error state to Redux so sibling components (e.g. header toggle) can react
  useEffect(() => {
    if (isExecutionYaml) {
      return;
    }
    const hasErrors = validationErrors.some((e) => e.severity === 'error');
    dispatch(setHasYamlSchemaValidationErrors(hasErrors));
  }, [validationErrors, dispatch, isExecutionYaml]);

  const workflowTabYaml = useSelector(selectYamlString);

  // Agent Builder integration for AI-assisted editing
  const { isAgentBuilderAvailable, openAgentChat, sectionProposal } = useAgentBuilderIntegration({
    editorRef,
    isEditorMounted,
    workflowId: workflow?.id,
    workflowName: getWorkflowName(workflow, workflowDefinition),
    validationErrors: workflowValidationErrors,
    readOnlyReason,
    // The store catches up with the URL tab one render later, so wait for both.
    canApplyProposals: !isReadOnlyYaml && !isExecutionYaml,
    onProposalDeferred: readOnlyReason === 'executions_tab' ? onAgentProposalHeld : undefined,
    workflowTabYaml,
    // While the graph hides this editor its model trails the store, so a proposal starts from the
    // store. While it shows, its model is ahead of the store (typing reaches the store later) and
    // must not be overwritten.
    getLatestYaml: () => (isActive ? undefined : workflowTabYaml),
    initialAgentMessage,
    initialAgentAttachments,
    autoOpenAgentChat,
  });

  useEffect(() => {
    onSectionProposalChange?.(sectionProposal);
  }, [onSectionProposalChange, sectionProposal]);

  const handleErrorClick = useCallback((error: YamlValidationResult) => {
    if (!editorRef.current) {
      return;
    }
    navigateToErrorPosition(editorRef.current, error.startLineNumber, error.startColumn);
  }, []);

  const updateContainerPosition = useCallback(
    (stepInfo: StepInfo, _editor: monaco.editor.IStandaloneCodeEditor) => {
      if (!_editor || !stepInfo) {
        return;
      }

      setPositionStyles({
        top: `${_editor.getTopForLineNumber(stepInfo.lineStart, true) - _editor.getScrollTop()}px`,
        right: isExecutionYaml || !isMinimapVisible ? '0px' : `${MINIMAP_RESERVE_PX}px`,
      });
    },
    [isExecutionYaml, isMinimapVisible]
  );
  const { onFixWithAi } = useFixWithAi({
    editorRef,
    isAgentBuilderAvailable,
    isReadOnlyYaml,
    openAgentChat,
  });
  useSectionCodeActions({ editorRef, workflowLookupRef, isReadOnlyYaml });

  const canAskAgent = isAgentBuilderAvailable && !isReadOnlyYaml;
  useEffect(() => {
    if (!agentChatRef) return;
    agentChatRef.current = canAskAgent ? openAgentChat : null;
    return () => {
      agentChatRef.current = null;
    };
  }, [agentChatRef, canAskAgent, openAgentChat]);
  useEffect(() => {
    onAgentChatAvailabilityChange?.(canAskAgent);
  }, [onAgentChatAvailabilityChange, canAskAgent]);

  useEffect(() => {
    if (!isEditorMounted) {
      return;
    }

    const disposeListener = editorRef.current?.onDidScrollChange(
      throttle(() => {
        if (!focusedStepInfoRef.current || !editorRef.current) {
          return;
        }

        updateContainerPosition(focusedStepInfoRef.current, editorRef.current);
      }, 50)
    );
    return () => disposeListener?.dispose();
  }, [isEditorMounted, updateContainerPosition]);

  const { registerKeyboardCommands, unregisterKeyboardCommands } = useRegisterKeyboardCommands();
  const { registerHoverCommands, unregisterHoverCommands } = useRegisterHoverCommands();

  // handlers for the keyboard commands, passed only the first time the component is mounted
  // they should not have any dependencies, so they are not affected by the changes in the component
  const keyboardHandlers = useMemo(
    () => {
      return {
        save: () => {
          if (isSavingRef.current || isReadOnlyYamlRef.current) {
            return;
          }
          saveYaml();
        },
        run: () => dispatch(setIsTestModalOpen(true)),
        saveAndRun: () => {
          if (isSavingRef.current || isReadOnlyYamlRef.current) {
            return;
          }
          saveYaml().then((confirmed) => confirmed && dispatch(setIsTestModalOpen(true)));
        },
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const completionProvider = useWorkflowYamlCompletionProvider();

  const handleEditorDidMount = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      editorRef.current = editor;
      // Sync with parent ref
      parentEditorRef.current = editor;

      registerKeyboardCommands({ editor, openActionsPopover, ...keyboardHandlers });
      registerHoverCommands();

      if (completionProvider) {
        const disposable = monaco.languages.registerCompletionItemProvider(
          YAML_LANG_ID,
          completionProvider
        );
        disposablesRef.current.push(disposable);
      }

      // Mark editor as mounted (deferred so consumers see the ref set on the same tick)
      setTimeout(() => {
        setIsEditorMounted(true);
        setMountedEditor(editor);
      }, 0);

      const model = editor.getModel();
      if (!model) {
        return;
      }

      // Setup Elasticsearch step providers if we have the required services
      if (http && notifications) {
        // Register Elasticsearch connector handler
        const elasticsearchHandler = new ElasticsearchMonacoConnectorHandler({
          http,
          notifications,
        });
        registerMonacoConnectorHandler(elasticsearchHandler);

        // Register Kibana connector handler
        const kibanaHandler = new KibanaMonacoConnectorHandler({
          http,
          notifications,
          kibanaHost: window.location.origin,
        });
        registerMonacoConnectorHandler(kibanaHandler);

        const workflowExecuteHandler = new WorkflowExecuteMonacoConnectorHandler();
        registerMonacoConnectorHandler(workflowExecuteHandler);

        const workflowAwaitExecutionsHandler = new WorkflowAwaitExecutionsMonacoConnectorHandler();
        registerMonacoConnectorHandler(workflowAwaitExecutionsHandler);

        const flowControlHandler = new FlowControlMonacoStepHandler();
        registerMonacoConnectorHandler(flowControlHandler);

        const customHandler = new CustomMonacoStepHandler();
        registerMonacoConnectorHandler(customHandler);

        const genericHandler = new GenericMonacoConnectorHandler();
        registerMonacoConnectorHandler(genericHandler);

        const httpHandler = new HttpMonacoConnectorStepHandler();
        registerMonacoConnectorHandler(httpHandler);

        // Create unified providers with template expression support
        const providerConfig = {
          getYamlDocument: () => yamlDocumentRef.current || null,
          getExecutionContext: () => executionContextRef.current,
          fetchStepExecutionData: (stepId: string) => fetchStepExecutionDataRef.current(stepId),
          options: {
            http,
            notifications,
            esHost: 'http://localhost:9200',
            kibanaHost: window.location.origin,
          },
        };

        // Register the unified hover provider for API documentation and template expressions
        const hoverDisposable = registerUnifiedHoverProvider(providerConfig);
        disposablesRef.current.push(hoverDisposable);

        // Register go-to-definition for step/consts/inputs/variables/foreach references (Cmd+Click)
        const definitionDisposable = registerWorkflowDefinitionProvider({
          getWorkflowLookup: () => workflowLookupRef.current,
          getYamlDocument: () => yamlDocumentRef.current,
        });
        disposablesRef.current.push(definitionDisposable);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleEditorWillUnmount = useCallback(() => {
    unregisterKeyboardCommands();
    unregisterHoverCommands();
  }, [unregisterKeyboardCommands, unregisterHoverCommands]);

  // Clean up the monaco model and editor on unmount
  useEffect(() => {
    return () => {
      // Dispose of Monaco providers
      disposablesRef.current.forEach((disposable) => disposable.dispose());
      disposablesRef.current = [];

      // Clear parent ref
      parentEditorRef.current = null;
      editorRef.current?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFocusedStepDecoration(editorRef.current, insertedStepRange);

  useEffect(() => {
    if (!insertedStepRange) {
      return;
    }
    const timeoutId = window.setTimeout(() => setInsertedStepRange(null), 3000);
    return () => window.clearTimeout(timeoutId);
  }, [insertedStepRange]);

  // Decorations
  useServiceAccountDecorations({ editor: editorRef.current, isEditorMounted });
  useTriggerTypeDecorations({
    editor: editorRef.current,
    yamlDocument: yamlDocument || null,
    isEditorMounted,
  });

  useConnectorTypeDecorations({
    editor: editorRef.current,
    yamlDocument: yamlDocument || null,
    isEditorMounted,
  });

  useLineDifferencesDecorations({
    editor: editorRef.current,
    isEditorMounted,
    highlightDiff,
    originalValue,
    currentValue: workflowYaml,
  });

  useAlertTriggerDecorations({
    editor: editorRef.current,
    yamlDocument: yamlDocument || null,
    isEditorMounted,
    readOnly: isReadOnlyYaml,
  });

  useWorkflowEventsOnDecorations({
    editor: editorRef.current,
    yamlDocument: yamlDocument || null,
    yamlLineCounter,
    isEditorMounted,
    readOnly: isReadOnlyYaml,
  });

  useWorkflowIdDecorations({
    editor: editorRef.current,
    yamlDocument: yamlDocument || null,
    isEditorMounted,
  });

  useEffect(() => {
    if (!focusedStepInfo || !editorRef.current) {
      return;
    }
    updateContainerPosition(focusedStepInfo, editorRef.current);
  }, [isEditorMounted, focusedStepInfo, updateContainerPosition]);

  useEffect(() => {
    if (!isEditorMounted) {
      return;
    }

    const disposable = editorRef.current?.onDidChangeCursorPosition((event) => {
      dispatch(
        setCursorPosition({
          lineNumber: event.position.lineNumber,
          column: event.position.column,
        })
      );
    });

    return () => disposable?.dispose();
  }, [isEditorMounted, dispatch]);

  // Scroll the editor to the highlighted step whenever:
  //   • highlightedStepId changes (new step selected from the graph flyout), OR
  //   • isActive transitions false→true (YAML view becomes visible, e.g.
  //     "Open in YAML editor" clicked for the same step that was already
  //     highlighted — Redux deduplicates the dispatch, so only the isActive
  //     change triggers the re-run in that case).
  // workflowLookup is intentionally read via ref to avoid re-running on every
  // keystroke while a step is highlighted.
  useEffect(() => {
    if (!highlightedStepId || !isEditorMounted || !isActive) {
      return;
    }
    const currentWorkflowLookup = workflowLookupRef.current;
    if (!currentWorkflowLookup) {
      return;
    }
    const lineStart =
      highlightedStepId === HIGHLIGHTED_STEP_TRIGGER
        ? currentWorkflowLookup.triggersLineStart
        : currentWorkflowLookup.steps[highlightedStepId]?.lineStart;
    if (lineStart != null) {
      editorRef.current?.revealLineInCenter(lineStart);
      // Update focusedStepId so the decoration (bordered highlight box) renders
      // on the target step. We dispatch directly rather than calling Monaco's
      // setPosition to avoid the cursor-hijack issue (M7).
      dispatch(setCursorPosition({ lineNumber: lineStart, column: 1 }));
    }
  }, [dispatch, isEditorMounted, highlightedStepId, isActive]);

  // Actions
  const [actionsPopoverOpen, setActionsPopoverOpen] = useState(false);
  const openActionsPopover = useCallback(() => {
    if (isReadOnlyYamlRef.current) {
      return;
    }
    setActionsPopoverOpen(true);
  }, []);
  const closeActionsPopover = useCallback(() => {
    setActionsPopoverOpen(false);
  }, []);
  const dismissActionsPopover = useCallback(() => {
    closeActionsPopover();
    window.requestAnimationFrame(() => editorRef.current?.focus());
  }, [closeActionsPopover, editorRef]);

  useEffect(() => {
    if (openActionsRef) {
      openActionsRef.current = openActionsPopover;
      return () => {
        openActionsRef.current = null;
      };
    }
  }, [openActionsRef, openActionsPopover]);
  const onActionSelected = useCallback(
    (action: ActionOptionData) => {
      if (isReadOnlyYaml) {
        return;
      }
      const model = editorRef.current?.getModel();
      const yamlDocumentCurrent = yamlDocumentRef.current;
      const cursorPosition = editorRef.current?.getPosition();
      const editor = editorRef.current;
      if (!model || !editor) {
        return;
      }
      if (isTriggerType(action.id) || triggerSchemas.isRegisteredTriggerId(action.id)) {
        const triggerDefinition = triggerSchemas.getTriggerDefinition(action.id);
        insertTriggerSnippet(model, yamlDocumentCurrent, action.id, editor, {
          defaultCondition: triggerDefinition?.snippets?.condition,
          requiresConnectorId: triggerDefinition?.requiresConnectorId,
        });
      } else {
        const insertedRange = insertStepSnippet(
          model,
          yamlDocumentCurrent,
          action.id,
          cursorPosition,
          editor
        );
        if (insertedRange) {
          setInsertedStepRange(insertedRange);
          editor.revealLineInCenter(insertedRange.lineStart);
          editor.setPosition({ lineNumber: insertedRange.lineStart, column: 1 });
          editor.focus();
        }
      }
      dismissActionsPopover();
    },
    [dismissActionsPopover, isReadOnlyYaml]
  );

  const editorCommands: EditorCommand[] = useMemo(() => {
    const cmds: EditorCommand[] = [
      {
        id: 'foldAll',
        label: i18n.translate('workflows.yamlEditor.commands.collapseAll', {
          defaultMessage: 'Collapse all',
        }),
        description: i18n.translate('workflows.yamlEditor.commands.collapseAllDescription', {
          defaultMessage: 'Collapse all expanded steps in the workflow',
        }),
        iconType: 'chevronSingleUp',
      },
      {
        id: 'unfoldAll',
        label: i18n.translate('workflows.yamlEditor.commands.expandAll', {
          defaultMessage: 'Expand all',
        }),
        description: i18n.translate('workflows.yamlEditor.commands.expandAllDescription', {
          defaultMessage: 'Expand all collapsed steps in the workflow',
        }),
        iconType: 'chevronSingleDown',
      },
      {
        id: 'find',
        label: i18n.translate('workflows.yamlEditor.commands.findAndReplace', {
          defaultMessage: 'Find & replace',
        }),
        description: i18n.translate('workflows.yamlEditor.commands.findAndReplaceDescription', {
          defaultMessage: 'Search for a value across steps and replace it.',
        }),
        iconType: 'merge',
        shortcut: [isMac ? '⌘' : 'Ctrl', 'Shift', 'F'],
      },
    ];
    if (onToggleEditorMode) {
      cmds.push({
        id: 'toggleEditorMode',
        label: i18n.translate('workflows.yamlEditor.commands.toggleEditorMode', {
          defaultMessage: 'Toggle graph editor',
        }),
        description: i18n.translate('workflows.yamlEditor.commands.toggleEditorModeDescription', {
          defaultMessage: 'Switch between YAML and graph view',
        }),
        iconType: 'graphApp',
      });
    }
    return cmds;
  }, [onToggleEditorMode]);

  const jumpToStepEntries: JumpToStepEntry[] = useMemo(() => {
    if (!workflowLookup) return [];
    const yamlLines = workflowYaml.split('\n');
    return Object.entries(workflowLookup.steps).map(([stepId, stepInfo]) => ({
      id: stepId,
      label: `#${stepId}`,
      lineStart: stepInfo.lineStart,
      yaml: yamlLines.slice(stepInfo.lineStart - 1, stepInfo.lineEnd).join('\n'),
    }));
  }, [workflowLookup, workflowYaml]);

  const handleCommandSelected = useCallback(
    (commandId: string) => {
      // The toggle-editor-mode command works even when Monaco isn't focused
      // (e.g. the palette was opened while the graph view is active).
      if (commandId === 'toggleEditorMode') {
        closeActionsPopover();
        onToggleEditorMode?.();
        return;
      }
      const editor = editorRef.current;
      if (!editor) return;
      switch (commandId) {
        case 'foldAll':
          editor.trigger('actionsMenu', 'editor.foldAll', null);
          break;
        case 'unfoldAll':
          editor.trigger('actionsMenu', 'editor.unfoldAll', null);
          break;
        case 'find':
          editor.trigger('actionsMenu', 'editor.action.startFindReplaceAction', null);
          break;
      }
      closeActionsPopover();
      editor.focus();
    },
    [closeActionsPopover, onToggleEditorMode]
  );

  const handleJumpToStep = useCallback(
    (lineNumber: number) => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.revealLineInCenter(lineNumber);
      editor.setPosition({ lineNumber, column: 1 });
      closeActionsPopover();
      editor.focus();
    },
    [closeActionsPopover]
  );

  const options = useMemo(() => {
    return {
      ...editorOptions,
      readOnly: isReadOnlyYaml,
      // The step minimap is the primary scroll indicator — hide Monaco's scrollbar so it
      // doesn't visually compete. Programmatic scrolling (revealLineInCenter, etc.) is
      // unaffected; only the draggable track is removed. Always pass both values: Monaco merges
      // option updates, so omitting them would keep the scrollbar hidden.
      scrollbar: isMinimapVisible
        ? { vertical: 'hidden' as const, verticalScrollbarSize: 0 }
        : { vertical: 'auto' as const, verticalScrollbarSize: MONACO_VERTICAL_SCROLLBAR_SIZE },
    };
  }, [isReadOnlyYaml, isMinimapVisible]);

  useEffect(() => {
    // Patch setModelMarkers to set initial markers (monaco-react#70) and to intercept/format
    // validation messages. Effect has empty deps and uses refs for callbacks so it never
    // re-runs; re-running would briefly restore the original and drop validation markers.
    const setModelMarkers = monaco.editor.setModelMarkers;
    monaco.editor.setModelMarkers = function (model, owner, markers) {
      const editorUri = editorRef.current?.getModel()?.uri;
      if (model.uri.path !== editorUri?.path) {
        setModelMarkers.call(monaco.editor, model, owner, markers);
        return;
      }
      const transformedMarkers = transformMonacoMarkersRef.current(model, owner, markers);
      setModelMarkers.call(monaco.editor, model, owner, transformedMarkers);
      handleMarkersChangedRef.current(model, owner, transformedMarkers);
    };

    return () => {
      monaco.editor.setModelMarkers = setModelMarkers;
    };
  }, []);

  const extraActions = useMemo<ExtraAction[]>(
    () => [
      {
        id: 'actions-menu',
        content: <ActionsMenuButton onClick={openActionsPopover} />,
        showInReadOnly: false,
      },
      {
        id: 'keyboard-shortcuts',
        content: <KeyboardShortcutsPopover isReadOnly={isReadOnlyYaml} />,
        showInReadOnly: true,
      },
      {
        id: 'editor-settings',
        content: <EditorSettingsPopover editorRef={editorRef} />,
        showInReadOnly: true,
      },
    ],
    [openActionsPopover, editorRef, isReadOnlyYaml]
  );

  // These were triggering rerendering of the actions containers on every scroll, because they were
  // being re-created on every render. Memoizing them prevents unnecessary child re-renders.
  const extraActionElement = useMemo(
    () => <ExtraActionsBar actions={extraActions} isReadOnly={isReadOnlyYaml} />,
    [extraActions, isReadOnlyYaml]
  );

  const editorWrapperCss = useMemo(
    () => css([styles.container, stepExecutionStyles, stepDurationStyles, breakpointStyles]),
    [styles.container, stepExecutionStyles, stepDurationStyles, breakpointStyles]
  );

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      css={editorWrapperCss}
      ref={containerRef}
    >
      <GlobalWorkflowEditorStyles />
      {isActive && <ServiceAccountEditorWidgets editor={mountedEditor} />}
      <ActionsMenuPopover
        closePopover={dismissActionsPopover}
        onActionSelected={onActionSelected}
        isOpen={actionsPopoverOpen}
        commands={editorCommands}
        jumpToStepEntries={jumpToStepEntries}
        onCommandSelected={handleCommandSelected}
        onJumpToStep={handleJumpToStep}
        disabledTriggerIds={
          isVisualEditorEnabled && workflowDefinition?.triggers?.some((t) => t.type === 'manual')
            ? MANUAL_TRIGGER_IDS
            : undefined
        }
      />
      <UnsavedChangesPrompt hasUnsavedChanges={hasChanges} shouldPromptOnNavigation={true} />
      {disableConfirmModal}
      {/* Floating Elasticsearch step actions — anchored to the focused
          step's line in the Monaco editor, so they're meaningless (and
          visually orphaned) when the graph view replaces the editor body. */}
      {isActive && (
        <div
          css={styles.stepActionsContainer}
          style={positionStyles ?? {}}
          data-test-subj={`workflowStepActionsContainer-${focusedStepInfo?.stepId}`}
        >
          <StepActions onStepRun={onStepRun} />
        </div>
      )}
      <div css={styles.editorAreaWrapper} ref={setEditorAreaWrapper}>
        {/* Step minimap — experimental; hidden with the editor body in graph view. */}
        {isMinimapVisible && isActive ? (
          <div
            css={styles.minimapContainer}
            ref={minimapContainerRef}
            data-test-subj="workflowYamlEditorMinimapContainer"
          >
            <WorkflowStepMinimap
              editor={mountedEditor}
              validationErrors={workflowValidationErrors}
              scrollContainerRef={minimapContainerRef}
            />
          </div>
        ) : null}
        <div
          css={[
            styles.editorContainer,
            isMinimapVisible && css({ paddingRight: MINIMAP_RESERVE_PX }),
          ]}
          className={classnames({ [EXECUTION_YAML_SNAPSHOT_CLASS]: isExecutionYaml })}
        >
          <YamlEditor
            editorDidMount={handleEditorDidMount}
            editorWillUnmount={handleEditorWillUnmount}
            onChange={onChange}
            onSyncStateChange={onSyncStateChange}
            options={options}
            chromeOverrides={workflowsEditorChromeOverrides}
            schemas={schemas}
            value={editorValue}
            enableFindAction={true}
            dataTestSubj="workflowYamlEditor"
          />
        </div>
      </div>
      {isActive && (
        <div css={styles.validationErrorsContainer} ref={setValidationPanel}>
          <WorkflowYamlValidationAccordion
            isMounted={isEditorMounted}
            isLoading={isLoadingValidation}
            error={errorValidating}
            validationErrors={workflowValidationErrors}
            onErrorClick={handleErrorClick}
            onFixWithAi={onFixWithAi}
            extraAction={hideEditorTools ? undefined : extraActionElement}
          />
        </div>
      )}
    </EuiFlexGroup>
  );
};
