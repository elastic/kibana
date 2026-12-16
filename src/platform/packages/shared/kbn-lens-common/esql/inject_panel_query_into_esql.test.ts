/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Query } from '@kbn/es-query';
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

describe('injectPanelQueryIntoEsql', () => {
  it.each<[string, Query | undefined]>([
    ['missing', undefined],
    ['empty', { query: '', language: 'kuery' }],
    ['whitespace', { query: '   ', language: 'kuery' }],
  ])('returns the ES|QL unchanged when the panel query is %s', (_, panelQuery) => {
    expect(
      injectPanelQueryIntoEsql({ esql: baseQuery, panelQuery, indexPattern: createIndexPattern() })
    ).toEqual({ success: true, esql: baseQuery });
  });

  it.each<[string, Query, string]>([
    ['KQL', { query: 'host.name : "web-1"', language: 'kuery' }, `KQL("""host.name : "web-1"""")`],
    ['Lucene', { query: 'host:"web-1"', language: 'lucene' }, `QSTR("""host:\\"web-1\\"""")`],
  ])('injects a %s panel query after the source command', (_, panelQuery, where) => {
    expect(
      injectPanelQueryIntoEsql({ esql: baseQuery, panelQuery, indexPattern: createIndexPattern() })
    ).toEqual({
      success: true,
      esql: `FROM logs-*\n| WHERE ${where} | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS count = COUNT(*)`,
    });
  });

  it('rejects a non-empty panel query in an unsupported language', () => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query: 'a = 1', language: 'sql' as 'kuery' },
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: false, reason: 'panel_query_not_convertible' });
  });

  it.each<[string, string]>([
    ['a trailing wildcard', 'runtime_*: "web-1"'],
    ['a wildcard in the middle', 'run*host: "web-1"'],
    ['a lone wildcard', '*: "web-1"'],
  ])('rejects a KQL panel query with %s that matches a data view only field', (_, query) => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery: { query, language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });

  it('injects a KQL panel query whose wildcard field does not match a data view only field', () => {
    const result = injectPanelQueryIntoEsql({
      esql: baseQuery,
      panelQuery: { query: 'host.*: "web-1"', language: 'kuery' },
      indexPattern: createIndexPattern({ fields: [runtimeField] }),
    });

    expect(result.success).toBe(true);
    expect(result.success && result.esql).toContain('KQL(');
  });

  it.each<[string, Query, IndexPatternField]>([
    ['KQL', { query: 'runtime_host : "web-1"', language: 'kuery' }, runtimeField],
    ['Lucene', { query: 'scripted_host:web-1', language: 'lucene' }, scriptedField],
  ])('rejects a %s panel query that references a data view only field', (_, panelQuery, field) => {
    expect(
      injectPanelQueryIntoEsql({
        esql: baseQuery,
        panelQuery,
        indexPattern: createIndexPattern({ fields: [field] }),
      })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });
});
