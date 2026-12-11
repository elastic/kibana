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

const VECTOR_READY_TIMEOUT_MS = 3 * 60_000;
const VECTOR_READY_POLL_MS = 2_000;

/**
 * Waits until the vector decider answers. Kibana seeds its examples index in the background at
 * start, and until that finishes vector abstains, which would score a cold start as vector errors.
 */
export const waitForVectorExamples = async ({ fetch }: { fetch: HttpHandler }): Promise<void> => {
  const deadline = Date.now() + VECTOR_READY_TIMEOUT_MS;
  let lastError = 'no vector stage';
  while (Date.now() < deadline) {
    const { stages } = await fetch<IntentDecision>(CLASSIFY_PATH, {
      method: 'POST',
      body: JSON.stringify({ text: 'is the checkout service healthy?', strategies: ['vector'] }),
    });
    const [vector] = stages;
    if (vector && !vector.error) {
      return;
    }
    lastError = vector?.error ?? lastError;
    await new Promise((resolve) => setTimeout(resolve, VECTOR_READY_POLL_MS));
  }
  throw new Error(
    `The vector decider was still unavailable after ${
      VECTOR_READY_TIMEOUT_MS / 60_000
    } minutes (${lastError}); check the Kibana logs for the intent examples index`
  );
};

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
