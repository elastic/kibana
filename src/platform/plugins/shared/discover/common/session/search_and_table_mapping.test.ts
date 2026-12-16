/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  AS_CODE_DATA_VIEW_REFERENCE_TYPE,
  AS_CODE_DATA_VIEW_SPEC_TYPE,
  AS_CODE_ESQL_DATA_SOURCE_TYPE,
} from '@kbn/as-code-data-views-schema';
import type { DiscoverSessionApiEmbeddableTab } from '@kbn/as-code-discover-schema';
import { ASCODE_FILTER_OPERATOR, ASCODE_FILTER_TYPE } from '@kbn/as-code-filters-constants';
import { parseSearchSourceJSON } from '@kbn/data-plugin/common';
import { DataGridDensity, DiscoverTabType } from '@kbn/discover-session-constants';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import { cloneDeep } from 'lodash';
import {
  toStoredSearchAndTableAttributes,
  toStoredTableSettings,
} from './search_and_table_mapping';

describe('search and table mapping', () => {
  describe('toStoredTableSettings', () => {
    it('distinguishes absent overrides from explicitly empty sort and columns', () => {
      expect(toStoredTableSettings({})).toStrictEqual({});
      expect(
        toStoredTableSettings({
          sort: [],
          column_order: [],
          column_settings: {},
        })
      ).toStrictEqual({ sort: [], columns: [] });
    });

    it('converts panel overrides with all fields to stored state', () => {
      const apiState = {
        sort: [{ name: '@timestamp', direction: 'desc' as const }],
        column_order: ['message', '@timestamp'],
        column_settings: { '@timestamp': { width: 200 } },
        row_height: 'auto' as const,
        sample_size: 500,
        rows_per_page: 100 as const,
        header_row_height: 3,
        density: DataGridDensity.COMPACT,
        hide_nulls: true,
        wrap_lines: false,
        default_rendered_nodes: 2,
      };
      const result = toStoredTableSettings(apiState);
      expect(result).toEqual({
        sort: [['@timestamp', 'desc']],
        columns: ['message', '@timestamp'],
        rowHeight: -1,
        sampleSize: 500,
        rowsPerPage: 100,
        headerRowHeight: 3,
        density: DataGridDensity.COMPACT,
        jsonModeSettings: { hideNulls: true, wrapLines: false, defaultRenderedNodes: 2 },
        grid: {
          columns: {
            '@timestamp': { width: 200 },
          },
        },
      });
    });

    it('omits undefined/falsy API fields from result', () => {
      const apiState = {
        sort: [{ name: '@timestamp', direction: 'desc' as const }],
        column_order: ['message'],
      };
      const result = toStoredTableSettings(apiState);
      expect(result).toEqual({
        sort: [['@timestamp', 'desc']],
        columns: ['message'],
      });
      expect(result.rowHeight).toBeUndefined();
      expect(result.sampleSize).toBeUndefined();
      expect(result.rowsPerPage).toBeUndefined();
      expect(result.headerRowHeight).toBeUndefined();
      expect(result.density).toBeUndefined();
    });

    it('converts "auto" height to -1 in stored form', () => {
      const apiState = {
        row_height: 'auto' as const,
        header_row_height: 'auto' as const,
      };
      const result = toStoredTableSettings(apiState);
      expect(result.rowHeight).toBe(-1);
      expect(result.headerRowHeight).toBe(-1);
    });

    it('preserves numeric heights in stored form', () => {
      const apiState = {
        row_height: 5,
        header_row_height: 2,
      };
      const result = toStoredTableSettings(apiState);
      expect(result.rowHeight).toBe(5);
      expect(result.headerRowHeight).toBe(2);
    });

    it('converts every API sort object to a stored sort pair', () => {
      expect(
        toStoredTableSettings({
          sort: [
            { name: '@timestamp', direction: 'desc' },
            { name: 'message', direction: 'asc' },
          ],
        }).sort
      ).toStrictEqual([
        ['@timestamp', 'desc'],
        ['message', 'asc'],
      ]);
    });
  });

  describe('toStoredSearchAndTableAttributes', () => {
    it('adds table defaults when converting a minimal tab', () => {
      const { attributes: state, references } = toStoredSearchAndTableAttributes({
        sort: [],
        data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
      });

      expect(state).toStrictEqual({
        sort: [],
        columns: [],
        grid: {},
        isTextBasedQuery: true,
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({ query: { esql: 'FROM logs-*' } }),
        },
      });
      expect(references).toStrictEqual([]);
    });

    it('converts API classic tab to stored tab with data view and filter references', () => {
      const apiTab: DiscoverSessionApiEmbeddableTab = {
        type: DiscoverTabType.Default,
        column_order: ['message', '@timestamp'],
        column_settings: { '@timestamp': { width: 0 } },
        sort: [{ name: '@timestamp', direction: 'desc' }],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        density: DataGridDensity.COMPACT,
        header_row_height: 'auto',
        row_height: 'auto',
        filters: [
          {
            type: ASCODE_FILTER_TYPE.CONDITION,
            condition: {
              field: 'log.level',
              operator: ASCODE_FILTER_OPERATOR.IS,
              value: 'error',
            },
            disabled: false,
            negate: false,
            data_view_id: 'foreign-data-view',
          },
        ],
        query: { language: 'kql', expression: '' },
        rows_per_page: 100,
        sample_size: 500,
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'data-view-1' },
        documents_display_mode: 'json',
        hide_nulls: false,
        wrap_lines: true,
        default_rendered_nodes: 10,
      };
      const originalTab = cloneDeep(apiTab);

      const { attributes: state, references } = toStoredSearchAndTableAttributes(apiTab);

      expect(references).toStrictEqual([
        {
          name: 'kibanaSavedObjectMeta.searchSourceJSON.index',
          type: 'index-pattern',
          id: 'data-view-1',
        },
        {
          name: 'kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
          type: 'index-pattern',
          id: 'foreign-data-view',
        },
      ]);
      expect(state.sort).toEqual([['@timestamp', 'desc']]);
      expect(state.columns).toEqual(['message', '@timestamp']);
      expect(state.grid).toStrictEqual({ columns: { '@timestamp': { width: 0 } } });
      expect(state.rowHeight).toBe(-1);
      expect(state.headerRowHeight).toBe(-1);
      expect(state.density).toBe(DataGridDensity.COMPACT);
      expect(state.isTextBasedQuery).toBe(false);
      expect(state.sampleSize).toBe(500);
      expect(state.rowsPerPage).toBe(100);
      expect(state.documentsDisplayMode).toBe('json');
      expect(state.jsonModeSettings).toStrictEqual({
        hideNulls: false,
        wrapLines: true,
        defaultRenderedNodes: 10,
      });
      const searchSource = parseSearchSourceJSON(state.kibanaSavedObjectMeta.searchSourceJSON);
      expect(searchSource).toHaveProperty(
        'indexRefName',
        'kibanaSavedObjectMeta.searchSourceJSON.index'
      );
      expect(searchSource.index).toBeUndefined();
      expect(searchSource.query).toEqual({ language: 'kuery', query: '' });
      expect(searchSource.filter).toHaveLength(1);
      expect(searchSource.filter).toMatchObject([
        {
          meta: {
            indexRefName: 'kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
          },
          query: { match_phrase: { 'log.level': 'error' } },
        },
      ]);
      expect(searchSource.filter?.[0].meta.index).toBeUndefined();
      expect(apiTab).toStrictEqual(originalTab);
    });

    it('converts API tab with index-pattern data_source (no refs) when inline', () => {
      const apiTab: DiscoverSessionApiEmbeddableTab = {
        type: DiscoverTabType.Default,
        column_order: ['foo'],
        sort: [],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        density: DataGridDensity.COMPACT,
        header_row_height: 3,
        row_height: 3,
        query: { language: 'kql', expression: '' },
        filters: [],
        data_source: {
          type: AS_CODE_DATA_VIEW_SPEC_TYPE,
          index_pattern: 'my-*',
          time_field: '@timestamp',
        },
      };
      const { attributes: state, references } = toStoredSearchAndTableAttributes(apiTab);
      expect(references).toEqual([]);
      const searchSource = JSON.parse(state.kibanaSavedObjectMeta.searchSourceJSON);
      expect(searchSource.index).toEqual({
        title: 'my-*',
        timeFieldName: '@timestamp',
      });
    });

    it('converts API ES|QL tab to stored tab without index', () => {
      const esql = 'FROM logs-* | LIMIT 50';
      const apiTab: DiscoverSessionApiEmbeddableTab = {
        type: DiscoverTabType.Default,
        column_order: ['@timestamp'],
        sort: [],
        density: DataGridDensity.COMPACT,
        header_row_height: 3,
        row_height: 3,
        data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: esql },
      };
      const { attributes: state, references } = toStoredSearchAndTableAttributes(apiTab);
      expect(references).toEqual([]);
      expect(state.isTextBasedQuery).toBe(true);
      const searchSource = JSON.parse(state.kibanaSavedObjectMeta.searchSourceJSON);
      expect(searchSource.query).toEqual({ esql });
      expect(searchSource.index).toBeUndefined();
      expect(searchSource.filter).toBeUndefined();
    });
  });
});
