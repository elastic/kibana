/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import useInterval from 'react-use/lib/useInterval';
import { useQuery } from '@kbn/react-query';
import type { EntityMaintainerResponseItem } from '@kbn/entity-store/common';
import { useEntityAnalyticsRoutes } from '../../../api/api';

type RiskEngineRunState =
  | { status: 'not_running' }
  | { status: 'never_ran' }
  | { status: 'failed'; at: string }
  | { status: 'partial'; at: string }
  | { status: 'stale'; at: string }
  | { status: 'ok'; at: string };

type MaintainerRunFields = Pick<
  EntityMaintainerResponseItem,
  'taskStatus' | 'interval' | 'lastSuccessTimestamp' | 'lastErrorTimestamp'
> &
  Partial<Pick<EntityMaintainerResponseItem, 'lastRunFailure'>>;

const REFETCH_INTERVAL_MS = 60_000;
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
const STALE_AFTER_INTERVALS = 2;

export const useRiskEngineRunState = () => {
  const { fetchRiskScoreMaintainer } = useEntityAnalyticsRoutes();

  // A poll that returns the same maintainer does not re-render, so a clock tick is what lets a run
  // become stale (and "ran 5 minutes ago" move on) while the page stays open.
  const [now, setNow] = useState(Date.now);
  useInterval(() => setNow(Date.now()), REFETCH_INTERVAL_MS);

  const {
    data: maintainer,
    isLoading,
    isError,
  } = useQuery(
    ['overview-footer-risk-engine-maintainer'],
    async () => (await fetchRiskScoreMaintainer()) ?? null,
    { refetchInterval: REFETCH_INTERVAL_MS }
  );

  return {
    runState:
      maintainer === undefined ? undefined : getRiskEngineRunState(maintainer ?? undefined, now),
    isLoading,
    isError,
  };
};

const parseIntervalMs = (interval: string): number | undefined => {
  const [, amount, unit] = /^(\d+)(s|m|h|d)$/.exec(interval) ?? [];
  return amount && unit ? Number(amount) * UNIT_MS[unit as keyof typeof UNIT_MS] : undefined;
};

export const getRiskEngineRunState = (
  maintainer: MaintainerRunFields | undefined,
  now: number
): RiskEngineRunState => {
  if (!maintainer || maintainer.taskStatus !== 'started') return { status: 'not_running' };

  const { lastSuccessTimestamp, lastErrorTimestamp, lastRunFailure, interval } = maintainer;
  const failedAfterLastSuccess =
    lastErrorTimestamp != null &&
    (lastSuccessTimestamp == null ||
      Date.parse(lastErrorTimestamp) > Date.parse(lastSuccessTimestamp));
  if (failedAfterLastSuccess) return { status: 'failed', at: lastErrorTimestamp };

  if (lastRunFailure?.kind === 'partial' && lastErrorTimestamp != null) {
    return { status: 'partial', at: lastErrorTimestamp };
  }

  if (lastSuccessTimestamp == null) return { status: 'never_ran' };

  const intervalMs = parseIntervalMs(interval);
  const isStale =
    intervalMs !== undefined &&
    now - Date.parse(lastSuccessTimestamp) > STALE_AFTER_INTERVALS * intervalMs;
  return { status: isStale ? 'stale' : 'ok', at: lastSuccessTimestamp };
};
