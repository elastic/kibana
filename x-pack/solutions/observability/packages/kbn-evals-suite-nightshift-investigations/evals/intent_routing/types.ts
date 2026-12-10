/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator, Example } from '@kbn/evals';
import type {
  DeciderId,
  DeciderResult,
  Intent,
  IntentDecision,
} from '@kbn/nightshift-investigations-plugin/server/lib/intent_router/deciders/types';
import {
  DECIDER_IDS,
  INTENTS,
} from '@kbn/nightshift-investigations-plugin/server/lib/intent_router/deciders/types';
import { z, lazySchema } from '@kbn/zod/v4';

export type { DeciderId, DeciderResult, Intent, IntentDecision };

export const INTENT_ROUTING_SPLITS = ['train', 'heldout'] as const;
export type IntentRoutingSplit = (typeof INTENT_ROUTING_SPLITS)[number];

export const intentRoutingExampleSchema = lazySchema(() =>
  z.object({
    input: z.object({ text: z.string().min(1).max(4000) }),
    output: z.object({ intent: z.enum(INTENTS) }),
    metadata: z.object({
      case_id: z.string().min(1).max(100),
      split: z.enum(INTENT_ROUTING_SPLITS),
      tags: z.array(z.string().max(50)).max(10).default([]),
    }),
  })
);

export type IntentRoutingExample = Example<
  { text: string },
  { intent: Intent },
  { case_id: string; split: IntentRoutingSplit; tags: string[] }
>;

export interface IntentRoutingTaskOutput {
  case_id: string;
  strategies: DeciderId[];
  decision?: IntentDecision;
  error?: string;
}

export type IntentRoutingEvaluator = Evaluator<IntentRoutingExample, IntentRoutingTaskOutput>;

export { DECIDER_IDS };
