/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Filter } from '@kbn/es-query';
import type { IndexPattern, IndexPatternField } from '../types';
import { injectPanelQueryIntoEsql } from './inject_panel_query_into_esql';

const createIndexPattern = ({
  fields = [],
}: {
  fields?: IndexPatternField[];
} = {}): IndexPattern =>
  ({
    id: 'logs',
    title: 'logs-*',
    timeFieldName: '@timestamp',
    fields,
    getFieldByName: (name: string) => fields.find((field) => field.name === name),
  }) as IndexPattern;

const baseQuery =
  'FROM logs-* | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)';

const phraseFilter = {
  meta: { index: 'logs', key: 'host.name', type: 'phrase', disabled: false },
  query: { match_phrase: { 'host.name': 'web-1' } },
} as Filter;

const customFilter = {
  meta: { index: 'logs', type: 'custom', disabled: false },
  query: { bool: { filter: [{ term: { 'host.name': 'web-1' } }] } },
} as Filter;

const withDisabled = (filter: Filter): Filter =>
  ({ ...filter, meta: { ...filter.meta, disabled: true } }) as Filter;

const runtimeField = {
  name: 'runtime_host',
  type: 'string',
  runtime: true,
} as IndexPatternField;

const scriptedField = {
  name: 'scripted_host',
  type: 'string',
  scripted: true,
} as IndexPatternField;

const runtimePhraseFilter = {
  meta: { index: 'logs', key: 'runtime_host', type: 'phrase', disabled: false },
  query: { match_phrase: { runtime_host: 'web-1' } },
} as Filter;

describe('injectPanelQueryIntoEsql', () => {
  it('returns the ES|QL unchanged when the panel query is missing', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it('returns the ES|QL unchanged when the panel query is empty or whitespace', () => {
    const indexPattern = createIndexPattern();
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: '', language: 'kuery' },
        indexPattern,
      })
    ).toEqual({ success: true, esql: baseQuery });
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: '   ', language: 'kuery' },
        indexPattern,
      })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it('injects a KQL panel query after the source command', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'host.name : "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern(),
      })
    ).toEqual({
      success: true,
      esql: 'FROM logs-*\n| WHERE KQL("""host.name : "web-1"""") | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)',
    });
  });

  it('injects a Lucene panel query after the source command', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'host:"web-1"', language: 'lucene' },
        indexPattern: createIndexPattern(),
      })
    ).toEqual({
      success: true,
      esql: 'FROM logs-*\n| WHERE QSTR("""host:\\"web-1\\"""") | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)',
    });
  });

  it('injects filter pills after the source command', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [phraseFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({
      success: true,
      esql: 'FROM logs-*\n| WHERE `host.name` : "web-1" | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)',
    });
  });

  it('injects panel query and filter pills together', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'agent.name : "firefox"', language: 'kuery' },
        filters: [phraseFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({
      success: true,
      esql: 'FROM logs-*\n| WHERE KQL("""agent.name : "firefox"""") AND `host.name` : "web-1" | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)',
    });
  });

  it('rejects filter pills that cannot be translated to ES|QL', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [customFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: false, reason: 'filters_not_convertible' });
  });

  it('rejects a phrase filter pill on a runtime field', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [runtimePhraseFilter],
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'filters_data_view_only_field_not_supported' });
  });

  it('rejects an exists filter pill on a scripted field', () => {
    const existsFilter = {
      meta: { index: 'logs', type: 'exists', disabled: false },
      query: { exists: { field: 'scripted_host' } },
    } as Filter;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [existsFilter],
        indexPattern: createIndexPattern({ fields: [scriptedField] }),
      })
    ).toEqual({ success: false, reason: 'filters_data_view_only_field_not_supported' });
  });

  it('rejects a combined filter pill containing a pill on a runtime field', () => {
    const combinedFilter = {
      meta: {
        index: 'logs',
        type: 'combined',
        disabled: false,
        relation: 'AND',
        params: [
          {
            meta: { index: 'logs', key: 'runtime_host', type: 'phrase' },
            query: { match_phrase: { runtime_host: 'web-1' } },
          },
        ],
      },
      query: { bool: { filter: [{ match_phrase: { runtime_host: 'web-1' } }] } },
    } as Filter;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [combinedFilter],
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'filters_data_view_only_field_not_supported' });
  });

  it('does not block on a disabled filter pill on a runtime field', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [withDisabled(runtimePhraseFilter)],
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it('injects a filter pill on a mapped field when the data view has unrelated runtime fields', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [phraseFilter],
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({
      success: true,
      esql: 'FROM logs-*\n| WHERE `host.name` : "web-1" | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)',
    });
  });

  it('does not block on disabled filter pills, which are never inlined', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [withDisabled(phraseFilter)],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it('does not block on a disabled filter pill that would be untranslatable if enabled', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [withDisabled(customFilter)],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it('rejects a non-empty panel query in an unsupported language', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'a = 1', language: 'sql' as 'kuery' },
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: false, reason: 'query_not_convertible' });
  });

  it('rejects a KQL panel query that references a runtime field', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'runtime_host : "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'data_view_only_field_not_supported' });
  });

  it('rejects a Lucene panel query that references a scripted field', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'scripted_host:web-1', language: 'lucene' },
        indexPattern: createIndexPattern({ fields: [scriptedField] }),
      })
    ).toEqual({ success: false, reason: 'data_view_only_field_not_supported' });
  });
});
