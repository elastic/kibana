/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { css } from '@emotion/react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import dateMath from '@kbn/datemath';
import { i18n } from '@kbn/i18n';
import {
  getNodeDocumentMode,
  getSingleDocumentData,
  type GraphGroupedNodePreviewPanelProps,
  type NodeViewModel,
} from '@kbn/cloud-security-posture-graph';
import {
  type EntityDocumentDataModel,
  type NodeDocumentDataModel,
} from '@kbn/cloud-security-posture-common/types/graph/v1';
import {
  DOCUMENT_TYPE_ENTITY,
  PROJECT_ROUTING_ALL,
  PROJECT_ROUTING_ORIGIN,
  type ProjectRouting,
} from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { isEntityNodeEnriched } from '@kbn/cloud-security-posture-graph/src/components/utils';
import { useFlyoutBodyAvailableHeight } from '../hooks/use_flyout_body_available_height';
import { PageScope } from '../../../../../data_view_manager/constants';
import { useDataView } from '../../../../../data_view_manager/hooks/use_data_view';
import { PREFIX } from '../../../../shared/test_ids';
import { useInvestigateInTimeline } from '../../../../../common/hooks/timeline/use_investigate_in_timeline';
import { normalizeTimeRange } from '../../../../../common/utils/normalize_time_range';
import { useKibana, useToasts } from '../../../../../common/lib/kibana';
import { useGraphTelemetry } from '../../../../shared/hooks/use_graph_telemetry';
import type { GraphEntryPoint } from '../../../../../common/lib/telemetry';
import { getGraphEntryPoint } from '../../../../shared/utils/get_graph_entry_point';
import { extractTimelineCapabilities } from '../../../../../common/utils/timeline_capabilities';
import { getScopeFlyoutTimeRange } from '../../../../../entity_analytics/common/scope_time_ranges';

const GraphInvestigationLazy = React.lazy(() =>
  import('@kbn/cloud-security-posture-graph').then((module) => ({
    default: module.GraphInvestigation,
  }))
);

export const GRAPH_VISUALIZATION_TEST_ID = `${PREFIX}GraphVisualization` as const;
export const GRAPH_ID = 'graph-visualization' as const;

const MAX_DOCUMENTS_TO_LOAD = 50;
/** Initial window of the entity graph when the enclosing entity flyout did not pin one. */
const DEFAULT_ENTITY_GRAPH_TIME_RANGE = { from: 'now-30d', to: 'now' } as const;

/**
 * Node-click callbacks. This component interprets the clicked node and routes it to the
 * appropriate callback; the consumer owns how each preview is opened (the flyout v2 system flyout,
 * or the legacy expandable flyout). This component does not open any flyout itself.
 */
interface GraphNodeCallbacks {
  /**
   * Open a single document (event or alert) preview. The optional `isEvent` lets banner-aware
   * consumers pick the banner; consumers that don't need it (e.g. the flyout v2 system flyout,
   * which opens the full document view) simply omit the parameter.
   */
  onShowDocument: (id: string, indexName?: string, isEvent?: boolean) => void;
  /** Open an entity (host/user/service/generic) preview. */
  onShowEntity: (params: {
    engineType: string | undefined;
    entityId: string;
    entityName: string | undefined;
  }) => void;
  /**
   * Open a grouped-entities or grouped-events preview. `params.scopeId` is this graph's filter
   * scope and must be forwarded to the panel so its filter actions reach this graph.
   */
  onShowGrouped: (
    params: Omit<
      GraphGroupedNodePreviewPanelProps,
      'showLoadingState' | 'onShowDocument' | 'onShowEntity' | 'onTelemetryEvent'
    >
  ) => void;
  /**
   * Open a network (IP) preview.
   * Note: `GraphInvestigation` does not expose flow direction — callers always receive the source IP.
   */
  onShowNetwork: (ip: string) => void;
}

/** Props for event/alert mode — drives the graph from an alert/event document */
interface EventGraphVisualizationProps extends GraphNodeCallbacks {
  mode: 'event';
  /** Scope ID for the flyout panel */
  scopeId: string;
  /**
   * Scope for the graph's filter state. Defaults to a scope unique to this mounted graph so
   * graphs open at the same time don't share filters. Consumers that only ever mount one graph
   * and restore grouped-node previews from the URL (the legacy expandable flyout) pass a stable
   * scope, so restored previews still reach the graph after a reload.
   */
  graphScopeId?: string;
  /** Event/alert document IDs that are the origin of the graph */
  eventIds: string[];
  /** Timestamp of the source event/alert */
  timestamp: string;
  /** Whether the source document is an alert */
  isAlert: boolean;
}

/** Event or alert a graph is seeded with; the graph API only fetches the ones it is given. */
export type GraphOriginEventIds = Array<{ id: string; isAlert: boolean }>;

/** Props for entity mode — drives the graph from an Entity Store entity ID */
interface EntityGraphVisualizationProps extends GraphNodeCallbacks {
  mode: 'entity';
  /** Scope ID for the flyout panel */
  scopeId: string;
  /** Scope for the graph's filter state. See `EventGraphVisualizationProps.graphScopeId`. */
  graphScopeId?: string;
  /** Entity Store v2 entity ID (`entity.id`) to center the graph on */
  entityId: string;
  /**
   * Events and alerts attributable to the entity that the graph is seeded with, next to the entity.
   * Raw events carry no `entity.id`, so they can't be found from the entity id alone. Omitted when
   * the graph is opened without a known set, in which case it is centered on the entity only.
   */
  originEventIds?: GraphOriginEventIds;
  /**
   * Where the user opened the graph from, for telemetry. `undefined` is for a graph that was not
   * opened by a user action in this session (restored from the URL): no telemetry is reported.
   */
  entryPoint: GraphEntryPoint | undefined;
}

export type GraphVisualizationProps = EventGraphVisualizationProps | EntityGraphVisualizationProps;

/**
 * Full-screen graph investigation view for use in left-panel flyout tabs.
 * Supports two modes:
 * - 'event': driven by alert/event document IDs and timestamp (used in document details).
 * - 'entity': driven by an Entity Store entity ID (used in entity detail panels).
 */
export const GraphVisualization: React.FC<GraphVisualizationProps> = memo((props) => {
  const { scopeId, onShowDocument, onShowEntity, onShowGrouped, onShowNetwork } = props;

  // Filter state is keyed by scope, and flyout v2 keeps previous graph flyouts mounted in its
  // history, so each mounted graph needs its own scope to avoid sharing filters with another graph.
  const graphInstanceId = useId();
  const graphScopeId = props.graphScopeId ?? `${scopeId}-graph${graphInstanceId}`;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const height = useFlyoutBodyAvailableHeight(wrapperRef);

  const {
    application: { capabilities },
    cps,
  } = useKibana().services;
  const { read: hasTimelineAccess } = extractTimelineCapabilities(capabilities);

  // CPS project routing for cross-project events. Security pages do not host a CPS
  // picker — routing is locked to the active space NPRE (see kfirpeled comment on
  // security-team#16998). Read the space's default routing rather than the picker
  // observable (which is gated by per-app `ProjectRoutingAccess` and returns
  // undefined when no app has registered the route as READONLY/EDITABLE).
  const [projectRouting, setProjectRouting] = useState<ProjectRouting | undefined>(undefined);
  useEffect(() => {
    const manager = cps?.cpsManager;
    if (!manager) return;
    let cancelled = false;
    manager.whenReady().then(() => {
      if (cancelled) return;
      const routing = manager.getDefaultProjectRouting();
      setProjectRouting(
        routing === PROJECT_ROUTING_ALL || routing === PROJECT_ROUTING_ORIGIN ? routing : undefined
      );
    });
    return () => {
      cancelled = true;
    };
  }, [cps?.cpsManager]);

  const toasts = useToasts();
  const entryPoint =
    props.mode === 'entity'
      ? props.entryPoint
      : getGraphEntryPoint({ mode: 'event', isAlert: props.isAlert });
  const { onTelemetryEvent, reportGraphOpened, reportDrillThrough } = useGraphTelemetry(entryPoint);

  const hasReportedGraphOpened = useRef(false);
  useEffect(() => {
    if (hasReportedGraphOpened.current) return;
    hasReportedGraphOpened.current = true;
    reportGraphOpened();
  }, [reportGraphOpened]);

  const { dataView, status } = useDataView(PageScope.default);
  const dataViewIndexPattern = dataView ? dataView.getIndexPattern() : undefined;
  // Entity mode only: a scope that pins a time range seeds the graph's picker.
  const entityGraphTimeRange = getScopeFlyoutTimeRange(scopeId) ?? DEFAULT_ENTITY_GRAPH_TIME_RANGE;

  // Interpret the clicked node and route it to the appropriate consumer-provided preview opener.
  const onOpenEventPreview = useCallback(
    (node: NodeViewModel) => {
      const singleDocumentData = getSingleDocumentData(node);
      const docMode = getNodeDocumentMode(node);
      const documentsData = (node.documentsData ?? []) as NodeDocumentDataModel[];

      if ((docMode === 'single-event' || docMode === 'single-alert') && singleDocumentData) {
        onShowDocument(singleDocumentData.id, singleDocumentData.index, docMode === 'single-event');
        reportDrillThrough(docMode === 'single-event' ? 'event' : 'alert');
      } else if (docMode === 'single-entity' && singleDocumentData && isEntityNodeEnriched(node)) {
        onShowEntity({
          engineType: singleDocumentData.entity?.engine_type,
          entityId: singleDocumentData.id,
          entityName: singleDocumentData.entity?.name,
        });
        reportDrillThrough('entity');
      } else if (docMode === 'grouped-entities' && documentsData.length > 0) {
        const entityItems = documentsData
          .slice(0, MAX_DOCUMENTS_TO_LOAD)
          .filter(
            (doc): doc is NodeDocumentDataModel & { entity: EntityDocumentDataModel } =>
              doc.entity !== undefined
          )
          .map((doc) => ({
            itemType: DOCUMENT_TYPE_ENTITY,
            entity: doc.entity,
            id: doc.id,
            icon: node.icon,
            risk: doc.entity.riskScore,
          }));
        onShowGrouped({
          docMode,
          entityItems,
          documentIds: [],
          dataViewId: undefined,
          scopeId: graphScopeId,
        });
      } else if (docMode === 'grouped-events' && documentsData.length > 0) {
        const documentIds = documentsData.slice(0, MAX_DOCUMENTS_TO_LOAD).map((doc) => doc.id);
        onShowGrouped({
          docMode,
          documentIds,
          dataViewId: dataViewIndexPattern,
          entityItems: [],
          scopeId: graphScopeId,
        });
      } else {
        toasts.addDanger({
          title: i18n.translate('xpack.securitySolution.flyout.graph.errorOpenNodePreview', {
            defaultMessage: 'Failed showing preview',
          }),
        });
      }
    },
    [
      onShowDocument,
      onShowEntity,
      onShowGrouped,
      dataViewIndexPattern,
      toasts,
      graphScopeId,
      reportDrillThrough,
    ]
  );

  const { investigateInTimeline } = useInvestigateInTimeline();
  const openTimelineCallback = useCallback(
    (query: Query | undefined, filters: Filter[], timeRange: TimeRange) => {
      const from = dateMath.parse(timeRange.from);
      const to = dateMath.parse(timeRange.to);

      if (!from || !to) {
        toasts.addDanger({
          title: i18n.translate('xpack.securitySolution.flyout.graph.errorInvalidTimeRange', {
            defaultMessage: 'Invalid time range',
          }),
          text: i18n.translate(
            'xpack.securitySolution.flyout.graph.errorInvalidTimeRangeDescription',
            {
              defaultMessage: 'Please select a valid time range.',
            }
          ),
        });
        return;
      }

      const normalizedTimeRange = normalizeTimeRange({
        ...timeRange,
        from: from.toISOString(),
        to: to.toISOString(),
      });

      investigateInTimeline({
        keepDataView: true,
        query,
        filters,
        timeRange: {
          from: normalizedTimeRange.from,
          to: normalizedTimeRange.to,
          kind: 'absolute',
        },
      });
      reportDrillThrough('timeline');
    },
    [investigateInTimeline, toasts, reportDrillThrough]
  );

  const onOpenNetworkPreview = useCallback(
    (ip: string) => {
      onShowNetwork(ip);
      reportDrillThrough('network');
    },
    [onShowNetwork, reportDrillThrough]
  );

  return (
    <div
      ref={wrapperRef}
      data-test-subj={GRAPH_VISUALIZATION_TEST_ID}
      css={css`
        height: ${height}px;
        width: 100%;
      `}
    >
      {status === 'ready' && (
        <React.Suspense fallback={<EuiLoadingSpinner />}>
          <GraphInvestigationLazy
            scopeId={graphScopeId}
            initialState={
              props.mode === 'event'
                ? {
                    dataView,
                    originEventIds: props.eventIds.map((id) => ({ id, isAlert: props.isAlert })),
                    timeRange: {
                      from: `${props.timestamp}||-30m`,
                      to: `${props.timestamp}||+30m`,
                    },
                    projectRouting,
                  }
                : {
                    dataView,
                    entityIds: [{ id: props.entityId, isOrigin: true }],
                    ...(props.originEventIds?.length
                      ? { originEventIds: props.originEventIds }
                      : {}),
                    timeRange: {
                      from: entityGraphTimeRange.from,
                      to: entityGraphTimeRange.to,
                    },
                    projectRouting,
                  }
            }
            showInvestigateInTimeline={hasTimelineAccess}
            showToggleSearch={true}
            onInvestigateInTimeline={openTimelineCallback}
            onOpenEventPreview={onOpenEventPreview}
            onOpenNetworkPreview={onOpenNetworkPreview}
            onTelemetryEvent={onTelemetryEvent}
          />
        </React.Suspense>
      )}
    </div>
  );
});

GraphVisualization.displayName = 'GraphVisualization';
