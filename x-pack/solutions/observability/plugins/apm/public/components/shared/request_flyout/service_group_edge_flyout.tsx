/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText } from '@elastic/eui';
import { MAX_CONNECTION_RESOURCES, MAX_DEPENDENCY_SERVICE_NAMES } from '@kbn/apm-api-shared';
import { getEbtProps } from '@kbn/ebt-click';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import type { ServiceGroupConnection, ServiceMapEdge } from '../../../../common/service_map';
import { DEFAULT_EDGE_STYLE } from '../../../../common/service_map/constants';
import { createEdgeMarker, getEdgeId } from '../../../../common/service_map/utils';
import type { Environment } from '../../../../common/environment_rt';
import { TimeRangeMetadataContextProvider } from '../../../context/time_range_metadata/time_range_metadata_context';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useServiceMapEdgeFlyoutProps } from '../../app/service_map/use_service_map_edge_flyout_props';
import { REQUEST_FLYOUT_EBT_ACTIONS, REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { GroupEdgeConnections } from './group_edge_connections';
import { GroupEdgePartialBanner } from './group_edge_partial_banner';
import { groupEdgeConnectionResources, groupEdgeServiceName } from './group_edge_rows';
import { GroupEdgeSummaryStats } from './group_edge_summary';
import { RequestFlyoutMapSelectionProvider, useRequestFlyoutMapSelection } from './latency_map';
import { RequestFlyoutNoMetricsMessage } from './no_metrics_message';
import { RequestFlyoutKeyMetrics } from './request_flyout_key_metrics';
import { RequestFlyoutLevel } from './request_flyout_level';
import {
  RequestFlyoutContextProvider,
  type RequestFlyoutDeps,
  type RequestFlyoutFilters,
} from './request_flyout_context';
import {
  hasMetrics,
  type RequestFlyoutConnection,
  type RequestFlyoutNoMetricsConnection,
} from './types';
import { useGroupEdgeStats } from './use_group_edge_stats';

const NO_CONNECTIONS: ServiceGroupConnection[] = [];

interface ServiceGroupEdgeFlyoutProps {
  edge: ServiceMapEdge;
  /** Memoize it: a new object on every render re-renders the whole flyout. */
  deps: RequestFlyoutDeps;
  environment: Environment;
  rangeFrom: string;
  rangeTo: string;
  onClose: () => void;
}

/**
 * Flyout of a closed service-group edge: one row per member connection, each opening the
 * existing flyout for that pair beside this list.
 */
export function ServiceGroupEdgeFlyout({
  edge,
  deps,
  environment,
  rangeFrom,
  rangeTo,
  onClose,
}: ServiceGroupEdgeFlyoutProps) {
  const { start, end } = useTimeRange({ rangeFrom, rangeTo });
  const data = edge.data ?? { isBidirectional: false };
  const forward = {
    sourceLabel: data.sourceLabel ?? edge.source,
    targetLabel: data.targetLabel ?? edge.target,
    connections: data.serviceGroupConnections ?? NO_CONNECTIONS,
  };
  const backward =
    data.isBidirectional && data.reverse
      ? {
          sourceLabel: data.reverse.sourceLabel ?? forward.targetLabel,
          targetLabel: data.reverse.targetLabel ?? forward.sourceLabel,
          connections: data.reverse.serviceGroupConnections ?? NO_CONNECTIONS,
        }
      : undefined;
  // Keyed by edge id. When only the other direction lists connections, open on that one.
  const [reversed, setReversed] = useState(
    () => forward.connections.length === 0 && (backward?.connections.length ?? 0) > 0
  );
  const [selected, setSelected] = useState<ServiceGroupConnection | null>(null);
  // A refresh can drop the reverse direction or the open pair. Ignore that state for this render
  // instead of writing it back, which would render the flyout again.
  const showingReverse = Boolean(reversed && backward);
  const active = showingReverse && backward ? backward : forward;
  const directionKey = showingReverse ? 'reverse' : 'forward';
  // The pair from the current edge. The object stored at click time keeps old resources and
  // grouped connections, which the child flyout would query against the new time range.
  const openConnection = selected
    ? (active.connections.find(
        (connection) =>
          connection.source === selected.source && connection.target === selected.target
      ) ?? null)
    : null;
  const stats = useGroupEdgeStats({
    connections: active.connections,
    environment,
    start,
    end,
  });
  const chart = useMemo(() => {
    const serviceNames = [
      ...new Set(
        active.connections.flatMap((connection) => {
          const serviceName = groupEdgeServiceName(connection);
          return serviceName ? [serviceName] : [];
        })
      ),
    ];
    const resources = [
      ...new Set(
        active.connections.flatMap(
          (connection) => groupEdgeConnectionResources(connection).resources
        )
      ),
    ];
    const shownServices = serviceNames.slice(0, MAX_DEPENDENCY_SERVICE_NAMES);
    const shownResources = resources.slice(0, MAX_CONNECTION_RESOURCES);
    const connection: RequestFlyoutConnection = {
      sourceServiceName: shownServices[0] ?? '',
      serviceNames: shownServices.length > 1 ? shownServices : undefined,
      sourceLabel: active.sourceLabel,
      targetLabel: active.targetLabel,
      dependencies: shownResources,
    };
    return {
      connection,
      truncated:
        shownServices.length < serviceNames.length || shownResources.length < resources.length,
    };
  }, [active.connections, active.sourceLabel, active.targetLabel]);
  const chartConnection = chart.connection;
  // The flyout of a connection to several resources, or to none, has no latency map.
  const connectionsFollowSelection = active.connections.every(
    (connection) =>
      !connection.isGrouped && groupEdgeConnectionResources(connection).resources.length > 0
  );
  const selectedEdge = useMemo((): ServiceMapEdge | null => {
    if (!openConnection) {
      return null;
    }
    return {
      id: getEdgeId(openConnection.source, openConnection.target),
      source: openConnection.source,
      target: openConnection.target,
      type: 'default',
      style: DEFAULT_EDGE_STYLE,
      markerEnd: createEdgeMarker(),
      data: { isBidirectional: false, ...openConnection },
    };
  }, [openConnection]);
  const { connection: flyoutConnection } = useServiceMapEdgeFlyoutProps({
    selectedEdgeForFlyout: selectedEdge,
  });
  const filters = useMemo(
    () => ({ environment, start, end, rangeFrom, rangeTo }),
    [environment, start, end, rangeFrom, rangeTo]
  );
  const chartContext = useMemo(
    () => ({ deps, connection: chartConnection, filters }),
    [deps, chartConnection, filters]
  );
  const closeConnection = useCallback(() => setSelected(null), []);
  const toggleConnection = useCallback(
    (connection: ServiceGroupConnection) =>
      setSelected((current) =>
        current?.source === connection.source && current?.target === connection.target
          ? null
          : connection
      ),
    []
  );
  const historyKey = useMemo(() => Symbol('apmServiceGroupEdgeFlyout'), []);
  const title = `${active.sourceLabel} → ${active.targetLabel}`;
  const otherDirection = backward && (showingReverse ? forward : backward);
  const directionLabel = otherDirection
    ? i18n.translate('xpack.apm.requestFlyout.switchDirectionAriaLabel', {
        defaultMessage: 'Switch to {source} → {target}',
        values: { source: otherDirection.sourceLabel, target: otherDirection.targetLabel },
      })
    : undefined;

  return (
    <TimeRangeMetadataContextProvider
      uiSettings={deps.core.uiSettings}
      start={start}
      end={end}
      kuery=""
      useSpanName={false}
    >
      <RequestFlyoutContextProvider value={chartContext}>
        <RequestFlyoutMapSelectionProvider
          resetKey={`${directionKey}:${active.sourceLabel}:${active.targetLabel}`}
        >
          <FlyoutTemplate
            data-test-subj="serviceGroupEdgeFlyout"
            onClose={onClose}
            ownFocus={false}
            size="m"
            minWidth={660}
            session="start"
            historyKey={historyKey}
            flyoutMenuProps={
              directionLabel
                ? {
                    trailingActions: [
                      {
                        iconType: 'merge',
                        'aria-label': directionLabel,
                        toolTipContent: directionLabel,
                        'data-test-subj': 'requestFlyoutDirectionSwitch',
                        onClick: () => {
                          setSelected(null);
                          setReversed((current) => !current);
                        },
                        ...getEbtProps({
                          action: REQUEST_FLYOUT_EBT_ACTIONS.SWITCH_DIRECTION,
                          element: REQUEST_FLYOUT_EBT_ELEMENTS.DIRECTION_SWITCH,
                        }),
                      },
                    ],
                  }
                : undefined
            }
          >
            <FlyoutTemplate.Header
              title={title}
              // EUI closes and reopens a managed flyout when its registered title changes.
              titleText={backward ? `${forward.sourceLabel} ↔ ${backward.sourceLabel}` : undefined}
            />
            <FlyoutTemplate.Body>
              {active.connections.length === 0 ? (
                <RequestFlyoutNoMetricsMessage />
              ) : (
                <div data-test-subj="serviceGroupEdgeConnections">
                  <RequestFlyoutKeyMetrics allowLatencyMap />
                  <EuiSpacer size="m" />
                  <GroupEdgeSelectionNote connectionsFollowSelection={connectionsFollowSelection} />
                  {!stats.isLoading && !stats.hasError && (
                    <GroupEdgePartialBanner
                      coveredConnections={stats.coveredConnections}
                      totalConnections={active.connections.length}
                      partialCalls={stats.partial}
                      partialCharts={chart.truncated}
                    />
                  )}
                  {stats.summary && (
                    <>
                      <GroupEdgeSummaryStats summary={stats.summary} />
                      <EuiSpacer size="m" />
                    </>
                  )}
                  <GroupEdgeConnections
                    // Switching direction clears the search and the failing filter.
                    key={directionKey}
                    rows={stats.rows}
                    isLoading={stats.isLoading}
                    hasError={stats.hasError}
                    openConnection={openConnection}
                    onToggle={toggleConnection}
                  />
                </div>
              )}
            </FlyoutTemplate.Body>
          </FlyoutTemplate>
          {openConnection && flyoutConnection && (
            <GroupEdgeConnectionFlyout
              key={getEdgeId(openConnection.source, openConnection.target)}
              deps={deps}
              connection={flyoutConnection}
              filters={filters}
              onClose={closeConnection}
              historyKey={historyKey}
            />
          )}
        </RequestFlyoutMapSelectionProvider>
      </RequestFlyoutContextProvider>
    </TimeRangeMetadataContextProvider>
  );
}

/** While the latency map has a selection, says that the summary and the list do not follow it. */
function GroupEdgeSelectionNote({
  connectionsFollowSelection,
}: {
  connectionsFollowSelection: boolean;
}) {
  const mapSelection = useRequestFlyoutMapSelection();
  if (!mapSelection?.selection && !mapSelection?.failedOnly) {
    return null;
  }

  return (
    <>
      <EuiText size="xs" color="subdued" data-test-subj="serviceGroupEdgeSelectionNote">
        {connectionsFollowSelection
          ? i18n.translate('xpack.apm.serviceGroupEdgeFlyout.selectionNoteDescription', {
              defaultMessage:
                'The latency map selection does not change the summary or the connection stats. Open a connection to see its selected calls.',
            })
          : i18n.translate('xpack.apm.serviceGroupEdgeFlyout.selectionNoteStatsOnlyDescription', {
              defaultMessage:
                'The latency map selection does not change the summary or the connection stats.',
            })}
      </EuiText>
      <EuiSpacer size="m" />
    </>
  );
}

interface GroupEdgeConnectionFlyoutProps {
  deps: RequestFlyoutDeps;
  connection: RequestFlyoutConnection | RequestFlyoutNoMetricsConnection;
  /** The full time range. The flyout narrows it itself, so its map can show and clear the region. */
  filters: RequestFlyoutFilters;
  onClose: () => void;
  historyKey: symbol;
}

/** The flyout of one member connection. It starts from the latency map selection of the group. */
function GroupEdgeConnectionFlyout({
  deps,
  connection,
  filters,
  onClose,
  historyKey,
}: GroupEdgeConnectionFlyoutProps) {
  const mapSelection = useRequestFlyoutMapSelection();
  const context = useMemo(
    () => (hasMetrics(connection) ? { deps, connection, filters } : null),
    [deps, connection, filters]
  );
  // Without a map in that flyout, the user could neither see nor clear the selection.
  const hasLatencyMap =
    hasMetrics(connection) &&
    connection.dependencies.length > 0 &&
    !connection.groupedResources?.length;

  return (
    <RequestFlyoutContextProvider value={context}>
      <RequestFlyoutLevel
        data-test-subj="requestFlyout"
        title={`${connection.sourceLabel} → ${connection.targetLabel}`}
        onClose={onClose}
        session="inherit"
        size="fill"
        childSession="start"
        historyKey={historyKey}
        inheritedSelection={hasLatencyMap ? mapSelection?.state : undefined}
      />
    </RequestFlyoutContextProvider>
  );
}
