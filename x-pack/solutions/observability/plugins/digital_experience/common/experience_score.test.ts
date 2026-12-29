/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { experienceScore, experienceSessions, NO_EXPERIENCE_COUNTS } from './experience_score';

describe('experienceScore', () => {
  it('is (good + tolerating / 2) / rated sessions', () => {
    expect(experienceScore({ good: 55, tolerating: 10, frustrated: 35 })).toBeCloseTo(0.6);
  });

  it('is 1 when every session is good and 0 when every one is frustrated', () => {
    expect(experienceScore({ good: 10, tolerating: 0, frustrated: 0 })).toBe(1);
    expect(experienceScore({ good: 0, tolerating: 0, frustrated: 10 })).toBe(0);
  });

  it('is null without a session, not 0 or 1', () => {
    expect(experienceScore(NO_EXPERIENCE_COUNTS)).toBeNull();
  });
});

describe('experienceSessions', () => {
  it('adds up every rating', () => {
    expect(experienceSessions({ good: 55, tolerating: 10, frustrated: 35 })).toBe(100);
  });
});
