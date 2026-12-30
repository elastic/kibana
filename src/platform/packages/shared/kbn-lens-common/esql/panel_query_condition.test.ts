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
import { getPanelQueryCondition } from './panel_query_condition';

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

describe('getPanelQueryCondition', () => {
  it.each<[string, Query | undefined]>([
    ['missing', undefined],
    ['empty', { query: '', language: 'kuery' }],
    ['whitespace', { query: '   ', language: 'kuery' }],
  ])('returns no condition when the panel query is %s', (_, panelQuery) => {
    expect(getPanelQueryCondition({ panelQuery, indexPattern: createIndexPattern() })).toEqual({
      success: true,
    });
  });

  it.each<[string, Query, string]>([
    ['KQL', { query: 'host.name : "web-1"', language: 'kuery' }, `KQL("""host.name : "web-1"""")`],
    ['Lucene', { query: 'host:"web-1"', language: 'lucene' }, `QSTR("""host:\\"web-1\\"""")`],
  ])('returns the condition of a %s panel query', (_, panelQuery, condition) => {
    expect(getPanelQueryCondition({ panelQuery, indexPattern: createIndexPattern() })).toEqual({
      success: true,
      condition,
    });
  });

  it('rejects a non-empty panel query in an unsupported language', () => {
    expect(
      getPanelQueryCondition({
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
      getPanelQueryCondition({
        panelQuery: { query, language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });

  it('accepts a KQL panel query whose wildcard field does not match a data view only field', () => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query: 'host.*: "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: true, condition: expect.stringContaining('KQL(') });
  });

  it.each<[string, string]>([
    ['match-all', '*:*'],
    ['negated match-all', 'not *:*'],
    ['match-all next to a regular field', 'extension : "css" or *:*'],
  ])(
    'accepts a KQL panel query with %s even when the data view has a runtime field',
    (_, query) => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query, language: 'kuery' },
          indexPattern: createIndexPattern({ fields: [runtimeField] }),
        })
      ).toEqual({ success: true, condition: expect.stringContaining('KQL(') });
    }
  );

  it.each<[string, string]>([
    ['a term', 'css'],
    ['a quoted phrase', '"css"'],
    ['a wildcard term', 'css*'],
    ['a term next to a field', 'extension : "css" or css'],
    ['a negated term', 'not css'],
  ])(
    'rejects a KQL panel query with free text (%s) when the data view has a runtime field',
    (_, query) => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query, language: 'kuery' },
          indexPattern: createIndexPattern({ fields: [runtimeField] }),
        })
      ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
    }
  );

  it.each<[string, string]>([
    ['a lone wildcard', '*'],
    ['a negated lone wildcard', 'not *'],
  ])(
    'accepts a KQL panel query with %s even when the data view has a runtime field',
    (_, query) => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query, language: 'kuery' },
          indexPattern: createIndexPattern({ fields: [runtimeField] }),
        })
      ).toEqual({ success: true, condition: expect.stringContaining('KQL(') });
    }
  );

  it('accepts KQL free text when the data view has no data view only fields', () => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query: 'css', language: 'kuery' },
        indexPattern: createIndexPattern(),
      })
    ).toEqual({ success: true, condition: expect.stringContaining('KQL(') });
  });

  it.each<[string, string]>([
    ['an escaped trailing wildcard', 'runtime_\\*:css'],
    ['an escaped wildcard in the middle', 'run\\*host:css'],
    ['a negated selector', '-runtime_host:css'],
    ['a NOT selector', 'NOT runtime_host:css'],
    ['an exists query on a wildcard selector', 'runtime_\\*:*'],
    ['an escaped quote in an unquoted term', 'a\\"b runtime_\\*:x "c"'],
  ])('rejects a Lucene panel query with %s that matches a data view only field', (_, query) => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query, language: 'lucene' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });

  it.each<[string, string]>([
    ['a wildcard selector that does not match', 'other_\\*:css'],
    ['a regular field', 'extension:css'],
    ['match-all', '*:*'],
    ['match-all in parentheses', '(*:*)'],
    ['a negated match-all', 'NOT *:*'],
    ['a quoted value that looks like a wildcard selector', 'message:"runtime_*:css"'],
  ])(
    'accepts a Lucene panel query with %s even when the data view has a runtime field',
    (_, query) => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query, language: 'lucene' },
          indexPattern: createIndexPattern({ fields: [runtimeField] }),
        })
      ).toEqual({ success: true, condition: expect.stringContaining('QSTR(') });
    }
  );

  it.each<[string, string]>([
    ['an unterminated quote', `"${'\\"'.repeat(100000)}`],
    ['escaped quotes only', '\\"'.repeat(100000)],
    ['a long query without a selector', 'a'.repeat(200000)],
  ])('handles a very long Lucene panel query with %s', (_, query) => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query, language: 'lucene' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: true, condition: expect.stringContaining('QSTR(') });
  });

  it('rejects a data view only field combined with match-all', () => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query: '*:* and runtime_host : "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
      })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });

  it('skips a panel query that uses a data view only field for a layer that ignores global filters', () => {
    expect(
      getPanelQueryCondition({
        panelQuery: { query: 'runtime_host : "web-1"', language: 'kuery' },
        indexPattern: createIndexPattern({ fields: [runtimeField] }),
        ignoreGlobalFilters: true,
      })
    ).toEqual({ success: true });
  });

  it.each<[string, Query, IndexPatternField]>([
    ['KQL', { query: 'runtime_host : "web-1"', language: 'kuery' }, runtimeField],
    ['Lucene', { query: 'scripted_host:web-1', language: 'lucene' }, scriptedField],
  ])('rejects a %s panel query that references a data view only field', (_, panelQuery, field) => {
    expect(
      getPanelQueryCondition({ panelQuery, indexPattern: createIndexPattern({ fields: [field] }) })
    ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
  });
});
