/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  BooleanRelation,
  FILTERS,
  type CombinedFilter,
  type Filter,
  type Query,
} from '@kbn/es-query';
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

  describe('panel filter pills', () => {
    const indexPattern = createIndexPattern({
      fields: [
        { name: 'extension.keyword', type: 'string' } as IndexPatternField,
        { name: 'bytes', type: 'number' } as IndexPatternField,
        { name: 'host', type: 'string' } as IndexPatternField,
        { name: 'location', type: 'geo_point' } as IndexPatternField,
        runtimeField,
        scriptedField,
      ],
    });

    const phrase = (key: string, value: string, meta: Partial<Filter['meta']> = {}): Filter => ({
      meta: { key, ...meta },
      query: { match_phrase: { [key]: value } },
    });
    const cssPill = phrase('extension.keyword', 'css');
    const bytesRangePill: Filter = {
      meta: { key: 'bytes', type: 'range' },
      query: { range: { bytes: { gte: 1000, lt: 5000 } } },
    };
    const hostExistsPill: Filter = {
      meta: { key: 'host' },
      query: { exists: { field: 'host' } },
    };
    const phrasesPill: Filter = {
      meta: { key: 'extension.keyword', type: 'phrases', params: ['css', 'png'] },
      query: {
        bool: {
          should: [
            { match_phrase: { 'extension.keyword': 'css' } },
            { match_phrase: { 'extension.keyword': 'png' } },
          ],
          minimum_should_match: 1,
        },
      },
    };
    const combinedPill = (params: Filter[]): CombinedFilter => ({
      meta: { type: FILTERS.COMBINED, relation: BooleanRelation.OR, params },
    });
    const queryStringPill = (query: string): Filter => ({
      meta: {},
      query: { query_string: { query } },
    });

    it.each<[string, Filter, string]>([
      ['phrase', cssPill, '`extension.keyword` : "css"'],
      [
        'negated phrase',
        phrase('extension.keyword', 'css', { negate: true }),
        'NOT (`extension.keyword` : "css")',
      ],
      ['phrases', phrasesPill, '(`extension.keyword` : "css" OR `extension.keyword` : "png")'],
      ['range', bytesRangePill, '`bytes` >= 1000 AND `bytes` < 5000'],
      ['exists', hostExistsPill, '`host` IS NOT NULL'],
      [
        'negated exists',
        { ...hostExistsPill, meta: { ...hostExistsPill.meta, negate: true } },
        '`host` IS NULL',
      ],
      [
        'combined',
        combinedPill([cssPill, hostExistsPill]),
        '(`extension.keyword` : "css" OR `host` IS NOT NULL)',
      ],
      ['query string', queryStringPill('extension:css'), 'QSTR("extension:css")'],
    ])('returns the condition of a %s pill', (_, pill, condition) => {
      expect(
        getPanelQueryCondition({ panelQuery: undefined, panelFilters: [pill], indexPattern })
      ).toEqual({
        success: true,
        condition,
      });
    });

    it('matches the whole phrase of a pill on a text field the data view lists as text', () => {
      const textIndexPattern = createIndexPattern({
        fields: [{ name: 'machine.os', type: 'string', esTypes: ['text'] } as IndexPatternField],
      });
      expect(
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters: [phrase('machine.os', 'win xp')],
          indexPattern: textIndexPattern,
        })
      ).toEqual({ success: true, condition: 'MATCH_PHRASE(`machine.os`, "win xp")' });
    });

    // The data view of Lens only lists the aggregatable fields, so a text field is missing and only its
    // keyword sub-field is there
    describe('with the full data view, which lists fields that Lens leaves out', () => {
      // Lens only lists the fields that it can aggregate, so the `text` fields are missing from it
      const lensIndexPattern = createIndexPattern({
        fields: [
          { name: 'machine.os.keyword', type: 'string', esTypes: ['keyword'] } as IndexPatternField,
          { name: 'bytes', type: 'number', esTypes: ['long'] } as IndexPatternField,
        ],
      });
      const fullFields: Record<string, { esTypes: string[] }> = {
        'machine.os': { esTypes: ['text'] },
        'machine.os.keyword': { esTypes: ['keyword'] },
        message: { esTypes: ['text'] },
        bytes: { esTypes: ['long'] },
      };
      const dataViewFields = { getByName: (name: string) => fullFields[name] };
      const convert = (panelFilters: Filter[]) =>
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters,
          indexPattern: lensIndexPattern,
          dataViewFields,
        });

      it('matches the whole phrase on a text field that Lens does not list', () => {
        expect(convert([phrase('machine.os', 'win xp')])).toEqual({
          success: true,
          condition: 'MATCH_PHRASE(`machine.os`, "win xp")',
        });
      });

      it('does not need a keyword sub-field to know that the field is text', () => {
        expect(convert([phrase('message', 'connection reset')])).toEqual({
          success: true,
          condition: 'MATCH_PHRASE(`message`, "connection reset")',
        });
      });

      it('matches the whole phrase of each value of a negated phrases pill', () => {
        const negatedPhrases: Filter = {
          ...phrasesPill,
          meta: { ...phrasesPill.meta, key: 'machine.os', negate: true, params: ['win xp', 'osx'] },
        };
        expect(convert([negatedPhrases])).toEqual({
          success: true,
          condition:
            'NOT ((MATCH_PHRASE(`machine.os`, "win xp") OR MATCH_PHRASE(`machine.os`, "osx")))',
        });
      });

      it('keeps the match operator on a keyword field', () => {
        expect(convert([phrase('machine.os.keyword', 'win xp')])).toEqual({
          success: true,
          condition: '`machine.os.keyword` : "win xp"',
        });
      });

      it('rejects a pill on a field that the full data view does not have either', () => {
        expect(convert([phrase('does_not_exist', 'x')])).toEqual({
          success: false,
          reason: 'panel_filter_field_not_found',
        });
      });

      it('falls back to the fields that Lens lists without the full data view', () => {
        expect(
          getPanelQueryCondition({
            panelQuery: undefined,
            panelFilters: [phrase('machine.os', 'win xp')],
            indexPattern: lensIndexPattern,
          })
        ).toEqual({ success: false, reason: 'panel_filter_field_not_found' });
      });
    });

    it('joins several pills with AND', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters: [cssPill, bytesRangePill],
          indexPattern,
        })
      ).toEqual({
        success: true,
        condition: '`extension.keyword` : "css" AND `bytes` >= 1000 AND `bytes` < 5000',
      });
    });

    it('combines the panel query and the pills, each in parentheses', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query: 'host : "web-1"', language: 'kuery' },
          panelFilters: [cssPill],
          indexPattern,
        })
      ).toEqual({
        success: true,
        condition: '(KQL("""host : "web-1"""")) AND (`extension.keyword` : "css")',
      });
    });

    it.each<[string, Filter]>([
      ['disabled', phrase('runtime_host', 'web-1', { disabled: true })],
      ['ES|QL', phrase('runtime_host', 'web-1', { kind: 'esql' })],
    ])(
      'skips %s pills, which never applied to the chart, even when they would block',
      (_, pill) => {
        expect(
          getPanelQueryCondition({
            panelQuery: undefined,
            panelFilters: [pill, cssPill],
            indexPattern,
          })
        ).toEqual({ success: true, condition: '`extension.keyword` : "css"' });
      }
    );

    it('returns no condition when every pill is inactive', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters: [phrase('extension.keyword', 'css', { disabled: true })],
          indexPattern,
        })
      ).toEqual({ success: true });
    });

    it('skips the pills of a layer that ignores global filters', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters: [phrase('runtime_host', 'web-1')],
          indexPattern,
          ignoreGlobalFilters: true,
        })
      ).toEqual({ success: true });
    });

    it.each<[string, Filter]>([
      ['a runtime field', phrase('runtime_host', 'web-1')],
      ['a scripted field', phrase('scripted_host', 'web-1')],
      [
        'a runtime field inside a combined pill',
        combinedPill([cssPill, phrase('runtime_host', 'web-1')]),
      ],
      ['a runtime field in a query string pill', queryStringPill('runtime_host:web-1')],
    ])('rejects a pill on %s', (_, pill) => {
      expect(
        getPanelQueryCondition({ panelQuery: undefined, panelFilters: [pill], indexPattern })
      ).toEqual({
        success: false,
        reason: 'panel_filter_data_view_only_field_not_supported',
      });
    });

    it('rejects a pill on a field that is not in the data view', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: undefined,
          panelFilters: [phrase('missing_field', 'x')],
          indexPattern,
        })
      ).toEqual({ success: false, reason: 'panel_filter_field_not_found' });
    });

    it.each<[string, Filter]>([
      [
        'custom DSL',
        { meta: { type: 'custom' }, query: { bool: { must: [{ term: { host: 'web-1' } }] } } },
      ],
      [
        'spatial',
        {
          meta: { type: 'spatial_filter', key: 'location' },
          query: { geo_bounding_box: { location: { top_left: {}, bottom_right: {} } } },
        },
      ],
      [
        'combined with a custom DSL part',
        combinedPill([
          cssPill,
          { meta: { type: 'custom' }, query: { bool: { must: [{ term: { host: 'web-1' } }] } } },
        ]),
      ],
    ])('rejects a %s pill that ES|QL cannot express', (_, pill) => {
      expect(
        getPanelQueryCondition({ panelQuery: undefined, panelFilters: [pill], indexPattern })
      ).toEqual({
        success: false,
        reason: 'panel_filter_not_convertible',
      });
    });

    it('reports a panel query failure before a pill failure', () => {
      expect(
        getPanelQueryCondition({
          panelQuery: { query: 'runtime_host : "web-1"', language: 'kuery' },
          panelFilters: [phrase('missing_field', 'x')],
          indexPattern,
        })
      ).toEqual({ success: false, reason: 'panel_query_data_view_only_field_not_supported' });
    });
  });
});
