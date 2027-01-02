/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import type { Unit } from '../../../../services/unit_repository';
import { safeTrack } from '../../../../telemetry/safe_track';
import { getConfiguredDestinations } from '../../../streams_layout/destinations/destination_models';
import { getConfiguredSources } from '../../../streams_layout/sources/source_models';
import { useStatsManagerActorRef } from '../../../unit_stats/state_management/use_stats_manager';
import {
  getDestinationTelemetryStatus,
  getSourceTelemetryStatus,
} from './nodes/node_telemetry_status';
import { DESTINATION_TYPES_WITH_STATS } from './nodes/destination_stats_status';
import { SOURCE_TYPES_WITH_STATS } from './nodes/source_stats_status';

export const MAP_VIEWED_STATS_TIMEOUT_MS = 10_000;

const hasType = (types: readonly string[], type: string): boolean => types.includes(type);

export const useTrackMapViewed = ({
  unit,
  savedConnectedDestinationIds,
  nodeCount,
  readOnly,
  isUnitLoaded,
}: {
  /** Use the saved unit to match the stats. */
  unit: Unit;
  /** Disconnected destinations never request stats. */
  savedConnectedDestinationIds: ReadonlySet<string>;
  nodeCount: number;
  readOnly: boolean;
  isUnitLoaded: boolean;
}): void => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const statsActorRef = useStatsManagerActorRef();
  const latest = useRef({ unit, savedConnectedDestinationIds, nodeCount, readOnly });
  if (isUnitLoaded) {
    latest.current = { unit, savedConnectedDestinationIds, nodeCount, readOnly };
  }
  const hasReported = useRef(false);
  const reportOnLeave = useRef<() => void>();
  const [isWaiting, setIsWaiting] = useState(false);

  // Leaving reports from a layout cleanup, which runs before StreamsLayout clears the unit context.
  // Arming after a commit keeps the StrictMode effect replay from reporting early.
  useLayoutEffect(() => (isWaiting ? () => reportOnLeave.current?.() : undefined), [isWaiting]);

  useEffect(() => {
    if (!isUnitLoaded || hasReported.current) {
      return;
    }
    const readEntries = () => {
      const { components } = statsActorRef.getSnapshot().context;
      const configuredSources = getConfiguredSources(latest.current.unit);
      const configuredDestinations = getConfiguredDestinations(latest.current.unit);
      return {
        sourceCount: configuredSources.length,
        destinationCount: configuredDestinations.length,
        sources: configuredSources
          .filter(({ type }) => hasType(SOURCE_TYPES_WITH_STATS, type))
          .map(({ id }) => components.source[id]?.entry),
        destinations: configuredDestinations
          .filter(
            ({ id, type }) =>
              hasType(DESTINATION_TYPES_WITH_STATS, type) &&
              latest.current.savedConnectedDestinationIds.has(id)
          )
          .map(({ id }) => components.destination[id]?.entry),
      };
    };
    const report = () => {
      if (hasReported.current) {
        return;
      }
      hasReported.current = true;
      clearTimeout(timeout);
      subscription.unsubscribe();
      safeTrack(() => {
        const { sourceCount, destinationCount, sources, destinations } = readEntries();
        const { nodeCount: nodes, readOnly: isReadOnly } = latest.current;
        telemetryClient.trackMapViewed({
          mode: isReadOnly ? 'read_only' : 'editing',
          source_count: sourceCount,
          destination_count: destinationCount,
          node_count: nodes,
          error_node_count:
            sources.filter((entry) => getSourceTelemetryStatus(entry) === 'error').length +
            destinations.filter((entry) => getDestinationTelemetryStatus(entry) === 'error').length,
        });
      });
    };
    const reportWhenSettled = () => {
      const { sources, destinations } = readEntries();
      const isSettled = [...sources, ...destinations].every(
        (entry) => entry !== undefined && entry.status !== 'loading'
      );
      if (isSettled) {
        report();
      }
    };

    const subscription = statsActorRef.subscribe(reportWhenSettled);
    const timeout = setTimeout(report, MAP_VIEWED_STATS_TIMEOUT_MS);
    reportWhenSettled();
    if (!hasReported.current) {
      reportOnLeave.current = report;
      setIsWaiting(true);
    }

    return () => {
      clearTimeout(timeout);
      subscription.unsubscribe();
    };
  }, [isUnitLoaded, statsActorRef, telemetryClient]);
};
