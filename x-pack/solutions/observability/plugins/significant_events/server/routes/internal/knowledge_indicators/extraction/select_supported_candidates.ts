/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { OnboardingBlocker } from '@kbn/significant-events-schema';
import { findOnboardingBlocker } from '../../../../lib/significant_events/onboarding/find_onboarding_blocker';
import type { SourceCandidate } from './classify_sources';

const MAX_CONCURRENT_PROBES = 5;

export interface UnsupportedSource extends OnboardingBlocker {
  sourceId: string;
  sourceSlug: string;
}

/**
 * Fills the available slots with the first candidates that can be onboarded, so a run with
 * nothing to do takes neither a slot nor a daily extraction unit.
 */
export const selectSupportedCandidates = async ({
  candidates,
  availableSlots,
  viewNames,
  timeRange,
  esClient,
  logger,
}: {
  candidates: SourceCandidate[];
  availableSlots: number;
  viewNames: ReadonlyMap<string, string>;
  timeRange: { start: number; end: number };
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<{
  toSchedule: SourceCandidate[];
  skipped: SourceCandidate[];
  unsupported: UnsupportedSource[];
}> => {
  if (!Number.isInteger(availableSlots) || availableSlots < 0) {
    throw new Error(`availableSlots must be a non-negative integer, received [${availableSlots}]`);
  }

  const toSchedule: SourceCandidate[] = [];
  const unsupported: UnsupportedSource[] = [];
  let next = 0;

  // Probes only as many candidates as there are slots left: the sources past the last slot
  // wait for a later cycle either way. Fixed-size waves prevent a caller-controlled slot count
  // from becoming unbounded Elasticsearch concurrency.
  while (toSchedule.length < availableSlots && next < candidates.length) {
    const batchSize = Math.min(
      MAX_CONCURRENT_PROBES,
      availableSlots - toSchedule.length,
      candidates.length - next
    );
    const batch = candidates.slice(next, next + batchSize);
    next += batch.length;
    const results = await Promise.all(
      batch.map(async ({ sourceId }) => {
        const index = viewNames.get(sourceId);
        if (index === undefined) {
          throw new Error(`Missing view name for source [${sourceId}]`);
        }
        return findOnboardingBlocker({ index, ...timeRange, esClient, logger });
      })
    );

    batch.forEach((candidate, position) => {
      const blocker = results[position];
      if (!blocker) {
        toSchedule.push(candidate);
        return;
      }
      const { code, reason } = blocker;
      const { sourceId, sourceSlug } = candidate;
      logger.debug(() => `Not scheduling onboarding of source ${sourceId}: ${reason}`);
      unsupported.push({ sourceId, sourceSlug, code, reason });
    });
  }

  return { toSchedule, skipped: candidates.slice(next), unsupported };
};
