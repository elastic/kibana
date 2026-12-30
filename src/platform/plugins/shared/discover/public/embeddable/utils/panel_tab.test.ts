/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  DiscoverSessionApiEmbeddableOverrides,
  DiscoverSessionApiEmbeddableTab,
  DiscoverSessionApiEsqlTab,
} from '@kbn/as-code-discover-schema';
import {
  AS_CODE_DATA_VIEW_REFERENCE_TYPE,
  AS_CODE_DATA_VIEW_SPEC_TYPE,
  AS_CODE_ESQL_DATA_SOURCE_TYPE,
} from '@kbn/as-code-data-views-schema';
import { DataGridDensity, DiscoverTabType } from '@kbn/discover-session-constants';
import { buildDataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionInternalData } from '../../../server/api/internal_schema';
import {
  fromSessionApiTab,
  getTableSettingsOverrides,
  toSessionApiTab,
  toTabInitState,
  withDataView,
  withFilters,
  withQuery,
  withTableSettings,
} from './panel_tab';

const INLINE_DATA_VIEW_ID = 'inline-data-view';

const classicTab: DiscoverSessionApiEmbeddableTab = {
  type: DiscoverTabType.Default,
  data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'data-view' },
  query: { language: 'kql', expression: '*' },
  filters: [],
  sort: [{ name: '@timestamp', direction: 'desc' }],
  column_order: ['message'],
  rows_per_page: 25,
  view_mode: VIEW_MODE.DOCUMENT_LEVEL,
};

const esqlTab: DiscoverSessionApiEmbeddableTab = {
  type: DiscoverTabType.Default,
  data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
  sort: [],
};

describe('fromSessionApiTab', () => {
  it('keeps the inline Data View ID apart and leaves out session-only settings', () => {
    const sessionTab: DiscoverSessionInternalData['tabs'][number] = {
      id: 'tab-1',
      label: 'Tab 1',
      type: DiscoverTabType.Default,
      data_source: {
        type: AS_CODE_DATA_VIEW_SPEC_TYPE,
        id: INLINE_DATA_VIEW_ID,
        index_pattern: 'logs-*',
      },
      filters: [],
      sort: [],
      view_mode: VIEW_MODE.DOCUMENT_LEVEL,
      hide_chart: false,
      hide_table: false,
    };

    expect(fromSessionApiTab(sessionTab)).toEqual({
      id: 'tab-1',
      label: 'Tab 1',
      inlineDataViewId: INLINE_DATA_VIEW_ID,
      tab: {
        type: DiscoverTabType.Default,
        data_source: { type: AS_CODE_DATA_VIEW_SPEC_TYPE, index_pattern: 'logs-*' },
        filters: [],
        sort: [],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
      },
    });
  });

  it('leaves out session-only settings of an ES|QL tab', () => {
    const esqlSessionTab: DiscoverSessionApiEsqlTab = {
      id: 'esql-tab',
      label: 'ES|QL tab',
      type: DiscoverTabType.Default,
      data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
      sort: [],
      hide_chart: false,
      hide_table: false,
      esql_approximation: true,
    };

    expect(fromSessionApiTab(esqlSessionTab).tab).toEqual({
      type: DiscoverTabType.Default,
      data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
      sort: [],
    });
  });
});

describe('toSessionApiTab', () => {
  const identity = { id: 'tab-1', label: 'Tab 1' };
  const metricsTab: DiscoverSessionApiEmbeddableTab = {
    type: DiscoverTabType.Metrics,
    data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'TS metrics-*' },
    sort: [],
    dimensions: ['host.name'],
    search_term: 'cpu',
    counter_aggregation: 'max',
    gauge_aggregation: 'avg',
    histogram_percentile: 'p99',
  };

  it('restores the inline Data View ID when saving to the library', () => {
    const tab: DiscoverSessionApiEmbeddableTab = {
      ...classicTab,
      data_source: { type: AS_CODE_DATA_VIEW_SPEC_TYPE, index_pattern: 'logs-*' },
    };

    expect(
      toSessionApiTab({ tab, inlineDataViewId: INLINE_DATA_VIEW_ID }, identity).data_source
    ).toEqual({
      ...tab.data_source,
      id: INLINE_DATA_VIEW_ID,
    });
  });

  it.each([esqlTab, metricsTab])(
    'omits only the panel sample size from a $type ES|QL tab',
    (tab) => {
      expect(toSessionApiTab({ tab: { ...tab, sample_size: 200 } }, identity)).toEqual({
        ...tab,
        ...identity,
      });
    }
  );
});

describe('getTableSettingsOverrides', () => {
  it('keeps every table setting the panel changes', () => {
    // Required, so a new table setting cannot be left out of this test
    const tableSettings: Required<DiscoverSessionApiEmbeddableOverrides> = {
      column_order: ['message'],
      column_settings: { message: { width: 100 } },
      sort: [{ name: '@timestamp', direction: 'asc' }],
      density: DataGridDensity.COMPACT,
      header_row_height: 2,
      row_height: 3,
      rows_per_page: 25,
      sample_size: 100,
      documents_display_mode: 'json',
      hide_nulls: true,
      wrap_lines: false,
      default_rendered_nodes: 50,
    };

    expect(getTableSettingsOverrides({}, tableSettings)).toEqual(tableSettings);
  });
});

describe('withTableSettings', () => {
  it('applies the changed settings', () => {
    expect(withTableSettings(classicTab, { columns: ['host.name'] })).toEqual({
      ...classicTab,
      column_order: ['host.name'],
    });
  });

  it('clears a setting changed to undefined', () => {
    const { rows_per_page: rowsPerPage, ...tabWithoutRowsPerPage } = classicTab;

    expect(withTableSettings(classicTab, { rowsPerPage: undefined })).toEqual(
      tabWithoutRowsPerPage
    );
  });
});

describe('toTabInitState', () => {
  it('builds the search and table state of the tab, with its inline Data View ID', () => {
    const inlineTab: DiscoverSessionApiEmbeddableTab = {
      ...classicTab,
      data_source: { type: AS_CODE_DATA_VIEW_SPEC_TYPE, index_pattern: 'logs-*' },
    };

    const state = toTabInitState({ tab: inlineTab, inlineDataViewId: INLINE_DATA_VIEW_ID });
    expect(state).toMatchObject({
      columns: ['message'],
      rowsPerPage: 25,
      viewMode: VIEW_MODE.DOCUMENT_LEVEL,
      serializedSearchSource: { index: { id: INLINE_DATA_VIEW_ID, title: 'logs-*' } },
    });
  });

  it('has no search state for a panel without a tab', () => {
    expect(toTabInitState({})).toEqual({ serializedSearchSource: {} });
  });
});

describe('withQuery', () => {
  it('replaces the query of a Classic tab', () => {
    const panelTab = { tab: classicTab, inlineDataViewId: INLINE_DATA_VIEW_ID };
    const nextPanelTab = withQuery(panelTab, { language: 'kuery', query: 'status:500' });
    expect(nextPanelTab).toEqual({
      tab: { ...classicTab, query: { language: 'kql', expression: 'status:500' } },
      inlineDataViewId: INLINE_DATA_VIEW_ID,
    });
  });

  it('removes the query of a Classic tab when the panel has none', () => {
    const { query, ...tabWithoutQuery } = classicTab;

    expect(withQuery({ tab: classicTab }, undefined)).toEqual({ tab: tabWithoutQuery });
  });

  it('leaves an ES|QL tab and a panel without a tab unchanged', () => {
    const esqlPanelTab = { tab: esqlTab };
    const panelTab = {};

    expect(withQuery(esqlPanelTab, { language: 'kuery', query: '' })).toBe(esqlPanelTab);
    expect(withQuery(panelTab, { language: 'kuery', query: '' })).toBe(panelTab);
  });
});

describe('withFilters', () => {
  it('replaces the filters of a Classic tab', () => {
    const filter = { meta: { index: 'data-view' }, query: { match_phrase: { status: 500 } } };

    expect(withFilters({ tab: classicTab }, [filter])).toEqual({
      tab: {
        ...classicTab,
        filters: [
          {
            type: 'dsl',
            data_view_id: 'data-view',
            dsl: { query: { match_phrase: { status: 500 } } },
          },
        ],
      },
    });
  });

  it('clears the filters of a Classic tab when the panel has none', () => {
    const filteredTab: DiscoverSessionApiEmbeddableTab = {
      ...classicTab,
      filters: [{ type: 'dsl', dsl: { query: { match_phrase: { status: 500 } } } }],
    };

    expect(withFilters({ tab: filteredTab }, undefined)).toEqual({ tab: classicTab });
  });

  it('leaves an ES|QL tab and a panel without a tab unchanged', () => {
    const esqlPanelTab = { tab: esqlTab };
    const panelTab = {};

    expect(withFilters(esqlPanelTab, [])).toBe(esqlPanelTab);
    expect(withFilters(panelTab, [])).toBe(panelTab);
  });
});

describe('withDataView', () => {
  it('references a persisted Data View', () => {
    const panelTab = { tab: classicTab, inlineDataViewId: INLINE_DATA_VIEW_ID };
    const dataView = buildDataViewMock({ id: 'other-data-view' });
    const nextPanelTab = withDataView(panelTab, dataView);
    expect(nextPanelTab).toEqual({
      tab: {
        ...classicTab,
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'other-data-view' },
      },
    });
  });

  it('keeps an ad hoc Data View inline, with its ID apart', () => {
    const dataView = buildDataViewMock({
      id: INLINE_DATA_VIEW_ID,
      title: 'logs-*',
      isPersisted: false,
    });
    const nextPanelTab = withDataView({ tab: classicTab }, dataView);
    expect(nextPanelTab).toEqual({
      tab: {
        ...classicTab,
        data_source: expect.objectContaining({
          type: AS_CODE_DATA_VIEW_SPEC_TYPE,
          index_pattern: 'logs-*',
        }),
      },
      inlineDataViewId: INLINE_DATA_VIEW_ID,
    });
  });

  it('leaves an ES|QL tab and a panel without a Data View unchanged', () => {
    const esqlPanelTab = { tab: esqlTab };
    const classicPanelTab = { tab: classicTab };

    const dataView = buildDataViewMock({});
    expect(withDataView(esqlPanelTab, dataView)).toBe(esqlPanelTab);
    expect(withDataView(classicPanelTab, undefined)).toBe(classicPanelTab);
  });
});
