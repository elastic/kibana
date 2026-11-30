/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { QueryHeat } from './map_operators_to_commands';
import { buildQueryProfileHeat } from './query_profile_heat';

const heatOf = (shares: number[]): QueryHeat => ({
  commands: shares.map((share, index) => ({
    command: { name: 'CMD', text: `command ${index}`, start: index * 10, end: index * 10 + 9 },
    share,
    operators: share > 0 ? [`Operator${index}`] : [],
  })),
  unattributedShare: 0,
  unattributedOperators: [],
  hasSubqueries: false,
});

describe('buildQueryProfileHeat', () => {
  it('gives the place, the share and the level of each command that took time, and leaves out the others', () => {
    expect(buildQueryProfileHeat(heatOf([0.6, 0, 0.3, 0.1]), 'the query')).toEqual({
      query: 'the query',
      commands: [
        { start: 0, end: 9, share: 0.6, level: 'hot', label: '60%', operators: ['Operator0'] },
        { start: 20, end: 29, share: 0.3, level: 'warm', label: '30%', operators: ['Operator2'] },
        { start: 30, end: 39, share: 0.1, level: 'cool', label: '10%', operators: ['Operator3'] },
      ],
    });
  });

  it('gives nothing when no command took time', () => {
    expect(buildQueryProfileHeat(heatOf([0, 0]), 'the query')).toBeUndefined();
    expect(buildQueryProfileHeat(heatOf([]), 'the query')).toBeUndefined();
  });
});
