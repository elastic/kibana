/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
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

/** Reports once per mount, when stats have settled or the timeout passed. */
export const useTrackMapViewed = ({
  unit,
  savedConnectedDestinationIds,
  nodeCount,
  readOnly,
  isUnitLoaded,
}: {
  /** The saved unit, so the counts match the stats and leave out unsaved edits. */
  unit: Unit;
  /** The destinations that ask for stats: the others never get an entry to wait for. */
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
  latest.current = { unit, savedConnectedDestinationIds, nodeCount, readOnly };
  const hasReported = useRef(false);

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

    return () => {
      clearTimeout(timeout);
      subscription.unsubscribe();
    };
  }, [isUnitLoaded, statsActorRef, telemetryClient]);
};
