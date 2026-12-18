/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import {
  DEFAULT_ESQL_OPTIONS_LIST_STATE,
  DEFAULT_PINNED_CONTROL_STATE,
  ESQL_CONTROL,
} from '@kbn/controls-constants';
import { DEFAULT_DASHBOARD_STATE } from '../../../common/default_dashboard_state';
import { haveSearchOverridesChanged } from './have_search_overrides_changed';

type Filters = NonNullable<DashboardState['filters']>;

const restoredQuery = { expression: 'memory:>220000', language: 'kql' as const };
const restoredFilters: Filters = [
  { type: 'condition', condition: { field: 'response', operator: 'is', value: '404' } },
  { type: 'condition', condition: { field: 'extension', operator: 'is', value: 'css' } },
];
const htmlFilter: Filters[number] = {
  type: 'condition',
  condition: { field: 'extension', operator: 'is', value: 'html' },
};
const restoredPinnedPanel = {
  ...DEFAULT_PINNED_CONTROL_STATE,
  id: 'control',
  type: ESQL_CONTROL,
  config: {
    ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
    control_type: 'STATIC_VALUES',
    available_options: ['US', 'IT'],
    variable_name: 'country',
    variable_type: 'values',
    selected_options: ['US'],
  },
} satisfies DashboardState['pinned_panels'][number];

const restoredState: DashboardState = {
  ...DEFAULT_DASHBOARD_STATE,
  query: restoredQuery,
  filters: restoredFilters,
  pinned_panels: [restoredPinnedPanel],
};

describe('haveSearchOverridesChanged', () => {
  test('is false when there are no overrides', () => {
    expect(haveSearchOverridesChanged(restoredState, {})).toBe(false);
  });

  describe('query', () => {
    test('is false for an unchanged query', () => {
      expect(haveSearchOverridesChanged(restoredState, { query: restoredQuery })).toBe(false);
    });

    test('is true for a changed query', () => {
      expect(
        haveSearchOverridesChanged(restoredState, {
          query: { expression: 'memory:>5000', language: 'kql' },
        })
      ).toBe(true);
    });

    test('ignores an override with no query', () => {
      expect(haveSearchOverridesChanged(restoredState, { filters: restoredFilters })).toBe(false);
    });
  });

  describe('filters', () => {
    test('is false for reordered and duplicated filters', () => {
      expect(
        haveSearchOverridesChanged(restoredState, {
          filters: [restoredFilters[1], restoredFilters[0], restoredFilters[0]],
        })
      ).toBe(false);
    });

    test('is true for a changed filter', () => {
      expect(
        haveSearchOverridesChanged(restoredState, { filters: [restoredFilters[0], htmlFilter] })
      ).toBe(true);
    });

    test('is true for cleared filters', () => {
      expect(haveSearchOverridesChanged(restoredState, { filters: [] })).toBe(true);
    });

    test('is true when the override is a strict subset of the restored filters', () => {
      expect(haveSearchOverridesChanged(restoredState, { filters: [restoredFilters[0]] })).toBe(
        true
      );
    });

    test('is true when the restored filters are a strict subset of the override', () => {
      expect(
        haveSearchOverridesChanged(
          { ...restoredState, filters: [restoredFilters[0]] },
          { filters: restoredFilters }
        )
      ).toBe(true);
    });

    test('ignores disabled filters', () => {
      const disabled: Filters[number] = { ...htmlFilter, disabled: true } as Filters[number];
      expect(
        haveSearchOverridesChanged(restoredState, { filters: [...restoredFilters, disabled] })
      ).toBe(false);
    });
  });

  describe('pinned panels', () => {
    test('is false for unchanged pinned panels', () => {
      expect(
        haveSearchOverridesChanged(restoredState, { pinned_panels: [{ ...restoredPinnedPanel }] })
      ).toBe(false);
    });

    test('is true for a changed control selection', () => {
      expect(
        haveSearchOverridesChanged(restoredState, {
          pinned_panels: [
            {
              ...restoredPinnedPanel,
              config: { ...restoredPinnedPanel.config, selected_options: ['IT'] },
            },
          ],
        })
      ).toBe(true);
    });

    test('is true for removed pinned panels', () => {
      expect(haveSearchOverridesChanged(restoredState, { pinned_panels: [] })).toBe(true);
    });

    test('treats missing restored pinned panels as empty', () => {
      const { pinned_panels: _omitted, ...withoutPinnedPanels } = restoredState;
      const restored = withoutPinnedPanels as DashboardState;
      expect(haveSearchOverridesChanged(restored, { pinned_panels: [] })).toBe(false);
      expect(haveSearchOverridesChanged(restored, { pinned_panels: [restoredPinnedPanel] })).toBe(
        true
      );
    });
  });
});
