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
import { hasDocuments, probeSampleColumns } from '../features/probe_sample_columns';
import { isIndexNotFoundError } from '../latest_source_query';
import { parseError } from '../../streams/parse_error';

const CHECKS_TIMEOUT_MS = 15_000;

export interface OnboardingCheckContext {
  index: string;
  start: number;
  end: number;
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
}

type OnboardingCheck = (context: OnboardingCheckContext) => Promise<OnboardingBlocker | undefined>;

const noDocuments = ({ index, start, end }: OnboardingCheckContext): OnboardingBlocker => ({
  code: 'no_documents',
  reason: `There are no documents to sample behind [${index}] between ${new Date(
    start
  ).toISOString()} and ${new Date(end).toISOString()}.`,
});

const checkColumns: OnboardingCheck = async (context) => {
  const { esClient, index, logger, signal } = context;
  const probe = await probeSampleColumns({ esClient, index, logger, signal });
  if (probe.kind === 'unsupported') {
    return { code: probe.code, reason: probe.problem };
  }
  return probe.kind === 'empty' ? noDocuments(context) : undefined;
};

const checkDocumentsInWindow: OnboardingCheck = async (context) => {
  const { esClient, index, start, end, signal } = context;
  try {
    const found = await hasDocuments({ esClient, index, timeRange: { start, end }, signal });
    return found ? undefined : noDocuments(context);
  } catch (error) {
    if (isIndexNotFoundError(error)) {
      return noDocuments(context);
    }
    throw error;
  }
};

// The window lookup filters on `@timestamp`, so it runs after the column check.
const ONBOARDING_CHECKS: ReadonlyArray<{ name: string; check: OnboardingCheck }> = [
  { name: 'columns', check: checkColumns },
  { name: 'documents_in_window', check: checkDocumentsInWindow },
];

/** Only a definite answer blocks: a check that fails or times out leaves the decision to the run. */
export const findOnboardingBlocker = async (
  params: Omit<OnboardingCheckContext, 'signal'>
): Promise<OnboardingBlocker | undefined> => {
  const signal = timeoutSignal(CHECKS_TIMEOUT_MS);
  try {
    for (const { name, check } of ONBOARDING_CHECKS) {
      try {
        const blocker = await check({ ...params, signal });
        if (blocker) {
          return blocker;
        }
      } catch (error) {
        params.logger.debug(
          () =>
            `Onboarding check [${name}] of [${params.index}] failed: ${parseError(error).message}`
        );
      }
    }
    return undefined;
  } finally {
    signal.dispose();
  }
};
