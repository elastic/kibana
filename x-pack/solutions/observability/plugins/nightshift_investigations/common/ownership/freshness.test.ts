/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { freshness } from './freshness';

const now = new Date('2026-12-08T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const seen = (value: string, days: number, source = 'PagerDuty') => ({
  value,
  source,
  seen_at: daysAgo(days),
});

describe('freshness', () => {
  it('is not_seen when no source has reported the field', () => {
    expect(freshness({ value: '#a', observation: undefined }, now).state).toBe('not_seen');
    expect(freshness({ value: '#a' }, now).state).toBe('not_seen');
  });

  it('is current when a source agreed in the last 30 days', () => {
    expect(freshness({ value: '#a', observation: seen('#a', 2) }, now).state).toBe('current');
    expect(freshness({ value: '#a', observation: seen('#a', 30) }, now).state).toBe('current');
  });

  it('is ageing from 31 to 90 days and out_of_date after that', () => {
    expect(freshness({ value: '#a', observation: seen('#a', 31) }, now).state).toBe('ageing');
    expect(freshness({ value: '#a', observation: seen('#a', 90) }, now).state).toBe('ageing');
    expect(freshness({ value: '#a', observation: seen('#a', 91) }, now).state).toBe('out_of_date');
  });

  it('differs when the latest observation has another value, and says which', () => {
    const result = freshness({ value: '#a', observation: seen('#b', 1, 'Rootly') }, now);

    expect(result).toMatchObject({ state: 'differs', differing_value: '#b' });
    expect(result.basis?.source).toBe('Rootly');
  });

  it('is current again when the person confirms the value after the disagreement', () => {
    expect(freshness({ value: '#a', observation: seen('#a', 0, 'person') }, now).state).toBe(
      'current'
    );
  });

  it('Keep current silences that source while the value is unchanged, for 90 days', () => {
    const field = {
      value: '#a',
      observation: seen('#b', 1, 'Rootly'),
      keep_current: [{ source: 'Rootly', value: '#b', until: daysAgo(-89) }],
    };

    expect(freshness(field, now).state).toBe('not_seen');
    // The source changes its value: the answer no longer applies.
    expect(freshness({ ...field, observation: seen('#c', 0, 'Rootly') }, now).state).toBe(
      'differs'
    );
    // After 90 days the answer lapses.
    expect(
      freshness({ ...field, keep_current: [{ ...field.keep_current[0], until: daysAgo(1) }] }, now)
        .state
    ).toBe('differs');
  });

  it('matches a value inside a list field', () => {
    expect(
      freshness({ value: ['payments-api', 'pay'], observation: seen('pay', 3) }, now).state
    ).toBe('current');
  });
});
