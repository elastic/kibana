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
import type { SavedObjectReference } from '@kbn/core-saved-objects-common/src/server_types';
import { cloneDeep } from 'lodash';
import {
  fromStoredSearchEmbeddable,
  fromStoredSearchEmbeddableByRef,
  fromStoredSearchEmbeddableByValue,
  fromStoredTableSettings,
  toStoredSearchEmbeddable,
  toStoredSearchEmbeddableByRef,
  toStoredSearchEmbeddableByValue,
} from './transform_utils';
import { createLegacyInlinePanel, toByValuePanelState } from './transform_utils.fixtures';
import {
  toStoredSearchAndTableAttributes,
  toStoredTableSettings,
} from '../session/search_and_table_mapping';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  SearchEmbeddableByReferenceState,
  StoredSearchEmbeddableByReferenceState,
  StoredSearchEmbeddableByValueState,
  StoredSearchEmbeddableState,
} from './types';
import { SAVED_SEARCH_SAVED_OBJECT_REF_NAME } from './constants';
import { SavedSearchType, VIEW_MODE } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionTabTypeState } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionTabAttributes } from '@kbn/saved-search-plugin/server';
import { DataGridDensity, DiscoverTabType } from '@kbn/discover-session-constants';
import { ASCODE_FILTER_OPERATOR, ASCODE_FILTER_TYPE } from '@kbn/as-code-filters-constants';

describe('search embeddable transform utils', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('fromStoredSearchEmbeddable', () => {
    it('dispatches to by-reference transform when state has no attributes', () => {
      const storedState: StoredSearchEmbeddableByReferenceState = {
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
      };
      const references: SavedObjectReference[] = [
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-123' },
      ];
      const result = fromStoredSearchEmbeddable(storedState, references);
      expect(result).toMatchObject({
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-123',
        selected_tab_id: undefined,
        overrides: {},
      });
    });

    it('dispatches to by-value transform when state has attributes', () => {
      const storedState = {
        title: 'My Search',
        description: 'My description',
        attributes: {
          title: '',
          sort: [['@timestamp', 'desc']],
          columns: ['message'],
          grid: {},
          hideChart: false,
          viewMode: VIEW_MODE.DOCUMENT_LEVEL,
          isTextBasedQuery: false,
          timeRestore: false,
          kibanaSavedObjectMeta: {
            searchSourceJSON:
              '{"query":{"language":"kuery","query":""},"index":"dv-1","filter":[]}',
          },
          tabs: [
            {
              id: 'tab-1',
              label: 'Tab 1',
              attributes: {
                sort: [['@timestamp', 'desc']],
                columns: ['message'],
                grid: {},
                hideChart: false,
                viewMode: VIEW_MODE.DOCUMENT_LEVEL,
                isTextBasedQuery: false,
                timeRestore: false,
                kibanaSavedObjectMeta: {
                  searchSourceJSON:
                    '{"query":{"language":"kuery","query":""},"index":"dv-1","filter":[]}',
                },
              },
            },
          ],
        },
      } as StoredSearchEmbeddableByValueState;
      const references: SavedObjectReference[] = [
        { name: 'kibanaSavedObjectMeta.searchSourceJSON.index', type: 'index-pattern', id: 'dv-1' },
      ];
      const result = fromStoredSearchEmbeddable(storedState, references);
      expect('tabs' in result && result.tabs).toBeDefined();
      expect('tabs' in result && Array.isArray(result.tabs)).toBe(true);
      expect('tabs' in result && result.tabs.length).toBe(1);
    });

    it('merges attributes.references when converting by-value legacy state (embedded save and return)', () => {
      const dataViewId = 'dv-from-embedded-editor';
      const indexRefName = 'kibanaSavedObjectMeta.searchSourceJSON.index';
      const searchSourceWithRef = JSON.stringify({
        query: { language: 'kuery', query: '' },
        filter: [],
        indexRefName,
      });
      const storedState = {
        title: 'Panel from Discover',
        description: '',
        attributes: {
          title: '',
          sort: [['@timestamp', 'desc']],
          columns: ['message'],
          grid: {},
          hideChart: false,
          viewMode: VIEW_MODE.DOCUMENT_LEVEL,
          isTextBasedQuery: false,
          timeRestore: false,
          kibanaSavedObjectMeta: {
            searchSourceJSON: searchSourceWithRef,
          },
          references: [{ name: indexRefName, type: 'index-pattern', id: dataViewId }],
          tabs: [
            {
              id: 'tab-1',
              label: 'Tab 1',
              attributes: {
                sort: [['@timestamp', 'desc']],
                columns: ['message'],
                grid: {},
                hideChart: false,
                viewMode: VIEW_MODE.DOCUMENT_LEVEL,
                isTextBasedQuery: false,
                timeRestore: false,
                kibanaSavedObjectMeta: {
                  searchSourceJSON: searchSourceWithRef,
                },
              },
            },
          ],
        },
      } as StoredSearchEmbeddableByValueState;

      const result = fromStoredSearchEmbeddable(storedState);

      expect('tabs' in result && result.tabs).toBeDefined();
      expect('tabs' in result && result.tabs?.[0]).toMatchObject({
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: dataViewId },
      });
    });
  });

  describe('toStoredSearchEmbeddable', () => {
    it('dispatches to by-reference transform when state has ref_id', () => {
      const apiState: DiscoverSessionEmbeddableByReferenceState = {
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-456',
        selected_tab_id: undefined,
        overrides: {},
      };
      const { state, references } = toStoredSearchEmbeddable(apiState);
      expect(references).toContainEqual({
        name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
        type: SavedSearchType,
        id: 'session-456',
      });
      expect(state).toMatchObject({
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
      });
    });

    it('dispatches to by-value transform when state has tabs', () => {
      const apiState: DiscoverSessionEmbeddableByValueState = {
        title: 'Panel Title',
        description: 'Panel description',
        tabs: [
          {
            type: DiscoverTabType.Default,
            column_order: ['message'],
            sort: [],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            density: DataGridDensity.COMPACT,
            header_row_height: 'auto',
            row_height: 'auto',
            query: { language: 'kql', expression: '' },
            filters: [],
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'data-view-1' },
          },
        ],
      };
      const { state, references } = toStoredSearchEmbeddable(apiState);
      expect(state).toMatchObject({
        tabs: [{ data_source: { ref_name: 'tabs[0].data_source.ref_id' } }],
      });
      expect(references).toEqual([
        { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'data-view-1' },
      ]);
    });
  });

  describe('fromStoredSearchEmbeddableByValue', () => {
    it('converts stored by-value SearchEmbeddable state to panel API shape', () => {
      const storedState: StoredSearchEmbeddableByValueState = {
        title: '[filebeat-*] elasticsearch logs',
        description: 'my description',
        // type: 'search',
        attributes: {
          kibanaSavedObjectMeta: {
            searchSourceJSON:
              '{"query":{"language":"kuery","query":"service.type: \\"elasticsearch\\""},"highlightAll":true,"fields":[{"field":"*","include_unmapped":true}],"sort":[{"@timestamp":{"order":"desc","format":"strict_date_optional_time"}},{"_doc":"desc"}],"filter":[{"meta":{"disabled":false,"negate":false,"alias":null,"key":"service.type","field":"service.type","params":{"query":"elasticsearch"},"type":"phrase","index":"c7d7a1f5-19da-4ba9-af15-5919e8cd2528"},"query":{"match_phrase":{"service.type":"elasticsearch"}},"$state":{"store":"appState"}}],"index":"c7d7a1f5-19da-4ba9-af15-5919e8cd2528"}',
          },
          title: '',
          sort: [['@timestamp', 'desc']],
          columns: ['message'],
          description: '',
          grid: {},
          hideChart: false,
          hideTable: false,
          viewMode: VIEW_MODE.DOCUMENT_LEVEL,
          isTextBasedQuery: false,
          timeRestore: false,
          tabs: [
            {
              id: 'e0ae3a4e-67b9-4383-a8c1-ce463000b4bd',
              label: 'Untitled',
              attributes: {
                kibanaSavedObjectMeta: {
                  searchSourceJSON:
                    '{"query":{"language":"kuery","query":"service.type: \\"elasticsearch\\""},"highlightAll":true,"fields":[{"field":"*","include_unmapped":true}],"sort":[{"@timestamp":{"order":"desc","format":"strict_date_optional_time"}},{"_doc":"desc"}],"filter":[{"meta":{"disabled":false,"negate":false,"alias":null,"key":"service.type","field":"service.type","params":{"query":"elasticsearch"},"type":"phrase","index":"c7d7a1f5-19da-4ba9-af15-5919e8cd2528"},"query":{"match_phrase":{"service.type":"elasticsearch"}},"$state":{"store":"appState"}}],"index":"c7d7a1f5-19da-4ba9-af15-5919e8cd2528"}',
                },
                sort: [['@timestamp', 'desc']],
                columns: ['message'],
                grid: {},
                hideChart: false,
                hideTable: false,
                viewMode: VIEW_MODE.DOCUMENT_LEVEL,
                isTextBasedQuery: false,
                timeRestore: false,
              },
            },
          ],
        },
      };

      const expected: DiscoverSessionEmbeddableByValueState = {
        title: '[filebeat-*] elasticsearch logs',
        description: 'my description',
        tabs: [
          {
            type: DiscoverTabType.Default,
            query: { language: 'kql', expression: 'service.type: "elasticsearch"' },
            filters: [
              {
                type: ASCODE_FILTER_TYPE.CONDITION,
                condition: {
                  field: 'service.type',
                  operator: ASCODE_FILTER_OPERATOR.IS,
                  value: 'elasticsearch',
                },
                data_view_id: 'c7d7a1f5-19da-4ba9-af15-5919e8cd2528',
                disabled: false,
              },
            ],
            sort: [{ name: '@timestamp', direction: 'desc' }],
            column_order: ['message'],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            data_source: {
              type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
              ref_id: 'c7d7a1f5-19da-4ba9-af15-5919e8cd2528',
            },
          },
        ],
      };

      const result = fromStoredSearchEmbeddableByValue(storedState);

      expect(result).toEqual(expected);
    });
  });

  describe('fromStoredSearchEmbeddableByRef', () => {
    it('converts stored by-reference SearchEmbeddable state to panel API shape', () => {
      const storedSearch: StoredSearchEmbeddableByReferenceState = {
        title: 'My Saved Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
      };
      const references: SavedObjectReference[] = [
        { name: 'savedObjectRef', type: SavedSearchType, id: 'session-123' },
      ];
      const result = fromStoredSearchEmbeddableByRef(storedSearch, references);
      expect(result).toEqual({
        title: 'My Saved Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-123',
        selected_tab_id: undefined,
        overrides: {},
      });
    });

    it('puts editable panel fields in overrides (not top-level) and maps selectedTabId to selected_tab_id', () => {
      const storedSearch: StoredSearchEmbeddableByReferenceState = {
        title: 'My Saved Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        selectedTabId: 'tab-active',
        sort: [['@timestamp', 'desc']],
        columns: ['message'],
        rowHeight: -1,
        sampleSize: 500,
        rowsPerPage: 100,
        headerRowHeight: 3,
        density: DataGridDensity.COMPACT,
        documentsDisplayMode: 'json',
        jsonModeSettings: { hideNulls: true, wrapLines: false, defaultRenderedNodes: 2 },
        grid: {
          columns: {
            message: { width: 100 },
          },
        },
      };
      const references: SavedObjectReference[] = [
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-xyz' },
      ];
      const result = fromStoredSearchEmbeddableByRef(storedSearch, references);
      expect(result).toEqual({
        title: 'My Saved Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-xyz',
        selected_tab_id: 'tab-active',
        overrides: {
          sort: [{ name: '@timestamp', direction: 'desc' }],
          column_order: ['message'],
          column_settings: { message: { width: 100 } },
          row_height: 'auto',
          sample_size: 500,
          rows_per_page: 100,
          header_row_height: 3,
          density: DataGridDensity.COMPACT,
          documents_display_mode: 'json',
          hide_nulls: true,
          wrap_lines: false,
          default_rendered_nodes: 2,
        },
      });
      expect(result).not.toHaveProperty('sort');
      expect(result).not.toHaveProperty('columns');
      expect(result).not.toHaveProperty('selectedTabId');
      expect(result).not.toHaveProperty('documentsDisplayMode');
      expect(result).not.toHaveProperty('jsonModeSettings');
    });

    it('throws when no saved search reference matches type and name', () => {
      const storedSearch: StoredSearchEmbeddableByReferenceState = {
        title: 'My Saved Search',
      };
      expect(() => fromStoredSearchEmbeddableByRef(storedSearch, [])).toThrow(
        `Missing reference of type "${SavedSearchType}"`
      );
      expect(() =>
        fromStoredSearchEmbeddableByRef(storedSearch, [
          { name: 'wrongRefName', type: SavedSearchType, id: 'id-1' },
        ])
      ).toThrow(`Missing reference of type "${SavedSearchType}"`);
    });

    it('uses the reference that matches SavedSearchType and SAVED_SEARCH_SAVED_OBJECT_REF_NAME', () => {
      const storedSearch: StoredSearchEmbeddableByReferenceState = {
        title: 'Panel',
      };
      const references: SavedObjectReference[] = [
        { name: 'kibanaSavedObjectMeta.searchSourceJSON.index', type: 'index-pattern', id: 'dv-1' },
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-picked' },
      ];
      const result = fromStoredSearchEmbeddableByRef(storedSearch, references);
      expect(result.ref_id).toBe('session-picked');
    });

    it('uses savedObjectId on state when present so a saved search reference is not required', () => {
      const storedSearch: SearchEmbeddableByReferenceState = {
        title: 'Runtime / API state',
        savedObjectId: 'session-without-ref-array',
      };
      const result = fromStoredSearchEmbeddableByRef(storedSearch, []);
      expect(result.ref_id).toBe('session-without-ref-array');
    });

    it('prefers the saved search reference over a stale savedObjectId on state', () => {
      const storedSearch: SearchEmbeddableByReferenceState = {
        title: 'Panel',
        savedObjectId: 'stale-id-from-source-space',
      };
      const references: SavedObjectReference[] = [
        {
          name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
          type: SavedSearchType,
          id: 'id-from-reference',
        },
      ];
      const result = fromStoredSearchEmbeddableByRef(storedSearch, references);
      expect(result.ref_id).toBe('id-from-reference');
    });
  });

  describe('toStoredSearchEmbeddableByRef', () => {
    it('stores the panel without ref_id and adds the session reference', () => {
      const apiState: DiscoverSessionEmbeddableByReferenceState = {
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-456',
        selected_tab_id: 'tab-1',
        overrides: {},
      };
      const result = toStoredSearchEmbeddableByRef(apiState);
      expect(result.references).toEqual([
        {
          name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
          type: SavedSearchType,
          id: 'session-456',
        },
      ]);
      expect(result.state).toEqual({
        title: 'My Search',
        description: 'My description',
        time_range: { from: 'now-15m', to: 'now' },
        selected_tab_id: 'tab-1',
        overrides: {},
      });
    });

    it('stores the overrides as they are', () => {
      const overrides: DiscoverSessionEmbeddableByReferenceState['overrides'] = {
        column_order: ['message'],
        rows_per_page: 50,
        row_height: 'auto',
      };
      const { state } = toStoredSearchEmbeddableByRef({ ref_id: 'session-456', overrides });
      expect(state).toEqual({ overrides });
    });
  });

  describe('toStoredSearchEmbeddableByValue', () => {
    const filter = {
      type: ASCODE_FILTER_TYPE.CONDITION,
      condition: { field: 'log.level', operator: ASCODE_FILTER_OPERATOR.IS, value: 'error' },
    } as const;

    it('stores the tab as is, with reference names in place of data view IDs', () => {
      const apiState: DiscoverSessionEmbeddableByValueState = {
        title: 'Panel Title',
        description: 'Panel description',
        time_range: { from: 'now-1h', to: 'now' },
        tabs: [
          {
            type: DiscoverTabType.Default,
            column_order: ['message', '@timestamp'],
            column_settings: { '@timestamp': { width: 200 } },
            sort: [{ name: '@timestamp', direction: 'desc' }],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            density: DataGridDensity.COMPACT,
            header_row_height: 'auto',
            row_height: 'auto',
            query: { language: 'kql', expression: '' },
            filters: [{ ...filter, data_view_id: 'data-view-2' }, filter],
            rows_per_page: 100,
            sample_size: 1000,
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'data-view-1' },
          },
        ],
      };
      const originalState = cloneDeep(apiState);
      const drilldownReference = { name: 'drilldown', type: 'dashboard', id: 'dashboard-1' };

      const result = toStoredSearchEmbeddableByValue(apiState, [drilldownReference]);

      expect(result.state).toEqual({
        ...apiState,
        tabs: [
          {
            ...apiState.tabs[0],
            data_source: {
              type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
              ref_name: 'tabs[0].data_source.ref_id',
            },
            filters: [{ ...filter, data_view_ref_name: 'tabs[0].filters[0].data_view_id' }, filter],
          },
        ],
      });
      expect(result.references).toEqual([
        drilldownReference,
        { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'data-view-1' },
        { name: 'tabs[0].filters[0].data_view_id', type: 'index-pattern', id: 'data-view-2' },
      ]);
      expect(apiState).toStrictEqual(originalState);
    });

    it.each<DiscoverSessionApiEmbeddableTab>([
      {
        type: DiscoverTabType.Default,
        data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
        column_order: ['@timestamp'],
        sample_size: 500,
        sort: [],
      },
      {
        type: DiscoverTabType.Metrics,
        data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'TS metrics-*' },
        dimensions: ['host.name'],
        search_term: 'cpu',
        counter_aggregation: 'max',
        gauge_aggregation: 'avg',
        histogram_percentile: 'p99',
        histogram_visualization: 'lnsHeatmap',
        sort: [],
      },
    ])('stores a $type ES|QL tab as is, without references', (esqlTab) => {
      const apiState: DiscoverSessionEmbeddableByValueState = { title: 'ES|QL', tabs: [esqlTab] };
      expect(toStoredSearchEmbeddableByValue(apiState)).toEqual({
        state: apiState,
        references: [],
      });
    });

    it('keeps an inline data view and its runtime fields in the tab', () => {
      const apiState: DiscoverSessionEmbeddableByValueState = {
        title: 'Adhoc',
        time_range: { from: 'now-1h', to: 'now' },
        tabs: [
          {
            type: DiscoverTabType.Default,
            column_order: ['foo'],
            sort: [],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            density: DataGridDensity.COMPACT,
            header_row_height: 3,
            row_height: 2,
            query: { language: 'kql', expression: '' },
            filters: [],
            rows_per_page: 25,
            sample_size: 500,
            data_source: {
              type: AS_CODE_DATA_VIEW_SPEC_TYPE,
              index_pattern: 'my-*',
              time_field: '@timestamp',
              field_settings: {
                rt: {
                  type: 'keyword',
                  script: 'emit("x")',
                  format: { type: 'string' },
                },
              },
            },
          },
        ],
      };
      expect(toStoredSearchEmbeddableByValue(apiState)).toEqual({
        state: apiState,
        references: [],
      });
    });
  });

  describe('saving a legacy panel', () => {
    it('by-value: legacy panel → API → saved panel keeps the same API state', () => {
      const storedState: StoredSearchEmbeddableByValueState = {
        title: 'My Discover Session',
        description: 'Session description',
        attributes: {
          title: '',
          description: '',
          sort: [['@timestamp', 'desc']],
          columns: ['message', '@timestamp'],
          grid: { columns: { '@timestamp': { width: 200 } } },
          hideChart: false,
          hideTable: false,
          viewMode: VIEW_MODE.DOCUMENT_LEVEL,
          isTextBasedQuery: false,
          timeRestore: false,
          kibanaSavedObjectMeta: {
            searchSourceJSON:
              '{"query":{"language":"kuery","query":""},"filter":[],"indexRefName":"kibanaSavedObjectMeta.searchSourceJSON.index"}',
          },
          tabs: [
            {
              id: 'tab-1',
              label: 'Tab 1',
              attributes: {
                sort: [['@timestamp', 'desc']],
                columns: ['message', '@timestamp'],
                grid: { columns: { '@timestamp': { width: 200 } } },
                hideChart: false,
                hideTable: false,
                viewMode: VIEW_MODE.DOCUMENT_LEVEL,
                isTextBasedQuery: false,
                timeRestore: false,
                rowHeight: -1,
                headerRowHeight: -1,
                kibanaSavedObjectMeta: {
                  searchSourceJSON:
                    '{"query":{"language":"kuery","query":""},"filter":[],"indexRefName":"kibanaSavedObjectMeta.searchSourceJSON.index"}',
                },
              },
            },
          ],
        },
      };
      const references: SavedObjectReference[] = [
        {
          name: 'kibanaSavedObjectMeta.searchSourceJSON.index',
          type: 'index-pattern',
          id: 'data-view-123',
        },
      ];

      const apiState = fromStoredSearchEmbeddableByValue(storedState, references);
      const { state: saved, references: savedReferences } = toStoredSearchEmbeddableByValue(
        apiState,
        []
      );

      expect(saved).not.toHaveProperty('attributes');
      expect(saved.tabs[0].data_source).toEqual({
        type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
        ref_name: 'tabs[0].data_source.ref_id',
      });
      expect(savedReferences).toEqual([
        { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'data-view-123' },
      ]);
      expect(fromStoredSearchEmbeddable(saved, savedReferences)).toEqual(apiState);
    });

    it('extracts filter references only for external data views', () => {
      const { state: storedState, reference } = createLegacyInlinePanel('hosts');
      const apiState = fromStoredSearchEmbeddableByValue(storedState, [reference]);
      const { state, references } = toStoredSearchEmbeddableByValue(apiState);

      expect(state.tabs[0]).toHaveProperty('filters[0].condition.value', '200');
      expect(references).toEqual([
        { name: 'tabs[0].filters[1].data_view_id', type: 'index-pattern', id: 'hosts' },
      ]);
      expect(fromStoredSearchEmbeddable(state, references)).toEqual(apiState);
    });

    it('by-reference: legacy panel → API → saved panel keeps the same API state', () => {
      const storedState: StoredSearchEmbeddableByReferenceState = {
        title: 'By-Ref Session',
        description: 'Ref description',
        time_range: { from: 'now-15m', to: 'now' },
        selectedTabId: 'tab-2',
        sort: [['_score', 'desc']],
        columns: ['message'],
      };
      const references: SavedObjectReference[] = [
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-ref-1' },
      ];

      const apiState = fromStoredSearchEmbeddableByRef(storedState, references);
      const { state: saved, references: savedReferences } = toStoredSearchEmbeddableByRef(
        apiState,
        []
      );

      expect(saved).toEqual({
        title: storedState.title,
        description: storedState.description,
        time_range: storedState.time_range,
        selected_tab_id: storedState.selectedTabId,
        overrides: {
          sort: [{ name: '_score', direction: 'desc' }],
          column_order: storedState.columns,
        },
      });
      expect(savedReferences).toEqual(references);
      expect(fromStoredSearchEmbeddable(saved, savedReferences)).toEqual(apiState);
    });
  });

  describe('fromStoredTableSettings', () => {
    it.each([1, 9])('raises sample size %s to the API minimum of 10', (sampleSize) => {
      const storedState = { sampleSize };

      expect(fromStoredTableSettings(storedState)).toEqual({ sample_size: 10 });
      expect(storedState.sampleSize).toBe(sampleSize);
    });

    it('converts stored state with all fields to panel overrides', () => {
      const storedState: StoredSearchEmbeddableState = {
        sort: [['@timestamp', 'desc']],
        columns: ['message', '@timestamp'],
        rowHeight: -1,
        sampleSize: 500,
        rowsPerPage: 100,
        headerRowHeight: 3,
        density: DataGridDensity.COMPACT,
        jsonModeSettings: { hideNulls: true, wrapLines: false, defaultRenderedNodes: 2 },
        documentsDisplayMode: 'json',
        grid: {
          columns: {
            message: { width: 100 },
            '@timestamp': { width: 200 },
          },
        },
      };
      const result = fromStoredTableSettings(storedState);
      expect(result).toEqual({
        sort: [{ name: '@timestamp', direction: 'desc' }],
        column_order: ['message', '@timestamp'],
        column_settings: {
          message: { width: 100 },
          '@timestamp': { width: 200 },
        },
        row_height: 'auto',
        sample_size: 500,
        rows_per_page: 100,
        header_row_height: 3,
        density: DataGridDensity.COMPACT,
        documents_display_mode: 'json',
        hide_nulls: true,
        wrap_lines: false,
        default_rendered_nodes: 2,
      });
    });

    it('omits undefined/falsy stored fields from result', () => {
      const storedState: StoredSearchEmbeddableState = {
        sort: [['@timestamp', 'desc']],
        columns: ['message'],
        grid: { columns: {} },
      };
      const result = fromStoredTableSettings(storedState);
      expect(result).toEqual({
        sort: [{ name: '@timestamp', direction: 'desc' }],
        column_order: ['message'],
      });
      expect(result.row_height).toBeUndefined();
      expect(result.sample_size).toBeUndefined();
      expect(result.rows_per_page).toBeUndefined();
      expect(result.header_row_height).toBeUndefined();
      expect(result.density).toBeUndefined();
      expect(result.documents_display_mode).toBeUndefined();
      expect(result.hide_nulls).toBeUndefined();
      expect(result.wrap_lines).toBeUndefined();
      expect(result.default_rendered_nodes).toBeUndefined();
    });

    it('converts numeric row heights to API form', () => {
      const storedState = {
        rowHeight: 5,
        headerRowHeight: 2,
      };
      const result = fromStoredTableSettings(storedState);
      expect(result.row_height).toBe(5);
      expect(result.header_row_height).toBe(2);
    });

    it('converts -1 height to "auto"', () => {
      const storedState = {
        rowHeight: -1,
        headerRowHeight: -1,
      };
      const result = fromStoredTableSettings(storedState);
      expect(result.row_height).toBe('auto');
      expect(result.header_row_height).toBe('auto');
    });

    it.each([
      {
        name: 'sort pairs',
        sort: [
          ['@timestamp', 'desc'],
          ['message', 'asc'],
        ],
        expected: [
          { name: '@timestamp', direction: 'desc' },
          { name: 'message', direction: 'asc' },
        ],
      },
      {
        name: 'an unknown direction as desc',
        sort: [['field', 'other']],
        expected: [{ name: 'field', direction: 'desc' }],
      },
      {
        name: 'the legacy single sort pair',
        sort: ['@timestamp', 'desc'],
        expected: [{ name: '@timestamp', direction: 'desc' }],
      },
    ])('converts $name to API sort objects', ({ sort, expected }) => {
      expect(fromStoredTableSettings({ sort }).sort).toStrictEqual(expected);
    });

    it('omits column settings when the stored grid has no columns', () => {
      expect(fromStoredTableSettings({ grid: {} })).toStrictEqual({});
    });

    it('round-trips with toStoredTableSettings', () => {
      const storedState: StoredSearchEmbeddableState = {
        sort: [
          ['@timestamp', 'desc'],
          ['message', 'asc'],
        ],
        columns: ['message', '@timestamp'],
        rowHeight: -1,
        sampleSize: 1000,
        rowsPerPage: 50,
        headerRowHeight: 3,
        density: DataGridDensity.NORMAL,
        grid: {
          columns: {
            '@timestamp': { width: 150 },
          },
        },
      };
      const overrides = fromStoredTableSettings(storedState);
      const back = toStoredTableSettings(overrides);
      expect(back.sort).toEqual(storedState.sort);
      expect(back.columns).toEqual(storedState.columns);
      expect(back.rowHeight).toBe(storedState.rowHeight);
      expect(back.sampleSize).toBe(storedState.sampleSize);
      expect(back.rowsPerPage).toBe(storedState.rowsPerPage);
      expect(back.headerRowHeight).toBe(storedState.headerRowHeight);
      expect(back.density).toBe(storedState.density);
      expect(back.grid).toEqual(storedState.grid);
    });
  });

  describe('stored tab conversion in by-value panels', () => {
    it('converts stored tab with dataView id to API tab', () => {
      const storedTab: DiscoverSessionTabAttributes = {
        sort: [['@timestamp', 'desc']],
        columns: ['message', '@timestamp'],
        grid: { columns: { '@timestamp': { width: 200 } } },
        rowHeight: -1,
        headerRowHeight: -1,
        sampleSize: 500,
        rowsPerPage: 100,
        density: DataGridDensity.COMPACT,
        viewMode: VIEW_MODE.DOCUMENT_LEVEL,
        hideChart: false,
        hideTable: false,
        isTextBasedQuery: false,
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({
            query: { language: 'kuery', query: '' },
            indexRefName: 'tab_classic.kibanaSavedObjectMeta.searchSourceJSON.index',
            filter: [
              {
                meta: {
                  indexRefName:
                    'tab_classic.kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
                  alias: null,
                  negate: false,
                  disabled: false,
                },
                query: { match_phrase: { 'log.level': 'error' } },
              },
            ],
          }),
        },
      };
      const references: SavedObjectReference[] = [
        {
          name: 'tab_classic.kibanaSavedObjectMeta.searchSourceJSON.index',
          type: 'index-pattern',
          id: 'data-view-1',
        },
        {
          name: 'tab_classic.kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
          type: 'index-pattern',
          id: 'foreign-data-view',
        },
      ];
      const originalTab = cloneDeep(storedTab);
      const originalReferences = cloneDeep(references);

      const [result] = fromStoredSearchEmbeddableByValue(
        toByValuePanelState(storedTab),
        references
      ).tabs;

      expect(result.sort).toEqual([{ name: '@timestamp', direction: 'desc' }]);
      expect(result.column_order).toEqual(['message', '@timestamp']);
      expect(result.column_settings).toEqual({ '@timestamp': { width: 200 } });
      expect(result.row_height).toBe('auto');
      expect(result.header_row_height).toBe('auto');
      expect(result.density).toBe(DataGridDensity.COMPACT);
      expect('data_source' in result && result.data_source).toEqual({
        type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
        ref_id: 'data-view-1',
      });
      expect('view_mode' in result && result.view_mode).toBe(VIEW_MODE.DOCUMENT_LEVEL);
      expect('filters' in result && result.filters).toHaveLength(1);
      expect('query' in result && result.query).toEqual({ language: 'kql', expression: '' });
      expect(result).toMatchObject({ filters: [{ data_view_id: 'foreign-data-view' }] });
      expect(storedTab).toStrictEqual(originalTab);
      expect(references).toStrictEqual(originalReferences);
    });

    it('converts stored ES|QL tab to API tab with data_source.type esql', () => {
      const esql = 'FROM logs-* | LIMIT 100';
      const storedTab: DiscoverSessionTabAttributes = {
        sort: [],
        columns: ['@timestamp'],
        grid: {},
        rowHeight: 3,
        headerRowHeight: 3,
        density: DataGridDensity.COMPACT,
        hideChart: false,
        hideTable: false,
        isTextBasedQuery: true,
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({
            query: { esql },
          }),
        },
      };
      const [result] = fromStoredSearchEmbeddableByValue(toByValuePanelState(storedTab)).tabs;
      expect(result.data_source).toEqual({
        type: AS_CODE_ESQL_DATA_SOURCE_TYPE,
        query: esql,
      });
      expect('query' in result).toBe(false);
    });

    it('preserves classic search and table settings through a by-value panel', () => {
      const apiTab: DiscoverSessionApiEmbeddableTab = {
        type: DiscoverTabType.Default,
        column_order: ['message', '@timestamp'],
        column_settings: { message: { width: 250 } },
        sort: [{ name: '@timestamp', direction: 'desc' }],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        density: DataGridDensity.COMPACT,
        header_row_height: 3,
        row_height: 3,
        query: { language: 'kql', expression: '' },
        filters: [
          {
            type: ASCODE_FILTER_TYPE.CONDITION,
            condition: { field: 'log.level', operator: ASCODE_FILTER_OPERATOR.IS, value: 'error' },
            disabled: false,
            negate: false,
          },
        ],
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'dv-1' },
      };

      const { attributes, references } = toStoredSearchAndTableAttributes(apiTab);
      const [result] = fromStoredSearchEmbeddableByValue(
        toByValuePanelState({ ...attributes, hideChart: false, hideTable: false }),
        references
      ).tabs;

      expect(result).toStrictEqual({
        type: DiscoverTabType.Default,
        column_order: ['message', '@timestamp'],
        column_settings: { message: { width: 250 } },
        sort: [{ name: '@timestamp', direction: 'desc' }],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        density: DataGridDensity.COMPACT,
        header_row_height: 3,
        row_height: 3,
        query: { language: 'kql', expression: '' },
        filters: [
          {
            type: ASCODE_FILTER_TYPE.CONDITION,
            condition: { field: 'log.level', operator: ASCODE_FILTER_OPERATOR.IS, value: 'error' },
            disabled: false,
          },
        ],
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'dv-1' },
      });
    });
  });

  describe('by-value tab type state', () => {
    const storedMetricsTabTypeState: DiscoverSessionTabTypeState = {
      type: DiscoverTabType.Metrics,
      dimensions: ['host.name'],
      searchTerm: 'cpu',
      counterAggregation: 'max',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p99',
    };

    const legacyEsqlTab: DiscoverSessionTabAttributes = {
      sort: [],
      columns: [],
      grid: {},
      hideChart: false,
      hideTable: false,
      isTextBasedQuery: true,
      kibanaSavedObjectMeta: {
        searchSourceJSON: JSON.stringify({ query: { esql: 'TS metrics-*' } }),
      },
    };
    const metricsTab: DiscoverSessionApiEmbeddableTab = {
      type: DiscoverTabType.Metrics,
      dimensions: ['host.name'],
      search_term: 'cpu',
      counter_aggregation: 'max',
      gauge_aggregation: 'avg',
      histogram_percentile: 'p99',
      column_order: [],
      sort: [],
      data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'TS metrics-*' },
    };

    it('reads Metrics profile state from a legacy by-value panel', () => {
      const state = toByValuePanelState({
        ...legacyEsqlTab,
        tabTypeState: storedMetricsTabTypeState,
      });

      expect(fromStoredSearchEmbeddableByValue(state).tabs).toEqual([metricsTab]);
    });

    it('reads the histogram visualization of a legacy by-value metrics panel', () => {
      const state = toByValuePanelState({
        ...legacyEsqlTab,
        tabTypeState: { ...storedMetricsTabTypeState, histogramVisualization: 'lnsHeatmap' },
      });

      expect(fromStoredSearchEmbeddableByValue(state).tabs).toEqual([
        { ...metricsTab, histogram_visualization: 'lnsHeatmap' },
      ]);
    });

    it('reads a legacy tab without profile state as a default tab', () => {
      const [resultTab] = fromStoredSearchEmbeddableByValue(
        toByValuePanelState(legacyEsqlTab)
      ).tabs;

      expect(resultTab).toHaveProperty('type', DiscoverTabType.Default);
    });

    it('drops Metrics profile state from a stored classic tab', () => {
      const state = toByValuePanelState({
        sort: [],
        columns: [],
        grid: {},
        hideChart: false,
        hideTable: false,
        isTextBasedQuery: false,
        viewMode: VIEW_MODE.DOCUMENT_LEVEL,
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({ index: { title: 'logs-*' }, filter: [] }),
        },
        tabTypeState: storedMetricsTabTypeState,
      });

      const [resultTab] = fromStoredSearchEmbeddableByValue(state).tabs;

      expect(resultTab).toHaveProperty('type', DiscoverTabType.Default);
      expect(resultTab).not.toHaveProperty('dimensions');
    });
  });
});
