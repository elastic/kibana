/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
import { LIST_ITEMS } from './scopes_data';
import { useScopesExplorer } from './use_scopes_explorer';

describe('useScopesExplorer', () => {
  it('starts on Kibana with the notes closed', () => {
    const { result } = renderHook(() => useScopesExplorer());

    expect(result.current).toEqual(
      expect.objectContaining({ selected: 'global', notesOpen: false, activeItem: 0 })
    );
  });

  it('has the notes open while the notes or the list in them are selected', () => {
    const { result } = renderHook(() => useScopesExplorer());

    act(() => result.current.select('context'));
    expect(result.current.notesOpen).toBe(true);

    act(() => result.current.select('focus'));
    expect(result.current.notesOpen).toBe(true);

    act(() => result.current.select('app'));
    expect(result.current.notesOpen).toBe(false);
  });

  it('puts the selection back on the app when the notes close', () => {
    const { result } = renderHook(() => useScopesExplorer());
    act(() => result.current.select('focus'));

    act(() => result.current.closeNotes());

    expect(result.current.selected).toBe('app');
    expect(result.current.notesOpen).toBe(false);
  });

  it('moves the highlight and stops at both ends', () => {
    const { result } = renderHook(() => useScopesExplorer());

    act(() => {
      result.current.move(-1);
    });
    expect(result.current.activeItem).toBe(0);

    // Several keys before React renders again must not lose any of them.
    act(() => {
      result.current.move(1);
      result.current.move(1);
    });
    expect(result.current.activeItem).toBe(2);

    act(() => {
      for (let i = 0; i < LIST_ITEMS.length + 2; i++) result.current.move(1);
    });
    expect(result.current.activeItem).toBe(LIST_ITEMS.length - 1);
  });

  it('returns the row that is highlighted after a move', () => {
    const { result } = renderHook(() => useScopesExplorer());
    let row = -1;

    act(() => {
      row = result.current.move(1);
    });

    expect(row).toBe(1);
  });
});
