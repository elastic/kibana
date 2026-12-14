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
  AS_CODE_ESQL_DATA_SOURCE_TYPE,
} from '@kbn/as-code-data-views-schema';
import {
  discoverSessionApiDataSchema,
  type DiscoverSessionApiData,
  type DiscoverSessionApiDataInput,
  type DiscoverSessionApiClassicTab,
  type DiscoverSessionApiEsqlTab,
} from '@kbn/as-code-discover-schema';
import { ASCODE_FILTER_OPERATOR, ASCODE_FILTER_TYPE } from '@kbn/as-code-filters-constants';
import { ESQL_CONTROL } from '@kbn/controls-constants';
import { injectReferences, parseSearchSourceJSON } from '@kbn/data-plugin/common';
import { DiscoverTabType, UnifiedHistogramSuggestionType } from '@kbn/discover-session-constants';
import { FILTERS, FilterStateStore } from '@kbn/es-query';
import { cloneDeep } from 'lodash';
import { type DiscoverSessionTabTypeState, VIEW_MODE } from '@kbn/saved-search-plugin/common';
import { SCHEMA_DISCOVER_SESSION_LATEST } from '@kbn/saved-search-plugin/server';
import { fromStoredSearchEmbeddableByValue } from '../../../common/embeddable/transform_utils';
import { toByValuePanelState } from '../../../common/embeddable/transform_utils.fixtures';
import {
  fromStoredSessionSearchAndTable,
  fromStoredClassicSessionSettings,
} from '../../../common/session/session_tab_mapping';
import {
  transformDiscoverSessionIn,
  transformInternalDiscoverSessionIn,
} from './transform_discover_session_in';
import {
  transformDiscoverSessionOut,
  transformInternalDiscoverSessionOut,
} from './transform_discover_session_out';
import {
  discoverSessionInternalDataSchema,
  type DiscoverSessionInternalData,
} from '../internal_schema';
import {
  discoverSessionApiData,
  discoverSessionAttributes,
} from './transform_discover_session.fixtures';

describe('discover session API transforms', () => {
  const classicApiTab: DiscoverSessionApiClassicTab = {
    id: 'tab-classic',
    label: 'Classic',
    type: DiscoverTabType.Default,
    data_source: {
      type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
      ref_id: 'logs-data-view',
    },
    query: { language: 'kql', expression: 'service.name : "api"' },
    filters: [],
    sort: [{ name: '@timestamp', direction: 'desc' }],
    view_mode: VIEW_MODE.DOCUMENT_LEVEL,
    hide_chart: false,
    hide_table: false,
    hide_aggregated_preview: true,
    breakdown_field: 'host.name',
    chart_interval: 'h',
    time_range: { from: 'now-15m', to: 'now' },
    refresh_interval: { pause: true, value: 0 },
    vis_context: {
      suggestion_type: UnifiedHistogramSuggestionType.histogramForDataView,
      attributes: {
        visualizationType: 'lnsXY',
        state: { foo: 'bar' },
      },
    },
  };

  const apiData: DiscoverSessionApiData = {
    title: 'Session',
    description: 'Session description',
    tags: ['tag-1', 'tag-2'],
    tabs: [
      classicApiTab,
      {
        id: 'tab-esql',
        label: 'ES|QL',
        type: DiscoverTabType.Default,
        data_source: {
          type: AS_CODE_ESQL_DATA_SOURCE_TYPE,
          query: 'FROM logs-* | LIMIT 10',
        },
        sort: [],
        hide_chart: false,
        hide_table: false,
        control_panels: [
          {
            id: 'control-1',
            type: ESQL_CONTROL,
            width: 'medium',
            grow: false,
            config: {
              control_type: 'STATIC_VALUES',
              variable_name: 'foo',
              variable_type: 'values',
              available_options: ['bar'],
              selected_options: ['bar'],
              single_select: true,
            },
          },
        ],
      },
    ],
  };

  const expectedControlGroup = {
    'control-1': {
      order: 0,
      type: ESQL_CONTROL,
      width: 'medium',
      grow: false,
      control_type: 'STATIC_VALUES',
      variable_name: 'foo',
      variable_type: 'values',
      available_options: ['bar'],
      selected_options: ['bar'],
      single_select: true,
    },
  };

  it('preserves inline identity, filter references and the chart fingerprint internally', () => {
    const data: DiscoverSessionInternalData = {
      ...apiData,
      tabs: [
        {
          ...classicApiTab,
          column_order: [],
          data_source: {
            type: 'data_view_spec',
            id: 'inline-id',
            index_pattern: 'logs-*',
            time_field: '@timestamp',
          },
          filters: [
            {
              type: 'condition',
              condition: { field: 'host.name', operator: 'exists' },
              data_view_id: 'inline-id',
            },
            {
              type: 'condition',
              condition: { field: 'service.name', operator: 'exists' },
              data_view_id: 'foreign-id',
            },
          ],
        },
      ],
    };
    const original = cloneDeep(data);
    const { attributes, references } = transformInternalDiscoverSessionIn(data);
    const searchSource = injectReferences(
      parseSearchSourceJSON(attributes.tabs[0].attributes.kibanaSavedObjectMeta.searchSourceJSON),
      references
    );

    expect(searchSource.index).toStrictEqual({
      id: 'inline-id',
      title: 'logs-*',
      timeFieldName: '@timestamp',
    });
    expect(searchSource.filter?.map(({ meta }) => meta.index)).toStrictEqual([
      'inline-id',
      'foreign-id',
    ]);
    expect(attributes.tabs[0].attributes.visContext).toStrictEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForDataView,
      attributes: classicApiTab.vis_context?.attributes,
      requestData: {
        dataViewId: 'inline-id',
        timeField: '@timestamp',
        timeInterval: 'h',
        breakdownField: 'host.name',
      },
    });

    const storedBeforeRead = cloneDeep({ attributes, references });
    const internal = transformInternalDiscoverSessionOut(attributes, references);

    expect(internal).toStrictEqual({ sessionState: data, warnings: [] });
    expect(discoverSessionInternalDataSchema.parse(internal.sessionState)).toStrictEqual(data);
    expect(transformDiscoverSessionOut(attributes, references).sessionState.tabs[0]).toStrictEqual({
      ...classicApiTab,
      column_order: [],
      data_source: {
        type: 'data_view_spec',
        index_pattern: 'logs-*',
        time_field: '@timestamp',
      },
      filters: [
        { type: 'condition', condition: { field: 'host.name', operator: 'exists' } },
        {
          type: 'condition',
          condition: { field: 'service.name', operator: 'exists' },
          data_view_id: 'foreign-id',
        },
      ],
    });
    expect(data).toStrictEqual(original);
    expect({ attributes, references }).toStrictEqual(storedBeforeRead);
  });

  it.each([
    { name: 'public', transform: transformDiscoverSessionOut },
    { name: 'internal', transform: transformInternalDiscoverSessionOut },
  ])('keeps the other fields and warning order in the $name response', ({ transform }) => {
    const { attributes, references } = transformDiscoverSessionIn(discoverSessionApiData);
    const session = {
      ...attributes,
      tabs: attributes.tabs.map((tab) => ({
        ...tab,
        attributes: { ...tab.attributes, controlGroupJson: '{' },
      })),
    };
    const original = cloneDeep(session);

    const result = transform(session, references);

    expect(result).toStrictEqual({
      sessionState: {
        ...discoverSessionApiData,
        tabs: discoverSessionApiData.tabs.map(({ control_panels: _controls, ...tab }) => tab),
      },
      warnings: discoverSessionApiData.tabs.map(({ id }) => ({
        type: 'dropped_property',
        tab_id: id,
        key: 'control_panels',
        value: '{',
        message: 'Invalid JSON.',
      })),
    });
    expect(session).toStrictEqual(original);
  });

  it('does not expose an ES|QL runtime Data View as an inline source internally', () => {
    const [, esqlTab] = discoverSessionAttributes.tabs;
    const attributes = { ...discoverSessionAttributes, tabs: [esqlTab] };

    const { sessionState, warnings } = transformInternalDiscoverSessionOut(attributes);

    expect(warnings).toStrictEqual([]);
    expect(sessionState.tabs[0].data_source).toStrictEqual({
      type: 'esql',
      query: 'FROM logs*,-logstash*,filebeat-* | WHERE ??field_name == ?field_value',
    });
  });

  it('converts shared tab fields without handling type settings, vis_context, or controls', () => {
    const [classicTab, metricsTab] = discoverSessionAttributes.tabs;
    const tab = {
      ...classicTab,
      attributes: {
        ...classicTab.attributes,
        timeRange: { from: 'now/d', to: 'now/d', mode: 'relative' },
        tabTypeState: metricsTab.attributes.tabTypeState,
        visContext: metricsTab.attributes.visContext,
        controlGroupJson: '{', // Invalid JSON: this mapper must leave control parsing to the caller.
      },
    };
    const originalTab = cloneDeep(tab); // Keep a separate copy to catch changes to nested fields.
    const {
      type: _type,
      vis_context: _visContext,
      control_panels: _controlPanels,
      ...expectedFields
    } = discoverSessionApiData.tabs[0];

    const searchSource = parseSearchSourceJSON(
      tab.attributes.kibanaSavedObjectMeta.searchSourceJSON
    );
    const searchAndTableFields = fromStoredSessionSearchAndTable(tab.attributes, searchSource);
    const sessionFields = fromStoredClassicSessionSettings(tab.attributes);
    expect(searchAndTableFields).not.toHaveProperty('hide_chart');
    expect(sessionFields).not.toHaveProperty('data_source');
    expect({
      id: tab.id,
      label: tab.label,
      ...searchAndTableFields,
      ...sessionFields,
    }).toStrictEqual(expectedFields);
    expect(tab).toStrictEqual(originalTab);
  });

  describe('transform out', () => {
    it('replaces an unsupported Classic chart interval with auto in the response', () => {
      const [tab] = discoverSessionAttributes.tabs;
      const attributes = {
        ...discoverSessionAttributes,
        tabs: [{ ...tab, attributes: { ...tab.attributes, chartInterval: '5m' } }],
      };

      const { sessionState } = transformDiscoverSessionOut(attributes);

      expect(sessionState.tabs[0]).toHaveProperty('chart_interval', 'auto');
      expect(discoverSessionApiDataSchema.safeParse(sessionState).success).toBe(true);
      expect(attributes.tabs[0].attributes.chartInterval).toBe('5m');
      expect(
        transformDiscoverSessionIn(sessionState).attributes.tabs[0].attributes.chartInterval
      ).toBe('auto');
    });

    it('maps saved object attributes to API data', () => {
      const { sessionState: transformed } = transformDiscoverSessionOut(discoverSessionAttributes);
      expect(transformed).toEqual(discoverSessionApiData);
    });

    it.each([
      {
        scenario: 'a missing Data View reference',
        filters: [
          {
            meta: { indexRefName: 'missing-filter-view' },
            query: { exists: { field: 'bytes' } },
          },
        ],
      },
      { scenario: 'a malformed filter', filters: [null] },
    ])('ignores unused ES|QL filters with $scenario', ({ filters }) => {
      const { attributes, references } = transformDiscoverSessionIn(apiData);
      const esqlTab = attributes.tabs[1];
      const searchSource = parseSearchSourceJSON(
        esqlTab.attributes.kibanaSavedObjectMeta.searchSourceJSON
      );
      const searchSourceJSON = JSON.stringify({ ...searchSource, filter: filters });
      const updatedTab = {
        ...esqlTab,
        attributes: {
          ...esqlTab.attributes,
          kibanaSavedObjectMeta: { searchSourceJSON },
        },
      };

      const { sessionState, warnings } = transformDiscoverSessionOut(
        { ...attributes, tabs: [updatedTab] },
        references
      );

      expect(sessionState.tabs[0].data_source).toStrictEqual(apiData.tabs[1].data_source);
      expect(sessionState.tabs[0]).not.toHaveProperty('filters');
      expect(sessionState.tabs[0]).not.toHaveProperty('query');
      expect(warnings).toStrictEqual([]);
      expect(updatedTab.attributes.kibanaSavedObjectMeta.searchSourceJSON).toBe(searchSourceJSON);
      expect(discoverSessionApiDataSchema.parse(sessionState)).toStrictEqual(sessionState);
    });

    it('still rejects a classic tab with a missing filter reference', () => {
      const { attributes, references } = transformDiscoverSessionIn(apiData);
      const classicTab = attributes.tabs[0];
      const searchSource = parseSearchSourceJSON(
        classicTab.attributes.kibanaSavedObjectMeta.searchSourceJSON
      );
      const searchSourceJSON = JSON.stringify({
        ...searchSource,
        filter: [
          {
            meta: { indexRefName: 'missing-filter-view' },
            query: { exists: { field: 'bytes' } },
          },
        ],
      });
      const updatedTab = {
        ...classicTab,
        attributes: {
          ...classicTab.attributes,
          kibanaSavedObjectMeta: { searchSourceJSON },
        },
      };

      expect(() =>
        transformDiscoverSessionOut({ ...attributes, tabs: [updatedTab] }, references)
      ).toThrow('Could not find reference for missing-filter-view');
    });

    it('still rejects a classic tab with a missing data source reference', () => {
      const { attributes } = transformDiscoverSessionIn(apiData);
      const [classicTab] = attributes.tabs;
      const searchSourceJSON = JSON.stringify({
        query: { language: 'kuery', query: '' },
        indexRefName: 'missing-data-view',
      });
      const updatedTab = {
        ...classicTab,
        attributes: {
          ...classicTab.attributes,
          kibanaSavedObjectMeta: { searchSourceJSON },
        },
      };

      expect(() => transformDiscoverSessionOut({ ...attributes, tabs: [updatedTab] })).toThrow(
        'Could not find reference for missing-data-view'
      );
    });

    it.each([
      ['public', transformDiscoverSessionOut],
      ['internal', transformInternalDiscoverSessionOut],
    ])('reads a query stored as a string as Lucene in the %s response', (_, transformOut) => {
      const { attributes, references } = transformDiscoverSessionIn(apiData);
      const [classicTab] = attributes.tabs;
      const searchSourceJSON = JSON.stringify({
        ...parseSearchSourceJSON(classicTab.attributes.kibanaSavedObjectMeta.searchSourceJSON),
        query: 'status:500',
      });
      const updatedTab = {
        ...classicTab,
        attributes: { ...classicTab.attributes, kibanaSavedObjectMeta: { searchSourceJSON } },
      };

      expect(
        transformOut({ ...attributes, tabs: [updatedTab] }, references).sessionState.tabs[0]
      ).toHaveProperty('query', { language: 'lucene', expression: 'status:500' });
    });

    it('omits the inline data view ID from self filters and preserves foreign filter IDs', () => {
      const [classicTab] = discoverSessionAttributes.tabs;
      const searchSource = parseSearchSourceJSON(
        classicTab.attributes.kibanaSavedObjectMeta.searchSourceJSON
      );
      const inlineDataViewId = 'inline-data-view-id';
      searchSource.index = { id: inlineDataViewId, title: 'logs-*' };
      searchSource.filter = [
        {
          meta: { index: inlineDataViewId },
          query: { match_phrase: { 'service.name': 'api' } },
        },
        {
          meta: { index: 'foreign-data-view-id' },
          query: { match_phrase: { 'host.name': 'web-01' } },
        },
      ];
      const storedTabAttributes = {
        ...classicTab.attributes,
        kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify(searchSource) },
      };

      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [
          {
            ...classicTab,
            attributes: storedTabAttributes,
          },
        ],
      });
      const [selfFilter, foreignFilter] = (sessionState.tabs[0] as DiscoverSessionApiClassicTab)
        .filters;

      expect(selfFilter).not.toHaveProperty('data_view_id');
      expect(foreignFilter).toHaveProperty('data_view_id', 'foreign-data-view-id');
      // By-value panels do not apply the session policies, so they keep the inline ID.
      const [panelTab] = fromStoredSearchEmbeddableByValue(
        toByValuePanelState(storedTabAttributes)
      ).tabs;
      expect(panelTab).toMatchObject({
        filters: [{ data_view_id: inlineDataViewId }, { data_view_id: 'foreign-data-view-id' }],
      });

      const { attributes, references } = transformDiscoverSessionIn(sessionState);
      const roundTrippedSearchSource = injectReferences(
        parseSearchSourceJSON(attributes.tabs[0].attributes.kibanaSavedObjectMeta.searchSourceJSON),
        references
      );

      expect(roundTrippedSearchSource.filter?.[0]).not.toHaveProperty('meta.index');
      expect(roundTrippedSearchSource.filter?.[1]).toHaveProperty(
        'meta.index',
        'foreign-data-view-id'
      );
    });

    it('omits time_range but preserves refresh_interval when time restore is disabled', () => {
      const [classicTab] = discoverSessionAttributes.tabs;
      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [
          {
            ...classicTab,
            attributes: {
              ...classicTab.attributes,
              timeRestore: false,
            },
          },
        ],
      });

      expect(sessionState.tabs[0]).not.toHaveProperty('time_range');
      expect(sessionState.tabs[0].refresh_interval).toEqual({
        value: 60000,
        pause: true,
      });
    });

    it('preserves refresh_interval when the stored time range is absent', () => {
      const [classicTab] = discoverSessionAttributes.tabs;
      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [
          {
            ...classicTab,
            attributes: {
              ...classicTab.attributes,
              timeRestore: true,
              timeRange: undefined,
            },
          },
        ],
      });

      expect(sessionState.tabs[0]).not.toHaveProperty('time_range');
      expect(sessionState.tabs[0].refresh_interval).toEqual({
        value: 60000,
        pause: true,
      });
    });

    it('preserves a refresh_interval with a zero value', () => {
      const [classicTab] = discoverSessionAttributes.tabs;
      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [
          {
            ...classicTab,
            attributes: {
              ...classicTab.attributes,
              refreshInterval: { pause: false, value: 0 },
            },
          },
        ],
      });

      expect(sessionState.tabs[0].refresh_interval).toEqual({ pause: false, value: 0 });
    });

    it('extracts tag IDs from saved object references', () => {
      const { sessionState: transformed } = transformDiscoverSessionOut(discoverSessionAttributes, [
        { type: 'tag', id: 'tag-1', name: 'tag-ref-tag-1' },
        { type: 'index-pattern', id: 'data-view-1', name: 'data-view-ref' },
      ]);

      expect(transformed.tags).toEqual(['tag-1']);
    });

    it.each([true, false])(
      'maps esqlApproximation %s to esql_approximation for ES|QL tabs',
      (esqlApproximation) => {
        const { sessionState } = transformDiscoverSessionOut({
          ...discoverSessionAttributes,
          tabs: [
            {
              ...discoverSessionAttributes.tabs[1],
              attributes: {
                ...discoverSessionAttributes.tabs[1].attributes,
                esqlApproximation,
              },
            },
          ],
        });
        expect((sessionState.tabs[0] as DiscoverSessionApiEsqlTab).esql_approximation).toBe(
          esqlApproximation
        );
      }
    );

    it('omits esql_approximation when esqlApproximation is absent from an ES|QL tab', () => {
      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [discoverSessionAttributes.tabs[1]],
      });
      expect(sessionState.tabs[0]).not.toHaveProperty('esql_approximation');
    });

    it.each([
      { name: 'public', transform: transformDiscoverSessionOut },
      { name: 'internal', transform: transformInternalDiscoverSessionOut },
    ])(
      'omits unused ES|QL fields from the $name session response and preserves the panel sample size',
      ({ transform }) => {
        const [, esqlTab] = discoverSessionAttributes.tabs;
        const { sessionState } = transform({
          ...discoverSessionAttributes,
          tabs: [esqlTab],
        });
        const panel = fromStoredSearchEmbeddableByValue(toByValuePanelState(esqlTab.attributes));

        expect(esqlTab.attributes).toMatchObject({
          sampleSize: 100,
          hideAggregatedPreview: false,
          chartInterval: 'h',
        });
        expect(sessionState.tabs[0]).not.toHaveProperty('sample_size');
        expect(sessionState.tabs[0]).not.toHaveProperty('hide_aggregated_preview');
        expect(sessionState.tabs[0]).not.toHaveProperty('chart_interval');
        expect(panel.tabs[0]).toHaveProperty('sample_size', 100);
      }
    );

    it('converts legacy flat tab sort to API sort objects', () => {
      const attributes = {
        ...discoverSessionAttributes,
        tabs: discoverSessionAttributes.tabs.map((tab, index) =>
          index === 0
            ? {
                ...tab,
                attributes: {
                  ...tab.attributes,
                  sort: ['@timestamp', 'desc'],
                },
              }
            : tab
        ),
      };

      const { sessionState: transformed } = transformDiscoverSessionOut(attributes);
      expect(transformed.tabs[0].sort).toEqual([{ name: '@timestamp', direction: 'desc' }]);
    });

    it.each([
      { name: 'public', transform: transformDiscoverSessionOut },
      { name: 'internal', transform: transformInternalDiscoverSessionOut },
    ])(
      'defaults a missing tab sort to an empty array in the $name session response',
      ({ transform }) => {
        // The raw Saved Objects API persists attributes without schema defaults, so `sort` can be absent.
        const attributes = {
          ...discoverSessionAttributes,
          tabs: discoverSessionAttributes.tabs.map((tab) => {
            const { sort, ...tabAttributes } = tab.attributes;
            return { ...tab, attributes: tabAttributes as typeof tab.attributes };
          }),
        };

        const { sessionState: transformed } = transform(attributes);
        expect(transformed.tabs[0].sort).toEqual([]);
      }
    );
  });

  describe('transform in', () => {
    it('normalizes fixture API data back to stored attributes', () => {
      const { attributes, references } = transformDiscoverSessionIn(discoverSessionApiData);

      expect(attributes).toEqual({
        title: discoverSessionApiData.title,
        description: discoverSessionApiData.description,
        tabs: [
          {
            id: discoverSessionApiData.tabs[0].id,
            label: discoverSessionApiData.tabs[0].label,
            attributes: {
              sort: [
                ['transaction.id', 'asc'],
                ['@timestamp', 'desc'],
              ],
              columns: ['message', 'transaction.id'],
              grid: {
                columns: {
                  message: {
                    width: 418,
                  },
                },
              },
              hideChart: false,
              hideTable: false,
              isTextBasedQuery: false,
              usesAdHocDataView: true,
              kibanaSavedObjectMeta: {
                searchSourceJSON:
                  '{"query":{"query":"","language":"kuery"},"filter":[],"index":{"title":"logs*,-logstash*,filebeat-*","timeFieldName":"@timestamp","allowHidden":false,"name":"logs*,-logstash*,filebeat-*"}}',
              },
              viewMode: VIEW_MODE.DOCUMENT_LEVEL,
              hideAggregatedPreview: false,
              rowHeight: 1,
              headerRowHeight: 1,
              timeRestore: true,
              timeRange: {
                from: 'now/d',
                to: 'now/d',
              },
              refreshInterval: {
                value: 60000,
                pause: true,
              },
              rowsPerPage: 25,
              sampleSize: 100,
              breakdownField: 'transaction.id',
              chartInterval: 'h',
              density: 'compact',
              documentsDisplayMode: 'json',
              jsonModeSettings: {
                hideNulls: true,
                wrapLines: false,
                defaultRenderedNodes: 10,
              },
              controlGroupJson: undefined,
              visContext: undefined,
            },
          },
          {
            id: discoverSessionApiData.tabs[1].id,
            label: discoverSessionApiData.tabs[1].label,
            attributes: {
              sort: [['transaction.id', 'asc']],
              columns: [],
              grid: {},
              hideChart: false,
              hideTable: false,
              isTextBasedQuery: true,
              usesAdHocDataView: false,
              kibanaSavedObjectMeta: {
                searchSourceJSON:
                  '{"query":{"esql":"FROM logs*,-logstash*,filebeat-* | WHERE ??field_name == ?field_value"}}',
              },
              rowHeight: 1,
              headerRowHeight: 1,
              timeRestore: true,
              timeRange: {
                from: 'now/d',
                to: 'now/d',
              },
              refreshInterval: {
                value: 60000,
                pause: false,
              },
              rowsPerPage: 25,
              breakdownField: 'transaction.id',
              density: 'compact',
              documentsDisplayMode: 'json',
              jsonModeSettings: {
                hideNulls: true,
                wrapLines: false,
                defaultRenderedNodes: 10,
              },
              visContext: {
                suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
                requestData: {
                  dataViewId: '6972ccae5b7ff51c24c1129b58e8dc6d56649983d2bb717806063e2da57e0c20',
                  timeField: '@timestamp',
                  breakdownField: 'transaction.id',
                },
                attributes: (discoverSessionApiData.tabs[1] as DiscoverSessionApiData['tabs'][1])
                  .vis_context!.attributes,
              },
              controlGroupJson: JSON.stringify({
                'e2be5bb5-87d2-4226-8950-2614f0522209': {
                  order: 0,
                  type: ESQL_CONTROL,
                  width: 'medium',
                  grow: false,
                  selected_options: ['event.dataset'],
                  variable_name: 'field_name',
                  single_select: true,
                  variable_type: 'fields',
                  control_type: 'STATIC_VALUES',
                  available_options: ['event.dataset', 'event.module', 'event.type'],
                  title: 'field_name',
                },
                'c8106b8e-e13a-4dc4-9fc6-1a8c48e70464': {
                  order: 1,
                  type: ESQL_CONTROL,
                  width: 'medium',
                  grow: false,
                  selected_options: ['kibana.log'],
                  variable_name: 'field_value',
                  single_select: true,
                  variable_type: 'values',
                  control_type: 'VALUES_FROM_QUERY',
                  esql_query:
                    'FROM logs*,-logstash*,filebeat-* | WHERE @timestamp <= ?_tend and @timestamp > ?_tstart | STATS BY ??field_name',
                  title: 'field_value',
                },
              }),
              tabTypeState: {
                type: DiscoverTabType.Metrics,
                dimensions: ['host.name'],
                searchTerm: 'cpu',
                counterAggregation: 'max',
                gaugeAggregation: 'min',
                histogramPercentile: 'p99',
                gridSortField: 'recency',
                gridSortDirection: 'desc',
              },
            },
          },
        ],
      });
      expect(references).toEqual([]);
    });

    it('enables time restore and persists only date bounds when time_range includes mode', () => {
      const [classicTab] = apiData.tabs;
      const request = discoverSessionApiDataSchema.parse({
        ...apiData,
        tabs: [{ ...classicTab, time_range: { from: 'now-15m', to: 'now', mode: 'relative' } }],
      });
      const { attributes } = transformDiscoverSessionIn(request);

      expect(attributes.tabs[0].attributes.timeRestore).toBe(true);
      expect(attributes.tabs[0].attributes.timeRange).toEqual({ from: 'now-15m', to: 'now' });
      expect(() => SCHEMA_DISCOVER_SESSION_LATEST.validate(attributes)).not.toThrow();
    });

    it.each([5000, 0])(
      'persists refresh_interval with value %s independently when time_range is absent',
      (value) => {
        const [, esqlTab] = apiData.tabs;
        const { attributes } = transformDiscoverSessionIn({
          ...apiData,
          tabs: [
            {
              ...esqlTab,
              refresh_interval: { pause: false, value },
            },
          ],
        });

        expect(attributes.tabs[0].attributes.timeRestore).toBe(false);
        expect(attributes.tabs[0].attributes.refreshInterval).toEqual({ pause: false, value });
      }
    );

    it.each([true, false])(
      'maps esql_approximation %s to esqlApproximation for ES|QL tabs',
      (esqlApproximation) => {
        const [, esqlTab] = apiData.tabs;
        const { attributes } = transformDiscoverSessionIn({
          ...apiData,
          tabs: [
            { ...esqlTab, esql_approximation: esqlApproximation } as DiscoverSessionApiEsqlTab,
          ],
        });
        expect(attributes.tabs[0].attributes.esqlApproximation).toBe(esqlApproximation);
      }
    );

    it('omits esqlApproximation when esql_approximation is absent from an ES|QL tab', () => {
      const [, esqlTab] = apiData.tabs;
      const { attributes } = transformDiscoverSessionIn({ ...apiData, tabs: [esqlTab] });
      expect(attributes.tabs[0].attributes).not.toHaveProperty('esqlApproximation');
    });

    it('does not set esqlApproximation for classic tabs', () => {
      const [classicTab] = apiData.tabs;
      const { attributes } = transformDiscoverSessionIn({ ...apiData, tabs: [classicTab] });
      expect(attributes.tabs[0].attributes).not.toHaveProperty('esqlApproximation');
    });

    it('creates unique saved object references for tags', () => {
      const { references } = transformDiscoverSessionIn({
        ...discoverSessionApiData,
        tags: ['tag-1', 'tag-1', 'tag-2'],
      });

      expect(references).toEqual([
        { type: 'tag', id: 'tag-1', name: 'tag-ref-tag-1' },
        { type: 'tag', id: 'tag-2', name: 'tag-ref-tag-2' },
      ]);
    });

    it('adds tab-prefixed references for data view reference tabs', () => {
      const [, esqlTab] = apiData.tabs;
      const input: DiscoverSessionApiData = {
        ...apiData,
        tabs: [
          {
            ...classicApiTab,
            filters: [
              {
                type: ASCODE_FILTER_TYPE.CONDITION,
                condition: {
                  field: 'log.level',
                  operator: ASCODE_FILTER_OPERATOR.IS,
                  value: 'error',
                },
                data_view_id: 'foreign-data-view',
              },
            ],
          },
          esqlTab,
        ],
      };
      const originalInput = cloneDeep(input);

      const { attributes, references } = transformDiscoverSessionIn(input);

      expect(attributes.tabs[0].attributes.visContext).toEqual({
        suggestionType: UnifiedHistogramSuggestionType.histogramForDataView,
        requestData: {
          dataViewId: 'logs-data-view',
          timeInterval: 'h',
          breakdownField: 'host.name',
        },
        attributes: {
          visualizationType: 'lnsXY',
          state: { foo: 'bar' },
        },
      });
      // Order of the control group JSON is not guaranteed, so we need to parse it and compare the objects
      expect(JSON.parse(attributes.tabs[1].attributes.controlGroupJson!)).toEqual(
        expectedControlGroup
      );
      expect(references).toContainEqual({
        name: 'tab_tab-classic.kibanaSavedObjectMeta.searchSourceJSON.index',
        type: 'index-pattern',
        id: 'logs-data-view',
      });
      expect(references).toContainEqual({
        name: 'tab_tab-classic.kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
        type: 'index-pattern',
        id: 'foreign-data-view',
      });

      const searchSource = parseSearchSourceJSON(
        attributes.tabs[0].attributes.kibanaSavedObjectMeta.searchSourceJSON
      );
      expect(searchSource).toHaveProperty(
        'indexRefName',
        'tab_tab-classic.kibanaSavedObjectMeta.searchSourceJSON.index'
      );
      expect(searchSource.index).toBeUndefined();
      expect(searchSource.filter).toMatchObject([
        {
          meta: {
            indexRefName:
              'tab_tab-classic.kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index',
          },
          query: { match_phrase: { 'log.level': 'error' } },
        },
      ]);
      expect(searchSource.filter?.[0].meta.index).toBeUndefined();
      expect(input).toStrictEqual(originalInput);
    });
  });

  describe('visContext requestData extraction', () => {
    const [classicTab, esqlTab] = apiData.tabs;

    const buildEsqlVisContext = ({
      layers,
      adHocDataViews,
      suggestionType = UnifiedHistogramSuggestionType.histogramForESQL,
    }: {
      layers: Record<string, Record<string, unknown>>;
      adHocDataViews?: Record<string, Record<string, unknown>>;
      suggestionType?: NonNullable<
        DiscoverSessionApiData['tabs'][number]['vis_context']
      >['suggestion_type'];
    }) => ({
      suggestion_type: suggestionType,
      attributes: {
        visualizationType: 'lnsXY',
        state: {
          datasourceStates: { textBased: { layers } },
          ...(adHocDataViews && { adHocDataViews }),
        },
      },
    });

    const getStoredVisContext = (tab: DiscoverSessionApiData['tabs'][number]) =>
      transformDiscoverSessionIn({ ...apiData, tabs: [tab] }).attributes.tabs[0].attributes
        .visContext;

    it('extracts the fingerprint from the chart blob for ES|QL tabs', () => {
      const layers = { 'layer-1': { index: 'esql-dv' } };
      const adHocDataViews = { 'esql-dv': { type: 'esql', timeFieldName: '@timestamp' } };

      const histogramVisContext = buildEsqlVisContext({ layers, adHocDataViews });
      expect(
        getStoredVisContext({
          ...esqlTab,
          breakdown_field: 'host.name',
          vis_context: histogramVisContext,
        })
      ).toEqual({
        suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
        requestData: {
          dataViewId: 'esql-dv',
          timeField: '@timestamp',
          breakdownField: 'host.name',
        },
        attributes: histogramVisContext.attributes,
      });

      const lensVisContext = buildEsqlVisContext({
        layers,
        adHocDataViews,
        suggestionType: UnifiedHistogramSuggestionType.lensSuggestion,
      });
      expect(getStoredVisContext({ ...esqlTab, vis_context: lensVisContext })).toEqual({
        suggestionType: UnifiedHistogramSuggestionType.lensSuggestion,
        requestData: {
          dataViewId: 'esql-dv',
          timeField: '@timestamp',
        },
        attributes: lensVisContext.attributes,
      });
    });

    it('preserves a dormant ES|QL fingerprint on classic tabs without inheriting timeInterval', () => {
      const visContext = buildEsqlVisContext({
        layers: { 'layer-1': { index: 'esql-dv' } },
        adHocDataViews: { 'esql-dv': { type: 'esql', timeFieldName: '@timestamp' } },
      });

      expect(getStoredVisContext({ ...classicTab, vis_context: visContext })).toEqual({
        suggestionType: UnifiedHistogramSuggestionType.histogramForESQL,
        requestData: {
          dataViewId: 'esql-dv',
          timeField: '@timestamp',
          breakdownField: 'host.name',
        },
        attributes: visContext.attributes,
      });
    });

    it('extracts the fingerprint without a time field and omits an empty breakdown field', () => {
      const visContext = buildEsqlVisContext({
        layers: { 'layer-1': { index: 'esql-dv' } },
        adHocDataViews: { 'esql-dv': { type: 'esql' } },
      });

      expect(
        getStoredVisContext({ ...esqlTab, breakdown_field: '', vis_context: visContext })
      ).toStrictEqual({
        suggestionType: visContext.suggestion_type,
        requestData: { dataViewId: 'esql-dv' },
        attributes: visContext.attributes,
      });
    });

    it('falls back when the blob is not a recognizable ES|QL chart', () => {
      const unrecognizable = {
        suggestion_type: UnifiedHistogramSuggestionType.histogramForESQL as const,
        attributes: { visualizationType: 'lnsXY', state: { foo: 'bar' } },
      };

      expect(
        getStoredVisContext({
          ...esqlTab,
          breakdown_field: 'host.name',
          vis_context: unrecognizable,
        })
      ).toEqual(expect.objectContaining({ requestData: { breakdownField: 'host.name' } }));

      const wrongDataViewType = buildEsqlVisContext({
        layers: { 'layer-1': { index: 'a-persisted-dv' } },
        adHocDataViews: { 'a-persisted-dv': { type: 'index-pattern' } },
      });

      expect(
        getStoredVisContext({
          ...esqlTab,
          breakdown_field: '',
          vis_context: wrongDataViewType,
        })
      ).toStrictEqual({
        suggestionType: wrongDataViewType.suggestion_type,
        requestData: {},
        attributes: wrongDataViewType.attributes,
      });
    });

    it('keeps behavior unchanged without a vis_context', () => {
      expect(getStoredVisContext(esqlTab)).toBeUndefined();

      const classicTabWithoutVisContext = { ...classicTab };
      delete classicTabWithoutVisContext.vis_context;

      expect(getStoredVisContext(classicTabWithoutVisContext)).toBeUndefined();
    });
  });

  describe('round-trip', () => {
    it('round-trips a Lucene JSON query without converting the stored DSL to text', () => {
      const query = {
        language: 'lucene' as const,
        expression: '{"term":{"extension":"png"}}',
      };
      const { attributes, references } = transformDiscoverSessionIn({
        ...apiData,
        tabs: [{ ...classicApiTab, query }],
      });
      const { kibanaSavedObjectMeta } = attributes.tabs[0].attributes;

      expect(parseSearchSourceJSON(kibanaSavedObjectMeta.searchSourceJSON).query).toEqual({
        language: 'lucene',
        query: { term: { extension: 'png' } },
      });

      const { sessionState } = transformDiscoverSessionOut(attributes, references);
      expect(sessionState.tabs[0]).toHaveProperty('query', query);
    });

    it('migrates legacy pinned filters to app filters on read', () => {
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
      const appFilter = {
        meta: { index: 'foreign-data-view', type: FILTERS.EXISTS, key: 'bytes' },
        query: { exists: { field: 'bytes' } },
        $state: { store: FilterStateStore.APP_STATE },
      };
      const searchSourceJSON = JSON.stringify({
        index: 'logs-data-view',
        query: { language: 'kuery', query: '' },
        filter: [pinnedFilter, appFilter],
      });
      const [classicTab] = discoverSessionAttributes.tabs;
      const storedTab = {
        ...classicTab,
        attributes: { ...classicTab.attributes, kibanaSavedObjectMeta: { searchSourceJSON } },
      };

      // Both conditions remain available, without exposing the legacy pin marker.
      const { sessionState, warnings } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [storedTab],
      });
      const expectedApiFilters = [
        {
          type: 'condition',
          condition: { field: 'service.name', operator: 'is', value: 'checkout', negate: true },
          data_view_id: 'logs-data-view',
          disabled: true,
          negate: true,
          label: 'Saved condition',
        },
        {
          type: 'condition',
          condition: { field: 'bytes', operator: 'exists' },
          data_view_id: 'foreign-data-view',
        },
      ];

      expect(warnings).toEqual([]);
      expect(sessionState.tabs[0]).toMatchObject({ filters: expectedApiFilters });
      const internalSession = transformInternalDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [storedTab],
      }).sessionState;
      expect(internalSession.tabs[0]).toMatchObject({ filters: expectedApiFilters });
      expect(discoverSessionApiDataSchema.parse(sessionState)).toEqual(sessionState);

      const { attributes, references } = transformDiscoverSessionIn(sessionState);
      const restoredSearchSource = injectReferences(
        parseSearchSourceJSON(attributes.tabs[0].attributes.kibanaSavedObjectMeta.searchSourceJSON),
        references
      );

      expect(restoredSearchSource.filter).toMatchObject([
        { meta: pinnedFilter.meta, query: pinnedFilter.query },
        { meta: appFilter.meta, query: appFilter.query },
      ]);
      expect(restoredSearchSource.filter?.map((filter) => filter.$state)).toEqual([
        undefined,
        undefined,
      ]);
      expect(transformDiscoverSessionOut(attributes, references).sessionState).toEqual(
        sessionState
      );

      // Reading the session does not change the source document.
      expect(storedTab.attributes.kibanaSavedObjectMeta.searchSourceJSON).toBe(searchSourceJSON);
      const [panelTab] = fromStoredSearchEmbeddableByValue(
        toByValuePanelState(storedTab.attributes)
      ).tabs;
      expect(panelTab).toMatchObject({
        filters: [expectedApiFilters[1]],
      });
    });

    it('round-trips validated fixture API data through persistence without warnings', () => {
      // Include request validation and defaults, as POST and PUT do before calling the service.
      const request = discoverSessionApiDataSchema.parse(discoverSessionApiData);
      const { attributes, references } = transformDiscoverSessionIn(request);
      const { sessionState, warnings } = transformDiscoverSessionOut(attributes, references);
      const roundTripped = discoverSessionApiDataSchema.parse(sessionState);

      expect(sessionState).toEqual(discoverSessionApiData);
      expect(roundTripped).toStrictEqual(request);
      expect(warnings).toEqual([]);
    });

    it('applies request defaults without changing authored values during persistence', () => {
      const input: DiscoverSessionApiDataInput = {
        title: 'Session with omitted defaults',
        tags: [],
        tabs: [
          {
            id: 'classic',
            label: 'Classic',
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-data-view' },
            column_order: ['message'],
            row_height: 'auto',
            sample_size: 250,
            hide_chart: true,
          },
          {
            id: 'esql',
            label: 'ES|QL',
            data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'FROM logs-*' },
            column_order: [],
            control_panels: [
              {
                id: 'service',
                type: ESQL_CONTROL,
                config: {
                  control_type: 'STATIC_VALUES',
                  variable_name: 'service',
                  variable_type: 'values',
                  available_options: ['api', 'web'],
                  selected_options: ['web'],
                  single_select: true,
                },
              },
            ],
          },
        ],
      };
      const request = discoverSessionApiDataSchema.parse(input);
      const { attributes, references } = transformDiscoverSessionIn(request);
      const { sessionState, warnings } = transformDiscoverSessionOut(attributes, references);

      expect(request).toMatchObject({
        description: '',
        tabs: [
          {
            filters: [],
            sort: [],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            hide_chart: true,
            hide_table: false,
          },
          {
            sort: [],
            hide_chart: false,
            hide_table: false,
            control_panels: [{ width: 'medium', grow: false }],
          },
        ],
      });
      expect(sessionState).toStrictEqual(request);
      expect(discoverSessionApiDataSchema.parse(sessionState)).toStrictEqual(request);
      expect(attributes.tabs[0].attributes.rowHeight).toBe(-1);
      expect(warnings).toEqual([]);
    });

    it('round-trips fixture saved object attributes through API', () => {
      const { sessionState: apiDataFromStored } =
        transformDiscoverSessionOut(discoverSessionAttributes);
      const { attributes, references } = transformDiscoverSessionIn(apiDataFromStored);
      const { sessionState: roundTripped } = transformDiscoverSessionOut(attributes, references);

      expect(apiDataFromStored).toEqual(discoverSessionApiData);
      expect(roundTripped).toEqual(discoverSessionApiData);
      expect(references).toEqual([]);
    });

    it('preserves saved metrics tab state through an API read and write', () => {
      const [, esqlTab] = discoverSessionAttributes.tabs;
      // Required keeps this test up to date when we add new saved fields, even optional ones.
      // Give them real values so we catch any fields we forget to map in the transforms.
      const savedTabTypeState: Required<DiscoverSessionTabTypeState> = {
        type: DiscoverTabType.Metrics,
        dimensions: ['host.name', 'service.name'],
        searchTerm: 'cpu',
        counterAggregation: 'max',
        gaugeAggregation: 'min',
        histogramPercentile: 'p99',
        gridSortField: 'recency',
        gridSortDirection: 'desc',
        histogramVisualization: 'lnsHeatmap',
      };
      const savedMetricsSession = {
        ...discoverSessionAttributes,
        tabs: [
          {
            ...esqlTab,
            attributes: {
              ...esqlTab.attributes,
              tabTypeState: savedTabTypeState,
            },
          },
        ],
      };

      const { sessionState } = transformDiscoverSessionOut(savedMetricsSession);

      expect(sessionState.tabs[0]).toMatchObject({
        type: DiscoverTabType.Metrics,
        dimensions: ['host.name', 'service.name'],
        search_term: 'cpu',
        counter_aggregation: 'max',
        gauge_aggregation: 'min',
        histogram_percentile: 'p99',
        histogram_visualization: 'lnsHeatmap',
        grid_sort_field: 'recency',
        grid_sort_direction: 'desc',
      });

      expect(sessionState.tabs[0]).not.toHaveProperty('tabTypeState');

      const { attributes: writtenBack } = transformDiscoverSessionIn(
        discoverSessionApiDataSchema.parse(sessionState)
      );

      expect(writtenBack.tabs[0].attributes.tabTypeState).toEqual(savedTabTypeState);
    });

    it('ignores saved metrics state on a classic tab while preserving its classic settings', () => {
      const [classicTab, metricsTab] = discoverSessionAttributes.tabs;

      const { sessionState } = transformDiscoverSessionOut({
        ...discoverSessionAttributes,
        tabs: [
          {
            ...classicTab,
            attributes: {
              ...classicTab.attributes,
              tabTypeState: metricsTab.attributes.tabTypeState,
            },
          },
        ],
      });

      expect(sessionState.tabs).toStrictEqual([discoverSessionApiData.tabs[0]]);

      const { attributes: writtenBack } = transformDiscoverSessionIn(
        discoverSessionApiDataSchema.parse(sessionState)
      );

      expect(writtenBack.tabs[0].attributes.tabTypeState).toBeUndefined();
    });

    it('round-trips fixture saved object attributes preserving API-representable persistence values', () => {
      const reverted = transformDiscoverSessionIn(
        transformDiscoverSessionOut(discoverSessionAttributes).sessionState
      ).attributes;
      const expected = transformDiscoverSessionIn(discoverSessionApiData).attributes;

      // `controlGroupJson` is a serialized string whose key order isn't guaranteed,
      // so ignore it on each tab for the structural comparison.
      const omitTabsControlGroupJson = (attributes: typeof reverted) => ({
        ...attributes,
        tabs: attributes.tabs.map(({ attributes: { controlGroupJson, ...tabAttrs }, ...tab }) => ({
          ...tab,
          attributes: tabAttrs,
        })),
      });

      expect(omitTabsControlGroupJson(reverted)).toEqual(omitTabsControlGroupJson(expected));
      expect(reverted.tabs[0].attributes.controlGroupJson).toBeUndefined();
      // Order of the control group JSON is not guaranteed, so we need to parse it and compare the objects
      expect(JSON.parse(reverted.tabs[1].attributes.controlGroupJson!)).toEqual(
        JSON.parse(expected.tabs[1].attributes.controlGroupJson!)
      );
      expect(reverted.tabs[1].attributes.usesAdHocDataView).toBe(false);
    });
  });

  it('round-trips API data and preserves semantic values', () => {
    const { attributes, references } = transformDiscoverSessionIn(apiData);
    const { sessionState: roundTripped } = transformDiscoverSessionOut(attributes, references);
    const reverted = transformDiscoverSessionIn(roundTripped);

    expect(roundTripped).toMatchObject(apiData);
    expect(roundTripped.tabs[0]).toMatchObject({
      column_order: [],
    });
    expect(roundTripped.tabs[1]).toMatchObject({
      column_order: [],
      control_panels: [
        {
          width: 'medium',
          grow: false,
        },
      ],
    });

    expect(roundTripped.tabs[0].density).toBeUndefined();
    expect(roundTripped.tabs[0].header_row_height).toBeUndefined();
    expect(roundTripped.tabs[1].density).toBeUndefined();
    expect(roundTripped.tabs[1].header_row_height).toBeUndefined();
    expect(reverted.attributes.tabs[0].attributes.density).toBeUndefined();
    expect(reverted.attributes.tabs[0].attributes.headerRowHeight).toBeUndefined();
    expect(reverted.attributes.tabs[1].attributes.density).toBeUndefined();
    expect(reverted.attributes.tabs[1].attributes.headerRowHeight).toBeUndefined();
    expect(reverted.attributes.tabs[0].attributes.visContext).toEqual({
      suggestionType: UnifiedHistogramSuggestionType.histogramForDataView,
      requestData: {
        dataViewId: 'logs-data-view',
        timeInterval: 'h',
        breakdownField: 'host.name',
      },
      attributes: {
        visualizationType: 'lnsXY',
        state: { foo: 'bar' },
      },
    });
    // Order of the control group JSON is not guaranteed, so we need to parse it and compare the objects
    expect(JSON.parse(reverted.attributes.tabs[1].attributes.controlGroupJson!)).toEqual(
      expectedControlGroup
    );
    expect(reverted.references).toEqual(references);
  });
});
