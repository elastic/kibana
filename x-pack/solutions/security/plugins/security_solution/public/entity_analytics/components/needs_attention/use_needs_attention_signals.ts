/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { TimeRange } from '../../../../common/entity_analytics/home/constants';
import type { ReadAccess } from '../home/entities_grid';
import type { EntityFilters } from '../home/entities_grid/common';
import type { SignalCardData } from '../home/needs_attention_tiles/data';
import { RISK_MOVER_MIN_SCORE_CHANGE } from '../home/needs_attention_tiles/queries/risk_history';
import { getCountIssue } from '../home/needs_attention_tiles/tile_count_issue';
import {
  useAlertBasedTiles,
  useAlertBasedTilesDelta,
  useAlertBasedTilesSeries,
  useEntitiesWithAnomaliesCount,
  useEntitiesWithAnomaliesDelta,
  useEntitiesWithAnomaliesSeries,
  useNewEntityCount,
  useNewEntityDelta,
  useNewEntitySeries,
  useNewlyHighCriticalCount,
  useNewlyHighCriticalDelta,
  useRiskMoversCount,
  useRiskMoversDelta,
  useRiskTilesSeries,
  useTilesErrorNotice,
  useTilesLoadTelemetry,
  useTilesTimeoutNotice,
} from '../home/needs_attention_tiles/hooks';
import type { TilesLoadPage } from '../home/needs_attention_tiles/hooks/use_tiles_load_telemetry';

interface SignalSourceOptions {
  spaceId: string;
  timeRange: TimeRange;
  entityFilters: EntityFilters;
  skip: boolean;
  withTrends: boolean;
}

interface AccessSignalSourceOptions extends SignalSourceOptions {
  hasAccess: boolean | undefined;
}

// The signals come from four sources (alerts, anomalies, new entities and risk scores). Each hook
// below runs one source's chain: its count, then its change against the previous period, then its
// sparkline, each starting once the one before it has settled (a count whose query cannot run is
// not waited for), so a slow count delays only its own signals.

/** Severely alerting and Watchlisted & alerting: both come from the same alerts query. */
const useAlertSignals = ({
  spaceId,
  timeRange,
  entityFilters,
  skip,
  withTrends,
  hasAccess,
}: AccessSignalSourceOptions) => {
  const skipSource = skip || !hasAccess;
  const canRead = hasAccess !== false;

  const {
    severeAlertsCount,
    severeAlertsEntityIds,
    watchlistedCount,
    watchlistedEntityIds,
    hasCount,
    isLoading,
    isCountPending,
    isTimedOut,
    isMissingIndex,
    error,
  } = useAlertBasedTiles({ spaceId, timeRange, entityFilters, skip: skipSource });
  const {
    severeAlertsDelta,
    watchlistedDelta,
    severeAlertsPrevious,
    watchlistedPrevious,
    isDeltaLoading,
    isHistoryMissing,
    reachesBack,
    failure: deltaFailure,
  } = useAlertBasedTilesDelta({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource,
    isReady: !isCountPending,
    severeAlertsCount,
    watchlistedCount,
    hasCount,
  });
  const {
    alertsTrend,
    watchlistedTrend,
    isTrendLoading,
  } = useAlertBasedTilesSeries({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource || !withTrends,
    isReady: !isCountPending && !isDeltaLoading,
    reachesBack,
    hasCount,
    severeAlertsCount,
    watchlistedCount,
    severeAlertsBaseline: severeAlertsPrevious,
    watchlistedBaseline: watchlistedPrevious,
  });

  const severeAlertsCard = useMemo(
    (): SignalCardData => ({
      id: 'entitiesWithAlerts',
      title: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAlerts.title',
        {
          defaultMessage: 'Severely alerting',
        }
      ),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAlerts.description',
        {
          defaultMessage: 'Have at least one high- or critical-severity alert',
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAlerts.filterLabel',
        {
          defaultMessage: 'Entities with alerts ({timeRange})',
          values: { timeRange },
        }
      ),
      value: severeAlertsCount,
      delta: severeAlertsDelta,
      isDeltaLoading,
      isDeltaUnavailable: isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend: alertsTrend,
      isLoading,
      hasCount,
      entityIds: severeAlertsEntityIds,
      // Without an alerts index the tile shows 0, which isn't a real count.
      isUnavailable: Boolean(error) || isMissingIndex,
      countIssue: getCountIssue({
        noAccess: canRead ? undefined : 'alerts',
        timedOut: isTimedOut,
        missing: isMissingIndex ? 'alertsIndex' : undefined,
        hasError: Boolean(error),
      }),
    }),
    [
      timeRange,
      severeAlertsCount,
      severeAlertsDelta,
      isDeltaLoading,
      isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      alertsTrend,
      isLoading,
      hasCount,
      severeAlertsEntityIds,
      error,
      isMissingIndex,
      canRead,
      isTimedOut,
    ]
  );

  const watchlistedCard = useMemo(
    (): SignalCardData => ({
      id: 'watchlisted',
      title: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.watchlisted.title',
        {
          defaultMessage: 'Watchlisted & alerting',
        }
      ),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.watchlisted.description',
        {
          defaultMessage: 'On a watchlist with at least one alert in this period',
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.watchlisted.filterLabel',
        {
          defaultMessage: 'Watchlisted',
        }
      ),
      value: watchlistedCount,
      delta: watchlistedDelta,
      isDeltaLoading,
      isDeltaUnavailable: isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend: watchlistedTrend,
      isLoading,
      hasCount,
      entityIds: watchlistedEntityIds,
      // Without an alerts index the tile shows 0, which isn't a real count.
      isUnavailable: Boolean(error) || isMissingIndex,
      countIssue: getCountIssue({
        noAccess: canRead ? undefined : 'alerts',
        timedOut: isTimedOut,
        missing: isMissingIndex ? 'alertsIndex' : undefined,
        hasError: Boolean(error),
      }),
    }),
    [
      watchlistedCount,
      watchlistedDelta,
      isDeltaLoading,
      isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      watchlistedTrend,
      isLoading,
      hasCount,
      watchlistedEntityIds,
      error,
      isMissingIndex,
      canRead,
      isTimedOut,
    ]
  );

  return {
    severeAlertsCard,
    watchlistedCard,
    severeAlertsEntityIds,
    watchlistedEntityIds,
    isCountPending,
    isLoading,
    isTimedOut,
    loadState: tileLoadState(isCountPending, isDeltaLoading, isTrendLoading, isTimedOut, error),
  };
};

const useAnomaliesSignal = ({
  spaceId,
  timeRange,
  entityFilters,
  skip,
  withTrends,
  hasAccess,
}: AccessSignalSourceOptions) => {
  const skipSource = skip || !hasAccess;
  const canRead = hasAccess !== false;

  const {
    count,
    entityIds,
    hasCount,
    isLoading,
    isMissingJobs,
    isCountPending,
    isTimedOut,
    error,
  } = useEntitiesWithAnomaliesCount({ spaceId, timeRange, entityFilters, skip: skipSource });
  const {
    delta,
    previous,
    isDeltaLoading,
    isHistoryMissing,
    reachesBack,
    failure: deltaFailure,
  } = useEntitiesWithAnomaliesDelta({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource,
    isReady: !isCountPending,
    count,
    hasCount,
  });
  const { trend, isTrendLoading } = useEntitiesWithAnomaliesSeries({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource || !withTrends,
    isReady: !isCountPending && !isDeltaLoading,
    reachesBack,
    hasCount,
    count,
    deltaBaseline: previous,
  });

  const card = useMemo(
    (): SignalCardData => ({
      id: 'entitiesWithAnomalies',
      title: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAnomalies.title',
        {
          defaultMessage: 'Anomalous',
        }
      ),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAnomalies.description',
        {
          defaultMessage: 'Flagged by at least one ML anomaly',
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.entitiesWithAnomalies.filterLabel',
        {
          defaultMessage: 'Entities with anomalies ({timeRange})',
          values: { timeRange },
        }
      ),
      value: count,
      delta,
      isDeltaLoading,
      isDeltaUnavailable: isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend,
      isLoading,
      hasCount,
      entityIds,
      // Without ML jobs the tile shows 0, which isn't a real count.
      isUnavailable: Boolean(error) || isMissingJobs,
      countIssue: getCountIssue({
        noAccess: canRead ? undefined : 'anomalies',
        timedOut: isTimedOut,
        missing: isMissingJobs ? 'anomalyJobs' : undefined,
        hasError: Boolean(error),
      }),
    }),
    [
      timeRange,
      count,
      delta,
      isDeltaLoading,
      isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend,
      isLoading,
      hasCount,
      entityIds,
      error,
      isMissingJobs,
      canRead,
      isTimedOut,
    ]
  );

  return {
    card,
    entityIds,
    isCountPending,
    isLoading,
    isTimedOut,
    loadState: tileLoadState(isCountPending, isDeltaLoading, isTrendLoading, isTimedOut, error),
  };
};

const useNewEntitySignal = ({
  spaceId,
  timeRange,
  entityFilters,
  skip,
  withTrends,
}: SignalSourceOptions) => {
  const {
    count,
    entityIds,
    hasCount,
    isLoading,
    isCountPending,
    isTimedOut,
    error,
  } = useNewEntityCount({ spaceId, timeRange, entityFilters, skip });
  const {
    delta,
    previous,
    isDeltaLoading,
    isHistoryMissing,
    reachesBack,
    failure: deltaFailure,
  } = useNewEntityDelta({
    spaceId,
    timeRange,
    entityFilters,
    skip,
    isReady: !isCountPending,
    count,
    hasCount,
  });
  const { trend, isTrendLoading } = useNewEntitySeries({
    spaceId,
    timeRange,
    entityFilters,
    skip: skip || !withTrends,
    isReady: !isCountPending && !isDeltaLoading,
    reachesBack,
    hasCount,
    count,
    deltaBaseline: previous,
  });

  const card = useMemo(
    (): SignalCardData => ({
      id: 'newEntity',
      title: i18n.translate('xpack.securitySolution.entityAnalytics.home.tiles.newEntity.title', {
        defaultMessage: 'New & alerting',
      }),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.newEntity.description',
        {
          defaultMessage: 'First seen in this period with at least one alert',
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.newEntity.filterLabel',
        {
          defaultMessage: 'New entity (last {timeRange})',
          values: { timeRange },
        }
      ),
      value: count,
      delta,
      isDeltaLoading,
      isDeltaUnavailable: isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend,
      isLoading,
      hasCount,
      entityIds,
      isUnavailable: Boolean(error),
      countIssue: getCountIssue({
        timedOut: isTimedOut,
        hasError: Boolean(error),
      }),
    }),
    [
      timeRange,
      count,
      delta,
      isDeltaLoading,
      isHistoryMissing,
      deltaFailure,
      isTrendLoading,
      trend,
      isLoading,
      hasCount,
      entityIds,
      error,
      isTimedOut,
    ]
  );

  return {
    card,
    entityIds,
    isCountPending,
    isLoading,
    isTimedOut,
    loadState: tileLoadState(isCountPending, isDeltaLoading, isTrendLoading, isTimedOut, error),
  };
};

/** Newly high-risk and Risk movers: both read the same risk score history. */
const useRiskSignals = ({
  spaceId,
  timeRange,
  entityFilters,
  skip,
  withTrends,
  hasAccess,
}: AccessSignalSourceOptions) => {
  const skipSource = skip || !hasAccess;
  const canRead = hasAccess !== false;

  const {
    count: moversCount,
    entityIds: moversEntityIds,
    hasCount: moversHasCount,
    isLoading: moversLoading,
    isMissingIndex: moversMissingIndex,
    isCountPending: moversPending,
    isTimedOut: moversTimedOut,
    error: moversError,
  } = useRiskMoversCount({ spaceId, timeRange, entityFilters, skip: skipSource });
  const {
    count: newlyHighCount,
    entityIds: newlyHighEntityIds,
    hasCount: newlyHighHasCount,
    isLoading: newlyHighLoading,
    isMissingIndex: newlyHighMissingIndex,
    isCountPending: newlyHighPending,
    isTimedOut: newlyHighTimedOut,
    error: newlyHighError,
  } = useNewlyHighCriticalCount({ spaceId, timeRange, entityFilters, skip: skipSource });
  const {
    delta: moversDelta,
    previous: moversPrevious,
    isDeltaLoading: moversDeltaLoading,
    isHistoryMissing: moversHistoryMissing,
    reachesBack: moversReachesBack,
    failure: moversDeltaFailure,
  } = useRiskMoversDelta({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource,
    isReady: !moversPending,
    count: moversCount,
    hasCount: moversHasCount,
  });
  const {
    delta: newlyHighDelta,
    previous: newlyHighPrevious,
    isDeltaLoading: newlyHighDeltaLoading,
    isHistoryMissing: newlyHighHistoryMissing,
    reachesBack: newlyHighReachesBack,
    failure: newlyHighDeltaFailure,
  } = useNewlyHighCriticalDelta({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource,
    isReady: !newlyHighPending,
    count: newlyHighCount,
    hasCount: newlyHighHasCount,
  });
  // One query serves both sparklines, so it waits for both signals.
  const { riskMoversTrend, newlyHighCriticalTrend, isTrendLoading } = useRiskTilesSeries({
    spaceId,
    timeRange,
    entityFilters,
    skip: skipSource || !withTrends,
    isReady: !moversPending && !newlyHighPending && !moversDeltaLoading && !newlyHighDeltaLoading,
    riskMoversReachesBack: moversReachesBack,
    newlyHighCriticalReachesBack: newlyHighReachesBack,
    riskMoversHasCount: moversHasCount,
    newlyHighCriticalHasCount: newlyHighHasCount,
    riskMoversCount: moversCount,
    newlyHighCriticalCount: newlyHighCount,
    riskMoversBaseline: moversPrevious,
    newlyHighCriticalBaseline: newlyHighPrevious,
  });

  const newlyHighCriticalCard = useMemo(
    (): SignalCardData => ({
      id: 'newlyHighCritical',
      title: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.newlyHighCritical.title',
        {
          defaultMessage: 'Newly high-risk',
        }
      ),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.newlyHighCritical.description',
        {
          defaultMessage: 'Risk level climbed to high or critical',
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.newlyHighCritical.filterLabel',
        {
          defaultMessage: 'Newly high/critical',
        }
      ),
      value: newlyHighCount,
      delta: newlyHighDelta,
      isDeltaLoading: newlyHighDeltaLoading,
      isDeltaUnavailable: newlyHighHistoryMissing,
      deltaFailure: newlyHighDeltaFailure,
      isTrendLoading,
      trend: newlyHighCriticalTrend,
      isLoading: newlyHighLoading,
      hasCount: newlyHighHasCount,
      entityIds: newlyHighEntityIds,
      isUnavailable: Boolean(newlyHighError),
      countIssue: getCountIssue({
        noAccess: canRead ? undefined : 'risk',
        timedOut: newlyHighTimedOut,
        missing: newlyHighMissingIndex ? 'riskData' : undefined,
        hasError: Boolean(newlyHighError),
      }),
    }),
    [
      newlyHighCount,
      newlyHighDelta,
      newlyHighDeltaLoading,
      newlyHighHistoryMissing,
      newlyHighDeltaFailure,
      isTrendLoading,
      newlyHighCriticalTrend,
      newlyHighLoading,
      newlyHighHasCount,
      newlyHighEntityIds,
      newlyHighError,
      canRead,
      newlyHighTimedOut,
      newlyHighMissingIndex,
    ]
  );

  const riskMoversCard = useMemo(
    (): SignalCardData => ({
      id: 'riskMovers',
      title: i18n.translate('xpack.securitySolution.entityAnalytics.home.tiles.riskMovers.title', {
        defaultMessage: 'Risk movers',
      }),
      description: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.riskMovers.description',
        {
          defaultMessage: 'Risk score up by {points} or more',
          values: { points: RISK_MOVER_MIN_SCORE_CHANGE },
        }
      ),
      filterLabel: i18n.translate(
        'xpack.securitySolution.entityAnalytics.home.tiles.riskMovers.filterLabel',
        {
          defaultMessage: 'Risk movers',
        }
      ),
      value: moversCount,
      delta: moversDelta,
      isDeltaLoading: moversDeltaLoading,
      isDeltaUnavailable: moversHistoryMissing,
      deltaFailure: moversDeltaFailure,
      isTrendLoading,
      trend: riskMoversTrend,
      isLoading: moversLoading,
      hasCount: moversHasCount,
      entityIds: moversEntityIds,
      isUnavailable: Boolean(moversError),
      countIssue: getCountIssue({
        noAccess: canRead ? undefined : 'risk',
        timedOut: moversTimedOut,
        missing: moversMissingIndex ? 'riskData' : undefined,
        hasError: Boolean(moversError),
      }),
    }),
    [
      moversCount,
      moversDelta,
      moversDeltaLoading,
      moversHistoryMissing,
      moversDeltaFailure,
      isTrendLoading,
      riskMoversTrend,
      moversLoading,
      moversHasCount,
      moversEntityIds,
      moversError,
      canRead,
      moversTimedOut,
      moversMissingIndex,
    ]
  );

  return {
    newlyHighCriticalCard,
    riskMoversCard,
    newlyHighEntityIds,
    moversEntityIds,
    isCountPending: moversPending || newlyHighPending,
    isLoading: moversLoading || newlyHighLoading,
    isTimedOut: moversTimedOut || newlyHighTimedOut,
    riskMoversLoadState: tileLoadState(
      moversPending,
      moversDeltaLoading,
      isTrendLoading,
      moversTimedOut,
      moversError
    ),
    newlyHighCriticalLoadState: tileLoadState(
      newlyHighPending,
      newlyHighDeltaLoading,
      isTrendLoading,
      newlyHighTimedOut,
      newlyHighError
    ),
  };
};

export const useNeedsAttentionSignals = ({
  spaceId,
  timeRange,
  entityFilters,
  readAccess,
  skip,
  withTrends = true,
  page
}: {
  spaceId: string;
  timeRange: TimeRange;
  entityFilters: EntityFilters;
  readAccess: ReadAccess;
  skip: boolean;
  // False leaves out the sparkline series
  withTrends?: boolean;
  page: TilesLoadPage;
}) => {
  const options = { spaceId, timeRange, entityFilters, skip, withTrends };
  const alerts = useAlertSignals({ ...options, hasAccess: readAccess.alerts });
  const anomalies = useAnomaliesSignal({ ...options, hasAccess: readAccess.anomalies });
  const newEntity = useNewEntitySignal(options);
  const risk = useRiskSignals({ ...options, hasAccess: readAccess.risk });

  // A new range or filter is a new page load for the notices and the load telemetry.
  const runKey = `${timeRange}:${JSON.stringify(entityFilters)}`;
  useTilesTimeoutNotice(
    alerts.isTimedOut || anomalies.isTimedOut || newEntity.isTimedOut || risk.isTimedOut,
    runKey
  );

  useTilesLoadTelemetry({
    skip,
    runKey,
    page,
    withTrends,
    timeRange,
    hasEntityFilters: Object.values(entityFilters).some((values) => values.length > 0),
    tiles: {
      alerts: alerts.loadState,
      anomalies: anomalies.loadState,
      newEntity: newEntity.loadState,
      riskMovers: risk.riskMoversLoadState,
      newlyHighCritical: risk.newlyHighCriticalLoadState,
    },
  });

  const cards = useMemo(
    (): SignalCardData[] => [
      alerts.severeAlertsCard,
      risk.newlyHighCriticalCard,
      risk.riskMoversCard,
      newEntity.card,
      anomalies.card,
      alerts.watchlistedCard,
    ],
    [
      alerts.severeAlertsCard,
      alerts.watchlistedCard,
      risk.newlyHighCriticalCard,
      risk.riskMoversCard,
      newEntity.card,
      anomalies.card,
    ]
  );

  const tileEntityIds = useMemo(
    () => ({
      entitiesWithAlerts: alerts.severeAlertsEntityIds,
      entitiesWithAnomalies: anomalies.entityIds,
      riskMovers: risk.moversEntityIds,
      newlyHighCritical: risk.newlyHighEntityIds,
      watchlisted: alerts.watchlistedEntityIds,
      newEntity: newEntity.entityIds,
    }),
    [
      alerts.severeAlertsEntityIds,
      alerts.watchlistedEntityIds,
      anomalies.entityIds,
      risk.moversEntityIds,
      risk.newlyHighEntityIds,
      newEntity.entityIds,
    ]
  );

  // One toast names every tile whose count failed, once all the counts have settled.
  const failedTileTitles = useMemo(
    () =>
      cards
        .filter(({ countIssue }) => countIssue?.kind === 'issue' && countIssue.cause === 'failed')
        .map(({ title }) => title),
    [cards]
  );
  const areCountsSettled =
    !alerts.isLoading && !anomalies.isLoading && !newEntity.isLoading && !risk.isLoading;
  useTilesErrorNotice(failedTileTitles, areCountsSettled, runKey);

  return {
    cards,
    tileEntityIds,
    isAnySignalCountPending:
      alerts.isCountPending ||
      anomalies.isCountPending ||
      newEntity.isCountPending ||
      risk.isCountPending,
  };
};

const tileLoadState = (
  countPending: boolean,
  deltaLoading: boolean,
  trendLoading: boolean,
  timedOut: boolean,
  error: unknown
) => ({
  isCountPending: countPending,
  isDeltaLoading: deltaLoading,
  isTrendLoading: trendLoading,
  isTimedOut: timedOut,
  hasError: Boolean(error),
});
