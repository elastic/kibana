/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFilterForGraph } from '.';

describe('getFilterForGraph', () => {
  it('returns undefined when there is no filter', () => {
    expect(getFilterForGraph(undefined)).toBeUndefined();
  });

  it('nests a top-level ids filter in a bool filter', () => {
    const filter = { ids: { values: ['alert-1', 'alert-2'] } };

    expect(getFilterForGraph(filter)).toEqual({ bool: { filter: [filter] } });
  });

  it('returns a bool filter as it is', () => {
    const filter = { bool: { filter: [{ term: { 'host.name': 'host-a' } }] } };

    expect(getFilterForGraph(filter)).toBe(filter);
  });

  it('returns an ids query that is already inside a bool filter as it is', () => {
    const filter = { bool: { filter: [{ ids: { values: ['alert-1'] } }] } };

    expect(getFilterForGraph(filter)).toBe(filter);
  });

  it('returns an empty filter as it is', () => {
    const filter = {};

    expect(getFilterForGraph(filter)).toBe(filter);
  });
});
