/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  EsqlEventAnnotationConfig,
  PointInTimeEventAnnotationConfig,
  QueryPointEventAnnotationConfig,
} from '@kbn/event-annotation-common';
import {
  ANNOTATION_CONVERSION_RUNTIME_FIELD,
  ANNOTATION_CONVERSION_SCRIPTED_FIELD,
  ANNOTATION_CONVERSION_TIME_FIELD,
  buildAnnotationConversionCases,
  buildAnnotationNonConvertibleCases,
  type AnnotationConversionInput,
} from '@kbn/lens-test-helpers';
import type { Filter, Query } from '@kbn/es-query';
import type { IndexPattern, IndexPatternField, IndexPatternMap } from '../types';
import { convertQueryAnnotationsToEsql } from './convert_annotations_to_esql';

const createIndexPattern = ({
  id,
  title,
  timeFieldName,
  fields = [],
}: {
  id: string;
  title: string;
  timeFieldName: string;
  fields?: IndexPatternField[];
}): IndexPattern =>
  ({
    id,
    title,
    timeFieldName,
    fields,
    getFieldByName: (name: string) => fields.find((field) => field.name === name),
  }) as IndexPattern;

const indexPatterns = {
  logs: createIndexPattern({ id: 'logs', title: 'logs-*', timeFieldName: '@timestamp' }),
} as IndexPatternMap;

const manualAnnotation: PointInTimeEventAnnotationConfig = {
  id: 'manual',
  type: 'manual',
  key: { type: 'point_in_time', timestamp: '2026-01-01T00:00:00Z' },
  label: 'Release',
};

const queryAnnotation: QueryPointEventAnnotationConfig = {
  id: 'deployments',
  type: 'query',
  filter: { type: 'kibana_query', query: 'event.action: "deploy"', language: 'kuery' },
  timeField: 'event.created',
  textField: 'service.version',
  textVisibility: true,
  extraFields: ['service.name', 'service.version'],
  key: { type: 'point_in_time' },
  label: 'Deployments',
  color: '#E7664C',
  icon: 'flag',
  lineStyle: 'dashed',
  lineWidth: 2,
  isHidden: false,
};

const annotationLayer = (annotations: unknown[], overrides = {}) => ({
  layerId: 'annotations',
  layerType: 'annotations',
  indexPatternId: 'logs',
  ignoreGlobalFilters: true,
  annotations,
  ...overrides,
});

describe('convertQueryAnnotationsToEsql', () => {
  it('converts query annotations and keeps other layers and manual annotations unchanged', () => {
    const dataLayer = { layerId: 'data', layerType: 'data' };
    const state = {
      legend: {},
      layers: [dataLayer, annotationLayer([manualAnnotation, queryAnnotation])],
    };

    expect(convertQueryAnnotationsToEsql(state, indexPatterns)).toEqual({
      ok: true,
      state: {
        legend: {},
        layers: [
          dataLayer,
          annotationLayer([
            manualAnnotation,
            {
              id: 'deployments',
              type: 'esql',
              key: { type: 'point_in_time' },
              query: {
                esql: 'FROM logs-* | WHERE KQL("""event.action: "deploy"""") | KEEP `event.created`, `service.version`, `service.name` | SORT `event.created` DESC | LIMIT 1000',
              },
              timeField: 'event.created',
              timeColumn: 'event.created',
              textColumn: 'service.version',
              extraColumns: ['service.name', 'service.version'],
              label: 'Deployments',
              color: '#E7664C',
              icon: 'flag',
              lineStyle: 'dashed',
              lineWidth: 2,
              textVisibility: true,
              isHidden: false,
            },
          ]),
        ],
      },
    });
  });

  it('does not carry over unknown properties of the query annotation', () => {
    const state = {
      layers: [annotationLayer([{ ...queryAnnotation, futureQueryOnlyProp: 'x' }])],
    };

    const result = convertQueryAnnotationsToEsql(state, indexPatterns);

    expect(result).toEqual({ ok: true, state: expect.anything() });
    const [layer] = (result as { state: { layers: Array<{ annotations: object[] }> } }).state
      .layers;
    expect(layer.annotations[0]).not.toHaveProperty('futureQueryOnlyProp');
  });

  it.each([
    [
      'its data view is not loaded',
      annotationLayer([queryAnnotation], { indexPatternId: 'missing' }),
      'data_view_not_found',
    ],
    [
      'no time field can be resolved',
      annotationLayer([{ ...queryAnnotation, timeField: undefined }], { indexPatternId: 'noTime' }),
      'time_field_not_found',
    ],
  ])('rejects a layer when %s', (_, layer, reason) => {
    const patterns = {
      ...indexPatterns,
      noTime: { id: 'noTime', title: 'no-time' } as IndexPattern,
    };
    expect(convertQueryAnnotationsToEsql({ layers: [layer] }, patterns)).toEqual({
      ok: false,
      reason,
    });
  });

  it('reports a filter in an unsupported query language as not convertible', () => {
    const layer = annotationLayer([
      { ...queryAnnotation, filter: { type: 'kibana_query', query: 'a = 1', language: 'sql' } },
    ]);
    expect(convertQueryAnnotationsToEsql({ layers: [layer] }, indexPatterns)).toEqual({
      ok: false,
      reason: 'filter_not_convertible',
    });
  });

  it('converts layers that apply global filters and keeps the setting, since ES|QL annotations apply them too', () => {
    const state = {
      layers: [annotationLayer([queryAnnotation], { ignoreGlobalFilters: false })],
    };

    const result = convertQueryAnnotationsToEsql(state, indexPatterns);

    expect(result).toEqual({ ok: true, state: expect.anything() });
    const [layer] = (result as { state: { layers: Array<{ ignoreGlobalFilters: boolean }> } }).state
      .layers;
    expect(layer.ignoreGlobalFilters).toBe(false);
  });

  it('accepts manual-only layers that apply global filters', () => {
    const state = { layers: [annotationLayer([manualAnnotation], { ignoreGlobalFilters: false })] };
    expect(convertQueryAnnotationsToEsql(state, indexPatterns)).toEqual({ ok: true, state });
  });
});

describe('convertQueryAnnotationsToEsql with the panel query and filter pills', () => {
  const field = (name: string, extra = {}) =>
    ({ name, type: 'string', ...extra }) as IndexPatternField;
  const panelIndexPatterns = {
    logs: createIndexPattern({
      id: 'logs',
      title: 'logs-*',
      timeFieldName: '@timestamp',
      fields: [field('service.name'), field('runtime_host', { runtime: true })],
    }),
    other: createIndexPattern({
      id: 'other',
      title: 'other-*',
      timeFieldName: '@timestamp',
      fields: [field('service.name'), field('host.name')],
    }),
  } as IndexPatternMap;
  const pill = (key: string, value: string): Filter => ({
    meta: { key },
    query: { match_phrase: { [key]: value } },
  });
  const panelQuery: Query = { query: 'event.kind : "alert"', language: 'kuery' };
  const serviceAnnotation = { ...queryAnnotation, textVisibility: false, extraFields: [] };
  const KEEP = 'KEEP `event.created` | SORT `event.created` DESC | LIMIT 1000';
  const getEsql = (result: ReturnType<typeof convertQueryAnnotationsToEsql>): string[] => {
    const { layers } = (
      result as { state: { layers: Array<{ annotations: EsqlEventAnnotationConfig[] }> } }
    ).state;
    return layers.flatMap((layer) => layer.annotations.map(({ query }) => query.esql));
  };
  const convert = (
    layer: ReturnType<typeof annotationLayer>,
    panelScope: Parameters<typeof convertQueryAnnotationsToEsql>[2]
  ) => convertQueryAnnotationsToEsql({ layers: [layer] }, panelIndexPatterns, panelScope);

  it('adds the panel query and pills to a layer that uses global filters', () => {
    const result = convert(annotationLayer([serviceAnnotation], { ignoreGlobalFilters: false }), {
      panelQuery,
      panelFilters: [pill('service.name', 'api')],
    });

    expect(getEsql(result)).toEqual([
      `FROM logs-* | WHERE (KQL("""event.kind : "alert"""")) AND (\`service.name\` : "api") | WHERE KQL("""event.action: "deploy"""") | ${KEEP}`,
    ]);
  });

  it('treats a layer without the setting as using global filters, as the layer settings do', () => {
    const { ignoreGlobalFilters, ...layerWithoutSetting } = annotationLayer([serviceAnnotation]);

    const result = convert(layerWithoutSetting as ReturnType<typeof annotationLayer>, {
      panelFilters: [pill('service.name', 'api')],
    });

    expect(getEsql(result)).toEqual([
      `FROM logs-* | WHERE \`service.name\` : "api" | WHERE KQL("""event.action: "deploy"""") | ${KEEP}`,
    ]);
  });

  it('does not add the panel query and pills to a layer that ignores global filters', () => {
    const result = convert(annotationLayer([serviceAnnotation], { ignoreGlobalFilters: true }), {
      panelQuery,
      panelFilters: [pill('runtime_host', 'web-1')],
    });

    expect(getEsql(result)).toEqual([
      `FROM logs-* | WHERE KQL("""event.action: "deploy"""") | ${KEEP}`,
    ]);
  });

  it('ignores disabled pills', () => {
    const disabled = {
      ...pill('runtime_host', 'web-1'),
      meta: { key: 'runtime_host', disabled: true },
    };

    const result = convert(annotationLayer([serviceAnnotation], { ignoreGlobalFilters: false }), {
      panelFilters: [disabled],
    });

    expect(getEsql(result)).toEqual([
      `FROM logs-* | WHERE KQL("""event.action: "deploy"""") | ${KEEP}`,
    ]);
  });

  it('matches the whole phrase of a text field that only the full data view of the layer lists', () => {
    const result = convert(
      annotationLayer([serviceAnnotation], { ignoreGlobalFilters: false, indexPatternId: 'other' }),
      {
        panelFilters: [pill('host.name', 'web 1')],
        dataViewFields: {
          other: { getByName: () => ({ esTypes: ['text'] }) },
          // The data view of the data layer does not decide the annotation layer
          logs: { getByName: () => undefined },
        },
      }
    );

    expect(getEsql(result)).toEqual([
      `FROM other-* | WHERE MATCH_PHRASE(\`host.name\`, "web 1") | WHERE KQL("""event.action: "deploy"""") | ${KEEP}`,
    ]);
  });

  it.each<[string, Parameters<typeof convert>[1], string]>([
    [
      'a pill on a runtime field',
      { panelFilters: [pill('runtime_host', 'web-1')] },
      'panel_filter_data_view_only_field_not_supported',
    ],
    [
      'a pill on a field that the data view of the layer does not have',
      { panelFilters: [pill('host.name', 'web-1')] },
      'panel_filter_field_not_found',
    ],
    [
      'a pill that ES|QL cannot express',
      { panelFilters: [{ meta: { type: 'custom' }, query: { bool: { must: [] } } }] },
      'panel_filter_not_convertible',
    ],
    [
      'a panel query on a runtime field',
      { panelQuery: { query: 'runtime_host : "web-1"', language: 'kuery' } },
      'panel_query_data_view_only_field_not_supported',
    ],
    [
      'a panel query in an unsupported language',
      { panelQuery: { query: 'a = 1', language: 'sql' } },
      'panel_query_not_convertible',
    ],
  ])('fails for %s on a layer that uses global filters', (_, panelScope, reason) => {
    expect(
      convert(annotationLayer([serviceAnnotation], { ignoreGlobalFilters: false }), panelScope)
    ).toEqual({ ok: false, reason });
  });

  it('does not fail for a layer that ignores global filters, or has no query annotation', () => {
    const panelScope = { panelFilters: [pill('runtime_host', 'web-1')] };

    expect(convert(annotationLayer([serviceAnnotation]), panelScope)).toEqual({
      ok: true,
      state: expect.anything(),
    });
    const manualLayer = annotationLayer([manualAnnotation], { ignoreGlobalFilters: false });
    expect(convert(manualLayer, panelScope)).toEqual({
      ok: true,
      state: { layers: [manualLayer] },
    });
  });
});

// Same index the Scout API layer binds, so unit and API layers pin the exact same queries.
const MATRIX_INDEX = 'logstash-*';

describe('convertQueryAnnotationsToEsql Lucene filters on data view only fields', () => {
  const runtimeHostPatterns = {
    logs: createIndexPattern({
      id: 'logs',
      title: 'logs-*',
      timeFieldName: '@timestamp',
      fields: [{ name: 'host', runtime: true } as IndexPatternField],
    }),
  } as IndexPatternMap;
  const convertLuceneFilter = (query: string) =>
    convertQueryAnnotationsToEsql(
      {
        layers: [
          annotationLayer([
            {
              ...queryAnnotation,
              timeField: '@timestamp',
              textField: undefined,
              extraFields: [],
              filter: { type: 'kibana_query', query, language: 'lucene' },
            },
          ]),
        ],
      },
      runtimeHostPatterns
    );

  it('does not convert when the filter references the field', () => {
    expect(convertLuceneFilter('host:web-1')).toEqual({
      ok: false,
      reason: 'data_view_only_field_not_supported',
    });
  });

  it('also does not convert when the field name only appears inside another token', () => {
    // Known limitation: substring matching is conservative without a Lucene field extractor.
    expect(convertLuceneFilter('hostname:web-1').ok).toBe(false);
  });

  it('converts when the filter does not contain the field name', () => {
    expect(convertLuceneFilter('service.name:web-1').ok).toBe(true);
  });
});

describe('annotation conversion case matrix (query assertions)', () => {
  const matrixIndexPatterns = {
    logstash: createIndexPattern({
      id: 'logstash',
      title: MATRIX_INDEX,
      timeFieldName: ANNOTATION_CONVERSION_TIME_FIELD,
      fields: [
        { name: ANNOTATION_CONVERSION_RUNTIME_FIELD, runtime: true } as IndexPatternField,
        { name: ANNOTATION_CONVERSION_SCRIPTED_FIELD, scripted: true } as IndexPatternField,
      ],
    }),
  } as IndexPatternMap;

  const convertMatrixAnnotation = ({
    filter,
    extraFields,
    ...annotation
  }: AnnotationConversionInput) =>
    convertQueryAnnotationsToEsql(
      {
        layers: [
          annotationLayer(
            [
              {
                id: 'annotation',
                type: 'query',
                key: { type: 'point_in_time' },
                label: 'Annotation',
                ...annotation,
                ...(filter ? { filter: { type: 'kibana_query', ...filter } } : {}),
                ...(extraFields ? { extraFields: [...extraFields] } : {}),
              },
            ],
            { indexPatternId: 'logstash' }
          ),
        ],
      },
      matrixIndexPatterns
    );

  for (const conversionCase of buildAnnotationConversionCases({ index: MATRIX_INDEX })) {
    it(`converts: ${conversionCase.description}`, () => {
      const conversion = convertMatrixAnnotation(conversionCase.annotation);
      if (!conversion.ok) {
        throw new Error(`Expected a conversion, got: ${conversion.reason}`);
      }
      const state = conversion.state as {
        layers: Array<{ annotations: EsqlEventAnnotationConfig[] }>;
      };
      const [converted] = state.layers[0].annotations;

      expect(converted.query.esql).toBe(conversionCase.expectedEsql);
      expect(converted.timeColumn).toBe(conversionCase.expectedTimeColumn);
      expect(converted.timeField).toBe(conversionCase.expectedTimeColumn);
      expect(converted.textColumn).toBe(conversionCase.expectedTextColumn);
      expect(converted.extraColumns).toEqual(conversionCase.expectedExtraColumns);
    });
  }

  for (const nonConvertibleCase of buildAnnotationNonConvertibleCases()) {
    it(`does not convert: ${nonConvertibleCase.description}`, () => {
      expect(convertMatrixAnnotation(nonConvertibleCase.annotation).ok).toBe(false);
    });
  }
});
