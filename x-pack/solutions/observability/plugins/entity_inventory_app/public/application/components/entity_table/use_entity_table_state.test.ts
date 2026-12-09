/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { InventoryRow } from '@kbn/entity-inventory-plugin/common';
import { NO_PREFERENCES, useEntityTableState } from './use_entity_table_state';

const ROWS: InventoryRow[] = [{ 'host.name': 'host-1' }];
const DEFAULT_VISIBLE_COLUMNS = ['host.name'];

describe('useEntityTableState', () => {
  // The metric series are requested for the visible rows, so rows that change identity on every
  // render would send a request on every render.
  it('keeps the same sorting columns across renders while the user has not sorted', () => {
    const { result, rerender } = renderHook(() =>
      useEntityTableState({
        defaultVisibleColumns: DEFAULT_VISIBLE_COLUMNS,
        rows: ROWS,
        preferences: NO_PREFERENCES,
        onPreferencesChange: jest.fn(),
      })
    );
    const { sortingColumns } = result.current;

    rerender();

    expect(result.current.sortingColumns).toBe(sortingColumns);
    expect(sortingColumns).toEqual([]);
  });
});
