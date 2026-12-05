/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import type {
  DocView,
  DocViewRenderProps,
  DocViewRestorableStateProps,
} from '@kbn/unified-doc-viewer/types';
import type { FunctionComponent } from 'react';
import type React from 'react';
import type { DataGridCellValueElementProps } from '@kbn/unified-data-table';
import type { Query, TimeRange } from '@kbn/es-query';
import type { KibanaExecutionContext } from '@kbn/core-execution-context-common';
import type {
  ErrorsByTraceId,
  SpanLinks,
  TraceRootSpan,
  UnifiedSpanDocument,
} from '@kbn/apm-types';
import type { HistogramItem, ProcessorEvent } from '@kbn/apm-types-shared';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { IndicatorType } from '@kbn/slo-schema';
import type { FeaturesRegistry } from '../../../common';

/**
 * Features types
 * Here goes the contract definition for the client features that can be registered
 * and that will be consumed by Discover.
 */

/**
 * Allow to register an AIAssistant scoped to investigate log entries.
 * It will be opinionatedly used as an additional tool to investigate a log document and
 * will be shown on the logs-overview preset tab of the UnifiedDocViewer.
 */

export interface ObservabilityStreamsFeatureRenderDeps {
  doc: DataTableRecord;
  dataView: DataView;
  cpsHasLinkedProjects?: boolean;
}

export interface ObservabilityStreamsFeatureRenderByStreamNameDeps {
  streamName: string;
  cpsHasLinkedProjects?: boolean;
}

export interface ObservabilityStreamsFeature {
  id: 'streams';
  renderFlyoutStreamField: (deps: ObservabilityStreamsFeatureRenderDeps) => JSX.Element;
  renderFlyoutStreamFieldByStreamName: (
    deps: ObservabilityStreamsFeatureRenderByStreamNameDeps
  ) => JSX.Element;
  renderFlyoutStreamProcessingLink: (deps: ObservabilityStreamsFeatureRenderDeps) => JSX.Element;
}

export interface ObservabilityLogsAIAssistantFeatureRenderDeps {
  doc: DataTableRecord;
}
export interface ObservabilityLogsAIAssistantFeature {
  id: 'observability-logs-ai-assistant';
  render: (deps: ObservabilityLogsAIAssistantFeatureRenderDeps) => JSX.Element;
}

export interface ObservabilityLogsAiInsightFeatureRenderDeps {
  doc: DataTableRecord;
}
export interface ObservabilityLogsAIInsightFeature {
  id: 'observability-logs-ai-insight';
  render: (deps: ObservabilityLogsAiInsightFeatureRenderDeps) => JSX.Element;
}

export interface ObservabilityCreateSLOFeature {
  id: 'observability-create-slo';
  createSLOFlyout: (props: {
    onClose: () => void;
    initialValues: Record<string, unknown>;
    formSettings?: { isEditMode?: boolean; allowedIndicatorTypes?: IndicatorType[] };
  }) => React.ReactNode;
}

export interface ObservabilityServiceFlyoutFeatureRenderDeps {
  service: { name: string; agentName?: string };
  filters: { environment: string; rangeFrom: string; rangeTo: string };
  source: string;
  onClose: () => void;
  flyoutHistoryKey?: symbol;
  contextActions?: {
    openInNewDiscoverTab?: (params: {
      esqlQuery: string;
      timeRange: TimeRange;
      tabLabel: string;
    }) => void;
  };
}

export interface ObservabilityServiceFlyoutFeature {
  id: 'observability-service-flyout';
  renderServiceFlyout: (deps: ObservabilityServiceFlyoutFeatureRenderDeps) => React.ReactNode;
}

export interface ObservabilityLogsFetchDocumentByIdFeature {
  id: 'observability-logs-fetch-document-by-id';
  fetchLogDocumentById: (
    params: {
      id: string;
      index?: string;
    },
    signal: AbortSignal
  ) => Promise<
    | {
        _index: string;
        fields: Record<PropertyKey, any> | undefined;
      }
    | undefined
  >;
}

export interface ObservabilityLogEventsFeature {
  id: 'observability-log-events';
  render: (props: {
    query?: Query;
    nonHighlightingQuery?: Query;
    timeRange: TimeRange;
    index: string;
    displayOptions?: {
      solutionNavIdOverride: 'oblt';
      enableDocumentViewer: false;
      enableFilters: false;
    };
    executionContext?: KibanaExecutionContext;
  }) => JSX.Element;
}

/** **************** Security Solution ****************/

export interface SecuritySolutionCellRendererFeature {
  id: 'security-solution-cell-renderer';
  getRenderer: () => Promise<
    (fieldName: string) => FunctionComponent<DataGridCellValueElementProps> | undefined
  >;
}

interface SecuritySolutionAlertFlyoutRenderProps extends DocViewRenderProps {
  onAlertUpdated: () => void;
}

/**
 * An overview tab of the Security doc views. It takes part in the doc viewer's restorable state,
 * and may declare which slice of it is deep-linkable.
 */
interface SecuritySolutionOverviewTabFeature<
  TId extends string,
  TRenderProps extends DocViewRenderProps,
> {
  id: TId;
  render: (props: TRenderProps & DocViewRestorableStateProps) => JSX.Element;
  /** Deep-linkable subset of the overview tab state, registered on the Discover doc view. */
  shareableStateSchema?: DocView['shareableStateSchema'];
}

export type SecuritySolutionAlertFlyoutOverviewTabFeature = SecuritySolutionOverviewTabFeature<
  'security-solution-alert-flyout-overview-tab',
  SecuritySolutionAlertFlyoutRenderProps
>;

export interface SecuritySolutionAlertFlyoutHeaderTitleFeature {
  id: 'security-solution-alert-flyout-header-title';
  renderHeader: (props: SecuritySolutionAlertFlyoutRenderProps) => JSX.Element;
}

export interface SecuritySolutionAlertFlyoutFooterFeature {
  id: 'security-solution-alert-flyout-footer';
  renderFooter: (props: SecuritySolutionAlertFlyoutRenderProps) => JSX.Element;
}

export type SecuritySolutionIOCFlyoutOverviewTabFeature = SecuritySolutionOverviewTabFeature<
  'security-solution-ioc-flyout-overview-tab',
  DocViewRenderProps
>;

export interface SecuritySolutionIOCFlyoutHeaderFeature {
  id: 'security-solution-ioc-flyout-header';
  renderHeader: (props: DocViewRenderProps) => JSX.Element;
}

export interface SecuritySolutionIOCFlyoutFooterFeature {
  id: 'security-solution-ioc-flyout-footer';
  renderFooter: (props: DocViewRenderProps) => JSX.Element;
}

interface SecuritySolutionAttackFlyoutRenderProps extends DocViewRenderProps {
  onAttackUpdated: () => void;
}

export type SecuritySolutionAttackFlyoutOverviewTabFeature = SecuritySolutionOverviewTabFeature<
  'security-solution-attack-flyout-overview-tab',
  SecuritySolutionAttackFlyoutRenderProps
>;

export interface SecuritySolutionAttackFlyoutHeaderFeature {
  id: 'security-solution-attack-flyout-header';
  renderHeader: (props: SecuritySolutionAttackFlyoutRenderProps) => JSX.Element;
}

export interface SecuritySolutionAttackFlyoutFooterFeature {
  id: 'security-solution-attack-flyout-footer';
  renderFooter: (props: SecuritySolutionAttackFlyoutRenderProps) => JSX.Element;
}

export type SecuritySolutionFeature =
  | SecuritySolutionCellRendererFeature
  | SecuritySolutionAlertFlyoutOverviewTabFeature
  | SecuritySolutionAlertFlyoutHeaderTitleFeature
  | SecuritySolutionAlertFlyoutFooterFeature
  | SecuritySolutionIOCFlyoutOverviewTabFeature
  | SecuritySolutionIOCFlyoutHeaderFeature
  | SecuritySolutionIOCFlyoutFooterFeature
  | SecuritySolutionAttackFlyoutOverviewTabFeature
  | SecuritySolutionAttackFlyoutHeaderFeature
  | SecuritySolutionAttackFlyoutFooterFeature;

/** ****************************************************************************************/

/** **************** Observability Traces ****************/
export interface ObservabilityTracesSpanLinksFeature {
  id: 'observability-traces-fetch-span-links';
  fetchSpanLinks: (
    params: {
      traceId: string;
      docId: string;
      start: string;
      end: string;
      processorEvent?: ProcessorEvent;
    },
    signal: AbortSignal
  ) => Promise<SpanLinks>;
}

export interface ObservabilityTracesFetchErrorsFeature {
  id: 'observability-traces-fetch-errors';
  fetchErrorsByTraceId: (
    params: {
      traceId: string;
      docId?: string;
      start: string;
      end: string;
    },
    signal: AbortSignal
  ) => Promise<ErrorsByTraceId>;
}

export interface ObservabilityTracesFetchRootSpanByTraceIdFeature {
  id: 'observability-traces-fetch-root-span-by-trace-id';
  fetchRootSpanByTraceId: (
    params: {
      traceId: string;
      start: string;
      end: string;
    },
    signal: AbortSignal
  ) => Promise<TraceRootSpan | undefined>;
}

export interface ObservabilityTracesFetchSpanFeature {
  id: 'observability-traces-fetch-span';
  fetchSpan: (
    params: {
      traceId: string;
      spanId: string;
      start: string;
      end: string;
    },
    signal: AbortSignal
  ) => Promise<UnifiedSpanDocument | undefined>;
}

export interface ObservabilityTracesFetchLatencyOverallTransactionDistributionFeature {
  id: 'observability-traces-fetch-latency-overall-transaction-distribution';
  fetchLatencyOverallTransactionDistribution: (
    params: {
      transactionName: string;
      transactionType: string;
      serviceName: string;
      start: string;
      end: string;
    },
    signal: AbortSignal
  ) => Promise<
    | {
        overallHistogram?: HistogramItem[];
        percentileThresholdValue?: number | null;
      }
    | undefined
  >;
}

export interface ObservabilityTracesFetchLatencyOverallSpanDistributionFeature {
  id: 'observability-traces-fetch-latency-overall-span-distribution';
  fetchLatencyOverallSpanDistribution: (
    params: {
      spanName: string;
      serviceName: string;
      start: string;
      end: string;
      isOtel: boolean;
    },
    signal: AbortSignal
  ) => Promise<
    | {
        overallHistogram?: HistogramItem[];
        percentileThresholdValue?: number | null;
      }
    | undefined
  >;
}

export type ObservabilityTracesFeature =
  | ObservabilityTracesSpanLinksFeature
  | ObservabilityTracesFetchErrorsFeature
  | ObservabilityTracesFetchRootSpanByTraceIdFeature
  | ObservabilityTracesFetchSpanFeature
  | ObservabilityTracesFetchLatencyOverallTransactionDistributionFeature
  | ObservabilityTracesFetchLatencyOverallSpanDistributionFeature;

/** ****************************************************************************************/

/** **************** Hunt sessions ****************/

/** What a verified Hunt session resolves to, for Discover's Hunt mode. */
export interface HuntSessionInfo {
  sessionId: string;
  sessionExecutionId: string;
  /** Set when the session continues an existing Investigation. */
  investigationId?: string;
  /** ISO-8601 time the session stops being accepted. */
  expiresAt: string;
  definition: {
    id: string;
    version: number;
    name: string;
    hypothesis: string;
    /** Whether the hunt returns events (preserved by reference) or aggregate rows (preserved as shown). */
    resultKind: 'raw_event' | 'aggregate';
    references: string[];
    guidance: {
      analystNotes: string[];
      expectedFalsePositives: string[];
      suggestedPivots: string[];
    };
  };
}

/**
 * Lets Discover enter Hunt mode only for genuine sessions. The owner of Hunt sessions checks the
 * session id, opaque to Discover, and returns the hunt to show, or `undefined` when the session is
 * unknown, expired or not the caller's.
 */
export interface HuntSessionFeature {
  id: 'hunt-session';
  verifySession: (token: string) => Promise<HuntSessionInfo | undefined>;
  /** Preserves selected rows as evidence on the session's Investigation. Rejects with a readable message. */
  preserveEvidence: (request: HuntPreserveRequest) => Promise<HuntPreserveResult>;
}

/** A row an analyst selected: a reference to an event, or the values of an aggregate row. */
export type HuntEvidenceSelection =
  | { kind: 'raw_event'; index: string; id: string }
  | { kind: 'aggregate'; values: Record<string, string | number | boolean | null> };

export interface HuntPreserveRequest {
  /** The session id the tab was opened with. */
  token: string;
  /** Minted once per attempt and reused on retry, so a retry never adds evidence twice. */
  preservationId: string;
  query: string;
  filters: Array<Record<string, string | number | boolean | null>>;
  timeRange: { from: string; to: string };
  columns: string[];
  dataViewId: string;
  /** Context the analyst wrote for this preservation. */
  note?: string;
  rows: HuntEvidenceSelection[];
}

export interface HuntPreserveResult {
  investigationId: string;
  /** Link to the Investigation, for the confirmation. */
  investigationUrl: string;
  /** Unique evidence rows on the Investigation after this request. */
  evidenceCount: number;
  /** Rows this request added. Zero for a retry or a repeated selection. */
  addedCount: number;
  /** The session id; the session is now linked to the Investigation, so later preservations append to it. */
  profileToken: string;
}

/** ****************************************************************************************/

// This should be a union of all the available client features.
export type DiscoverFeature =
  | ObservabilityStreamsFeature
  | ObservabilityLogsAIAssistantFeature
  | ObservabilityLogsAIInsightFeature
  | ObservabilityCreateSLOFeature
  | ObservabilityServiceFlyoutFeature
  | ObservabilityLogEventsFeature
  | ObservabilityTracesFeature
  | ObservabilityLogsFetchDocumentByIdFeature
  | SecuritySolutionFeature
  | HuntSessionFeature;

/**
 * Service types
 */
export interface DiscoverFeaturesServiceSetup {
  registry: FeaturesRegistry<DiscoverFeature>;
}

export interface DiscoverFeaturesServiceStart {
  registry: FeaturesRegistry<DiscoverFeature>;
}
