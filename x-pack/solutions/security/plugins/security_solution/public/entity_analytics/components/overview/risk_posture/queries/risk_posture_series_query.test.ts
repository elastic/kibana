/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { POSTURE_LEVELS } from '../risk_posture_types';
import {
  getPostureWindow,
  postureColumn,
  readPostureSeries,
  scoredColumn,
} from './risk_posture_series_query';

describe('readPostureSeries', () => {
  const { points } = getPostureWindow('24h');
  const columnsFor = (skip?: string) =>
    Array.from({ length: points }, (_, k) => [
      ...POSTURE_LEVELS.map((level) => postureColumn(level, k)),
      scoredColumn(k),
    ])
      .flat()
      .filter((name) => name !== skip)
      .map((name) => ({ name, type: 'long' }));

  it('reads the points oldest first and turns a point nobody was scored at into a gap, not a zero', () => {
    const columns = columnsFor();
    // Newest point (k = 0) first in the row; the oldest point has no scored entity.
    const values = columns.map(({ name }) => (name === scoredColumn(points - 1) ? 0 : 7));
    const result = readPostureSeries({ columns, values: [values] }, '24h');

    expect(result).toHaveLength(points);
    expect(result[0]).toEqual({ hoursBack: (points - 1) * 3, counts: null, scored: 0 });
    expect(result.at(-1)).toEqual({
      hoursBack: 0,
      counts: { Critical: 7, High: 7, Moderate: 7, Low: 7 },
      scored: 7,
    });
  });

  it('throws on a missing column, so a wrong chart is not drawn', () => {
    const columns = columnsFor(postureColumn('High', 3));
    expect(() => readPostureSeries({ columns, values: [columns.map(() => 1)] }, '24h')).toThrow(
      'no "high_3" column'
    );
  });
});
