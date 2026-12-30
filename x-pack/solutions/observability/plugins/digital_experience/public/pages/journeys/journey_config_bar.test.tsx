/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_JOURNEY_SESSION_STEPS } from '../../../common/journeys';
import { describeSessionSteps, toSessionStepsBound } from './journey_config_bar';

describe('toSessionStepsBound', () => {
  it('reads a whole number of steps from one, and nothing else', () => {
    expect(toSessionStepsBound('3')).toBe(3);
    expect(toSessionStepsBound('3.7')).toBe(3);
    expect(toSessionStepsBound('')).toBeUndefined();
    expect(toSessionStepsBound('0')).toBeUndefined();
    expect(toSessionStepsBound('-2')).toBeUndefined();
    expect(toSessionStepsBound('1e9')).toBe(MAX_JOURNEY_SESSION_STEPS);
  });
});

describe('describeSessionSteps', () => {
  it('says the length of the sessions, and nothing for any length', () => {
    expect(describeSessionSteps({ min: 3, max: 5 })).toBe('3 to 5 steps');
    expect(describeSessionSteps({ min: 1, max: 1 })).toBe('1 step');
    expect(describeSessionSteps({ min: 6 })).toBe('at least 6 steps');
    expect(describeSessionSteps({ max: 2 })).toBe('at most 2 steps');
    expect(describeSessionSteps({})).toBeUndefined();
  });
});
