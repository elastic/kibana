/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
import type { QueryProfileHeat } from './query_profile_heat';
import {
  clearQueryProfileHeat,
  setQueryProfileHeat,
  useQueryProfileHeat,
} from './query_profile_heat_store';

const heat: QueryProfileHeat = {
  query: 'FROM logs',
  commands: [{ start: 0, end: 9, share: 0.5, level: 'hot', label: '50%', operators: ['Source'] }],
};

describe('the shared heat of a query', () => {
  afterEach(() => act(() => clearQueryProfileHeat()));

  it('has nothing until it is set', () => {
    const { result } = renderHook(() => useQueryProfileHeat());

    expect(result.current).toBeUndefined();
  });

  it('gives what was set to every reader that is already reading', () => {
    const first = renderHook(() => useQueryProfileHeat());
    const second = renderHook(() => useQueryProfileHeat());

    act(() => setQueryProfileHeat(heat));

    expect(first.result.current).toBe(heat);
    expect(second.result.current).toBe(heat);
  });

  it('gives a reader that starts later the value on its very first render, not after it', () => {
    act(() => setQueryProfileHeat(heat));
    const rendered: Array<QueryProfileHeat | undefined> = [];

    renderHook(() => {
      const shared = useQueryProfileHeat();
      rendered.push(shared);
      return shared;
    });

    expect(rendered[0]).toBe(heat);
  });

  it('takes it away from every reader when it is cleared', () => {
    const first = renderHook(() => useQueryProfileHeat());
    const second = renderHook(() => useQueryProfileHeat());
    act(() => setQueryProfileHeat(heat));

    act(() => clearQueryProfileHeat());

    expect(first.result.current).toBeUndefined();
    expect(second.result.current).toBeUndefined();
  });
});
