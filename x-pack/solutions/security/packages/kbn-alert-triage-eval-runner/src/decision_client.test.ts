/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDecision } from './decision_client';

const body = {
  decision: {
    answers: {
      alert_1: { probabilities: { true_positive: 0.9, false_positive: 0.1 }, confidence: 0.8 },
      alert_2: { probabilities: { true_positive: 0.02, false_positive: 0.98 }, confidence: 0.95 },
    },
  },
};

describe('parseDecision', () => {
  it('returns answers in alert order, reading the attack side as true_positive', () => {
    expect(parseDecision(body, 2)).toEqual([
      {
        attackProbability: 0.9,
        confidence: 0.8,
        probabilities: { true_positive: 0.9, false_positive: 0.1 },
        extras: {},
      },
      {
        attackProbability: 0.02,
        confidence: 0.95,
        probabilities: { true_positive: 0.02, false_positive: 0.98 },
        extras: {},
      },
    ]);
  });

  it('reads probabilities given as a list of value and probability entries', () => {
    const listed = {
      decision: {
        answers: {
          alert_1: {
            probabilities: [
              { value: 'false_positive', probability: 0.7 },
              { value: 'true_positive', probability: 0.3 },
            ],
            confidence: 0.6,
          },
        },
      },
    };
    expect(parseDecision(listed, 1)).toEqual([
      {
        attackProbability: 0.3,
        confidence: 0.6,
        probabilities: { false_positive: 0.7, true_positive: 0.3 },
        extras: {},
      },
    ]);
  });

  it('fails loudly when an alert has no answer, rather than scoring it as benign', () => {
    expect(() => parseDecision(body, 3)).toThrow('alert_3');
  });

  it('fails loudly on a response without answers', () => {
    expect(() => parseDecision({}, 1)).toThrow('decision.answers');
  });

  it('keeps the third answer and reads the extra questions of each alert', () => {
    const withExtras = {
      decision: {
        answers: {
          alert_1: {
            probabilities: { true_positive: 0.2, false_positive: 0.3, not_enough_evidence: 0.5 },
            confidence: 0.7,
          },
          alert_1_routine_admin: {
            probabilities: { routine: 0.9, not_routine: 0.1 },
            confidence: 0.8,
          },
        },
      },
    };
    const [answer] = parseDecision(withExtras, 1, ['routine_admin']);
    expect(answer.probabilities.not_enough_evidence).toBe(0.5);
    expect(answer.extras).toEqual({ routine_admin: { routine: 0.9, not_routine: 0.1 } });
  });

  it('fails loudly when an asked extra question has no answer', () => {
    expect(() => parseDecision(body, 2, ['routine_admin'])).toThrow('alert_1_routine_admin');
  });

  it('reads a predicate verdict and derives confidence from how far the probability is from 0.5', () => {
    const predicate = {
      decision: { answers: { alert_1: { type: 'predicate', probability: 0.04 } } },
    };
    const [answer] = parseDecision(predicate, 1, [], 'predicate');
    expect(answer.attackProbability).toBe(0.04);
    expect(answer.confidence).toBeCloseTo(0.92);
    expect(answer.probabilities).toEqual({ true_positive: 0.04, false_positive: 0.96 });
  });

  it('reads a score verdict as the probability of the two highest levels', () => {
    const score = {
      decision: {
        answers: {
          alert_1: {
            type: 'score',
            score: 1.35,
            probabilities: [
              { value: 0, label: 'harmless', probability: 0.06 },
              { value: 1, label: 'unusual', probability: 0.54 },
              { value: 2, label: 'suspicious', probability: 0.39 },
              { value: 3, label: 'malicious', probability: 0.01 },
            ].map(({ label, probability }) => ({ value: label, probability })),
            confidence: 0.53,
          },
        },
      },
    };
    const [answer] = parseDecision(score, 1, [], 'score');
    expect(answer.attackProbability).toBeCloseTo(0.4);
    expect(answer.confidence).toBe(0.53);
  });

  it('fails loudly when the answer does not match the asked verdict type', () => {
    expect(() => parseDecision(body, 1, [], 'predicate')).toThrow('alert_1');
    expect(() => parseDecision(body, 1, [], 'score')).toThrow('alert_1');
  });
});
