/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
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
import { RequestFlyoutNoMetricsMessage } from './no_metrics_message';
import { RequestFlyoutLevel } from './request_flyout_level';
import { RequestFlyoutContextProvider, type RequestFlyoutDeps } from './request_flyout_context';
import { hasMetrics } from './types';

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
  const connections = useMemo(
    () =>
      [...active.connections].sort(
        (a, b) =>
          a.sourceLabel.localeCompare(b.sourceLabel) || a.targetLabel.localeCompare(b.targetLabel)
      ),
    [active.connections]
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
  const isSelected = (connection: ServiceGroupConnection) =>
    openConnection?.source === connection.source && openConnection?.target === connection.target;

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
          {connections.length === 0 ? (
            <RequestFlyoutNoMetricsMessage />
          ) : (
            <div data-test-subj="serviceGroupEdgeConnections">
              {connections.map((connection) => (
                <ExpandableNameCell
                  key={getEdgeId(connection.source, connection.target)}
                  data-test-subj="serviceGroupEdgeConnection"
                  ebtElement={REQUEST_FLYOUT_EBT_ELEMENTS.GROUP_CONNECTION}
                  name={`${connection.sourceLabel} → ${connection.targetLabel}`}
                  isExpanded={isSelected(connection)}
                  onToggle={() =>
                    setSelected((current) =>
                      current?.source === connection.source && current?.target === connection.target
                        ? null
                        : connection
                    )
                  }
                />
              ))}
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
