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

describe('injectPanelQueryIntoEsql', () => {
  it('returns the ES|QL unchanged when the panel query is missing', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery, untranslatableFilters: [] });
  });

  it('returns the ES|QL unchanged when the panel query is empty or whitespace', () => {
    const indexPattern = createIndexPattern();
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: '', language: 'kuery' },
        indexPattern,
      })
    ).toEqual({ success: true, esql: baseQuery, untranslatableFilters: [] });
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: '   ', language: 'kuery' },
        indexPattern,
      })
    ).toEqual({ success: true, esql: baseQuery, untranslatableFilters: [] });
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
      untranslatableFilters: [],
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
      untranslatableFilters: [],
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
      untranslatableFilters: [],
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
      untranslatableFilters: [],
    });
  });

  it('rejects filter pills that cannot be translated to ES|QL', () => {
    const customFilter = {
      meta: { index: 'logs', type: 'custom', disabled: false },
      query: { bool: { filter: [{ term: { 'host.name': 'web-1' } }] } },
    } as Filter;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [customFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: false, reason: 'filters_not_convertible' });
  });

  it('does not block on disabled filter pills, which are never inlined', () => {
    const disabledFilter = {
      ...phraseFilter,
      meta: { ...phraseFilter.meta, disabled: true },
    } as Filter;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [disabledFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery, untranslatableFilters: [] });
  });

  it('does not block on a disabled filter pill that would be untranslatable if enabled', () => {
    const disabledCustomFilter = {
      meta: { index: 'logs', type: 'custom', disabled: true },
      query: { bool: { filter: [{ term: { 'host.name': 'web-1' } }] } },
    } as Filter;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: undefined,
        filters: [disabledCustomFilter],
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, esql: baseQuery, untranslatableFilters: [] });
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
    const runtimeField = {
      name: 'runtime_host',
      type: 'string',
      runtime: true,
    } as IndexPatternField;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'runtime_host : "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'data_view_only_field_not_supported' });
  });

  it('rejects a Lucene panel query that references a scripted field', () => {
    const scriptedField = {
      name: 'scripted_host',
      type: 'string',
      scripted: true,
    } as IndexPatternField;
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'scripted_host:web-1', language: 'lucene' },
        indexPattern: createIndexPattern({ fields: [scriptedField] }),
      })
    ).toEqual({ success: false, reason: 'data_view_only_field_not_supported' });
  });
});
