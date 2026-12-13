/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator, Example } from '@kbn/evals';

/** A learning an optimizer wrote, and the investigation traces it was derived from. */
export type TraceRecallExample = Example<
  { question: string },
  { trace_ids: string[] },
  { case_id: string; source?: string; item_id?: string } | null
>;

export interface TraceRecallTaskOutput {
  case_id: string;
  /** Trace ids the agent answered with, deduplicated. */
  trace_ids: string[];
  response?: string;
  conversation_id?: string;
  /**
   * Trace of the agent run, with its LLM and tool spans. The Evals app links a run to this trace
   * when the task output has a `traceId`; without it the link opens the eval's own HTTP-only trace.
   */
  traceId?: string;
  /** Wall-clock time of the `converse` call, which is the whole agent run. */
  duration_ms: number;
  tool_calls: number;
  execution_error?: string;
}

export type TraceRecallEvaluator = Evaluator<TraceRecallExample, TraceRecallTaskOutput>;
