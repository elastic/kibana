/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  CONTROL_WIDTH_MEDIUM,
  DEFAULT_PINNED_CONTROL_STATE,
  ESQL_CONTROL,
} from '@kbn/controls-constants';
import {
  DataGridDensity,
  DiscoverTabType,
  UnifiedHistogramSuggestionType,
} from '@kbn/discover-session-constants';
import { BooleanRelation, FILTERS, FilterStateStore } from '@kbn/es-query';
import type { CombinedFilter, Filter } from '@kbn/es-query';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import { cloneDeep } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import type {
  DiscoverSessionApiClassicTab,
  DiscoverSessionApiEsqlTab,
  DiscoverSessionApiMetricsTab,
  DiscoverSessionApiTab,
} from '@kbn/as-code-discover-schema';
import {
  discoverSessionInternalDataSchema,
  type DiscoverSessionInternalData,
} from '../../server/api/internal_schema';
import type { DiscoverSessionApiResponse } from '../../server';
import { assignSessionDataViewIds } from '../application/main/state_management/utils/assign_session_data_view_ids';
import {
  fromDiscoverSessionApiResponse,
  getDiscoverSessionReferences,
  toDiscoverSessionApiData,
} from './session_conversions';
import { toStoredSearchAndTable } from '../../common/session/search_and_table_mapping';

type ApiInlineDataView = Extract<
  DiscoverSessionApiClassicTab['data_source'],
  { type: 'data_view_spec' }
>;

jest.mock('uuid', () => ({ v4: jest.fn(() => 'runtime-inline-id') }));

const mockedUuidv4 = uuidv4 as jest.MockedFunction<() => string>;

const inlineApiDataView: ApiInlineDataView = {
  type: 'data_view_spec',
  name: 'Inline logs',
  index_pattern: 'logs-*',
  time_field: '@timestamp',
  field_filters: ['secret.*'],
};

const inlineApiTab: DiscoverSessionApiClassicTab = {
  id: 'classic-inline',
  label: 'Inline',
  type: DiscoverTabType.Default,
  sort: [],
  column_order: [],
  filters: [
    {
      type: 'dsl',
      dsl: { query: { match_all: {} } },
    },
    {
      type: 'dsl',
      dsl: { query: { term: { 'service.name': 'api' } } },
      data_view_id: 'foreign-data-view-id',
    },
  ],
  data_source: inlineApiDataView,
  view_mode: VIEW_MODE.DOCUMENT_LEVEL,
  hide_chart: true,
  hide_table: false,
};

// Require every tab field here so new optional API fields cannot silently miss round-trip coverage.
const esqlApiTab: Required<DiscoverSessionApiEsqlTab> = {
  id: 'esql',
  label: 'ES|QL',
  type: DiscoverTabType.Default,
  sort: [{ name: '@timestamp', direction: 'asc' }],
  column_order: ['@timestamp', 'message'],
  column_settings: { message: { width: 320 } },
  data_source: { type: 'esql', query: 'FROM logs-* | WHERE status == 500' },
  hide_chart: false,
  hide_table: true,
  row_height: 2,
  header_row_height: 'auto',
  rows_per_page: 25,
  breakdown_field: 'service.name',
  time_range: { from: 'now-24h', to: 'now' },
  refresh_interval: { pause: false, value: 30_000 },
  density: DataGridDensity.COMPACT,
  documents_display_mode: 'json',
  hide_nulls: true,
  wrap_lines: false,
  default_rendered_nodes: 50,
  esql_approximation: true,
  vis_context: {
    suggestion_type: UnifiedHistogramSuggestionType.histogramForESQL,
    attributes: {
      visualizationType: 'lnsXY',
      state: {
        datasourceStates: {
          textBased: {
            layers: {
              'layer-1': { index: 'esql-data-view' },
            },
          },
        },
        adHocDataViews: {
          'esql-data-view': {
            id: 'esql-data-view',
            title: 'logs-*',
            type: 'esql',
            timeFieldName: '@timestamp',
          },
        },
      },
    },
  },
  control_panels: [
    {
      id: 'service-control',
      type: ESQL_CONTROL,
      width: CONTROL_WIDTH_MEDIUM,
      grow: DEFAULT_PINNED_CONTROL_STATE.grow,
      config: {
        control_type: 'STATIC_VALUES',
        available_options: ['api', 'web'],
        selected_options: ['api'],
        single_select: true,
        variable_name: 'service',
        variable_type: 'values',
        title: 'Service',
      },
    },
  ],
};

const response: DiscoverSessionApiResponse = {
  id: 'session-id',
  data: {
    title: 'Operations',
    description: 'Operational logs',
    tags: ['tag-1'],
    tabs: [
      {
        id: 'classic-ref',
        label: 'Referenced',
        type: DiscoverTabType.Default,
        sort: [{ name: '@timestamp', direction: 'desc' }],
        column_order: ['message'],
        query: { language: 'kql', expression: 'status: 200' },
        filters: [],
        data_source: { type: 'data_view_reference', ref_id: 'logs-data-view' },
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        hide_chart: false,
        hide_table: false,
      },
      inlineApiTab,
      esqlApiTab,
    ],
  },
  meta: { managed: true, version: 'saved-version' },
};

describe('Discover session conversion and UI preparation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('converts API fields without assigning inline IDs or binding filters', () => {
    const originalResponse = cloneDeep(response);
    const { serializedSearchSource, ...tabFields } = toStoredSearchAndTable(response.data.tabs[0]);
    expect(tabFields).not.toHaveProperty('kibanaSavedObjectMeta');
    expect(tabFields).not.toHaveProperty('hideChart');
    expect(tabFields).not.toHaveProperty('hideTable');
    expect(serializedSearchSource.index).toBe('logs-data-view');
    expect(serializedSearchSource).not.toHaveProperty('indexRefName');

    const session = fromDiscoverSessionApiResponse(response);

    expect(session.tabs[0].visContext).toBeUndefined();
    expect(session.tabs[1].hideChart).toBe(true);
    expect(session.tabs[2].hideTable).toBe(true);
    expect(session.tabs[0]).not.toHaveProperty('kibanaSavedObjectMeta');
    expect(session.references).toStrictEqual(getDiscoverSessionReferences(response.data));
    expect(session.tabs[0]).not.toHaveProperty('tabTypeState');
    expect(session.tabs[2].visContext).toStrictEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
      attributes: response.data.tabs[2].vis_context?.attributes,
      requestData: {
        dataViewId: 'esql-data-view',
        timeField: '@timestamp',
        breakdownField: 'service.name',
      },
    });
    expect(session.tabs[1].serializedSearchSource.index).not.toHaveProperty('id');
    expect(session.tabs[1].serializedSearchSource.filter?.[0].meta.index).toBeUndefined();
    expect(session.tabs[1].serializedSearchSource.filter?.[1].meta.index).toBe(
      'foreign-data-view-id'
    );
    expect(fromDiscoverSessionApiResponse(response)).toStrictEqual(session);
    expect(mockedUuidv4).not.toHaveBeenCalled();
    expect(response).toStrictEqual(originalResponse);
  });

  it('prepares classic, inline, and ES|QL tabs for the UI', () => {
    const session = fromDiscoverSessionApiResponse(response);

    // Identity is assigned after local tabs are restored, not during API conversion.
    expect(session.tabs[1].serializedSearchSource.index).not.toHaveProperty('id');
    expect(mockedUuidv4).not.toHaveBeenCalled();

    expect(session).toEqual(
      expect.objectContaining({
        id: 'session-id',
        title: 'Operations',
        description: 'Operational logs',
        tags: ['tag-1'],
        managed: true,
        version: 'saved-version',
      })
    );
    expect(session.tabs).toHaveLength(3);
    expect(session.tabs[0].serializedSearchSource.index).toBe('logs-data-view');
    expect(session.tabs[2].jsonModeSettings).toStrictEqual({
      hideNulls: true,
      wrapLines: false,
      defaultRenderedNodes: 50,
    });
    expect(session.tabs[2].visContext).toEqual(
      expect.objectContaining({
        suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
        requestData: {
          dataViewId: 'esql-data-view',
          timeField: '@timestamp',
          breakdownField: 'service.name',
        },
      })
    );
    expect(JSON.parse(session.tabs[2].controlGroupJson ?? '{}')).toEqual({
      'service-control': {
        order: 0,
        type: ESQL_CONTROL,
        width: CONTROL_WIDTH_MEDIUM,
        grow: DEFAULT_PINNED_CONTROL_STATE.grow,
        control_type: 'STATIC_VALUES',
        available_options: ['api', 'web'],
        selected_options: ['api'],
        single_select: true,
        variable_name: 'service',
        variable_type: 'values',
        title: 'Service',
      },
    });
  });

  it('loads the stored inline ID and filter references without generating a new identity', () => {
    const data: DiscoverSessionInternalData = {
      ...response.data,
      tabs: [
        {
          ...inlineApiTab,
          data_source: { ...inlineApiDataView, id: 'stored-inline-id' },
          filters: [
            { ...inlineApiTab.filters[0], data_view_id: 'stored-inline-id' },
            inlineApiTab.filters[1],
          ],
          chart_interval: 'h',
          vis_context: {
            suggestion_type: UnifiedHistogramSuggestionType.histogramForDataView,
            attributes: { visualizationType: 'lnsXY' },
          },
        },
      ],
    };
    const originalData = cloneDeep(data);

    const session = fromDiscoverSessionApiResponse({ ...response, data });
    const [tab] = session.tabs;

    expect(tab.serializedSearchSource.index).toMatchObject({
      id: 'stored-inline-id',
      title: 'logs-*',
    });
    expect(tab.serializedSearchSource.filter).toMatchObject([
      { meta: { index: 'stored-inline-id' } },
      { meta: { index: 'foreign-data-view-id' } },
    ]);
    expect(tab.visContext).toStrictEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForDataView,
      attributes: { visualizationType: 'lnsXY' },
      requestData: {
        dataViewId: 'stored-inline-id',
        timeField: '@timestamp',
        timeInterval: 'h',
      },
    });
    expect(assignSessionDataViewIds(session, [])).toBe(session);
    expect(mockedUuidv4).not.toHaveBeenCalled();
    expect(data).toStrictEqual(originalData);
  });

  it('restores an ES|QL chart fingerprint on a classic tab without inheriting its interval', () => {
    const classicTab: DiscoverSessionApiClassicTab = {
      ...inlineApiTab,
      data_source: { type: 'data_view_reference', ref_id: 'logs-data-view' },
      chart_interval: 'h',
      breakdown_field: 'service.name',
      vis_context: response.data.tabs[2].vis_context,
    };

    // Load without previous runtime state: the chart must carry its own ES|QL fingerprint.
    const session = fromDiscoverSessionApiResponse({
      ...response,
      data: { ...response.data, tabs: [classicTab] },
    });

    expect(session.tabs[0].visContext).toEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
      attributes: classicTab.vis_context?.attributes,
      requestData: {
        dataViewId: 'esql-data-view',
        timeField: '@timestamp',
        breakdownField: 'service.name',
      },
    });
  });

  it('preserves a classic chart with the fallback fingerprint from the tab', () => {
    const classicTab: DiscoverSessionApiClassicTab = {
      ...inlineApiTab,
      data_source: { type: 'data_view_reference', ref_id: 'logs-data-view' },
      chart_interval: 'h',
      breakdown_field: 'service.name',
      vis_context: {
        suggestion_type: UnifiedHistogramSuggestionType.histogramForDataView,
        attributes: { visualizationType: 'lnsXY' },
      },
    };
    const chartResponse: DiscoverSessionApiResponse = {
      ...response,
      data: { ...response.data, tabs: [classicTab] },
    };

    const session = fromDiscoverSessionApiResponse(chartResponse);

    expect(session.tabs[0].visContext).toStrictEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForDataView,
      attributes: classicTab.vis_context?.attributes,
      requestData: {
        dataViewId: 'logs-data-view',
        timeInterval: 'h',
        breakdownField: 'service.name',
      },
    });
    expect(fromDiscoverSessionApiResponse(chartResponse).tabs[0].visContext).toStrictEqual(
      session.tabs[0].visContext
    );
  });

  it('round-trips the complete API document', () => {
    const dataView: Required<ApiInlineDataView> = {
      type: 'data_view_spec',
      name: 'Inline logs',
      index_pattern: 'logs-*',
      time_field: '@timestamp',
      field_filters: ['secret.*'],
      allow_hidden_indices: true,
      field_settings: {
        event_time: {
          type: 'date',
          script: 'emit(doc["@timestamp"].value.toInstant().toEpochMilli())',
          format: { type: 'date', params: { pattern: 'MM/DD/YYYY' } },
          custom_label: 'Event time',
          custom_description: 'Timestamp derived from the event',
        },
      },
    };
    const inlineTab: Required<DiscoverSessionApiClassicTab> = {
      ...inlineApiTab,
      data_source: dataView,
      query: { language: 'kql', expression: 'service.name: api' },
      column_order: ['event_time', 'message'],
      column_settings: { message: { width: 320 } },
      hide_aggregated_preview: false,
      row_height: 'auto',
      header_row_height: 2,
      rows_per_page: 50,
      sample_size: 1000,
      breakdown_field: 'service.name',
      chart_interval: 'h',
      time_range: { from: 'now-1h', to: 'now' },
      refresh_interval: { pause: true, value: 60_000 },
      density: DataGridDensity.EXPANDED,
      documents_display_mode: 'json',
      hide_nulls: false,
      wrap_lines: true,
      default_rendered_nodes: 100,
      vis_context: {
        suggestion_type: UnifiedHistogramSuggestionType.histogramForDataView,
        attributes: { visualizationType: 'lnsXY' },
      },
      control_panels: esqlApiTab.control_panels,
    };
    const apiResponse: DiscoverSessionApiResponse = {
      ...response,
      data: {
        ...response.data,
        tabs: [response.data.tabs[0], inlineTab, response.data.tabs[2]],
      },
    };

    const session = assignSessionDataViewIds(fromDiscoverSessionApiResponse(apiResponse), []);
    const data = toDiscoverSessionApiData(session);

    const expectedInlineTab = {
      ...inlineTab,
      data_source: { ...dataView, id: 'runtime-inline-id' },
      filters: [
        { ...inlineTab.filters[0], disabled: false, data_view_id: 'runtime-inline-id' },
        { ...inlineTab.filters[1], disabled: false },
      ],
    };

    expect(data).toEqual({
      ...response.data,
      tabs: [response.data.tabs[0], expectedInlineTab, response.data.tabs[2]],
    });
    expect(data.tabs[2]).not.toHaveProperty('filters');
  });

  it('round-trips Metrics settings through the session conversions', () => {
    const metricsTab: Required<DiscoverSessionApiMetricsTab> = {
      ...esqlApiTab,
      data_source: { type: 'esql', query: 'FROM logs-* | WHERE status == 500' },
      type: DiscoverTabType.Metrics,
      dimensions: ['host.name', 'service.name'],
      search_term: 'cpu',
      counter_aggregation: 'max',
      gauge_aggregation: 'min',
      histogram_percentile: 'p99',
      histogram_visualization: 'lnsHeatmap',
      grid_sort_field: 'recency',
      grid_sort_direction: 'desc',
      show_exemplars: true,
    };
    const metricsResponse: DiscoverSessionApiResponse = {
      ...response,
      data: { ...response.data, tabs: [metricsTab] },
    };

    const session = fromDiscoverSessionApiResponse(metricsResponse);

    expect(session.tabs[0].tabTypeState).toStrictEqual({
      type: DiscoverTabType.Metrics,
      dimensions: ['host.name', 'service.name'],
      searchTerm: 'cpu',
      counterAggregation: 'max',
      gaugeAggregation: 'min',
      histogramPercentile: 'p99',
      histogramVisualization: 'lnsHeatmap',
      gridSortField: 'recency',
      gridSortDirection: 'desc',
      showExemplars: true,
    });
    expect(toDiscoverSessionApiData(session)).toStrictEqual(metricsResponse.data);
  });

  it('ignores Metrics settings on a classic tab when building a save request', () => {
    const session = fromDiscoverSessionApiResponse(response);
    const [classicTab] = session.tabs;
    const requestWithoutSettings = toDiscoverSessionApiData(session);
    classicTab.tabTypeState = {
      type: DiscoverTabType.Metrics,
      dimensions: ['host.name'],
      searchTerm: 'cpu',
      counterAggregation: 'max',
      gaugeAggregation: 'min',
      histogramPercentile: 'p99',
    };

    expect(toDiscoverSessionApiData(session)).toStrictEqual(requestWithoutSettings);
  });

  it('preserves inline IDs and filter references without mutating the session', () => {
    const session = assignSessionDataViewIds(fromDiscoverSessionApiResponse(response), []);
    const inlineTab = session.tabs[1];
    const pinnedFilter: Filter = {
      meta: { index: 'runtime-inline-id', type: FILTERS.PHRASE, key: 'service.name' },
      query: { match_phrase: { 'service.name': 'checkout' } },
      $state: { store: FilterStateStore.GLOBAL_STATE },
    };
    const combinedFilter: CombinedFilter = {
      meta: {
        index: 'runtime-inline-id',
        type: FILTERS.COMBINED,
        relation: BooleanRelation.OR,
        params: [
          {
            meta: { index: 'runtime-inline-id', type: FILTERS.PHRASE, key: 'service.name' },
            query: { match_phrase: { 'service.name': 'api' } },
          },
          {
            meta: { index: 'runtime-inline-id', type: FILTERS.PHRASE, key: 'host.name' },
            query: { match_phrase: { 'host.name': 'web-1' } },
          },
        ],
      },
      query: {},
    };
    const { filter: loadedFilters = [] } = inlineTab.serializedSearchSource;
    inlineTab.serializedSearchSource.filter = [...loadedFilters, pinnedFilter, combinedFilter];

    expect(inlineTab.serializedSearchSource.index).toEqual(
      expect.objectContaining({
        id: 'runtime-inline-id',
        title: 'logs-*',
        sourceFilters: [{ value: 'secret.*' }],
      })
    );
    expect(inlineTab.serializedSearchSource.filter?.[0].meta.index).toBe('runtime-inline-id');
    expect(inlineTab.serializedSearchSource.filter?.[1].meta.index).toBe('foreign-data-view-id');

    const beforeSave = cloneDeep(session);
    const apiTab = toDiscoverSessionApiData(session).tabs[1];
    const filters = 'filters' in apiTab ? (apiTab.filters ?? []) : [];
    expect(apiTab.data_source).toStrictEqual({ ...inlineApiDataView, id: 'runtime-inline-id' });
    expect(filters[0].data_view_id).toBe('runtime-inline-id');
    expect(filters[1].data_view_id).toBe('foreign-data-view-id');
    // Pinned conditions become app filters, while their Data View references stay unchanged.
    expect(filters.slice(2)).toStrictEqual([
      {
        type: 'condition',
        condition: { field: 'service.name', operator: 'is', value: 'checkout' },
        data_view_id: 'runtime-inline-id',
      },
      {
        type: 'group',
        data_view_id: 'runtime-inline-id',
        group: {
          operator: 'or',
          conditions: [
            { field: 'service.name', operator: 'is', value: 'api' },
            { field: 'host.name', operator: 'is', value: 'web-1' },
          ],
        },
      },
    ]);

    // Saving must not unpin filters or drop the runtime IDs from the tab.
    expect(session).toStrictEqual(beforeSave);
    expect(pinnedFilter.$state).toStrictEqual({ store: FilterStateStore.GLOBAL_STATE });
    expect(pinnedFilter.meta.index).toBe('runtime-inline-id');
    expect(combinedFilter.meta.index).toBe('runtime-inline-id');
    expect(combinedFilter.meta.params.map(({ meta }) => meta.index)).toStrictEqual([
      'runtime-inline-id',
      'runtime-inline-id',
    ]);
  });

  it('skips session filter policies when the text-based flag is true despite a classic query', () => {
    const session = assignSessionDataViewIds(fromDiscoverSessionApiResponse(response), []);
    const inlineTab = session.tabs[1];
    inlineTab.isTextBasedQuery = true;
    inlineTab.hideAggregatedPreview = false;
    inlineTab.serializedSearchSource.filter = [
      {
        meta: { index: 'runtime-inline-id', type: FILTERS.PHRASE, key: 'service.name' },
        query: { match_phrase: { 'service.name': 'checkout' } },
        $state: { store: FilterStateStore.GLOBAL_STATE },
      },
      {
        meta: { index: 'runtime-inline-id', type: FILTERS.PHRASE, key: 'host.name' },
        query: { match_phrase: { 'host.name': 'web-1' } },
      },
    ];
    const beforeSave = cloneDeep(session);

    const apiTab = toDiscoverSessionApiData(session).tabs[1];

    expect(apiTab.data_source).toStrictEqual({ ...inlineApiDataView, id: 'runtime-inline-id' });
    expect(apiTab).toHaveProperty('filters', [
      {
        type: 'condition',
        condition: { field: 'host.name', operator: 'is', value: 'web-1' },
        data_view_id: 'runtime-inline-id',
      },
    ]);
    expect(apiTab).toHaveProperty('hide_aggregated_preview', false);
    expect(session).toStrictEqual(beforeSave);
  });

  it.each([true, false])(
    'preserves ES|QL approximation %s when the text-based flag is incorrectly false',
    (esqlApproximation) => {
      const session = fromDiscoverSessionApiResponse(response);
      const esqlTab = session.tabs[2];
      esqlTab.isTextBasedQuery = false;
      esqlTab.esqlApproximation = esqlApproximation;
      esqlTab.hideAggregatedPreview = true;
      const beforeSave = cloneDeep(session);

      const apiTab = toDiscoverSessionApiData(session).tabs[2];

      expect(apiTab.data_source).toStrictEqual({
        type: 'esql',
        query: 'FROM logs-* | WHERE status == 500',
      });
      expect(apiTab).not.toHaveProperty('filters');
      expect(apiTab).toHaveProperty('esql_approximation', esqlApproximation);
      expect(apiTab).not.toHaveProperty('hide_aggregated_preview');
      expect(session).toStrictEqual(beforeSave);
    }
  );

  it('round-trips pinned conditions as app filters without changing the local pin', () => {
    const session = fromDiscoverSessionApiResponse(response);
    const pinnedFilter = {
      meta: {
        index: 'logs-data-view',
        type: FILTERS.PHRASE,
        key: 'service.name',
        disabled: true,
        negate: true,
        alias: 'Saved condition',
      },
      query: { match_phrase: { 'service.name': 'checkout' } },
      $state: { store: FilterStateStore.GLOBAL_STATE },
    };
    session.tabs[0].serializedSearchSource.filter = [pinnedFilter];
    const beforeSave = cloneDeep(session);

    const data = discoverSessionInternalDataSchema.parse(toDiscoverSessionApiData(session));
    const apiTab = data.tabs[0];
    const filters = 'filters' in apiTab ? apiTab.filters : undefined;

    expect(filters).toStrictEqual([
      {
        type: 'condition',
        condition: { field: 'service.name', operator: 'is', value: 'checkout', negate: true },
        data_view_id: 'logs-data-view',
        disabled: true,
        negate: true,
        label: 'Saved condition',
      },
    ]);
    const loadedSession = fromDiscoverSessionApiResponse({ ...response, data });
    const loadedFilters = loadedSession.tabs[0].serializedSearchSource.filter;
    expect(loadedFilters).toHaveLength(1);
    expect(loadedFilters?.[0].$state).toBeUndefined();
    const reserializedTab = toDiscoverSessionApiData(loadedSession).tabs[0];
    expect('filters' in reserializedTab ? reserializedTab.filters : undefined).toStrictEqual(
      filters
    );
    expect(session).toStrictEqual(beforeSave);
  });

  it('builds references for all explicit filter targets, including inline views', () => {
    const session = assignSessionDataViewIds(fromDiscoverSessionApiResponse(response), []);
    const inlineTab = session.tabs[1];
    inlineTab.serializedSearchSource.filter = [
      {
        meta: { index: 'pinned-data-view' },
        query: { match_all: {} },
        $state: { store: FilterStateStore.GLOBAL_STATE },
      },
      ...(inlineTab.serializedSearchSource.filter ?? []),
    ];

    const data = toDiscoverSessionApiData(session);

    const validatedData = discoverSessionInternalDataSchema.parse(data);

    expect(getDiscoverSessionReferences(validatedData)).toStrictEqual([
      { id: 'tag-1', type: 'tag', name: 'tag-ref-tag-1' },
      {
        id: 'logs-data-view',
        type: 'index-pattern',
        name: 'tab_classic-ref.kibanaSavedObjectMeta.searchSourceJSON.index',
      },
      {
        id: 'pinned-data-view',
        type: 'index-pattern',
        name: 'tab_classic-inline.kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
      },
      {
        id: 'runtime-inline-id',
        type: 'index-pattern',
        name: 'tab_classic-inline.kibanaSavedObjectMeta.searchSourceJSON.filter[1].meta.index',
      },
      {
        id: 'foreign-data-view-id',
        type: 'index-pattern',
        name: 'tab_classic-inline.kibanaSavedObjectMeta.searchSourceJSON.filter[2].meta.index',
      },
    ]);
  });

  it('maps alias resolution metadata into the runtime session', () => {
    const session = fromDiscoverSessionApiResponse(response, {
      outcome: 'aliasMatch',
      aliasTargetId: 'session-id',
      aliasPurpose: 'savedObjectConversion',
    });

    expect(session.sharingSavedObjectProps).toEqual({
      outcome: 'aliasMatch',
      aliasTargetId: 'session-id',
      aliasPurpose: 'savedObjectConversion',
    });
  });

  it('maps conflict resolution metadata into the runtime session', () => {
    const session = fromDiscoverSessionApiResponse(response, {
      outcome: 'conflict',
      aliasTargetId: 'other-session',
      aliasPurpose: 'savedObjectImport',
    });

    expect(session.sharingSavedObjectProps).toEqual({
      outcome: 'conflict',
      aliasTargetId: 'other-session',
      aliasPurpose: 'savedObjectImport',
    });
  });

  it('replaces an unsupported Classic chart interval with auto before saving', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[0].chartInterval = '5m';

    const data = toDiscoverSessionApiData(session);

    expect(data.tabs[0]).toHaveProperty('chart_interval', 'auto');
    expect(discoverSessionInternalDataSchema.safeParse(data).success).toBe(true);
    expect(session.tabs[0].chartInterval).toBe('5m');
  });

  it('raises a Classic sample size below the API minimum to 10 before saving', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[0].sampleSize = 1;

    const data = toDiscoverSessionApiData(session);

    expect(data.tabs[0]).toHaveProperty('sample_size', 10);
    expect(discoverSessionInternalDataSchema.safeParse(data).success).toBe(true);
    expect(session.tabs[0].sampleSize).toBe(1);
  });

  it('omits the fields that ES|QL tabs do not use before saving', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[2].sampleSize = 500;
    session.tabs[2].hideAggregatedPreview = true;
    session.tabs[2].chartInterval = 'auto';

    const data = toDiscoverSessionApiData(session);

    expect(data.tabs[2]).not.toHaveProperty('sample_size');
    expect(data.tabs[2]).not.toHaveProperty('hide_aggregated_preview');
    expect(data.tabs[2]).not.toHaveProperty('chart_interval');
    expect(discoverSessionInternalDataSchema.safeParse(data).success).toBe(true);
  });

  it('normalizes the legacy ES|QL control type and camelCase config before saving', () => {
    const session = fromDiscoverSessionApiResponse(response);
    const controlGroup = JSON.parse(session.tabs[2].controlGroupJson ?? '{}');
    controlGroup['service-control'] = {
      order: 0,
      type: 'esqlControl',
      width: CONTROL_WIDTH_MEDIUM,
      grow: DEFAULT_PINNED_CONTROL_STATE.grow,
      controlType: 'STATIC_VALUES',
      availableOptions: ['api', 'web'],
      selectedOptions: ['api'],
      singleSelect: true,
      variableName: 'service',
      variableType: 'values',
      title: 'Service',
    };
    session.tabs[2].controlGroupJson = JSON.stringify(controlGroup);

    const apiTab = toDiscoverSessionApiData(session).tabs[2];
    expect(apiTab.control_panels?.[0]).toEqual(
      expect.objectContaining({
        type: ESQL_CONTROL,
        config: expect.objectContaining({
          control_type: 'STATIC_VALUES',
          available_options: ['api', 'web'],
          selected_options: ['api'],
          single_select: true,
          variable_name: 'service',
          variable_type: 'values',
        }),
      })
    );
  });

  it('fails the save when control panel JSON is invalid', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[2].controlGroupJson = '{';

    expect(() => toDiscoverSessionApiData(session)).toThrow(SyntaxError);
  });

  it.each(['options_list_control', 'optionsListControl'])(
    'preserves unsupported control type %s for server validation',
    (type) => {
      const session = fromDiscoverSessionApiResponse(response);
      session.tabs[2].controlGroupJson = JSON.stringify({
        'unsupported-control': { order: 0, type },
      });

      const apiTab = toDiscoverSessionApiData(session).tabs[2];

      expect(apiTab.control_panels).toEqual([
        {
          id: 'unsupported-control',
          type,
          config: {},
        },
      ]);
    }
  );

  it('rejects a control without a type, matching the server transform', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[2].controlGroupJson = JSON.stringify({
      'missing-type-control': { order: 0 },
    });

    expect(() => toDiscoverSessionApiData(session)).toThrow('Control type is missing or invalid.');
  });

  it('uses zero for missing control order, matching the server transform', () => {
    const session = fromDiscoverSessionApiResponse(response);
    const { order: _order, ...control } = JSON.parse(session.tabs[2].controlGroupJson ?? '{}')[
      'service-control'
    ];
    session.tabs[2].controlGroupJson = JSON.stringify({
      'later-control': { ...control, order: 2 },
      'unordered-control': control,
    });

    const apiTab = toDiscoverSessionApiData(session).tabs[2];

    expect(apiTab.control_panels?.map(({ id }) => id)).toEqual([
      'unordered-control',
      'later-control',
    ]);
  });

  it('fails the save with a clear error when a control panel is malformed', () => {
    const session = fromDiscoverSessionApiResponse(response);
    session.tabs[2].controlGroupJson = JSON.stringify({ 'broken-control': null });

    expect(() => toDiscoverSessionApiData(session)).toThrow(
      'Control configuration must be a JSON object.'
    );
  });
});

type ApiVisContext = NonNullable<DiscoverSessionApiTab['vis_context']>;

const esqlTab: DiscoverSessionApiTab = {
  id: 'esql-tab',
  label: 'ES|QL',
  type: DiscoverTabType.Default,
  data_source: { type: 'esql', query: 'FROM logs-*' },
  sort: [],
  hide_chart: false,
  hide_table: false,
};

describe('chart state from API responses', () => {
  it.each([
    UnifiedHistogramSuggestionType.histogramForESQL,
    UnifiedHistogramSuggestionType.lensSuggestion,
  ] as const)('assembles %s with the extracted fingerprint and breakdown', (suggestionType) => {
    const visContext = createVisContext({
      suggestionType,
      layers: { 'layer-1': { index: 'esql-dv' } },
      dataViews: { 'esql-dv': { type: 'esql', timeFieldName: '@timestamp' } },
    });

    expect(
      getTabVisContext({ ...esqlTab, vis_context: visContext, breakdown_field: 'host.name' })
    ).toStrictEqual({
      suggestionType,
      attributes: visContext.attributes,
      requestData: {
        dataViewId: 'esql-dv',
        timeField: '@timestamp',
        breakdownField: 'host.name',
      },
    });
  });

  it.each([undefined, ''])('omits an absent or empty breakdown (%s)', (breakdownField) => {
    const visContext = createVisContext({
      layers: { 'layer-1': { index: 'esql-dv' } },
      dataViews: { 'esql-dv': { type: 'esql', timeFieldName: '@timestamp' } },
    });

    expect(
      getTabVisContext({ ...esqlTab, vis_context: visContext, breakdown_field: breakdownField })
    ).toStrictEqual({
      suggestionType: visContext.suggestion_type,
      attributes: visContext.attributes,
      requestData: { dataViewId: 'esql-dv', timeField: '@timestamp' },
    });
  });

  it('uses the tab breakdown without adding a classic interval to an ES|QL fallback', () => {
    const visContext: ApiVisContext = {
      suggestion_type: UnifiedHistogramSuggestionType.histogramForESQL,
      attributes: { visualizationType: 'lnsXY', state: { foo: 'bar' } },
    };

    expect(
      getTabVisContext({
        ...esqlTab,
        vis_context: visContext,
        breakdown_field: 'host.name',
      })
    ).toStrictEqual({
      suggestionType: visContext.suggestion_type,
      attributes: visContext.attributes,
      requestData: { breakdownField: 'host.name' },
    });
  });

  it('uses the inline time field and classic interval without inventing a data view ID', () => {
    const visContext: ApiVisContext = {
      suggestion_type: UnifiedHistogramSuggestionType.histogramForDataView,
      attributes: { visualizationType: 'lnsXY' },
    };

    expect(
      getTabVisContext({
        id: 'inline-tab',
        label: 'Inline',
        type: DiscoverTabType.Default,
        data_source: {
          type: 'data_view_spec',
          index_pattern: 'logs-*',
          time_field: '@timestamp',
        },
        filters: [],
        sort: [],
        view_mode: VIEW_MODE.DOCUMENT_LEVEL,
        hide_chart: false,
        hide_table: false,
        chart_interval: 'h',
        vis_context: visContext,
      })
    ).toStrictEqual({
      suggestionType: visContext.suggestion_type,
      attributes: visContext.attributes,
      requestData: { timeField: '@timestamp', timeInterval: 'h' },
    });
  });

  it('returns undefined when the tab has no chart', () => {
    expect(getTabVisContext({ ...esqlTab, breakdown_field: 'host.name' })).toBeUndefined();
  });
});

const createVisContext = ({
  layers,
  dataViews,
  suggestionType = UnifiedHistogramSuggestionType.histogramForESQL,
}: {
  layers: Record<string, { index: string }>;
  dataViews: Record<string, { type: string; timeFieldName?: string }>;
  suggestionType?: ApiVisContext['suggestion_type'];
}): ApiVisContext => ({
  suggestion_type: suggestionType,
  attributes: {
    visualizationType: 'lnsXY',
    state: {
      datasourceStates: { textBased: { layers } },
      adHocDataViews: dataViews,
    },
  },
});

const getTabVisContext = (tab: DiscoverSessionApiTab) =>
  fromDiscoverSessionApiResponse({
    ...response,
    data: { ...response.data, tabs: [tab] },
  }).tabs[0].visContext;
