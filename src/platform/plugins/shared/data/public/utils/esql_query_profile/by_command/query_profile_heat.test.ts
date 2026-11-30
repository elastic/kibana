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
  it('gives the place and the share of each command that took time, and leaves out the others', () => {
    expect(buildQueryProfileHeat(heatOf([0.6, 0, 0.3]), 'the query')).toEqual({
      query: 'the query',
      commands: [
        { start: 0, end: 9, share: 0.6, operators: ['Operator0'] },
        { start: 20, end: 29, share: 0.3, operators: ['Operator2'] },
      ],
    });
  });

  it('gives nothing when no command took time', () => {
    expect(buildQueryProfileHeat(heatOf([0, 0]), 'the query')).toBeUndefined();
    expect(buildQueryProfileHeat(heatOf([]), 'the query')).toBeUndefined();
  });
});
