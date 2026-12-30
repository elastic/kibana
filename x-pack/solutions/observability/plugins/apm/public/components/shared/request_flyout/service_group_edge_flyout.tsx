/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiFieldSearch,
  EuiSwitch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { MAX_CONNECTION_RESOURCES, MAX_DEPENDENCY_SERVICE_NAMES } from '@kbn/apm-api-shared';
import { getEbtProps } from '@kbn/ebt-click';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo, useState } from 'react';
import type { ServiceGroupConnection, ServiceMapEdge } from '../../../../common/service_map';
import { DEFAULT_EDGE_STYLE } from '../../../../common/service_map/constants';
import { createEdgeMarker, getEdgeId } from '../../../../common/service_map/utils';
import type { Environment } from '../../../../common/environment_rt';
import { TimeRangeMetadataContextProvider } from '../../../context/time_range_metadata/time_range_metadata_context';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useServiceMapEdgeFlyoutProps } from '../../app/service_map/use_service_map_edge_flyout_props';
import { REQUEST_FLYOUT_EBT_ACTIONS, REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { ExpandableNameCell } from './expandable_name_cell';
import { GroupEdgeSummaryStats } from './group_edge_summary';
import {
  filterGroupEdgeRows,
  groupEdgeConnectionResources,
  groupEdgeServiceName,
  sortGroupEdgeRows,
  type GroupEdgeRow,
} from './group_edge_rows';
import { RequestFlyoutMapSelectionProvider } from './latency_map';
import { RequestFlyoutNoMetricsMessage } from './no_metrics_message';
import { RequestFlyoutKeyMetrics } from './request_flyout_key_metrics';
import { RequestFlyoutLevel } from './request_flyout_level';
import { RequestFlyoutContextProvider, type RequestFlyoutDeps } from './request_flyout_context';
import { getCallRateColumn, getFailureRateColumn } from './table_columns';
import type { RequestFlyoutConnection } from './types';
import { hasMetrics } from './types';
import { useGroupEdgeStats } from './use_group_edge_stats';
import { useTablePagination } from './use_table_pagination';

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
    connections: data.serviceGroupConnections ?? [],
  };
  const backward =
    data.isBidirectional && data.reverse
      ? {
          sourceLabel: data.reverse.sourceLabel ?? forward.targetLabel,
          targetLabel: data.reverse.targetLabel ?? forward.sourceLabel,
          connections: data.reverse.serviceGroupConnections ?? [],
        }
      : undefined;
  // Keyed by edge id. When only the other direction lists connections, open on that one.
  const [reversed, setReversed] = useState(
    () => forward.connections.length === 0 && (backward?.connections.length ?? 0) > 0
  );
  const [selected, setSelected] = useState<ServiceGroupConnection | null>(null);
  const [search, setSearch] = useState('');
  const [failingOnly, setFailingOnly] = useState(false);
  // A refresh can drop the reverse direction or the open pair. Ignore that state for this render
  // instead of writing it back, which would render the flyout again.
  const showingReverse = Boolean(reversed && backward);
  const active = showingReverse && backward ? backward : forward;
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
    const resources = [...new Set(active.connections.flatMap(groupEdgeConnectionResources))];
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
  const rows = useMemo(() => sortGroupEdgeRows(stats.rows), [stats.rows]);
  const filteredRows = useMemo(
    () => filterGroupEdgeRows(rows, { search, failingOnly }),
    [rows, search, failingOnly]
  );
  const { pageItems, pagination, onTableChange } = useTablePagination(filteredRows);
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
  const childContext = useMemo(
    () =>
      flyoutConnection && hasMetrics(flyoutConnection)
        ? { deps, connection: flyoutConnection, filters }
        : null,
    [deps, flyoutConnection, filters]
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
  const searchLabel = i18n.translate('xpack.apm.serviceGroupEdgeFlyout.searchPlaceholder', {
    defaultMessage: 'Search by service name',
  });
  const columns: Array<EuiBasicTableColumn<GroupEdgeRow>> = useMemo(
    () => [
      {
        name: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.connectionColumn', {
          defaultMessage: 'Connection',
        }),
        render: (row: GroupEdgeRow) => (
          <ExpandableNameCell
            data-test-subj="serviceGroupEdgeConnection"
            ebtElement={REQUEST_FLYOUT_EBT_ELEMENTS.GROUP_CONNECTION}
            name={`${row.sourceLabel} → ${row.targetLabel}`}
            isExpanded={
              openConnection?.source === row.source && openConnection?.target === row.target
            }
            onToggle={() =>
              setSelected((current) =>
                current?.source === row.source && current?.target === row.target
                  ? null
                  : row.connection
              )
            }
          />
        ),
      },
      getCallRateColumn<GroupEdgeRow>(
        'throughput',
        i18n.translate('xpack.apm.serviceGroupEdgeFlyout.throughputColumn', {
          defaultMessage: 'Throughput',
        })
      ),
      getFailureRateColumn<GroupEdgeRow>(
        'failureRate',
        i18n.translate('xpack.apm.serviceGroupEdgeFlyout.failedTransactionRateColumn', {
          defaultMessage: 'Failed transaction rate',
        })
      ),
    ],
    [openConnection]
  );
  const covered = stats.coveredConnections;
  // Chart caps and stats caps are different. A direction can have complete row totals
  // while the key-metric charts still drop services or resources past their own limit.
  const partialBanner =
    covered != null && !stats.isLoading && !stats.hasError
      ? {
          coverage: covered < stats.totalConnections,
          calls: stats.partial && covered === stats.totalConnections,
          charts: chart.truncated,
          covered,
        }
      : null;
  const showPartial =
    partialBanner != null &&
    (partialBanner.coverage || partialBanner.calls || partialBanner.charts);

  return (
    <TimeRangeMetadataContextProvider
      uiSettings={deps.core.uiSettings}
      start={start}
      end={end}
      kuery=""
      useSpanName={false}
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
                      setSearch('');
                      setFailingOnly(false);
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
              <RequestFlyoutContextProvider value={chartContext}>
                <RequestFlyoutMapSelectionProvider
                  resetKey={`${showingReverse ? 'reverse' : 'forward'}:${active.sourceLabel}:${active.targetLabel}`}
                >
                  <RequestFlyoutKeyMetrics allowLatencyMap />
                </RequestFlyoutMapSelectionProvider>
              </RequestFlyoutContextProvider>
              <EuiSpacer size="m" />
              {showPartial && partialBanner && (
                <>
                  <EuiText size="xs" color="subdued" data-test-subj="serviceGroupEdgePartial">
                    {partialBanner.coverage && (
                      <>
                        <FormattedMessage
                          id="xpack.apm.serviceGroupEdgeFlyout.partialConnections"
                          defaultMessage="Stats cover {covered} of {total} connections."
                          values={{
                            covered: partialBanner.covered,
                            total: stats.totalConnections,
                          }}
                        />
                        {partialBanner.charts ? ' ' : null}
                      </>
                    )}
                    {partialBanner.calls && (
                      <>
                        <FormattedMessage
                          id="xpack.apm.serviceGroupEdgeFlyout.partialCalls"
                          defaultMessage="Some calls behind these connections are not included in the totals."
                        />
                        {partialBanner.charts ? ' ' : null}
                      </>
                    )}
                    {partialBanner.charts && (
                      <FormattedMessage
                        id="xpack.apm.serviceGroupEdgeFlyout.partialChartsDescription"
                        defaultMessage="Key metrics charts include at most the first {maxServices} services and {maxResources} resources."
                        values={{
                          maxServices: MAX_DEPENDENCY_SERVICE_NAMES,
                          maxResources: MAX_CONNECTION_RESOURCES,
                        }}
                      />
                    )}
                  </EuiText>
                  <EuiSpacer size="m" />
                </>
              )}
              {stats.summary ? (
                <>
                  <GroupEdgeSummaryStats summary={stats.summary} />
                  <EuiSpacer size="m" />
                </>
              ) : null}
              <EuiTitle size="xs">
                <h3>
                  {i18n.translate('xpack.apm.serviceGroupEdgeFlyout.connectionsTitle', {
                    defaultMessage: 'Connections',
                  })}
                </h3>
              </EuiTitle>
              <EuiSpacer size="s" />
              <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
                <EuiFlexItem>
                  <EuiFieldSearch
                    compressed
                    fullWidth
                    incremental
                    isClearable
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={searchLabel}
                    aria-label={searchLabel}
                    data-test-subj="serviceGroupEdgeSearch"
                  />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiSwitch
                    compressed
                    label={i18n.translate('xpack.apm.serviceGroupEdgeFlyout.failingOnlyLabel', {
                      defaultMessage: 'Failing only',
                    })}
                    checked={failingOnly}
                    onChange={(event) => setFailingOnly(event.target.checked)}
                    data-test-subj="requestFlyoutFailingOnly"
                    {...getEbtProps({
                      action: REQUEST_FLYOUT_EBT_ACTIONS.FILTER_FAILING,
                      element: REQUEST_FLYOUT_EBT_ELEMENTS.FAILING_ONLY,
                    })}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiSpacer size="s" />
              <EuiBasicTable
                columns={columns}
                items={pageItems}
                itemId={(row) => getEdgeId(row.source, row.target)}
                loading={stats.isLoading}
                pagination={pagination}
                onChange={onTableChange}
                error={
                  stats.hasError
                    ? i18n.translate('xpack.apm.serviceGroupEdgeFlyout.errorLabel', {
                        defaultMessage: 'Unable to load the stats of these connections.',
                      })
                    : undefined
                }
                noItemsMessage={
                  stats.isLoading
                    ? i18n.translate('xpack.apm.serviceGroupEdgeFlyout.loadingLabel', {
                        defaultMessage: 'Loading connections…',
                      })
                    : i18n.translate('xpack.apm.serviceGroupEdgeFlyout.noMatchesLabel', {
                        defaultMessage: 'No connections match.',
                      })
                }
                tableCaption={i18n.translate('xpack.apm.serviceGroupEdgeFlyout.tableCaption', {
                  defaultMessage: 'Connections behind this edge',
                })}
                data-test-subj="serviceGroupEdgeTable"
              />
            </div>
          )}
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
      {openConnection && flyoutConnection && (
        <RequestFlyoutContextProvider
          key={getEdgeId(openConnection.source, openConnection.target)}
          value={childContext}
        >
          <RequestFlyoutLevel
            data-test-subj="requestFlyout"
            title={`${flyoutConnection.sourceLabel} → ${flyoutConnection.targetLabel}`}
            onClose={() => setSelected(null)}
            session="inherit"
            size="fill"
            childSession="start"
            historyKey={historyKey}
          />
        </RequestFlyoutContextProvider>
      )}
    </TimeRangeMetadataContextProvider>
  );
}
