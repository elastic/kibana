/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeFunnel,
  funnelStepLabel,
  median,
  parseFunnelSteps,
  parseRequestStep,
  type FunnelSessionTimes,
  type FunnelStepDef,
} from './funnel';

const steps: FunnelStepDef[] = [
  { type: 'page', value: '/', label: 'Home' },
  { type: 'page', value: '/cart', label: 'Cart' },
  { type: 'page', value: '/pay', label: 'Pay' },
];

const session = (
  sessionId: string,
  ...firstTimestamps: Array<number | null>
): FunnelSessionTimes => ({ sessionId, firstTimestamps });

describe('computeFunnel', () => {
  const sessions = [
    session('a', 1000, 2000, 5000),
    session('b', 1000, 4000, null),
    session('c', 3000, null, null),
    session('d', null, 2000, 3000),
    session('e', 2000, 1000, 6000),
  ];
  const { steps: stats, started, completed } = computeFunnel(sessions, steps);

  it('counts the sessions that completed each step and every one before it', () => {
    expect(stats.map(({ sessions: count }) => count)).toEqual([4, 2, 1]);
    expect(started).toBe(4);
    expect(completed).toBe(1);
  });

  it('ignores a session that did a later step without the earlier ones', () => {
    expect(stats[0].droppedSessionIds).toEqual([]);
    expect(stats[1].droppedSessionIds).not.toContain('d');
  });

  it('does not count a step done before the previous one', () => {
    expect(stats[1].droppedSessionIds).toContain('e');
  });

  it('gives the conversion from the start and from the previous step', () => {
    expect(stats[1].conversionFromStart).toBe(0.5);
    expect(stats[1].conversionFromPrevious).toBe(0.5);
    expect(stats[2].conversionFromStart).toBe(0.25);
    expect(stats[2].conversionFromPrevious).toBe(0.5);
    expect(stats[0].conversionFromPrevious).toBe(1);
  });

  it('counts the drop-off between a step and the one before', () => {
    expect(stats.map(({ dropOff }) => dropOff)).toEqual([0, 2, 1]);
  });

  it('takes the median time from the previous step over the sessions that got there', () => {
    expect(stats[0].medianMsFromPrevious).toBeNull();
    expect(stats[1].medianMsFromPrevious).toBe((1000 + 3000) / 2);
    expect(stats[2].medianMsFromPrevious).toBe(3000);
  });

  it('lists the dropped sessions most recent first, up to the sample size', () => {
    expect(stats[1].droppedSessionIds).toEqual(['c', 'e']);
    const many = Array.from({ length: 20 }, (_, i) => session(`s${i}`, i, null, null));
    expect(computeFunnel(many, steps).steps[1].droppedSessionIds).toHaveLength(8);
    expect(computeFunnel(many, steps).steps[1].droppedSessionIds[0]).toBe('s19');
  });

  it('is empty without sessions and does not divide by zero', () => {
    const result = computeFunnel([], steps);
    expect(result.started).toBe(0);
    expect(result.steps.map(({ conversionFromStart }) => conversionFromStart)).toEqual([0, 0, 0]);
    expect(result.steps[1].medianMsFromPrevious).toBeNull();
  });

  it('completes a step reached at the same time as the previous one', () => {
    expect(computeFunnel([session('x', 5, 5, 5)], steps).completed).toBe(1);
  });
});

describe('median', () => {
  it('is the middle value, or the mean of the two in the middle', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('parseFunnelSteps', () => {
  it('reads valid steps and trims them', () => {
    expect(parseFunnelSteps(JSON.stringify([{ type: 'click', value: ' #pay-now ', label: ' ' }]))).toEqual(
      [{ type: 'click', value: '#pay-now' }]
    );
  });

  it.each([
    ['not json', '{'],
    ['not a list', '{}'],
    ['an unknown type', JSON.stringify([{ type: 'scroll', value: 'x' }])],
    ['an empty value', JSON.stringify([{ type: 'page', value: ' ' }])],
    ['a non-object step', JSON.stringify(['x'])],
    ['too many steps', JSON.stringify(Array.from({ length: 9 }, () => ({ type: 'page', value: '/' })))],
    ['a value that is too long', JSON.stringify([{ type: 'page', value: 'x'.repeat(201) }])],
  ])('rejects %s', (_name, raw) => {
    expect(parseFunnelSteps(raw)).toBeNull();
  });
});

describe('parseRequestStep and funnelStepLabel', () => {
  it('reads an optional method before the path', () => {
    expect(parseRequestStep('POST /api/payment')).toEqual({ method: 'POST', path: '/api/payment' });
    expect(parseRequestStep(' /api/payment ')).toEqual({ path: '/api/payment' });
  });

  it('labels a step by its label, or by what it is', () => {
    expect(funnelStepLabel({ type: 'page', value: '/', label: 'Home' })).toBe('Home');
    expect(funnelStepLabel({ type: 'click', value: '#pay-now' })).toBe('Click #pay-now');
    expect(funnelStepLabel({ type: 'page', value: ' /cart ' })).toBe('/cart');
  });
});
