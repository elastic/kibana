/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { laneOf, nonBenignProbabilityOf } from './lanes';

describe('laneOf', () => {
  it('sends an alert to the benign lane only when attack probability is low and confidence high', () => {
    expect(laneOf(0.05, 0.9, 1)).toBe('benign');
    expect(laneOf(0.06, 0.99, 1)).toBe('middle');
    expect(laneOf(0.01, 0.89, 1)).toBe('middle');
  });

  it('uses a stricter benign bound when several alerts share a call', () => {
    expect(laneOf(0.03, 0.99, 1)).toBe('benign');
    expect(laneOf(0.03, 0.99, 5)).toBe('middle');
    expect(laneOf(0.02, 0.99, 5)).toBe('benign');
  });

  it('sends an alert to the attack lane at 0.98 and above regardless of confidence', () => {
    expect(laneOf(0.98, 0.1, 1)).toBe('attack');
    expect(laneOf(0.97, 0.99, 1)).toBe('middle');
  });

  it('does not call an alert benign when the mass sits on the "not enough evidence" answer', () => {
    const probabilities = { true_positive: 0.04, false_positive: 0.06, not_enough_evidence: 0.9 };
    const nonBenign = nonBenignProbabilityOf(0.04, probabilities);
    expect(nonBenign).toBeCloseTo(0.94);
    expect(laneOf(0.04, 0.99, 1, nonBenign)).toBe('middle');
    expect(laneOf(0.04, 0.99, 1)).toBe('benign');
  });

  it('reads two answers exactly as the attack probability, and old rows without answers too', () => {
    expect(nonBenignProbabilityOf(0.05, { true_positive: 0.05, false_positive: 0.95 })).toBe(0.05);
    expect(nonBenignProbabilityOf(0.05, undefined)).toBe(0.05);
    expect(nonBenignProbabilityOf(0.05, { true_positive: 0.05 })).toBe(0.05);
  });
});
