/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { timeoutSignal } from '@kbn/std';
import type { OnboardingBlocker } from '@kbn/significant-events-schema';
import {
  probeDocuments,
  probeSampleColumns,
} from '../../../../lib/significant_events/features/probe_sample_columns';
import { parseError } from '../../../../lib/streams/parse_error';
import type { SourceCandidate } from './classify_sources';

const MAX_CONCURRENT_PROBES = 5;
// A probe that runs out of time rejects nothing, so this only bounds how long the route waits.
const PROBE_TIMEOUT_MS = 15_000;
// Leaves the eligibility step's timeout room for one last wave of probes.
const SELECTION_BUDGET_MS = 60_000;

export interface UnsupportedSource extends OnboardingBlocker {
  sourceId: string;
  sourceSlug: string;
}

interface SamplingWindow {
  start: number;
  end: number;
}

export const canOnboard = async ({
  index,
  window,
  esClient,
  logger,
}: {
  index: string;
  window?: SamplingWindow;
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<{ canOnboard: true } | ({ canOnboard: false } & OnboardingBlocker)> => {
  const signal = timeoutSignal(PROBE_TIMEOUT_MS);
  try {
    const probe = await probeSampleColumns({ esClient, index, logger, signal });
    if (probe.kind === 'unsupported') {
      return { canOnboard: false, code: probe.code, reason: probe.problem };
    }
    if (probe.kind === 'empty') {
      return {
        canOnboard: false,
        code: 'no_documents',
        reason: `There are no documents behind [${index}] yet.`,
      };
    }
    // Without columns the probe could not answer, and the count filters on @timestamp.
    if (
      window &&
      probe.columns &&
      (await probeDocuments({ esClient, index, range: window, signal })) === 'none'
    ) {
      return {
        canOnboard: false,
        code: 'no_recent_documents',
        reason: `There are no documents behind [${index}] in the sampling window.`,
      };
    }
    return { canOnboard: true };
  } catch (error) {
    // The probe could not answer: the run decides.
    logger.debug(() => `Probe of [${index}] failed: ${parseError(error).message}`);
    return { canOnboard: true };
  } finally {
    signal.dispose();
  }
};

/**
 * Fills the available slots with the first candidates feature identification can sample, so a
 * source that cannot be sampled takes neither a slot nor a daily extraction unit.
 */
export const selectSupportedCandidates = async ({
  candidates,
  availableSlots,
  viewNames,
  window,
  esClient,
  logger,
}: {
  candidates: SourceCandidate[];
  availableSlots: number;
  viewNames: ReadonlyMap<string, string>;
  window: SamplingWindow;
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
  const deadline = Date.now() + SELECTION_BUDGET_MS;

  // Probes only as many candidates as there are slots left: the sources past the last slot
  // wait for a later cycle either way. Fixed-size waves prevent a caller-controlled slot count
  // from becoming unbounded Elasticsearch concurrency.
  while (toSchedule.length < availableSlots && next < candidates.length) {
    if (Date.now() >= deadline) {
      logger.warn(
        `Stopped probing after ${SELECTION_BUDGET_MS}ms: ${
          candidates.length - next
        } candidates wait for a later cycle`
      );
      break;
    }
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
        return canOnboard({ index, window, esClient, logger });
      })
    );

    batch.forEach((candidate, position) => {
      const result = results[position];
      if (result.canOnboard) {
        toSchedule.push(candidate);
        return;
      }
      const { code, reason } = result;
      const { sourceId, sourceSlug } = candidate;
      logger.debug(() => `Not scheduling onboarding of source ${sourceId}: ${reason}`);
      unsupported.push({ sourceId, sourceSlug, code, reason });
    });
  }

  return { toSchedule, skipped: candidates.slice(next), unsupported };
};
