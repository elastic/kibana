/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';
import type { RunMetrics } from './instrumentation/run_metrics_tracker';
import type { BuildLookupIndexResult } from './steps/build_lookup_index';
import type { AlertSourceCounts } from './steps/tally_alert_sources';

type EntityMaintainerRunSummary = Parameters<
  Parameters<NonNullable<RegisterEntityMaintainerConfig['run']>>[0]['telemetry']['report']
>[0];

export interface RiskScoreFrameworkStageSummary {
  name: 'base' | 'resolution' | 'reset_to_zero' | 'score_distributions' | 'prune';
  status: 'success' | 'error' | 'skipped';
  durationMs: number;
  applied?: number;
  skipReason?: string;
  errorKind?: string;
}

const EMPTY_FUNNEL = {
  scanned: 0,
  qualified: 0,
  applied: 0,
  failed: 0,
} as const;

/**
 * Global license/feature skip — once per scheduled run that cannot start.
 */
export const buildRiskScoreSkipEntityMaintainerRunSummary = ({
  skipReason,
}: {
  skipReason: string;
}): EntityMaintainerRunSummary => ({
  funnel: { ...EMPTY_FUNNEL },
  stages: [
    {
      name: 'run',
      status: 'skipped',
      durationMs: 0,
      skipReason,
    },
  ],
});

/**
 * Builds the entity-maintainers framework run-summary payload for phase 0
 * lookup-index build (once per maintainer run, not per entity type).
 */
export const buildRiskScorePhase0EntityMaintainerRunSummary = ({
  status,
  durationMs,
  summary,
  errorKind,
}: {
  status: 'success' | 'error' | 'aborted';
  durationMs: number;
  summary?: BuildLookupIndexResult;
  errorKind?: string;
}): EntityMaintainerRunSummary => {
  const entitiesIterated = summary?.entitiesIterated ?? 0;
  const lookupRowsWritten = summary?.lookupRowsWritten ?? 0;
  const lookupRowsFailed = summary?.lookupRowsFailed ?? 0;
  const pagesProcessed = summary?.pagesProcessed ?? 0;

  return {
    iterations: pagesProcessed,
    funnel: {
      scanned: entitiesIterated,
      qualified: entitiesIterated,
      applied: lookupRowsWritten,
      failed: lookupRowsFailed,
    },
    stages: [
      {
        name: 'phase0_lookup_build',
        durationMs,
        applied: lookupRowsWritten,
        ...(status === 'aborted'
          ? { status: 'skipped', skipReason: 'aborted' }
          : { status, ...(errorKind !== undefined ? { errorKind } : {}) }),
      },
    ],
  };
};

const MAX_ALERT_SOURCES = 30;
const MAX_SOURCE_NAME_LENGTH = 100;
const OTHER_SOURCE = 'other';

/**
 * One entry per source, for the top sources by alert count: `scanned` is every alert from the
 * source and `qualified` the ones scored. The rest is added up under `other`.
 */
export const buildAlertSources = (
  alertSources: Readonly<AlertSourceCounts>
): NonNullable<EntityMaintainerRunSummary['sources']> => {
  const ranked = Object.entries(alertSources).sort(
    ([nameA, a], [nameB, b]) =>
      b.scored + b.unmatched - (a.scored + a.unmatched) || nameA.localeCompare(nameB)
  );
  const rest = { scored: 0, unmatched: 0 };
  const entries: Array<{ id: string; scored: number; unmatched: number }> = [];
  ranked.forEach(([source, counts], index) => {
    if (index < MAX_ALERT_SOURCES) {
      entries.push({ id: source.slice(0, MAX_SOURCE_NAME_LENGTH), ...counts });
    } else {
      rest.scored += counts.scored;
      rest.unmatched += counts.unmatched;
    }
  });
  if (rest.scored + rest.unmatched > 0) {
    entries.push({ id: OTHER_SOURCE, ...rest });
  }
  return entries.map(({ id, scored, unmatched }) => ({
    id,
    scanned: scored + unmatched,
    qualified: scored,
    outcome: scored > 0 ? 'producing' : 'empty',
  }));
};

/** Builds an entity-type summary whose funnel covers base-scoring entity-store outcomes and keeps create failures qualified rather than skipped. */
export const buildRiskScoreEntityMaintainerRunSummary = ({
  entityType,
  metrics,
  stages,
  alertSources,
}: {
  entityType: string;
  metrics: RunMetrics;
  stages: RiskScoreFrameworkStageSummary[];
  /** Alerts per source from base scoring; leaves `sources` out when absent or empty. */
  alertSources?: Readonly<AlertSourceCounts>;
}): EntityMaintainerRunSummary => {
  const skipped = metrics.scoresDroppedNotInStore - metrics.entitiesCreateFailed;
  const qualifiedBase = metrics.scoresCalculatedBase - skipped;
  const appliedBase = metrics.scoresWrittenEntityStoreBase + metrics.entitiesCreated;
  const failedBase = metrics.scoresFailedBase + metrics.entitiesCreateFailed;

  const sources = alertSources ? buildAlertSources(alertSources) : [];

  // `droppedNotInStore` is reserved for write-time 404s; lookup misses are emitted separately
  // from `metrics.scoresMissingFromStoreBase` as `phase1_base_scoring.scoresMissingFromStore`.
  return {
    scope: { kind: 'entity_type', value: entityType },
    iterations: metrics.pagesProcessed,
    funnel: {
      scanned: metrics.scoresCalculatedBase,
      qualified: qualifiedBase,
      applied: appliedBase,
      skipped,
      failed: failedBase,
    },
    ...(sources.length > 0 ? { sources } : {}),
    stages,
  };
};
