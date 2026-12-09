/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { MIN_COLUMN_WIDTH, ResizableHeader, useColumnWidths } from './resizable_columns';

const KEY = 'test.columnWidths';

beforeEach(() => window.localStorage.clear());

describe('useColumnWidths', () => {
  it('keeps a dragged width, never under the minimum, and remembers it', () => {
    const { result } = renderHook(() => useColumnWidths(KEY));
    expect(result.current.isCustomized).toBe(false);
    act(() => result.current.setWidth('teams', 30, true));
    expect(result.current.widths.teams).toBe(MIN_COLUMN_WIDTH);
    act(() => result.current.setWidth('services', 260, true));
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({
      teams: MIN_COLUMN_WIDTH,
      services: 260,
    });
    const again = renderHook(() => useColumnWidths(KEY));
    expect(again.result.current.widths.services).toBe(260);
  });

  it('resets to the defaults', () => {
    const { result } = renderHook(() => useColumnWidths(KEY));
    act(() => result.current.setWidth('teams', 300, true));
    act(() => result.current.reset());
    expect(result.current.widths).toEqual({});
    expect(result.current.isCustomized).toBe(false);
  });

  it('survives storage that throws', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useColumnWidths(KEY));
    expect(result.current.widths).toEqual({});
    spy.mockRestore();
  });
});

describe('ResizableHeader', () => {
  it('reports the width while dragging its right edge, and persists on release', () => {
    const onResize = jest.fn();
    render(
      <EuiProvider>
        <table>
          <thead>
            <tr>
              <th>
                <ResizableHeader id="teams" label="Teams" onResize={onResize} />
              </th>
            </tr>
          </thead>
        </table>
      </EuiProvider>
    );
    const handle = screen.getByTestId('nightshiftColumnResize-teams');
    fireEvent.pointerDown(handle, { clientX: 100 });
    fireEvent(window, new MouseEvent('pointermove', { clientX: 160 }));
    expect(onResize).toHaveBeenLastCalledWith('teams', expect.any(Number), false);
    fireEvent(window, new MouseEvent('pointerup', { clientX: 160 }));
    expect(onResize).toHaveBeenLastCalledWith('teams', expect.any(Number), true);
  });
});
