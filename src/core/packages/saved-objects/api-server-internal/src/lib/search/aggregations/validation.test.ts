/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { ACL_MAPPING } from '@kbn/ols';
import type { IndexMapping } from '@kbn/core-saved-objects-base-server-internal';
import { validateAndConvertAggregations } from './validation';
import type { FindAggregationRules } from './find_rules';

type AggsMap = Record<string, estypes.AggregationsAggregationContainer>;

const mockMappings = {
  properties: {
    updated_at: {
      type: 'date',
    },
    references: {
      type: 'nested',
      properties: {
        id: {
          type: 'keyword',
        },
      },
    },
    foo: {
      properties: {
        title: {
          type: 'text',
        },
        description: {
          type: 'text',
        },
        bytes: {
          type: 'integer',
        },
      },
    },
    bean: {
      properties: {
        canned: {
          fields: {
            text: {
              type: 'text',
            },
          },
          type: 'keyword',
        },
      },
    },
    alert: {
      properties: {
        actions: {
          type: 'nested',
          properties: {
            group: {
              type: 'keyword',
            },
            actionRef: {
              type: 'keyword',
            },
            actionTypeId: {
              type: 'keyword',
            },
            params: {
              enabled: false,
              type: 'object',
            },
          },
        },
        params: {
          type: 'flattened',
        },
      },
    },
  },
} as const;

describe('validateAndConvertAggregations', () => {
  it('validates a simple aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['foo'],
        { aggName: { max: { field: 'foo.attributes.bytes' } } },
        mockMappings
      )
    ).toEqual({
      aggName: {
        max: {
          field: 'foo.bytes',
        },
      },
    });
  });

  it('validates multi_terms aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['foo'],
        {
          aggName: {
            multi_terms: {
              terms: [{ field: 'foo.attributes.description' }, { field: 'foo.attributes.bytes' }],
            },
          },
        },
        mockMappings
      )
    ).toEqual({
      aggName: {
        multi_terms: {
          terms: [{ field: 'foo.description' }, { field: 'foo.bytes' }],
        },
      },
    });
  });

  it('validates a nested field in simple aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['alert'],
        { aggName: { cardinality: { field: 'alert.attributes.actions.group' } } },
        mockMappings
      )
    ).toEqual({
      aggName: {
        cardinality: {
          field: 'alert.actions.group',
        },
      },
    });
  });

  it('validates a nested aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['alert'],
        {
          aggName: {
            cardinality: {
              field: 'alert.attributes.actions.group',
            },
            aggs: {
              aggName: {
                max: { field: 'alert.attributes.actions.group' },
              },
            },
          },
        },
        mockMappings
      )
    ).toEqual({
      aggName: {
        cardinality: {
          field: 'alert.actions.group',
        },
        aggs: {
          aggName: {
            max: {
              field: 'alert.actions.group',
            },
          },
        },
      },
    });
  });

  it('validates a deeply nested aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['alert'],
        {
          first: {
            cardinality: {
              field: 'alert.attributes.actions.group',
            },
            aggs: {
              second: {
                max: { field: 'alert.attributes.actions.group' },
                aggs: {
                  third: {
                    min: {
                      field: 'alert.attributes.actions.actionTypeId',
                    },
                  },
                },
              },
            },
          },
        },
        mockMappings
      )
    ).toEqual({
      first: {
        cardinality: {
          field: 'alert.actions.group',
        },
        aggs: {
          second: {
            max: { field: 'alert.actions.group' },
            aggs: {
              third: {
                min: {
                  field: 'alert.actions.actionTypeId',
                },
              },
            },
          },
        },
      },
    });
  });

  it('validates a nested root aggregations', () => {
    expect(
      validateAndConvertAggregations(
        ['alert'],
        {
          aggName: {
            nested: {
              path: 'alert.references',
            },
            aggregations: {
              aggName2: {
                terms: { field: 'alert.references.id' },
              },
            },
          },
        },
        mockMappings
      )
    ).toEqual({
      aggName: {
        nested: {
          path: 'references',
        },
        aggregations: {
          aggName2: {
            terms: {
              field: 'references.id',
            },
          },
        },
      },
    });
  });

  it('rewrites type attributes when valid', () => {
    const aggregations: AggsMap = {
      average: {
        avg: {
          field: 'alert.attributes.actions.group',
          missing: 10,
        },
      },
    };
    expect(validateAndConvertAggregations(['alert'], aggregations, mockMappings)).toEqual({
      average: {
        avg: {
          field: 'alert.actions.group',
          missing: 10,
        },
      },
    });
  });

  it('rewrites root attributes when valid', () => {
    const aggregations: AggsMap = {
      average: {
        avg: {
          field: 'alert.updated_at',
          missing: 10,
        },
      },
    };
    expect(validateAndConvertAggregations(['alert'], aggregations, mockMappings)).toEqual({
      average: {
        avg: {
          field: 'updated_at',
          missing: 10,
        },
      },
    });
  });

  it('throws an error when the `field` name is not using attributes path', () => {
    const aggregations: AggsMap = {
      average: {
        avg: {
          field: 'alert.actions.group',
          missing: 10,
        },
      },
    };
    expect(() =>
      validateAndConvertAggregations(['alert'], aggregations, mockMappings)
    ).toThrowErrorMatchingInlineSnapshot(
      `"[average.avg.field] Invalid attribute path: alert.actions.group"`
    );
  });

  it('throws an error when the `field` name is referencing an invalid field', () => {
    const aggregations: AggsMap = {
      average: {
        avg: {
          field: 'alert.attributes.actions.non_existing',
          missing: 10,
        },
      },
    };
    expect(() =>
      validateAndConvertAggregations(['alert'], aggregations, mockMappings)
    ).toThrowErrorMatchingInlineSnapshot(
      `"[average.avg.field] Invalid attribute path: alert.attributes.actions.non_existing"`
    );
  });

  it('throws an error when the attribute path is referencing an invalid root field', () => {
    const aggregations: AggsMap = {
      average: {
        avg: {
          field: 'alert.bad_root',
          missing: 10,
        },
      },
    };
    expect(() =>
      validateAndConvertAggregations(['alert'], aggregations, mockMappings)
    ).toThrowErrorMatchingInlineSnapshot(
      `"[average.avg.field] Invalid attribute path: alert.bad_root"`
    );
  });

  it('rewrites the `field` name even when nested', () => {
    const aggregations: AggsMap = {
      average: {
        weighted_avg: {
          value: {
            field: 'alert.attributes.actions.group',
            missing: 10,
          },
          weight: {
            field: 'alert.attributes.actions.actionRef',
          },
        },
      },
    };
    expect(validateAndConvertAggregations(['alert'], aggregations, mockMappings)).toEqual({
      average: {
        weighted_avg: {
          value: {
            field: 'alert.actions.group',
            missing: 10,
          },
          weight: {
            field: 'alert.actions.actionRef',
          },
        },
      },
    });
  });

  it('rewrites the entries of a filter term record', () => {
    const aggregations: AggsMap = {
      myFilter: {
        filter: {
          term: {
            'foo.attributes.description': 'hello',
            'foo.attributes.bytes': 10,
          },
        },
      },
    };
    expect(validateAndConvertAggregations(['foo'], aggregations, mockMappings)).toEqual({
      myFilter: {
        filter: {
          term: { 'foo.description': 'hello', 'foo.bytes': 10 },
        },
      },
    });
  });

  it('throws an error when referencing non-allowed types', () => {
    const aggregations: AggsMap = {
      myFilter: {
        max: {
          field: 'foo.attributes.bytes',
        },
      },
    };

    expect(() => {
      validateAndConvertAggregations(['alert'], aggregations, mockMappings);
    }).toThrowErrorMatchingInlineSnapshot(
      `"[myFilter.max.field] Invalid attribute path: foo.attributes.bytes"`
    );
  });

  it('throws an error when trying to validate an unknown aggregation type', () => {
    const aggregations: AggsMap = {
      someAgg: {
        auto_date_histogram: {
          field: 'foo.attributes.bytes',
        },
      },
    };

    expect(() => {
      validateAndConvertAggregations(['foo'], aggregations, mockMappings);
    }).toThrowErrorMatchingInlineSnapshot(
      `"[someAgg.auto_date_histogram] auto_date_histogram aggregation is not valid (or not registered yet)"`
    );
  });

  it('throws an error when a child aggregation is unknown', () => {
    const aggregations: AggsMap = {
      someAgg: {
        max: {
          field: 'foo.attributes.bytes',
        },
        aggs: {
          unknownAgg: {
            cumulative_cardinality: {
              format: 'format',
            },
          },
        },
      },
    };

    expect(() => {
      validateAndConvertAggregations(['foo'], aggregations, mockMappings);
    }).toThrowErrorMatchingInlineSnapshot(
      `"[someAgg.aggs.unknownAgg.cumulative_cardinality] cumulative_cardinality aggregation is not valid (or not registered yet)"`
    );
  });

  it('throws an error when using a script attribute', () => {
    const aggregations: AggsMap = {
      someAgg: {
        max: {
          field: 'foo.attributes.bytes',
          script: 'This is a bad script',
        },
      },
    };

    expect(() => {
      validateAndConvertAggregations(['foo'], aggregations, mockMappings);
    }).toThrowErrorMatchingInlineSnapshot(
      `"[someAgg.max.script]: Additional properties are not allowed ('script' was unexpected)"`
    );
  });

  it('throws an error when using a script attribute in a nested aggregation', () => {
    const aggregations: AggsMap = {
      someAgg: {
        min: {
          field: 'foo.attributes.bytes',
        },
        aggs: {
          nested: {
            max: {
              field: 'foo.attributes.bytes',
              script: 'This is a bad script',
            },
          },
        },
      },
    };

    expect(() => {
      validateAndConvertAggregations(['foo'], aggregations, mockMappings);
    }).toThrowErrorMatchingInlineSnapshot(
      `"[someAgg.aggs.nested.max.script]: Additional properties are not allowed ('script' was unexpected)"`
    );
  });

  it('throws an error when trying to access a property via {type}.{type}.attributes.{attr}', () => {
    expect(() => {
      validateAndConvertAggregations(
        ['alert'],
        {
          aggName: {
            cardinality: {
              field: 'alert.alert.attributes.actions.group',
            },
            aggs: {
              aggName: {
                max: { field: 'alert.alert.attributes.actions.group' },
              },
            },
          },
        },
        mockMappings
      );
    }).toThrowErrorMatchingInlineSnapshot(
      '"[aggName.cardinality.field] Invalid attribute path: alert.alert.attributes.actions.group"'
    );
  });

  it('throws an error when trying to access a property via {type}.{type}.{attr}', () => {
    expect(() => {
      validateAndConvertAggregations(
        ['alert'],
        {
          aggName: {
            cardinality: {
              field: 'alert.alert.actions.group',
            },
            aggs: {
              aggName: {
                max: { field: 'alert.alert.actions.group' },
              },
            },
          },
        },
        mockMappings
      );
    }).toThrowErrorMatchingInlineSnapshot(
      '"[aggName.cardinality.field] Invalid attribute path: alert.alert.actions.group"'
    );
  });

  it('allows aggregations for root fields', () => {
    const aggregations: AggsMap = {
      types: {
        terms: {
          field: 'type',
        },
      },
    };
    expect(validateAndConvertAggregations(['foo'], aggregations, mockMappings)).toEqual({
      types: {
        terms: {
          field: 'type',
        },
      },
    });
  });
});

describe('validateAndConvertAggregations and the stored ACL', () => {
  const mappingsWithAcl = {
    properties: { ...mockMappings.properties, acl: ACL_MAPPING },
  } as unknown as IndexMapping;

  const validate = (aggs: AggsMap) =>
    validateAndConvertAggregations(['foo'], aggs, mappingsWithAcl);

  it.each(['foo.acl', 'foo.acl.owner.id', 'foo.acl.entries.id', 'acl.owner.id'])(
    'throws for the ACL field %s',
    (field) => {
      expect(() => validate({ aggName: { terms: { field } } })).toThrow(
        `[aggName.terms.field] Invalid attribute path: ${field}`
      );
    }
  );

  it('throws for the ACL as a range key', () => {
    expect(() =>
      validate({
        aggName: {
          filters: {
            filters: {
              recent: {
                bool: { filter: [{ range: { 'acl.entries.added_at': { gte: 'now-1d' } } }] },
              },
            },
          },
        },
      })
    ).toThrow('Invalid attribute path: acl.entries.added_at');
  });

  it.each([
    ['an object sort', { sort: [{ 'acl.general.access': 'asc' }] }],
    ['a sort with options', { sort: [{ 'acl.owner.id': { order: 'asc', missing: '_last' } }] }],
    ['a string sort', { sort: ['acl.owner.id'] }],
    ['a wildcard sort', { sort: ['*'] }],
    ['docvalue_fields', { docvalue_fields: ['type', 'acl.owner.id'] }],
    ['a docvalue_fields string', { docvalue_fields: 'acl' }],
    ['stored_fields', { stored_fields: ['acl.entries.id'] }],
    ['highlight fields', { highlight: { fields: { 'foo.title': {}, 'acl.owner.id': {} } } }],
    ['a highlight fields list', { highlight: { fields: [{ 'foo.title': {} }, { acl: {} }] } }],
  ])('throws for the ACL in %s of top_hits', (_, topHits) => {
    expect(() => validate({ top: { top_hits: topHits } } as AggsMap)).toThrow(
      '[top.top_hits] Invalid attribute path'
    );
  });

  // `find` removes the ACL values that a pattern returns, so patterns stay accepted, as before.
  it.each([
    ['docvalue_fields', { docvalue_fields: ['*'] }],
    ['docvalue_fields with an ACL pattern', { docvalue_fields: ['acl.*'] }],
    ['highlight', { highlight: { fields: { '*': {} } } }],
    ['highlight with an ACL pattern', { highlight: { fields: { 'acl.*': {} } } }],
  ])('accepts %s in top_hits', (_, topHits) => {
    expect(validate({ top: { top_hits: topHits } })).toEqual({
      top: { top_hits: { ...topHits, _source: { excludes: ['acl', 'acl.*'] } } },
    });
  });

  it('keeps the source default of a top_hits with stored_fields', () => {
    // Elasticsearch fetches no `_source` when `stored_fields` is set without `_source`.
    expect(validate({ top: { top_hits: { stored_fields: '*' } } })).toEqual({
      top: { top_hits: { stored_fields: '*' } },
    });
    expect(validate({ top: { top_hits: { stored_fields: '*', _source: true } } })).toEqual({
      top: { top_hits: { stored_fields: '*', _source: { excludes: ['acl', 'acl.*'] } } },
    });
  });

  // Elasticsearch fetches `_source` when `stored_fields` names it, whatever `_source` says.
  it.each([
    ['stored_fields', { stored_fields: ['_source'] }],
    ['stored_fields with another field', { stored_fields: ['_source', 'type'] }],
    ['stored_fields as a string', { stored_fields: '_source' }],
    ['_source: false', { stored_fields: ['_source'], _source: false }],
  ])('excludes the ACL when %s names _source', (_, topHits) => {
    expect(validate({ top: { top_hits: topHits } } as AggsMap)).toEqual({
      top: { top_hits: { ...topHits, _source: { excludes: ['acl', 'acl.*'] } } },
    });
  });

  it('excludes the ACL from the documents that top_hits returns', () => {
    expect(validate({ top: { top_hits: { size: 1 } } })).toEqual({
      top: { top_hits: { size: 1, _source: { excludes: ['acl', 'acl.*'] } } },
    });
    expect(validate({ top: { top_hits: { _source: true } } })).toEqual({
      top: { top_hits: { _source: { excludes: ['acl', 'acl.*'] } } },
    });
    expect(validate({ top: { top_hits: { _source: ['foo.title', 'acl'] } } })).toEqual({
      top: {
        top_hits: { _source: { includes: ['foo.title', 'acl'], excludes: ['acl', 'acl.*'] } },
      },
    });
    expect(validate({ top: { top_hits: { _source: false } } })).toEqual({
      top: { top_hits: { _source: false } },
    });
  });
});

describe('validateAndConvertAggregations with the _find rules', () => {
  const mappings = {
    properties: {
      ...mockMappings.properties,
      acl: ACL_MAPPING,
      type: { type: 'keyword' },
      namespace: { type: 'keyword' },
      namespaces: { type: 'keyword', fields: { text: { type: 'text' } } },
      bar: { properties: { namespaces: { type: 'keyword' }, secret: { type: 'keyword' } } },
    },
  } as unknown as IndexMapping;

  const findRules: FindAggregationRules = { namespaces: false, encryptedAttributes: [] };
  const restricting: FindAggregationRules = { namespaces: true, encryptedAttributes: [] };
  const encrypting: FindAggregationRules = {
    namespaces: false,
    encryptedAttributes: ['bar.secret', 'bar.ssl.key'],
  };
  const ACL_EXCLUDES = ['acl', 'acl.*'];

  const validate = (aggs: AggsMap, rules?: FindAggregationRules) =>
    validateAndConvertAggregations(['foo', 'bar'], aggs, mappings, rules);
  const topHits = (options: Record<string, unknown>) => ({ top: { top_hits: options } }) as AggsMap;
  const underNested = (aggs: AggsMap): AggsMap => ({
    refs: { nested: { path: 'references' }, aggs },
  });
  const backAtRoot = (aggs: AggsMap): AggsMap =>
    underNested({ back: { reverse_nested: {}, aggregations: aggs } });

  describe('highlight', () => {
    const highlight = topHits({ highlight: { fields: { 'foo.title': {} } } });

    it('is accepted on calls without the rules', () => {
      expect(validate(highlight).top.top_hits).toHaveProperty('highlight');
    });

    it.each([
      ['at the root', highlight],
      ['under a terms', { t: { terms: { field: 'foo.attributes.bytes' }, aggs: highlight } }],
      ['under a nested', underNested(highlight)],
      ['with a null value', topHits({ highlight: null })],
    ])('is refused %s', (_, aggs) => {
      expect(() => validate(aggs as AggsMap, findRules)).toThrow('highlight is not supported');
    });
  });

  describe('container shape', () => {
    const several = {
      a: { max: { field: 'updated_at' }, min: { field: 'updated_at' } },
    } as unknown as AggsMap;
    const none = { a: { aggs: { b: { max: { field: 'updated_at' } } } } } as AggsMap;

    it.each([
      ['several aggregation types', several],
      ['no aggregation type', none],
    ])('refuses a container with %s', (_, aggs) => {
      expect(() => validate(aggs, findRules)).toThrow(
        '[a] an aggregation must define exactly one aggregation type'
      );
    });

    it('keeps accepting both shapes on calls without the rules', () => {
      expect(validate(several)).toEqual(several);
      expect(validate(none)).toEqual(none);
    });
  });

  describe('explain', () => {
    it.each([
      ['at the root', topHits({ explain: true })],
      ['under a nested', underNested(topHits({ explain: true }))],
      ['as a string at the root', topHits({ explain: 'true' })],
      ['as a string under a nested', underNested(topHits({ explain: 'TRUE' }))],
    ])('is refused %s when restricting', (_, aggs) => {
      expect(() => validate(aggs, restricting)).toThrow('explain is not supported');
    });

    it('is accepted when not restricting, or when false', () => {
      expect(() => validate(topHits({ explain: true }))).not.toThrow();
      expect(() => validate(topHits({ explain: true }), findRules)).not.toThrow();
      expect(() => validate(topHits({ explain: false }), restricting)).not.toThrow();
    });
  });

  describe('top_hits and namespaces', () => {
    it.each([
      ['an exact sort', { sort: ['namespaces'] }],
      ['a subfield sort', { sort: [{ 'namespaces.keyword': 'asc' }] }],
      ['a subfield pattern sort', { sort: ['namespaces.*'] }],
      ['a prefix pattern sort', { sort: ['name*'] }],
      ['a wildcard sort', { sort: ['*'] }],
      ['docvalue_fields', { docvalue_fields: ['type', 'namespaces'] }],
      ['stored_fields', { stored_fields: 'namespaces' }],
    ])('refuses %s at root scope', (_, options) => {
      expect(() => validate(topHits(options), restricting)).toThrow(
        '[top.top_hits] Invalid attribute path'
      );
    });

    it.each([
      [
        'type-owned attributes, the type, and the singular namespace',
        { sort: ['bar.namespaces', 'type', 'namespace'] },
      ],
      ['a pattern that does not reach namespaces', { sort: ['*.title'] }],
      ['wildcard docvalue_fields', { docvalue_fields: ['*'] }],
    ])('accepts %s', (_, options) => {
      expect(() => validate(topHits(options), restricting)).not.toThrow();
    });

    it.each([
      ['by default', {}],
      ['when stored_fields names _source', { stored_fields: ['_source'], _source: false }],
    ])('excludes namespaces from the source %s', (_, options) => {
      expect(validate(topHits(options), restricting).top.top_hits?._source).toEqual({
        excludes: [...ACL_EXCLUDES, 'namespaces'],
      });
    });

    it('keeps namespaces in nested scope, and hides it again back at the root', () => {
      const sorted = { sort: ['namespaces'] };
      expect(validate(underNested(topHits(sorted)), restricting)).toEqual(
        underNested(topHits({ ...sorted, _source: { excludes: ACL_EXCLUDES } }))
      );
      const withPath = (aggs: AggsMap) =>
        underNested({ path: { reverse_nested: { path: 'references' }, aggs } });
      expect(validate(withPath(topHits({})), restricting)).toEqual(
        withPath(topHits({ _source: { excludes: ACL_EXCLUDES } }))
      );
      expect(validate(backAtRoot(topHits({})), restricting)).toEqual(
        backAtRoot(topHits({ _source: { excludes: [...ACL_EXCLUDES, 'namespaces'] } }))
      );
      expect(() => validate(backAtRoot(topHits(sorted)), restricting)).toThrow(
        'Invalid attribute path: namespaces'
      );
    });

    it('excludes only the ACL when not restricting', () => {
      expect(validate(topHits({}), findRules).top.top_hits?._source).toEqual({
        excludes: ACL_EXCLUDES,
      });
    });
  });

  describe('top_hits and encrypted attributes', () => {
    it('excludes each encrypted attribute from the source at root scope', () => {
      expect(validate(topHits({ _source: ['bar'] }), encrypting).top.top_hits?._source).toEqual({
        includes: ['bar'],
        excludes: [...ACL_EXCLUDES, 'bar.secret', 'bar.secret.*', 'bar.ssl.key', 'bar.ssl.key.*'],
      });
      expect(validate(underNested(topHits({ sort: ['bar.secret'] })), encrypting)).toEqual(
        underNested(topHits({ sort: ['bar.secret'], _source: { excludes: ACL_EXCLUDES } }))
      );
    });

    it.each([
      ['an exact sort', { sort: ['bar.secret'] }],
      ['a sort under an object attribute', { sort: ['bar.ssl.key.raw'] }],
      ['a pattern sort under it', { sort: ['bar.ssl.*'] }],
      ['a pattern sort across it', { sort: ['bar.s*.key'] }],
      ['a leading pattern sort', { sort: ['*.title'] }],
      ['docvalue_fields', { docvalue_fields: ['bar.ssl.key'] }],
      ['stored_fields', { stored_fields: ['bar.secret'] }],
    ])('refuses %s', (_, options) => {
      expect(() => validate(topHits(options), encrypting)).toThrow(
        '[top.top_hits] Invalid attribute path'
      );
    });

    it.each([
      ['an unencrypted sibling', { sort: ['bar.ssl.certificate'] }],
      ['a pattern beside it', { sort: ['bar.ssl.c*'] }],
      ['the parent of a dotted attribute', { docvalue_fields: ['bar.ssl'] }],
      ['wildcard docvalue_fields', { docvalue_fields: ['bar.*'] }],
    ])('accepts %s', (_, options) => {
      expect(() => validate(topHits(options), encrypting)).not.toThrow();
    });
  });

  describe('aggregations on namespaces', () => {
    it.each([
      ['namespaces', 'namespaces'],
      ['foo.namespaces', 'namespaces'],
      ['bar.attributes.namespaces', 'bar.namespaces'],
    ])('accepts a terms on %s', (field, rewritten) => {
      expect(validate({ a: { terms: { field, include: ['default'] } } }, restricting)).toEqual({
        a: { terms: { field: rewritten, include: ['default'] } },
      });
    });

    it.each(['include', 'exclude'])('refuses a regex %s on a terms on namespaces', (key) => {
      expect(() =>
        validate({ a: { terms: { field: 'namespaces', [key]: 'de.*' } } }, restricting)
      ).toThrow(`[a.terms] ${key} must be a list of spaces on namespaces`);
    });

    it.each([
      ['a cardinality', { a: { cardinality: { field: 'namespaces' } } }],
      ['a value_count', { a: { value_count: { field: 'foo.namespaces' } } }],
      ['a terms on a subfield', { a: { terms: { field: 'foo.namespaces.text' } } }],
      [
        'a multi_terms',
        { a: { multi_terms: { terms: [{ field: 'type' }, { field: 'namespaces' }] } } },
      ],
      [
        'a composite source',
        { a: { composite: { sources: [{ s: { terms: { field: 'namespaces' } } }] } } },
      ],
      ['a filter term', { a: { filter: { term: { namespaces: 'default' } } } }],
      ['a filter exists', { a: { filter: { exists: { field: 'namespaces' } } } }],
      [
        'a filters range key',
        {
          a: {
            filters: {
              filters: { x: { bool: { filter: [{ range: { namespaces: { gte: 'a' } } }] } } },
            },
          },
        },
      ],
      [
        'a cardinality back at the root',
        backAtRoot({ a: { cardinality: { field: 'namespaces' } } }),
      ],
    ])('refuses %s', (_, aggs) => {
      expect(() => validate(aggs as AggsMap, restricting)).toThrow('Invalid attribute path');
      expect(() => validate(aggs as AggsMap, findRules)).not.toThrow();
      expect(() => validate(aggs as AggsMap)).not.toThrow();
    });

    it.each([
      ['the singular namespace', { a: { cardinality: { field: 'namespace' } } }],
      ['a type-owned attribute', { a: { cardinality: { field: 'bar.attributes.namespaces' } } }],
      [
        'a type-owned range key',
        {
          a: {
            filters: {
              filters: { x: { bool: { filter: [{ range: { 'bar.namespaces': { gte: 'a' } } }] } } },
            },
          },
        },
      ],
      ['nested scope', underNested({ a: { cardinality: { field: 'namespaces' } } })],
    ])('accepts %s', (_, aggs) => {
      expect(() => validate(aggs as AggsMap, restricting)).not.toThrow();
    });
  });
});
