/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import type { AggregateQuery } from '@kbn/es-query';
import type { FieldsMetadataPublicStart } from '@kbn/fields-metadata-plugin/public';
import type { ILicense } from '@kbn/licensing-types';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { KqlPluginStart } from '@kbn/kql/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type {
  ESQLControlVariable,
  ESQLQueryStats,
  ESQLControlsContext,
  ESQLCallbacks,
  ESQLTelemetryCallbacks,
  ESQLSourceResult,
  EsqlView,
} from '@kbn/esql-types';
import type { ESQLDependencies } from '@kbn/code-editor';
import type { StepPreviewHost } from '@kbn/esql-browser';
import type { EditorCommandHeat } from './query_heat/query_heat';

export interface DataErrorsControl {
  enabled: boolean;
  onChange: (value: boolean) => void;
}

export interface ESQLEditorProps {
  /** The aggregate type query */
  query: AggregateQuery;
  /** Callback running everytime the query changes */
  onTextLangQueryChange: (query: AggregateQuery) => void;
  /** Callback running when the user submits the query */
  onTextLangQuerySubmit: (
    query?: AggregateQuery,
    abortController?: AbortController
  ) => Promise<void>;
  /** Array of errors */
  errors?: Error[];
  /** Warning string as it comes from ES */
  warning?: string;
  /** Disables the editor and displays loading icon in run button
   * It is also used for hiding the history component if it is not defined
   */
  isLoading?: boolean;
  /** Disables the editor */
  isDisabled?: boolean;
  /** Test subject selector for targeting the editor in automated tests */
  dataTestSubj?: string;
  /** Hide the Run query button which appears when editor is inlined*/
  hideRunQueryButton?: boolean;
  /** This is used for applications (such as the inline editing flyout in dashboards)
   * which want to add the editor without being part of the Unified search component
   * It renders a submit query button inside the editor
   */
  editorIsInline?: boolean;
  /** Disables the submit query action*/
  disableSubmitAction?: boolean;
  /** when set to true enables query cancellation **/
  allowQueryCancellation?: boolean;
  /** hide query history **/
  hideQueryHistory?: boolean;
  /** hide quick search **/
  hideQuickSearch?: boolean;
  /** set when the quick search visor is rendered next to the editor, so the empty editor doesn't advertise its own AI entry point **/
  hasExternalVisor?: boolean;
  /** adds border in the editor **/
  hasOutline?: boolean;
  /** adds a documentation icon in the footer which opens the inline docs as a flyout **/
  displayDocumentationAsFlyout?: boolean;
  /** The component by default focuses on the editor when it is mounted, this flag disables it**/
  disableAutoFocus?: boolean;
  /** Enables the creation of controls from the editor **/
  controlsContext?: ESQLControlsContext;
  /** Opens the given query in a new Discover tab **/
  onOpenQueryInNewTab?: (tabName: string, esqlQuery: string) => Promise<void>;
  /**
   * Runs and shows the previews of the steps of the query. Without it the editor runs them itself and
   * shows the rows in a small panel under the query.
   */
  stepPreview?: StepPreviewHost;
  /** The available ESQL variables from the page context this editor was opened in */
  esqlVariables?: ESQLControlVariable[];
  /** Resize the editor to fit the initially passed query on mount */
  expandToFitQueryOnMount?: boolean;
  /** Allows controlling the switch to toggle data errors in the UI. If not provided the switch will be hidden and data errors visible */
  dataErrorsControl?: DataErrorsControl;
  /** Whether to merge external messages into the editor's message list */
  mergeExternalMessages?: boolean;
  /** Enable data source browser suggestion & command integration */
  enableResourceBrowser?: boolean;
  /**
   * Shows the action to create an ES|QL view from the current query.
   */
  enableCreateView?: boolean;
  /**
   * Adds a warning to the warnings popover explaining that the query has no time field, so the
   * time picker does not add a time filter, and how to make it. The host sets it when it knows
   * it is the case. Defaults to false.
   */
  showNoTimeFieldWarning?: boolean;
  /** Stats about the last request made */
  queryStats?: ESQLQueryStats;
  /**
   * Where the query spent its time, command by command, from a query profile. It is shown next to
   * the commands while the query text still equals the text it was measured on.
   */
  commandHeat?: EditorCommandHeat;
  /** Callback invoked when the ES|QL docs flyout (opened from the help menu) toggles visibility */
  onESQLDocsFlyoutVisibilityChanged?: (isOpen: boolean) => void;
  /**
   * Called once the editor has set up its NL-to-ES|QL review handler.
   * The parent receives `handler` and can pass it as `onNlResult` to a sibling
   * QuickSearchVisor (the non-inline case where the visor lives outside the editor).
   */
  onVisorNlResultReady?: (handler: VisorNlResultHandler) => void;
}

/** Receives the generated ES|QL for review and the callbacks for the user's decision */
export type VisorNlResultHandler = (
  generatedQuery: string,
  review: { onAccept: () => void; onReject?: () => void }
) => void;

interface ESQLVariableService {
  isCreateControlSuggestionEnabled: boolean;
  esqlVariables: ESQLControlVariable[];
  enableCreateControlSuggestion: () => void;
  disableCreateControlSuggestion: () => void;
  clearVariables: () => void;
  addVariable: (variable: ESQLControlVariable) => void;
}

/** What the editor uses of the `esql` plugin's start contract. */
export interface EsqlPluginStartBase {
  variablesService: ESQLVariableService;
  getLicense: () => Promise<ILicense | undefined>;
  /** False when the optional inference plugin is absent; NL / suggest-fix UI should stay hidden. */
  isInferenceAvailable?: boolean;
  isServerless: boolean;
  enrichSources: (sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>;
  enrichViews: (views: EsqlView[]) => Promise<EsqlView[]>;
}

export interface ESQLEditorDeps {
  core: CoreStart;
  data: DataPublicPluginStart;
  storage: Storage;
  uiActions: UiActionsStart;
  kql: KqlPluginStart;
  fieldsMetadata?: FieldsMetadataPublicStart;
  usageCollection?: UsageCollectionStart;
  cps?: CPSPluginStart;
  esql?: EsqlPluginStartBase;
}

export enum HistoryTabId {
  recentQueries = 'history-queries-tab',
  standardQueries = 'starred-queries-tab',
}

export type EsqlLanguageDeps = ESQLCallbacks &
  Partial<{
    telemetry: ESQLTelemetryCallbacks;
    isSuggestFixEnabled: ESQLDependencies['isSuggestFixEnabled'];
    getEditorMessages: ESQLDependencies['getEditorMessages'];
  }>;
