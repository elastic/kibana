/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  Decider,
  DeciderContext,
  DeciderId,
  DeciderOutput,
  DeciderResult,
  IntentDecision,
  IntentExample,
} from './deciders/types';
import { unavailable } from './deciders/types';
import { normalizeInput } from './normalize_input';

export interface ClassifyIntentParams {
  text: string;
  strategies: readonly DeciderId[];
  /** A strategy without a decider, because its service is missing, abstains as unavailable. */
  deciders: Partial<Record<DeciderId, Decider>>;
  timeoutMs: number;
  abortSignal?: AbortSignal;
  logger: Logger;
  now?: () => number;
}

class StageAbortedError extends Error {}

// Settles as soon as `signal` aborts, even when the decider ignores the signal.
const untilAborted = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new StageAbortedError());
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });

const runDecider = async ({
  id,
  decider,
  context,
  timedOut,
  logger,
}: {
  id: DeciderId;
  decider: Decider | undefined;
  context: DeciderContext;
  timedOut: () => boolean;
  logger: Logger;
}): Promise<DeciderOutput> => {
  if (!decider) {
    return unavailable();
  }
  try {
    return await untilAborted(decider(context), context.abortSignal);
  } catch (error) {
    if (context.abortSignal.aborted) {
      return { confidence: 0, confident: false, error: timedOut() ? 'timeout' : 'aborted' };
    }
    logger.warn(`Intent router decider "${id}" failed: ${error.message}`);
    return { confidence: 0, confident: false, error: error.message };
  }
};

/**
 * Runs the deciders in `strategies` order. The first confident decision wins and the last decider
 * decides even when it isn't confident. When the time budget runs out or every decider abstains,
 * the mention is treated as an ask.
 */
export const classifyIntent = async ({
  text,
  strategies,
  deciders,
  timeoutMs,
  abortSignal,
  logger,
  now = () => performance.now(),
}: ClassifyIntentParams): Promise<IntentDecision> => {
  const startedAt = now();
  const elapsed = (since: number) => Math.round(now() - since);
  const normalized = normalizeInput(text);
  const stages: DeciderResult[] = [];

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (abortSignal?.aborted) {
    controller.abort();
  }
  abortSignal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    let examples: IntentExample[] = [];
    for (const [index, id] of (normalized ? strategies : []).entries()) {
      if (controller.signal.aborted) {
        break;
      }
      const stageStartedAt = now();
      const { examples: found, ...output } = await runDecider({
        id,
        decider: deciders[id],
        context: { text: normalized, abortSignal: controller.signal, examples },
        timedOut: () => timedOut,
        logger,
      });
      stages.push({ decider: id, ...output, latencyMs: elapsed(stageStartedAt) });
      if (found && found.length > 0) {
        examples = found;
      }
      const isLast = index === strategies.length - 1;
      if (output.intent && (output.confident || isLast)) {
        return {
          intent: output.intent,
          confidence: output.confidence,
          decidedBy: id,
          stages,
          latencyMs: elapsed(startedAt),
        };
      }
    }
    return {
      intent: 'ask',
      confidence: 0,
      decidedBy: 'fallback',
      stages,
      latencyMs: elapsed(startedAt),
    };
  } finally {
    clearTimeout(timer);
    abortSignal?.removeEventListener('abort', onCallerAbort);
  }
};
