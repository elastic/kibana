/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TraceAccessor } from '../types';

/**
 * Throws, rather than reporting the metric unavailable, because a missing trace is a caller
 * error that no amount of waiting fixes.
 */
export const requireTrace = (
  trace: TraceAccessor | undefined,
  evaluatorName: string
): TraceAccessor => {
  if (!trace) {
    throw new Error(
      `Evaluator "${evaluatorName}" reads its metric from the trace, so it cannot grade in-memory evidence`
    );
  }
  return trace;
};
