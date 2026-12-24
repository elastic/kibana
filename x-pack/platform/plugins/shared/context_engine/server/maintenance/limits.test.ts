/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaintenanceChange } from '../../common/step_types/gather_maintenance';
import { listHeldBack, removalLimitOf, withListedReasons } from './limits';

const change = (id: string, reason = 'Same plan'): MaintenanceChange => ({
  id,
  change: 'superseded',
  reason,
});

describe('removalLimitOf', () => {
  it('allows the share of the items, and at least the minimum', () => {
    expect(removalLimitOf(100, 30, 3)).toBe(30);
    expect(removalLimitOf(5, 30, 3)).toBe(3);
  });
});

describe('withListedReasons', () => {
  it('cuts each reason to the length a step may list', () => {
    const [long, short] = withListedReasons([
      change('f-1', `Merged into f-2: ${'x'.repeat(2000)}`),
      change('f-3'),
    ]);

    expect(long.reason).toHaveLength(1024);
    expect(long.reason.startsWith('Merged into f-2: ')).toBe(true);
    expect(short).toEqual(change('f-3'));
  });
});

describe('listHeldBack', () => {
  it('lists the changes of the first groups up to the limit, keeping each count', () => {
    const groups = [
      { reason: 'first', count: 3, changes: [change('f-1'), change('f-2'), change('f-3')] },
      { reason: 'second', count: 9, changes: [change('f-4'), change('f-5')] },
      { reason: 'third', count: 1, changes: [change('f-6')] },
    ];

    expect(listHeldBack(groups, 4)).toEqual([
      groups[0],
      { reason: 'second', count: 9, changes: [change('f-4')] },
      { reason: 'third', count: 1, changes: [] },
    ]);
  });
});
