/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationInstrumentationProfile } from '@kbn/evals-common';
import { isResponseError } from '@kbn/es-errors';
import type { Logger } from '@kbn/logging';
import type { EvidenceRound } from '../evaluators/evidence/types';
import type { TraceAccessorWithSearch } from '../evaluators/trace_accessor';
import { awaitTraceReady, TraceReadinessError } from '../evaluators/trace_readiness';
import { EvaluationExecutionError } from './evaluation_execution_error';

/** Waits for a trace to finish exporting and reconstructs its round. */
export const readRoundFromTrace = async ({
  traceAccessor,
  profile,
  logger,
}: {
  traceAccessor: TraceAccessorWithSearch;
  profile: EvaluationInstrumentationProfile;
  logger: Logger;
}): Promise<EvidenceRound> => {
  try {
    const { round } = await awaitTraceReady(traceAccessor, { mode: 'complete', profile }, logger);
    return round;
  } catch (error) {
    if (error instanceof TraceReadinessError) {
      throw new EvaluationExecutionError(error.message, 'notFound');
    }
    if (isResponseError(error) && error.statusCode === 403) {
      throw new EvaluationExecutionError(
        'Insufficient Elasticsearch privileges to read the trace. Grant read access to traces-* and logs-*.',
        'forbidden'
      );
    }
    throw error;
  }
};
