/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const INTENTS = ['ask', 'investigate'] as const;
export type Intent = (typeof INTENTS)[number];

export const DECIDER_IDS = ['vector', 'decision', 'llm'] as const;
export type DeciderId = (typeof DECIDER_IDS)[number];

export const isIntent = (value: unknown): value is Intent =>
  typeof value === 'string' && (INTENTS as readonly string[]).includes(value);

export interface IntentExample {
  text: string;
  intent: Intent;
  score: number;
}

export interface DeciderUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface DeciderOutput {
  /** Undefined when the decider abstains: it is unavailable, failed, or found nothing. */
  intent?: Intent;
  /** 0..1, the decider's confidence in `intent`. */
  confidence: number;
  /** Whether `intent` clears the decider's own thresholds. A decider that isn't last only wins when it does. */
  confident: boolean;
  usage?: DeciderUsage;
  /** The model that answered, when the decider called a chat model. */
  model?: string;
  error?: string;
  /** Labeled neighbours a later decider can use as few-shot examples. Not returned to callers. */
  examples?: IntentExample[];
}

export interface DeciderContext {
  text: string;
  abortSignal: AbortSignal;
  /** Examples from an earlier decider, empty when none ran or it found none. */
  examples: IntentExample[];
}

export type Decider = (context: DeciderContext) => Promise<DeciderOutput>;

export type DeciderResult = Omit<DeciderOutput, 'examples'> & {
  decider: DeciderId;
  latencyMs: number;
};

export interface IntentDecision {
  intent: Intent;
  confidence: number;
  decidedBy: DeciderId | 'fallback';
  stages: DeciderResult[];
  latencyMs: number;
}

export const unavailable = (): DeciderOutput => ({
  confidence: 0,
  confident: false,
  error: 'unavailable',
});
