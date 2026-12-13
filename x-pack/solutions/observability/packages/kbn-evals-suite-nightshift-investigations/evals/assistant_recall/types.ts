/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator, Example } from '@kbn/evals';
import type { TrajectoryStep } from '../investigation/types';

/**
 * A user question that never mentions earlier sessions, the traces of the investigations whose
 * learning answers it, and a reference answer taken from that learning.
 */
export type AssistantRecallExample = Example<
  { question: string },
  { trace_ids: string[]; reference_answer: string },
  { case_id: string; item_id?: string } | null
>;

/** What one Nightshift assistant `converse` call produced for a question. */
export interface AssistantRecallTaskOutput {
  case_id: string;
  query: string;
  /** The assistant's final reply. */
  response?: string;
  conversation_id?: string;
  traceId?: string;
  /** Wall-clock time of the `converse` call, which is the whole agent run. */
  duration_ms: number;
  tool_call_trajectory: TrajectoryStep[];
  /** Session ids (trace ids) of every result the recall tool returned during the run. */
  recalled_session_ids: string[];
  execution_error?: string;
}

export type AssistantRecallEvaluator = Evaluator<AssistantRecallExample, AssistantRecallTaskOutput>;
