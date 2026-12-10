/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type {
  DeciderId,
  IntentDecision,
  IntentRoutingExample,
  IntentRoutingTaskOutput,
} from './types';

export const CLASSIFY_PATH = '/internal/nightshift/intent_router/_classify';

/** Classifies one mention through the classify route with the given strategies. */
export const runIntentRouting = async ({
  fetch,
  example,
  strategies,
  connectorId,
}: {
  fetch: HttpHandler;
  example: IntentRoutingExample;
  strategies: DeciderId[];
  connectorId?: string;
}): Promise<IntentRoutingTaskOutput> => {
  const caseId = example.metadata?.case_id ?? 'unknown';
  try {
    const decision = await fetch<IntentDecision>(CLASSIFY_PATH, {
      method: 'POST',
      body: JSON.stringify({
        text: example.input?.text,
        strategies,
        ...(connectorId ? { connector_id: connectorId } : {}),
      }),
    });
    return { case_id: caseId, strategies, decision };
  } catch (error) {
    return {
      case_id: caseId,
      strategies,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};
