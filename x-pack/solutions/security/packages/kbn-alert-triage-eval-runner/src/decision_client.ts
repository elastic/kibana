/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface AlertAnswer {
  attackProbability: number;
  confidence: number;
  probabilities: Record<string, number>;
  extras: Record<string, Record<string, number>>;
}

export interface DecisionEndpoint {
  es: string;
  endpoint: string;
  authorization: string;
}

type RawProbabilities = Record<string, number> | Array<{ value?: string; probability?: number }>;

interface RawAnswer {
  probabilities?: RawProbabilities;
  confidence?: number;
}

const probabilitiesOf = (raw: RawProbabilities | undefined): Record<string, number> | undefined => {
  if (!raw) return undefined;
  const entries: Array<[string, unknown]> = Array.isArray(raw)
    ? raw.map((entry) => [entry.value ?? '', entry.probability])
    : Object.entries(raw);
  const numeric = entries.filter(
    (entry): entry is [string, number] => entry[0] !== '' && typeof entry[1] === 'number'
  );
  return numeric.length ? Object.fromEntries(numeric) : undefined;
};

const extrasOf = (
  answers: Record<string, RawAnswer>,
  number: number,
  extraIds: readonly string[]
): AlertAnswer['extras'] =>
  Object.fromEntries(
    extraIds.map((id) => {
      const probabilities = probabilitiesOf(answers[`alert_${number}_${id}`]?.probabilities);
      if (!probabilities) throw new Error(`response has no answer for alert_${number}_${id}`);
      return [id, probabilities];
    })
  );

export const parseDecision = (
  body: unknown,
  alertCount: number,
  extraIds: readonly string[] = []
): AlertAnswer[] => {
  const answers = (body as { decision?: { answers?: Record<string, RawAnswer> } })?.decision
    ?.answers;
  if (!answers) throw new Error('response has no decision.answers');
  return Array.from({ length: alertCount }, (_, index) => {
    const number = index + 1;
    const answer = answers[`alert_${number}`];
    const probabilities = probabilitiesOf(answer?.probabilities);
    const attackProbability = probabilities?.true_positive;
    if (
      probabilities === undefined ||
      typeof attackProbability !== 'number' ||
      typeof answer?.confidence !== 'number'
    ) {
      throw new Error(`response has no probability and confidence for alert_${number}`);
    }
    return {
      attackProbability,
      confidence: answer.confidence,
      probabilities,
      extras: extrasOf(answers, number, extraIds),
    };
  });
};

export class RetryableError extends Error {}

export const sendDecision = async (
  target: DecisionEndpoint,
  request: { input: string; questions: Record<string, unknown> },
  alertCount: number,
  extraIds: readonly string[] = []
): Promise<AlertAnswer[]> => {
  const response = await fetch(
    `${target.es.replace(/\/$/, '')}/_inference/decision/${encodeURIComponent(target.endpoint)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: target.authorization },
      body: JSON.stringify({
        input: request.input,
        task_settings: { questions: request.questions },
      }),
    }
  );
  if (response.status === 429 || response.status >= 500) {
    throw new RetryableError(`status ${response.status}`);
  }
  if (!response.ok)
    throw new Error(`status ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return parseDecision(await response.json(), alertCount, extraIds);
};
