/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isInferenceRequestError } from '@kbn/inference-common';
import type { InferenceServerClient } from '@kbn/inference-plugin/server';
import { INTENT_DESCRIPTIONS, ROUTING_INSTRUCTIONS } from '../intents';
import type { Decider } from './types';
import { isIntent, unavailable } from './types';

export interface DecisionDeciderConfig {
  inference_id: string;
  min_confidence: number;
}

const UNAVAILABLE_FOR_MS = 5 * 60 * 1000;

/** Remembers, across requests, that the decision endpoint doesn't exist. */
export interface DecisionAvailability {
  isUnavailable: () => boolean;
  markUnavailable: () => void;
}

export const createDecisionAvailability = (now: () => number = Date.now): DecisionAvailability => {
  let unavailableUntil = 0;
  return {
    isUnavailable: () => now() < unavailableUntil,
    markUnavailable: () => {
      unavailableUntil = now() + UNAVAILABLE_FOR_MS;
    },
  };
};

export const createDecisionDecider =
  ({
    inferenceClient,
    availability,
    config,
  }: {
    inferenceClient: Pick<InferenceServerClient, 'decide'>;
    availability: DecisionAvailability;
    config: DecisionDeciderConfig;
  }): Decider =>
  async ({ text, abortSignal }) => {
    if (availability.isUnavailable()) {
      return unavailable();
    }
    try {
      const {
        answers: [answer],
      } = await inferenceClient.decide({
        input: text,
        inferenceId: config.inference_id,
        questions: [
          { type: 'choice', instructions: ROUTING_INSTRUCTIONS, choices: INTENT_DESCRIPTIONS },
        ] as const,
        abortSignal,
      });
      if (!isIntent(answer.choice)) {
        return { confidence: 0, confident: false, error: `unknown choice "${answer.choice}"` };
      }
      return {
        intent: answer.choice,
        confidence: answer.confidence,
        confident: answer.confidence >= config.min_confidence,
      };
    } catch (error) {
      if (isInferenceRequestError(error) && error.meta.status === 404) {
        availability.markUnavailable();
        return unavailable();
      }
      throw error;
    }
  };
