/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatDuration, hasFailures, toStateColor, toStateLabel } from './format';
import { toRunOutcomeState } from '../../../common/ci_runs/ci_runs';

describe('formatDuration', () => {
  const start = '2026-12-09T10:00:00Z';

  it.each([
    ['2026-12-09T10:00:45Z', '45s'],
    ['2026-12-09T10:12:05Z', '12m 5s'],
    ['2026-12-09T11:03:30Z', '1h 3m'],
  ])('formats a finished run ending at %s as %s', (finishedAt, expected) => {
    expect(formatDuration(start, finishedAt)).toBe(expected);
  });

  it('counts a running step up to now', () => {
    expect(formatDuration(start, undefined, new Date('2026-12-09T10:02:00Z').getTime())).toBe(
      '2m 0s'
    );
  });

  it('shows a dash before the step starts', () => {
    expect(formatDuration(undefined, undefined)).toBe('-');
  });
});

describe('state helpers', () => {
  it('maps states to colors with a neutral fallback', () => {
    expect(toStateColor('failed')).toBe('danger');
    expect(toStateColor('something_new')).toBe('subdued');
  });

  it('humanizes state names', () => {
    expect(toStateLabel('not_run')).toBe('Not run');
    expect(toStateLabel('partially_failed')).toBe('Partially failed');
  });

  it('treats partially failed as needing attention', () => {
    expect(toStateColor('partially_failed')).toBe('warning');
    expect(hasFailures('partially_failed')).toBe(true);
    expect(hasFailures('failing')).toBe(true);
    expect(hasFailures('passed')).toBe(false);
  });
});

describe('toRunOutcomeState', () => {
  const suites = (...states: string[]) => [{ cells: states.map((state) => ({ state })) }];

  it('shows a failed build with passing models as partially failed', () => {
    expect(toRunOutcomeState('failed', suites('passed', 'failed'))).toBe('partially_failed');
    expect(toRunOutcomeState('failed', suites('partially_failed'))).toBe('partially_failed');
  });

  it('keeps failed when no model passed, and other build states as is', () => {
    expect(toRunOutcomeState('failed', suites('failed', 'canceled'))).toBe('failed');
    expect(toRunOutcomeState('failing', suites('passed', 'running'))).toBe('failing');
    expect(toRunOutcomeState('passed', suites('passed'))).toBe('passed');
  });
});
