/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FlyoutTemplate } from '@kbn/flyout-template';
import React, { useMemo, useState } from 'react';
import type { ServiceGroupConnection, ServiceMapEdge } from '../../../../common/service_map';
import { getEdgeId } from '../../../../common/service_map/utils';
import type { Environment } from '../../../../common/environment_rt';
import { TimeRangeMetadataContextProvider } from '../../../context/time_range_metadata/time_range_metadata_context';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useServiceMapEdgeFlyoutProps } from '../../app/service_map/use_service_map_edge_flyout_props';
import { RequestFlyoutDirectionTitle } from './direction_switch';
import { REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { ExpandableNameCell } from './expandable_name_cell';
import { RequestFlyoutNoMetricsMessage } from './no_metrics_message';
import { RequestFlyoutLevel } from './request_flyout_level';
import { RequestFlyoutChildProvider } from './request_flyout_child';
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
  // Keyed by edge id at the call site, so opening another edge starts on the drawn direction.
  const [reversed, setReversed] = useState(false);
  const [selected, setSelected] = useState<ServiceGroupConnection | null>(null);
  const active = reversed && backward ? backward : forward;
  const connections = useMemo(
    () =>
      [...active.connections].sort(
        (a, b) =>
          a.sourceLabel.localeCompare(b.sourceLabel) || a.targetLabel.localeCompare(b.targetLabel)
      ),
    [active.connections]
  );
  const selectedEdge = useMemo(
    () =>
      selected
        ? {
            source: selected.source,
            target: selected.target,
            data: { isBidirectional: false as const, ...selected },
          }
        : null,
    [selected]
  );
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
  const isSelected = (connection: ServiceGroupConnection) =>
    selected?.source === connection.source && selected?.target === connection.target;

  return (
    <TimeRangeMetadataContextProvider
      uiSettings={deps.core.uiSettings}
      start={start}
      end={end}
      kuery=""
      useSpanName={false}
    >
      {/* The direction switch reads this context. A row's open pair is `selected`. */}
      <RequestFlyoutChildProvider render={() => null}>
        <FlyoutTemplate
          data-test-subj="serviceGroupEdgeFlyout"
          onClose={onClose}
          ownFocus={false}
          size="m"
          minWidth={660}
          session="start"
          historyKey={historyKey}
        >
          <FlyoutTemplate.Header
            title={
              backward ? (
                <RequestFlyoutDirectionTitle
                  title={title}
                  other={reversed ? forward : backward}
                  onSwitch={() => {
                    setSelected(null);
                    setReversed((current) => !current);
                  }}
                />
              ) : (
                title
              )
            }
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
                        current?.source === connection.source &&
                        current?.target === connection.target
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
      </RequestFlyoutChildProvider>
      {selected && flyoutConnection && (
        <RequestFlyoutContextProvider
          key={getEdgeId(selected.source, selected.target)}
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
