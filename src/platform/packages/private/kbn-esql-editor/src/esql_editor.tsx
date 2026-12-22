/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  useEuiTheme,
  useGeneratedHtmlId,
  type EuiButtonColor,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EMPTY } from 'rxjs';
import { Global, css } from '@emotion/react';
import { fixESQLQueryWithVariables } from '@kbn/esql-utils';
import { CodeEditor } from '@kbn/code-editor';
import type { AggregateQuery } from '@kbn/es-query';
import type { ESQLTelemetryCallbacks, ESQLRegistrySolutionId } from '@kbn/esql-types';
import { ESQL_CLASSIC_SOLUTION_ID } from '@kbn/esql-types';
import { FavoritesClient } from '@kbn/content-management-favorites-public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { monaco } from '@kbn/code-editor';
import { ESQL_LANG_ID, type CodeEditorScope } from '@kbn/code-editor';
import { useStableCallback } from '@kbn/react-hooks';
import type { RestorableStateProviderApi } from '@kbn/restorable-state';
import type { ComponentProps, Ref } from 'react';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import useObservable from 'react-use/lib/useObservable';
import { QuerySource } from '@kbn/esql-types';
import { DEFAULT_HISTOGRAM_BAR_TARGET } from '@kbn/data-service';
import { useLookupIndexCommand } from './lookup_join';
import { useQueryHeat, useQueryHeatStyle } from './query_heat/use_query_heat';
import {
  PreviewPanel,
  usePanelPreview,
  useStepPreview,
  useStepPreviewStyle,
} from './step_preview';
import { useFieldsBrowser } from './resource_browser/use_fields_browser';
import { EditorFooter } from './editor_footer';
import { QuickSearchVisor } from './editor_visor';
import { getEditorPlaceholder } from './get_editor_placeholder';
import { getTrimmedQuery } from './history_local_storage';
import { useEsqlEditorActions } from './hooks/use_esql_editor_actions';
import { useNlToEsqlCheck } from './hooks/use_nl_to_esql_check';
import {
  esqlEditorChromeOverrides,
  esqlEditorStyles,
  getEditorScopedStyles,
} from './esql_editor.styles';
import { ESQLEditorTelemetryService } from './telemetry/telemetry_service';
import { useEsqlEditorActionsRegistration } from './editor_actions/context';
import { useAiReviews } from './hooks/use_ai_reviews';
import { useEditorLatencyTracking } from './hooks/use_latency_tracking';
import { useEditorSizing } from './hooks/use_editor_sizing';
import { ResizableButton } from './resizable_button';
import { useRestorableState, withRestorableState } from './restorable_state';
import { type StarredQueryMetadata } from './editor_footer/esql_starred_queries_service';
import type { ESQLEditorDeps, ESQLEditorProps as ESQLEditorPropsInternal } from './types';
import {
  EsqlEditorActionsProvider,
  useHasEsqlEditorActionsProvider,
} from './editor_actions/context';
import {
  registerCustomCommands,
  addCommentLineAction,
  addEditorKeyBindings,
  addTabKeybindingRules,
} from './custom_editor_commands';
import { useEsqlCallbacks } from './hooks/use_esql_callbacks';
import { useMemoizedCaches } from './hooks/use_memoized_caches';
import { useSharedSources } from './hooks/use_shared_sources';
import { useReviewHost } from './comment_to_esql';
import { useQueryActions } from './hooks/use_query_actions';
import { useQueryValidation } from './hooks/use_query_validation';
import { useStarredQueries } from './hooks/use_starred_queries';
import { useSuggestionTrigger } from './hooks/use_suggestion_trigger';
import { useSyncEsqlVariables } from './hooks/use_sync_esql_variables';
import { useEditorConfig } from './hooks/use_editor_config';
import { useTimePickerPopover } from './hooks/use_time_picker_popover';
import { TimePickerPopover } from './time_picker_popover';
import { getNoTimeFieldWarning } from './editor_messages';
import { useDataSourceBrowser } from './resource_browser/use_data_source_browser';
import { useSourcesBadge } from './resource_browser/use_resource_browser_badge';
import { ResourceBrowserPortals } from './resource_browser/resource_browser_portals';

export interface ESQLEditorFocusApi {
  focus: () => void;
  acceptPendingReview: () => boolean;
}

export type ESQLEditorApi = RestorableStateProviderApi & ESQLEditorFocusApi;

type ESQLEditorInternalProps = ESQLEditorPropsInternal & {
  editorApiRef?: Ref<ESQLEditorFocusApi>;
};

// React.memo is applied inside the withRestorableState HOC (called below)
const ESQLEditorInternal = function ESQLEditor({
  query,
  onTextLangQueryChange,
  onTextLangQuerySubmit,
  errors: serverErrors,
  warning: serverWarning,
  isLoading,
  isDisabled,
  hideRunQueryButton,
  editorIsInline,
  disableSubmitAction,
  dataTestSubj,
  allowQueryCancellation,
  hideQueryHistory,
  hasOutline,
  displayDocumentationAsFlyout,
  disableAutoFocus,
  controlsContext,
  esqlVariables,
  onOpenQueryInNewTab,
  stepPreview,
  expandToFitQueryOnMount,
  dataErrorsControl,
  mergeExternalMessages,
  hideQuickSearch,
  hasExternalVisor,
  queryStats,
  commandHeat,
  enableResourceBrowser = false,
  enableCreateView = false,
  showNoTimeFieldWarning = false,
  onESQLDocsFlyoutVisibilityChanged,
  onVisorNlResultReady,
  editorApiRef,
}: ESQLEditorInternalProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const editorModel = useRef<monaco.editor.ITextModel>();
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor>();

  const editorModelUriRef = useRef<string | undefined>(undefined);
  const containerRef = useRef<HTMLElement>(null);

  const editorCommandDisposables = useRef(
    new WeakMap<monaco.editor.IStandaloneCodeEditor, monaco.IDisposable[]>()
  );

  const {
    openTimePickerPopover,
    insertDateAtCursor,
    popoverPosition,
    setPopoverPosition,
    timePickerDate,
    setTimePickerDate,
    datePickerOpenStatusRef,
  } = useTimePickerPopover({ editorRef, popoverRef });
  const theme = useEuiTheme();
  const kibana = useKibana<ESQLEditorDeps>();
  const {
    application,
    core,
    cps,
    fieldsMetadata,
    uiSettings,
    uiActions,
    data,
    usageCollection,
    kql,
    storage,
  } = kibana.services;

  const favoritesClient = useMemo(
    () =>
      new FavoritesClient<StarredQueryMetadata>('esql_editor', 'esql_query', {
        http: core.http,
        userProfile: core.userProfile,
        usageCollection,
      }),
    [core.http, core.userProfile, usageCollection]
  );

  const pickerProjectRouting = useObservable(cps?.cpsManager?.getProjectRouting$() ?? EMPTY);
  const activeSolutionNavId = useObservable(core.chrome.getActiveSolutionNavId$());
  const activeSolutionId: ESQLRegistrySolutionId =
    (activeSolutionNavId as ESQLRegistrySolutionId) ?? ESQL_CLASSIC_SOLUTION_ID;

  const telemetryService = useMemo(
    () => new ESQLEditorTelemetryService(core.analytics),
    [core.analytics]
  );

  const fixedQuery = useMemo(
    () => fixESQLQueryWithVariables(query.esql, esqlVariables),
    [esqlVariables, query.esql]
  );

  const esqlService = kibana.services?.esql;
  const histogramBarTarget = uiSettings?.get('histogram:barTarget') ?? DEFAULT_HISTOGRAM_BAR_TARGET;
  const [code, setCode] = useState<string>(fixedQuery ?? '');

  // To make server side errors less "sticky", register the query that last errored
  const [lastErroredCode, setLastErroredCode] = useState<string | undefined>(() =>
    serverErrors?.length || serverWarning ? fixedQuery : undefined
  );

  const fixedQueryRef = useRef(fixedQuery);
  fixedQueryRef.current = fixedQuery;
  useEffect(() => {
    if (serverErrors?.length || serverWarning) {
      setLastErroredCode(fixedQueryRef.current);
    } else {
      setLastErroredCode(undefined);
    }
  }, [serverErrors, serverWarning]);

  const {
    editorHeight,
    resizableContainerHeight,
    measuredEditorWidth,
    setMeasuredEditorWidth,
    isSpaceReduced,
    collapseMenuActions,
    expandToFitContent,
    editorResizeHandleProps,
    containerResizeHandleProps,
  } = useEditorSizing({ editorRef, editorIsInline, hasOutline });

  const [isHistoryOpen, setIsHistoryOpen] = useRestorableState('isHistoryOpen', false);
  const [isLanguageComponentOpen, setIsLanguageComponentOpen] = useState(false);
  const [isVisorOpen, setIsVisorOpen] = useState(false);
  const isVisorOpenRef = useRef(false);
  isVisorOpenRef.current = isVisorOpen;

  // Refs for dynamic dependencies that commands need to access
  const esqlVariablesRef = useRef(esqlVariables);
  const controlsContextRef = useRef(controlsContext);

  const trimmedQuery = useMemo(() => getTrimmedQuery(code ?? ''), [code]);

  const { suppressSuggestionsRef, maybeTriggerSuggestions, setupSuggestionListeners } =
    useSuggestionTrigger({ editorRef, editorModel, datePickerOpenStatusRef });

  const { starredQueriesService, isCurrentQueryStarred, setIsCurrentQueryStarred } =
    useStarredQueries({
      http: core.http,
      userProfile: core.userProfile,
      usageCollection,
      storage,
      trimmedQuery,
    });

  const onQueryUpdate = useCallback(
    (value: string) => {
      onTextLangQueryChange({ esql: value } as AggregateQuery);
    },
    [onTextLangQueryChange]
  );

  const { host: reviewHost, pendingReviewRef } = useReviewHost({
    committedQueryRef: fixedQueryRef,
    onQueryUpdate,
  });

  useImperativeHandle(
    editorApiRef,
    () => ({
      focus: () => editorRef.current?.focus(),
      acceptPendingReview: () => pendingReviewRef.current.accept(),
    }),
    [pendingReviewRef]
  );

  const onEditorModelChange = useCallback(
    (value: string) => {
      if (reviewHost.previewPendingRef.current) return;
      onQueryUpdate(value);
    },
    [onQueryUpdate, reviewHost]
  );

  const {
    onSuggestionsReady,
    trackInputLatencyOnKeystroke,
    trackValidationLatencyStart,
    trackValidationLatencyEnd,
    resetValidationTracking,
    reportInitLatency,
    resetPendingTracking,
  } = useEditorLatencyTracking({ telemetryService, code });

  const {
    onQuerySubmit,
    onUpdateAndSubmitQuery,
    onPrettifyQuery,
    onCommentLine,
    queryRunButtonProperties,
    isQueryLoading,
  } = useQueryActions({
    editorRef,
    editorModel,
    isLoading,
    allowQueryCancellation,
    measuredEditorWidth,
    onTextLangQuerySubmit,
    onQueryUpdate,
    telemetryService,
    pendingReviewRef,
  });

  useEffect(() => {
    if (editorRef.current) {
      if (code !== fixedQuery) {
        setCode(fixedQuery);
      }
    }
  }, [code, fixedQuery]);

  useSyncEsqlVariables({
    variablesService: esqlService?.variablesService,
    esqlVariables,
    controlsContext,
  });

  // Update refs used for the custom commands
  useEffect(() => {
    esqlVariablesRef.current = esqlVariables;
    controlsContextRef.current = controlsContext;
  }, [esqlVariables, controlsContext]);

  const showRunButton = Boolean(editorIsInline) && !hideRunQueryButton;

  const styles = useMemo(
    () =>
      esqlEditorStyles(theme.euiTheme, editorHeight, Boolean(editorIsInline), Boolean(hasOutline)),
    [theme.euiTheme, editorHeight, editorIsInline, hasOutline]
  );

  const resizableContainerButton = useMemo(
    () => <ResizableButton {...editorResizeHandleProps} />,
    [editorResizeHandleProps]
  );

  const { caches, minimalQueryRef, getJoinIndicesCallback, effectiveProjectRouting } =
    useMemoizedCaches({
      code,
      core,
      favoritesClient,
      pickerProjectRouting,
    });

  const telemetryCallbacks = useMemo<ESQLTelemetryCallbacks>(
    () => ({
      onDecorationHoverShown: (hoverMessage: string) =>
        telemetryService.trackLookupJoinHoverActionShown(hoverMessage),
      onSuggestionsWithCustomCommandShown: (commands) =>
        telemetryService.trackSuggestionsWithCustomCommandShown(commands),
      onSuggestionsReady,
    }),
    [onSuggestionsReady, telemetryService]
  );

  const { editorActions, onClickQueryHistory } = useEsqlEditorActions({
    code,
    isHistoryOpen,
    isLanguageComponentOpen,
    isCurrentQueryStarred,
    editorIsInline: Boolean(editorIsInline),
    onUpdateAndSubmitQuery,
    starredQueriesService,
    trimmedQuery,
    setIsHistoryOpen,
    setIsLanguageComponentOpen,
    setIsCurrentQueryStarred,
    trackQueryHistoryOpened: (isOpen) => telemetryService.trackQueryHistoryOpened(isOpen),
    isVisorOpenRef,
    setIsVisorOpen,
  });
  useEsqlEditorActionsRegistration(editorActions);

  // Stable proxies for callbacks captured by long-lived Monaco command closures
  const stableOnQuerySubmit = useStableCallback(onQuerySubmit);
  const stableOnPrettifyQuery = useStableCallback(onPrettifyQuery);

  const sharedSources = useSharedSources({
    core,
    esqlService,
    projectRouting: effectiveProjectRouting,
  });

  const esqlCallbacks = useEsqlCallbacks({
    core,
    data,
    kql,
    fieldsMetadata,
    esqlService,
    histogramBarTarget,
    activeSolutionId,
    minimalQueryRef,
    caches,
    favoritesClient,
    sharedSources,
    getJoinIndicesCallback,
    enableResourceBrowser,
    projectRouting: effectiveProjectRouting,
  });

  const dataSourceBrowser = useDataSourceBrowser({
    editorRef,
    editorModel,
    telemetryService,
    getSources: sharedSources.getAllSources,
    getTimeseriesIndices: esqlCallbacks.getTimeseriesIndices,
  });
  const { openIndicesBrowser } = dataSourceBrowser;

  const { addSourcesDecorator, sourcesBadgeStyle, sourcesLabelClickHandler } = useSourcesBadge({
    editorRef,
    editorModel,
    openIndicesBrowser,
    suppressSuggestionsRef,
  });

  const isNlToEsqlEnabled = useNlToEsqlCheck();
  const placeholder = getEditorPlaceholder({ hasExternalVisor, isNlToEsqlEnabled });

  const queryHeatStyle = useQueryHeatStyle();

  const {
    generateFromComment,
    ghostLineHintStyle,
    setupGhostLineHint,
    editorAiStyle,
    showVisorReview,
  } = useAiReviews({
    editorRef,
    editorModel,
    http: core.http,
    notifications: core.notifications,
    isNlToEsqlEnabled,
    onUpdateAndSubmitQuery,
    telemetryService,
    expandToFitContent,
    host: reviewHost,
    pendingReviewRef,
    onVisorNlResultReady,
  });

  const fieldsBrowser = useFieldsBrowser({
    editorRef,
    editorModel,
    telemetryService,
  });
  const { openFieldsBrowser } = fieldsBrowser;

  const { editorMessages, editorMessagesRef, onLookupIndexCreate, onNewFieldsAddedToLookupIndex } =
    useQueryValidation({
      code,
      lastErroredCode,
      editorRef,
      editorModel,
      esqlCallbacks,
      serverErrors,
      serverWarning,
      mergeExternalMessages,
      dataErrorsControl,
      isLoading,
      isQueryLoading,
      caches,
      getJoinIndicesCallback,
      onQueryUpdate,
      pickerProjectRouting,
      latencyTracking: {
        trackValidationLatencyStart,
        trackValidationLatencyEnd,
        resetValidationTracking,
      },
    });

  const allWarnings = useMemo(
    () =>
      showNoTimeFieldWarning
        ? [...editorMessages.warnings, getNoTimeFieldWarning()]
        : editorMessages.warnings,
    [editorMessages.warnings, showNoTimeFieldWarning]
  );

  const showHeatOnEditor = useQueryHeat(commandHeat);

  const panelPreview = usePanelPreview({
    http: core.http,
    data,
    esqlVariables,
    projectRouting: effectiveProjectRouting,
  });
  const panelPreviewHost = useMemo(
    () => ({ onPreview: panelPreview.runPreview, active: panelPreview.active }),
    [panelPreview.runPreview, panelPreview.active]
  );
  const stepPreviewStyle = useStepPreviewStyle();
  const attachStepPreview = useStepPreview({
    host: stepPreview ?? panelPreviewHost,
    isEnabled: !isDisabled,
    isReviewPendingRef: reviewHost.previewPendingRef,
    telemetryService,
    storage,
  });

  const focusEditor = useCallback(() => editorRef.current?.focus(), []);

  const { lookupIndexBadgeStyle, addLookupIndicesDecorator } = useLookupIndexCommand(
    editorRef,
    editorModel,
    getJoinIndicesCallback,
    query,
    onLookupIndexCreate,
    onNewFieldsAddedToLookupIndex,
    onOpenQueryInNewTab
  );

  const {
    esqlDepsByModelUri,
    suggestionProvider,
    codeActionsProvider,
    codeEditorHoverProvider,
    signatureProvider,
    inlineCompletionsProvider,
    documentHighlightProvider,
    onErrorClick,
    codeEditorOptions,
    onLayoutChangeRef,
  } = useEditorConfig({
    editorRef,
    editorModel,
    editorModelUriRef,
    editorCommandDisposables,
    esqlCallbacks,
    telemetryCallbacks,
    isSuggestFixEnabled: isNlToEsqlEnabled,
    isDisabled,
    measuredEditorWidth,
    setMeasuredEditorWidth,
    resetPendingTracking,
    editorMessagesRef,
  });

  const htmlId = useGeneratedHtmlId({ prefix: 'esql-editor' });

  const editorScopedStyles = useCallback(
    (scope: CodeEditorScope) => getEditorScopedStyles(theme, scope),
    [theme]
  );

  const editorPanel = (
    <>
      <Global
        styles={css`
          ${lookupIndexBadgeStyle}
          ${sourcesBadgeStyle}
          ${ghostLineHintStyle}
          ${editorAiStyle}
          ${queryHeatStyle}
          ${stepPreviewStyle}
        `}
      />
      {showRunButton ? (
        <EuiFlexGroup
          gutterSize="none"
          responsive={false}
          justifyContent="flexEnd"
          alignItems="center"
          css={css`
            padding: ${theme.euiTheme.size.s};
          `}
        >
          <EuiFlexItem grow={false}>
            <EuiButton
              color={queryRunButtonProperties.color as EuiButtonColor}
              onClick={() => onQuerySubmit(QuerySource.MANUAL)}
              size="s"
              isLoading={isLoading && !allowQueryCancellation}
              isDisabled={Boolean(disableSubmitAction && !allowQueryCancellation)}
              data-test-subj="ESQLEditor-run-query-button"
              aria-label={queryRunButtonProperties.label}
            >
              {queryRunButtonProperties.label}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      <EditorOutline outlined={Boolean(hasOutline)} shellCss={styles.outlineShell}>
        <EuiFlexGroup
          gutterSize="none"
          css={{
            zIndex: theme.euiTheme.levels.flyout,
            position: 'relative',
          }}
          responsive={false}
          ref={containerRef}
        >
          <div css={styles.resizableContainer}>
            <EuiFlexItem
              data-test-subj={dataTestSubj ?? 'ESQLEditor'}
              className="ESQLEditor"
              css={css`
                max-width: 100%;
                position: relative;
              `}
            >
              <div css={styles.editorContainer}>
                <CodeEditor
                  htmlId={htmlId}
                  aria-label={i18n.translate('esqlEditor.ariaLabel', {
                    defaultMessage: 'ES|QL editor',
                  })}
                  languageId={ESQL_LANG_ID}
                  chromeOverrides={esqlEditorChromeOverrides}
                  scopedCss={editorScopedStyles}
                  value={code}
                  placeholder={placeholder}
                  options={codeEditorOptions}
                  width="100%"
                  suggestionProvider={suggestionProvider}
                  hoverProvider={codeEditorHoverProvider}
                  signatureProvider={signatureProvider}
                  inlineCompletionsProvider={inlineCompletionsProvider}
                  documentHighlightProvider={documentHighlightProvider}
                  codeActions={codeActionsProvider}
                  onChange={onEditorModelChange}
                  editorDidMount={async (editor) => {
                    // Track editor init time once per mount
                    reportInitLatency();

                    editorRef.current = editor;
                    showHeatOnEditor(editor);
                    attachStepPreview(editor);
                    const model = editor.getModel();
                    if (model) {
                      editorModel.current = model;
                      editorModelUriRef.current = model.uri.toString();
                      esqlDepsByModelUri.set(editorModelUriRef.current, {
                        ...esqlCallbacks,
                        telemetry: telemetryCallbacks,
                        isSuggestFixEnabled: isNlToEsqlEnabled,
                        getEditorMessages: () => editorMessagesRef.current,
                      });
                      await addLookupIndicesDecorator();
                      if (enableResourceBrowser) {
                        addSourcesDecorator();
                      }
                    }

                    // Register custom commands
                    const commandDisposables = registerCustomCommands({
                      application,
                      uiActions,
                      telemetryService,
                      editorRef: editorRef as React.RefObject<monaco.editor.IStandaloneCodeEditor>,
                      getCurrentQuery: () =>
                        fixESQLQueryWithVariables(
                          editorRef.current?.getValue() || '',
                          esqlVariablesRef.current
                        ),
                      esqlVariables: esqlVariablesRef,
                      controlsContext: controlsContextRef,
                      openTimePickerPopover,
                      openIndicesBrowser: enableResourceBrowser ? openIndicesBrowser : undefined,
                      openFieldsBrowser: enableResourceBrowser ? openFieldsBrowser : undefined,
                    });

                    // Add editor key bindings
                    const keyBindingDisposables = addEditorKeyBindings(
                      editor,
                      stableOnQuerySubmit,
                      stableOnPrettifyQuery,
                      generateFromComment
                    );

                    const ghostHintDisposables = setupGhostLineHint(editor);

                    // Store disposables for cleanup
                    const currentEditor = editorRef.current;
                    if (currentEditor) {
                      if (!editorCommandDisposables.current.has(currentEditor)) {
                        editorCommandDisposables.current.set(currentEditor, [
                          ...commandDisposables,
                          ...keyBindingDisposables,
                          ...ghostHintDisposables,
                        ]);
                      }
                    }

                    // Add Tab keybinding rules for inline suggestions
                    addTabKeybindingRules();

                    const mouseDownDisposable = editor.onMouseDown((e) => {
                      if (datePickerOpenStatusRef.current) {
                        setPopoverPosition({});
                      }
                      if (isVisorOpenRef.current) {
                        setIsVisorOpen(false);
                      }
                      if (enableResourceBrowser) {
                        sourcesLabelClickHandler(e);
                      }
                    });

                    const suggestionListenerDisposables = setupSuggestionListeners(editor);
                    const commentLineDisposable = addCommentLineAction(editor, onCommentLine);

                    setMeasuredEditorWidth(editor.getLayoutInfo().width);
                    if (expandToFitQueryOnMount) {
                      expandToFitContent();
                    }

                    const layoutChangeDisposable = editor.onDidLayoutChange((layoutInfoEvent) => {
                      onLayoutChangeRef.current(layoutInfoEvent);
                    });

                    const modelContentDisposable = editor.onDidChangeModelContent(async () => {
                      trackInputLatencyOnKeystroke(editor.getValue() ?? '');
                      await addLookupIndicesDecorator();
                      if (enableResourceBrowser) {
                        addSourcesDecorator();
                      }
                      maybeTriggerSuggestions();
                    });

                    const listenerDisposables = [
                      mouseDownDisposable,
                      ...suggestionListenerDisposables,
                      layoutChangeDisposable,
                      modelContentDisposable,
                      commentLineDisposable,
                    ];
                    editorCommandDisposables.current
                      .get(currentEditor)
                      ?.push(...listenerDisposables);

                    // Auto-focus the editor and move the cursor to the end.
                    if (!disableAutoFocus) {
                      editor.focus();
                      editor.setPosition({ column: Infinity, lineNumber: Infinity });
                    }
                  }}
                />
              </div>
            </EuiFlexItem>
          </div>
        </EuiFlexGroup>
        {!hideQuickSearch && Boolean(editorIsInline) && (
          <QuickSearchVisor
            query={code}
            isInline
            isVisible={isVisorOpen}
            onNlResult={showVisorReview}
            onUpdateAndSubmitQuery={(newQuery) =>
              onUpdateAndSubmitQuery(newQuery, QuerySource.QUICK_SEARCH_KQL)
            }
            isDisabled={Boolean(isDisabled)}
            disableSubmitAction={Boolean(disableSubmitAction)}
            onKqlSubmitted={focusEditor}
            hasOutline={Boolean(hasOutline)}
          />
        )}
        {(isHistoryOpen || (isLanguageComponentOpen && editorIsInline)) && (
          <ResizableButton {...containerResizeHandleProps} />
        )}
        {panelPreview.preview && !stepPreview && (
          <PreviewPanel
            preview={panelPreview.preview}
            currentQuery={code}
            telemetryService={telemetryService}
            runPreview={panelPreview.runPreview}
            onClose={panelPreview.closePreview}
            onOpenQueryInNewTab={onOpenQueryInNewTab}
          />
        )}
        <EditorFooter
          styles={{
            bottomContainer: styles.bottomContainer,
            historyContainer: styles.historyContainer,
          }}
          onUpdateAndSubmitQuery={onUpdateAndSubmitQuery}
          onPrettifyQuery={onPrettifyQuery}
          editorIsInline={editorIsInline}
          isSpaceReduced={isSpaceReduced}
          collapseMenuActions={collapseMenuActions}
          isHistoryOpen={isHistoryOpen}
          setIsHistoryOpen={onClickQueryHistory}
          isLanguageComponentOpen={isLanguageComponentOpen}
          setIsLanguageComponentOpen={setIsLanguageComponentOpen}
          measuredContainerWidth={measuredEditorWidth}
          resizableContainerButton={resizableContainerButton}
          resizableContainerHeight={resizableContainerHeight}
          displayDocumentationAsFlyout={displayDocumentationAsFlyout}
          dataErrorsControl={dataErrorsControl}
          starredQueriesService={starredQueriesService}
          queryStats={queryStats}
          hideQueryHistory={hideQueryHistory}
          enableCreateView={enableCreateView}
          onESQLDocsFlyoutVisibilityChanged={onESQLDocsFlyoutVisibilityChanged}
          errors={editorMessages.errors}
          warnings={allWarnings}
          onErrorClick={onErrorClick}
        />
      </EditorOutline>
      <TimePickerPopover
        position={popoverPosition}
        popoverRef={popoverRef}
        selectedDate={timePickerDate}
        onDateChange={setTimePickerDate}
        onDateSelect={insertDateAtCursor}
      />
      {enableResourceBrowser && (
        <ResourceBrowserPortals
          dataSourceBrowser={dataSourceBrowser}
          fieldsBrowser={fieldsBrowser}
          activeSolutionId={activeSolutionId}
          editorRef={editorRef}
          suppressSuggestionsRef={suppressSuggestionsRef}
        />
      )}
    </>
  );

  return editorPanel;
};

const EditorOutline = ({
  outlined,
  shellCss,
  children,
}: {
  outlined: boolean;
  shellCss: ReturnType<typeof esqlEditorStyles>['outlineShell'];
  children: React.ReactNode;
}) => {
  if (!outlined) {
    return <>{children}</>;
  }

  return (
    <div css={shellCss} data-test-subj="ESQLEditor-outline">
      {children}
    </div>
  );
};

const ESQLEditorWithActionsProvider = forwardRef<ESQLEditorApi, ESQLEditorPropsInternal>(
  function ESQLEditorWithActionsProvider(props, ref) {
    const hasProvider = useHasEsqlEditorActionsProvider();

    if (hasProvider) {
      return <ESQLEditorInternal {...props} editorApiRef={ref} />;
    }

    return (
      <EsqlEditorActionsProvider>
        <ESQLEditorInternal {...props} editorApiRef={ref} />
      </EsqlEditorActionsProvider>
    );
  }
);

export const ESQLEditor = withRestorableState(ESQLEditorWithActionsProvider);
export type ESQLEditorProps = ComponentProps<typeof ESQLEditor>;
