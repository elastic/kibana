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
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionInternalData } from '../../../server/api/internal_schema';
import {
  fromSessionApiTab,
  getTableSettingsOverrides,
  withSearchSource,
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
  it('applies the changed settings and keeps the inline Data View ID', () => {
    expect(
      withTableSettings(
        { tab: classicTab, inlineDataViewId: INLINE_DATA_VIEW_ID },
        { columns: ['host.name'] }
      )
    ).toEqual({
      tab: { ...classicTab, column_order: ['host.name'] },
      inlineDataViewId: INLINE_DATA_VIEW_ID,
    });
  });

  it('clears a setting changed to undefined', () => {
    const { rows_per_page: rowsPerPage, ...tabWithoutRowsPerPage } = classicTab;

    expect(withTableSettings({ tab: classicTab }, { rowsPerPage: undefined })).toEqual({
      tab: tabWithoutRowsPerPage,
    });
  });

  it('leaves a panel without a tab unchanged', () => {
    const panelTab = {};

    expect(withTableSettings(panelTab, { columns: ['host.name'] })).toBe(panelTab);
  });
});

describe('withSearchSource', () => {
  it('replaces the query and filters of the tab', () => {
    const filter = { meta: { index: 'data-view' }, query: { match_phrase: { status: 500 } } };

    expect(
      withSearchSource(
        { tab: classicTab },
        { index: 'data-view', query: { language: 'kuery', query: 'status:500' }, filter: [filter] }
      )
    ).toEqual({
      tab: {
        ...classicTab,
        query: { language: 'kql', expression: 'status:500' },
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

  it('keeps the Data View of the tab when the SearchSource has none', () => {
    const { tab } = withSearchSource(
      { tab: classicTab },
      { query: { language: 'kuery', query: 'status:500' } }
    );

    expect(tab?.data_source).toEqual(classicTab.data_source);
  });

  it('reads the inline Data View ID of an inline Data View', () => {
    expect(
      withSearchSource(
        { tab: classicTab },
        {
          index: { id: INLINE_DATA_VIEW_ID, title: 'logs-*' },
          query: { language: 'kuery', query: '' },
        }
      )
    ).toEqual({
      tab: expect.objectContaining({
        data_source: { type: AS_CODE_DATA_VIEW_SPEC_TYPE, index_pattern: 'logs-*' },
      }),
      inlineDataViewId: INLINE_DATA_VIEW_ID,
    });
  });

  it('leaves a panel without a tab unchanged', () => {
    const panelTab = {};

    expect(withSearchSource(panelTab, { query: { language: 'kuery', query: '' } })).toBe(panelTab);
  });
});
