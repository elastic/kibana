/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AS_CODE_DATA_VIEW_REFERENCE_TYPE } from '@kbn/as-code-data-views-schema';
import type {
  DiscoverSessionApiClassicTabBase,
  DiscoverSessionApiEmbeddableTab,
} from '@kbn/as-code-discover-schema';
import type { DrilldownTransforms } from '@kbn/embeddable-plugin/common';
import { getTransformOut } from './get_transform_out';
import { getSearchEmbeddableTransforms } from './search_embeddable_transforms';
import { createLegacyInlinePanel, toByValuePanelState } from './transform_utils.fixtures';
import type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  DiscoverSessionEmbeddableState,
  SearchEmbeddableState,
  StoredClassicTab,
  StoredSearchEmbeddableByValueState,
  StoredSearchEmbeddableState,
} from './types';
import { SavedSearchType } from '@kbn/saved-search-plugin/common';
import { SAVED_SEARCH_SAVED_OBJECT_REF_NAME } from './constants';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import { DataGridDensity, DiscoverTabType } from '@kbn/discover-session-constants';

const mockDrilldownTransforms = {
  transformIn: jest.fn().mockImplementation((state: DiscoverSessionEmbeddableState) => ({
    state,
    references: [],
  })),
  transformOut: jest.fn().mockImplementation((state: StoredSearchEmbeddableState) => state),
} as unknown as DrilldownTransforms;

const filter = {
  type: 'condition',
  condition: { field: 'host.name', operator: 'is', value: 'server-1' },
} as const;

describe('searchEmbeddableTransforms', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('transformOut', () => {
    describe('declarative panels', () => {
      const transformOut = getTransformOut(mockDrilldownTransforms.transformOut);
      const tab: StoredClassicTab = {
        type: DiscoverTabType.Default,
        data_source: { type: 'data_view_reference', ref_name: 'tabs[0].data_source.ref_id' },
        filters: [{ ...filter, data_view_ref_name: 'tabs[0].filters[0].data_view_id' }],
        query: { language: 'kql', expression: 'response: 200' },
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        column_order: ['message'],
        sort: [],
      };
      const sourceReference = {
        name: 'tabs[0].data_source.ref_id',
        type: 'index-pattern',
        id: 'imported-logs',
      };
      const filterReference = {
        name: 'tabs[0].filters[0].data_view_id',
        type: 'index-pattern',
        id: 'imported-hosts',
      };
      const sessionReference = {
        name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
        type: SavedSearchType,
        id: 'session-456',
      };

      it('restores the session ID without changing the selected tab or overrides', () => {
        const state: StoredSearchEmbeddableState = {
          title: 'Logs',
          selected_tab_id: 'tab-2',
          overrides: { column_order: ['message'], rows_per_page: 50 },
        };
        expect(transformOut(state, [sessionReference])).toEqual({
          ...state,
          ref_id: 'session-456',
        });
      });

      it('keeps the selected tab when the stored panel omits empty overrides', () => {
        const state: StoredSearchEmbeddableState = { selected_tab_id: 'tab-2' };
        expect(transformOut(state, [sessionReference])).toEqual({
          ref_id: 'session-456',
          selected_tab_id: 'tab-2',
          overrides: {},
        });
      });

      it('keeps an already resolved session in a shared URL', () => {
        const state: DiscoverSessionEmbeddableByReferenceState = {
          ref_id: 'session-123',
          selected_tab_id: 'tab-2',
          overrides: { column_order: ['message'] },
        };
        expect(transformOut(state)).toEqual(state);
      });

      it('resolves the source and filter independently after import', () => {
        const state: StoredSearchEmbeddableState = {
          title: 'Logs',
          time_range: { from: 'now-1h', to: 'now' },
          tabs: [tab],
        };
        expect(transformOut(state, [filterReference, sourceReference])).toEqual({
          ...state,
          tabs: [
            {
              ...tab,
              data_source: { type: 'data_view_reference', ref_id: 'imported-logs' },
              filters: [{ ...filter, data_view_id: 'imported-hosts' }],
            },
          ],
        });
      });

      it('resolves a filter on another data view while keeping the inline source', () => {
        const inlineTab: StoredClassicTab = {
          ...tab,
          data_source: {
            type: 'data_view_spec',
            index_pattern: 'logs-*',
            field_settings: { status: { type: 'keyword', script: 'emit("ok")' } },
          },
          filters: [...tab.filters, filter],
        };
        expect(transformOut({ tabs: [inlineTab] }, [filterReference])).toEqual({
          tabs: [
            { ...inlineTab, filters: [{ ...filter, data_view_id: 'imported-hosts' }, filter] },
          ],
        });
      });

      it('reports an unresolved filter reference instead of changing its data view', () => {
        expect(() => transformOut({ tabs: [tab] }, [sourceReference])).toThrow(
          'Could not find reference for tabs[0].filters[0].data_view_id'
        );
      });

      it('keeps already resolved data view IDs in a shared URL', () => {
        const state: DiscoverSessionEmbeddableByValueState = {
          tabs: [
            {
              ...tab,
              data_source: { type: 'data_view_reference', ref_id: 'logs' },
              filters: [{ ...filter, data_view_id: 'hosts' }],
            },
          ],
        };
        expect(transformOut(state)).toEqual(state);
      });

      it.each<DiscoverSessionApiEmbeddableTab>([
        {
          type: DiscoverTabType.Default,
          data_source: { type: 'esql', query: 'FROM logs-*' },
          sample_size: 500,
          sort: [],
        },
        {
          type: DiscoverTabType.Metrics,
          data_source: { type: 'esql', query: 'TS metrics-*' },
          dimensions: ['host.name'],
          search_term: 'cpu',
          counter_aggregation: 'max',
          gauge_aggregation: 'avg',
          histogram_percentile: 'p99',
          histogram_visualization: 'lnsHeatmap',
          sort: [],
        },
      ])('keeps the settings of a $type ES|QL tab', (esqlTab) => {
        const state = { tabs: [esqlTab] };
        expect(transformOut(state)).toEqual(state);
      });
    });

    it('converts by-reference stored state to DiscoverSession API shape', () => {
      const state: StoredSearchEmbeddableState = {
        title: 'Test Title',
        description: 'Test Description',
        time_range: { from: 'now-15m', to: 'now' },
      };
      const references = [
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-123' },
      ];
      const result = getSearchEmbeddableTransforms(mockDrilldownTransforms).transformOut?.(
        state,
        references
      );
      expect(result).toEqual({
        title: 'Test Title',
        description: 'Test Description',
        time_range: { from: 'now-15m', to: 'now' },
        ref_id: 'session-123',
        selected_tab_id: undefined,
        overrides: {},
      });
      expect(mockDrilldownTransforms.transformOut).toHaveBeenCalledWith(state, references);
    });

    it('reads legacy and declarative by-value panels into the same API state', () => {
      const indexRefName = 'kibanaSavedObjectMeta.searchSourceJSON.index';
      const state: StoredSearchEmbeddableByValueState = {
        ...toByValuePanelState({
          columns: ['message', '@timestamp'],
          sort: [['@timestamp', 'desc']],
          grid: { columns: { '@timestamp': { width: 200 } } },
          hideChart: false,
          hideTable: false,
          isTextBasedQuery: false,
          kibanaSavedObjectMeta: {
            searchSourceJSON: JSON.stringify({
              indexRefName,
              query: { language: 'kuery', query: '' },
              filter: [],
            }),
          },
        }),
        title: 'Panel Title',
        description: 'Panel description',
      };
      const references = [{ name: indexRefName, type: 'index-pattern', id: 'data-view-1' }];
      const result = getSearchEmbeddableTransforms(mockDrilldownTransforms).transformOut?.(
        state,
        references
      ) as DiscoverSessionEmbeddableByValueState;
      expect(result.title).toBe('Panel Title');
      expect(result.description).toBe('Panel description');
      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0]).toHaveProperty('type', DiscoverTabType.Default);
      expect(result.tabs[0].column_order).toEqual(['message', '@timestamp']);
      expect(result.tabs[0].column_settings).toEqual({
        '@timestamp': { width: 200 },
      });
      const {
        sort,
        view_mode: viewMode,
        density,
        data_source: dataSource,
      } = result.tabs[0] as DiscoverSessionApiClassicTabBase;
      expect(sort).toEqual([{ name: '@timestamp', direction: 'desc' }]);
      expect(viewMode).toBe(VIEW_MODE.DOCUMENT_LEVEL);
      expect(density).toBeUndefined();
      expect(result.tabs[0].header_row_height).toBeUndefined();
      expect(dataSource).toEqual({
        type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
        ref_id: 'data-view-1',
      });
      expect(mockDrilldownTransforms.transformOut).toHaveBeenCalledWith(state, references);

      const declarativeState: StoredSearchEmbeddableState = {
        title: state.title,
        description: state.description,
        tabs: [
          {
            type: DiscoverTabType.Default,
            data_source: { type: 'data_view_reference', ref_name: 'tabs[0].data_source.ref_id' },
            query: { language: 'kql', expression: '' },
            filters: [],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            column_order: ['message', '@timestamp'],
            column_settings: { '@timestamp': { width: 200 } },
            sort: [{ name: '@timestamp', direction: 'desc' }],
          },
        ],
      };
      expect(
        getSearchEmbeddableTransforms(mockDrilldownTransforms).transformOut?.(declarativeState, [
          { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'data-view-1' },
        ])
      ).toEqual(result);
    });

    it('calls transformDrilldownsOut with state and references', () => {
      const state: StoredSearchEmbeddableState = {
        title: 'Test Title',
        description: 'Test Description',
        drilldowns: [],
      };
      const mockReferences = [
        { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-xyz' },
      ];
      const result = getSearchEmbeddableTransforms(mockDrilldownTransforms).transformOut?.(
        state,
        mockReferences
      );
      expect(mockDrilldownTransforms.transformOut).toHaveBeenCalledWith(state, mockReferences);
      expect(result).toMatchObject({
        title: 'Test Title',
        description: 'Test Description',
        ref_id: 'session-xyz',
      });
    });
  });

  describe('transformIn', () => {
    describe('by-reference state', () => {
      it('converts DiscoverSession by-reference API state to stored state with references', () => {
        const apiState: DiscoverSessionEmbeddableByReferenceState = {
          title: 'Test Search',
          description: 'Test Description',
          time_range: { from: 'now-15m', to: 'now' },
          ref_id: 'test-saved-object-id',
          selected_tab_id: undefined,
          overrides: {},
        };

        const result =
          getSearchEmbeddableTransforms(mockDrilldownTransforms).transformIn!(apiState);

        expect(result.state).toEqual({
          title: 'Test Search',
          description: 'Test Description',
          time_range: { from: 'now-15m', to: 'now' },
          overrides: {},
        });
        expect(result.references).toEqual([
          {
            name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
            type: SavedSearchType,
            id: 'test-saved-object-id',
          },
        ]);
        expect(mockDrilldownTransforms.transformIn).toHaveBeenCalledWith(apiState);
      });

      it('handles by-reference API state with selected_tab_id', () => {
        const apiState: DiscoverSessionEmbeddableByReferenceState = {
          title: 'My Search',
          description: 'My description',
          time_range: { from: 'now-1h', to: 'now' },
          ref_id: 'session-456',
          selected_tab_id: 'tab-1',
          overrides: {},
        };

        const result =
          getSearchEmbeddableTransforms(mockDrilldownTransforms).transformIn!(apiState);

        expect(result.state).toEqual({
          title: 'My Search',
          description: 'My description',
          time_range: { from: 'now-1h', to: 'now' },
          selected_tab_id: 'tab-1',
          overrides: {},
        });
        expect(result.references).toEqual([
          {
            name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME,
            type: SavedSearchType,
            id: 'session-456',
          },
        ]);
      });
    });

    describe('by-value state', () => {
      it('converts DiscoverSession by-value API state to stored state with references', () => {
        const apiState: DiscoverSessionEmbeddableByValueState = {
          title: 'Panel Title',
          description: 'Panel description',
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
              filters: [],
              rows_per_page: 100,
              sample_size: 1000,
              data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'data-view-1' },
            },
          ],
        };

        const result =
          getSearchEmbeddableTransforms(mockDrilldownTransforms).transformIn!(apiState);

        expect(result.references).toEqual([
          { id: 'data-view-1', name: 'tabs[0].data_source.ref_id', type: 'index-pattern' },
        ]);
        expect(result.state).toEqual({
          ...apiState,
          tabs: [
            {
              ...apiState.tabs[0],
              data_source: {
                type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
                ref_name: 'tabs[0].data_source.ref_id',
              },
            },
          ],
        });
        expect(mockDrilldownTransforms.transformIn).toHaveBeenCalledWith(apiState);
      });
    });
  });

  describe('transformIn then transformOut', () => {
    const { transformIn, transformOut } = getSearchEmbeddableTransforms(mockDrilldownTransforms);
    const byValueState: DiscoverSessionEmbeddableByValueState = {
      title: 'Logs',
      time_range: { from: 'now-1h', to: 'now' },
      tabs: [
        {
          type: DiscoverTabType.Default,
          data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs' },
          filters: [{ ...filter, data_view_id: 'hosts' }, filter],
          query: { language: 'kql', expression: 'response: 200' },
          view_mode: VIEW_MODE.DOCUMENT_LEVEL,
          column_order: ['message'],
          sort: [],
        },
      ],
    };

    it('reads back the panel it saved', () => {
      const { state, references } = transformIn!(byValueState);
      expect(transformOut!(state, references)).toEqual(byValueState);
    });

    it('saves the tab returned by Discover without the legacy draft it replaced', () => {
      const { state: draft } = createLegacyInlinePanel('old-view');
      const panel = { ...byValueState, title: '', hide_border: true, drilldowns: [] };
      const { state, references } = transformIn!({
        attributes: { ...draft.attributes, title: 'Old title', description: 'From the draft' },
        columns: ['old-column'],
        ...panel,
      });

      expect(state).not.toHaveProperty('attributes');
      expect(transformOut!(state, references)).toEqual({ ...panel, description: 'From the draft' });
    });

    it('reads the new data view IDs after an import remaps them', () => {
      const { state, references = [] } = transformIn!(byValueState);
      const importedReferences = references.map((reference) => ({
        ...reference,
        id: `imported-${reference.id}`,
      }));

      expect(transformOut!(state, importedReferences)).toEqual({
        ...byValueState,
        tabs: [
          {
            ...byValueState.tabs[0],
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'imported-logs' },
            filters: [{ ...filter, data_view_id: 'imported-hosts' }, filter],
          },
        ],
      });
    });

    it('saves the same panel again after reading it', () => {
      const saved = transformIn!(byValueState);
      const savedAgain = transformIn!(transformOut!(saved.state, saved.references));
      expect(savedAgain).toEqual(saved);
    });

    it('reads back the by-reference panel it saved', () => {
      const byReferenceState: DiscoverSessionEmbeddableByReferenceState = {
        title: 'Logs',
        ref_id: 'session-456',
        selected_tab_id: 'tab-2',
        overrides: { column_order: ['message'], rows_per_page: 50 },
      };
      const { state, references } = transformIn!(byReferenceState);

      expect(state).not.toHaveProperty('ref_id');
      expect(transformOut!(state, references)).toEqual(byReferenceState);
    });

    it('ignores a legacy session ID and table settings when saving a linked panel', () => {
      const draft = { savedObjectId: 'old-session', selectedTabId: 'old-tab', columns: ['old'] };
      const panel = { ref_id: 'session', selected_tab_id: 'tab', overrides: {} };

      expect(transformIn!({ ...draft, ...panel })).toEqual(transformIn!(panel));
    });
  });

  describe('transformIn with a legacy panel', () => {
    const { transformIn } = getSearchEmbeddableTransforms(mockDrilldownTransforms);

    it('saves a linked panel in the new format', () => {
      const apiState: SearchEmbeddableState = {
        title: 'Title',
        savedObjectId: 'session-1',
        selectedTabId: 'tab-1',
        columns: ['message'],
      };

      expect(transformIn!(apiState)).toEqual({
        state: {
          title: 'Title',
          selected_tab_id: 'tab-1',
          overrides: { column_order: ['message'] },
        },
        references: [
          { name: SAVED_SEARCH_SAVED_OBJECT_REF_NAME, type: SavedSearchType, id: 'session-1' },
        ],
      });
      expect(mockDrilldownTransforms.transformIn).toHaveBeenCalledWith(apiState);
    });

    it('saves a by-value panel in the new format', () => {
      const legacyState = toByValuePanelState({
        columns: ['message'],
        sort: [],
        grid: {},
        hideChart: false,
        hideTable: false,
        isTextBasedQuery: false,
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({
            index: 'logs',
            query: { language: 'kuery', query: '' },
            filter: [],
          }),
        },
      });
      const apiState: SearchEmbeddableState = { ...legacyState, title: 'Logs' };

      const { state, references } = transformIn!(apiState);

      expect(state).not.toHaveProperty('attributes');
      expect(state).toMatchObject({
        title: 'Logs',
        tabs: [
          {
            data_source: {
              type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
              ref_name: 'tabs[0].data_source.ref_id',
            },
            column_order: ['message'],
          },
        ],
      });
      expect(references).toEqual([
        { name: 'tabs[0].data_source.ref_id', type: 'index-pattern', id: 'logs' },
      ]);
    });
  });
});
