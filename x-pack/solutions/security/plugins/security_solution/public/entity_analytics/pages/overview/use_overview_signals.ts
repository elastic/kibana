/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useSpaceId } from '../../../common/hooks/use_space_id';
import { EMPTY_ENTITY_FILTERS } from '../../components/home/entities_grid/common';
import type { SignalCardId } from '../../components/home/needs_attention_tiles/data';
import type { TimeRange } from '../../components/home/queries/time_range';
import {
  useAlertBasedTiles,
  useAlertBasedTilesDelta,
  useEntitiesWithAnomaliesCount,
  useEntitiesWithAnomaliesDelta,
  useNewEntityCount,
  useNewEntityDelta,
  useNewlyHighCriticalCount,
  useNewlyHighCriticalDelta,
  useRiskMoversCount,
  useRiskMoversDelta,
} from '../../components/home/needs_attention_tiles/hooks';

export interface OverviewSignal {
  id: SignalCardId;
  title: string;
  description: string;
  count?: number;
  /** EUIDs of the entities behind the count. */
  entityIds?: string[];
  delta?: number;
  isLoading: boolean;
  /** Why there is no count, shown in its place. */
  unavailable?: string;
}

const t = (id: string, defaultMessage: string) =>
  i18n.translate(`xpack.securitySolution.entityAnalytics.overview.signals.${id}`, {
    defaultMessage,
  });

/** The All entities tiles for a range (24 hours unless given), from the same queries, so both pages agree. */
export const useOverviewSignals = (
  timeRange: TimeRange = '24h'
): { signals: OverviewSignal[]; entityCount: number } => {
  const spaceId = useSpaceId() ?? 'default';
  const options = { spaceId, timeRange, entityFilters: EMPTY_ENTITY_FILTERS };

  const alerts = useAlertBasedTiles({ ...options, skip: false });
  const anomalies = useEntitiesWithAnomaliesCount({ ...options, skip: false });
  const newEntity = useNewEntityCount({ ...options, skip: false });
  const movers = useRiskMoversCount({ ...options, skip: false });
  const newlyHC = useNewlyHighCriticalCount({ ...options, skip: false });

  const alertsDelta = useAlertBasedTilesDelta({
    ...options,
    skip: false,
    isReady: !alerts.isCountPending,
    severeAlertsCount: alerts.severeAlertsCount,
    watchlistedCount: alerts.watchlistedCount,
    hasCount: alerts.hasCount,
  });
  const anomaliesDelta = useEntitiesWithAnomaliesDelta({
    ...options,
    skip: false,
    isReady: !anomalies.isCountPending,
    count: anomalies.count,
    hasCount: anomalies.hasCount,
  });
  const newEntityDelta = useNewEntityDelta({
    ...options,
    isReady: !newEntity.isCountPending,
    count: newEntity.count,
    hasCount: newEntity.hasCount,
  });
  const moversDelta = useRiskMoversDelta({
    ...options,
    skip: false,
    isReady: !movers.isCountPending,
    count: movers.count,
    hasCount: movers.hasCount,
  });
  const newlyHCDelta = useNewlyHighCriticalDelta({
    ...options,
    skip: false,
    isReady: !newlyHC.isCountPending,
    count: newlyHC.count,
    hasCount: newlyHC.hasCount,
  });

  const signals = useMemo<OverviewSignal[]>(
    () => [
      {
        id: 'entitiesWithAlerts',
        title: t('entitiesWithAlerts.title', 'Severely alerting'),
        description: t(
          'entitiesWithAlerts.description',
          'Have at least one high- or critical-severity alert'
        ),
        count: alerts.hasCount ? alerts.severeAlertsCount : undefined,
        entityIds: alerts.severeAlertsEntityIds,
        delta: alertsDelta.severeAlertsDelta,
        isLoading: alerts.isLoading,
      },
      {
        id: 'newlyHighCritical',
        title: t('newlyHighCritical.title', 'Newly high-risk'),
        description: t('newlyHighCritical.description', 'Risk level climbed to high or critical'),
        count: newlyHC.hasCount ? newlyHC.count : undefined,
        entityIds: newlyHC.entityIds,
        delta: newlyHCDelta.delta,
        isLoading: newlyHC.isLoading,
      },
      {
        id: 'riskMovers',
        title: t('riskMovers.title', 'Risk movers'),
        description: t('riskMovers.description', 'Risk score up by 10 or more'),
        count: movers.hasCount ? movers.count : undefined,
        entityIds: movers.entityIds,
        delta: moversDelta.delta,
        isLoading: movers.isLoading,
      },
      {
        id: 'newEntity',
        title: t('newEntity.title', 'New & alerting'),
        description: t(
          'newEntity.description',
          'First seen in this period with at least one alert'
        ),
        count: newEntity.hasCount ? newEntity.count : undefined,
        entityIds: newEntity.entityIds,
        delta: newEntityDelta.delta,
        isLoading: newEntity.isLoading,
      },
      {
        id: 'entitiesWithAnomalies',
        title: t('entitiesWithAnomalies.title', 'Anomalous'),
        description: t('entitiesWithAnomalies.description', 'Flagged by at least one ML anomaly'),
        count: anomalies.hasCount ? anomalies.count : undefined,
        entityIds: anomalies.entityIds,
        delta: anomaliesDelta.delta,
        isLoading: anomalies.isLoading,
        unavailable: anomalies.isMissingJobs
          ? t('entitiesWithAnomalies.missingJobs', 'Requires anomaly detection jobs')
          : undefined,
      },
      {
        id: 'watchlisted',
        title: t('watchlisted.title', 'Watchlisted & alerting'),
        description: t(
          'watchlisted.description',
          'On a watchlist with at least one alert in this period'
        ),
        count: alerts.hasCount ? alerts.watchlistedCount : undefined,
        entityIds: alerts.watchlistedEntityIds,
        delta: alertsDelta.watchlistedDelta,
        isLoading: alerts.isLoading,
      },
    ],
    [
      alerts,
      alertsDelta,
      anomalies,
      anomaliesDelta,
      movers,
      moversDelta,
      newEntity,
      newEntityDelta,
      newlyHC,
      newlyHCDelta,
    ]
  );

  const entityCount = useMemo(
    () =>
      new Set([
        ...(alerts.severeAlertsEntityIds ?? []),
        ...(alerts.watchlistedEntityIds ?? []),
        ...(anomalies.entityIds ?? []),
        ...(newEntity.entityIds ?? []),
        ...(movers.entityIds ?? []),
        ...(newlyHC.entityIds ?? []),
      ]).size,
    [alerts, anomalies, newEntity, movers, newlyHC]
  );

  return { signals, entityCount };
};
