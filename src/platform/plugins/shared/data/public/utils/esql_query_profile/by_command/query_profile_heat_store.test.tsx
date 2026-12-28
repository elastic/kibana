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

const heatOf = (query: string): QueryProfileHeat => ({
  query,
  commands: [{ start: 0, end: 9, share: 0.5, level: 'hot', label: '50%', operators: ['Source'] }],
});
const heat = heatOf('FROM logs');

describe('the shared heat of the query on an editor', () => {
  afterEach(() =>
    act(() => {
      clearQueryProfileHeat('tab-a');
      clearQueryProfileHeat('tab-b');
    })
  );

  it('has nothing until it is set, and nothing for an editor that is not named', () => {
    const named = renderHook(() => useQueryProfileHeat('tab-a'));
    const unnamed = renderHook(() => useQueryProfileHeat(undefined));

    act(() => setQueryProfileHeat('tab-a', heat));

    expect(named.result.current).toBe(heat);
    expect(unnamed.result.current).toBeUndefined();
  });

  it('gives what was set to every reader of that editor', () => {
    const first = renderHook(() => useQueryProfileHeat('tab-a'));
    const second = renderHook(() => useQueryProfileHeat('tab-a'));

    act(() => setQueryProfileHeat('tab-a', heat));

    expect(first.result.current).toBe(heat);
    expect(second.result.current).toBe(heat);
  });

  it('gives a reader that starts later the value on its very first render, not after it', () => {
    act(() => setQueryProfileHeat('tab-a', heat));
    const rendered: Array<QueryProfileHeat | undefined> = [];

    renderHook(() => {
      const shared = useQueryProfileHeat('tab-a');
      rendered.push(shared);
      return shared;
    });

    expect(rendered[0]).toBe(heat);
  });

  it('keeps the shares of one editor apart from those of another', () => {
    const other = heatOf('FROM other');
    const a = renderHook(() => useQueryProfileHeat('tab-a'));
    const b = renderHook(() => useQueryProfileHeat('tab-b'));
    act(() => {
      setQueryProfileHeat('tab-a', heat);
      setQueryProfileHeat('tab-b', other);
    });

    expect(a.result.current).toBe(heat);
    expect(b.result.current).toBe(other);

    act(() => clearQueryProfileHeat('tab-a'));

    expect(a.result.current).toBeUndefined();
    expect(b.result.current).toBe(other);
  });

  it('does not render a reader again when the shares of another editor change', () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useQueryProfileHeat('tab-a');
    });
    const before = renders;

    act(() => setQueryProfileHeat('tab-b', heat));

    expect(renders).toBe(before);
  });

  it('has no shares for a name that only exists on every object, such as toString', () => {
    const readers = ['toString', 'constructor', '__proto__'].map((name) =>
      renderHook(() => useQueryProfileHeat(name))
    );

    readers.forEach(({ result }) => expect(result.current).toBeUndefined());
  });

  it('gives the shares of the new editor on the first render after the id changes', () => {
    const other = heatOf('FROM other');
    act(() => {
      setQueryProfileHeat('tab-a', heat);
      setQueryProfileHeat('tab-b', other);
    });
    const rendered: Array<QueryProfileHeat | undefined> = [];
    const { rerender } = renderHook(
      ({ editorId }) => {
        const shared = useQueryProfileHeat(editorId);
        rendered.push(shared);
        return shared;
      },
      { initialProps: { editorId: 'tab-a' } }
    );
    rendered.length = 0;

    rerender({ editorId: 'tab-b' });

    // Not those of tab-a, even for a render, since a reader could act on them.
    expect(rendered[0]).toBe(other);
  });

  it('renders once, not twice, for a reader that mounts when the shares are already set', () => {
    act(() => setQueryProfileHeat('tab-a', heat));
    let renders = 0;

    renderHook(() => {
      renders++;
      return useQueryProfileHeat('tab-a');
    });

    expect(renders).toBe(1);
  });
});
