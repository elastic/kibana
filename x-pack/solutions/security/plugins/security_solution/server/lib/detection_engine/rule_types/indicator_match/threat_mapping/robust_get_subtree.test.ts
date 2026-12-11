/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expandDottedKeys, robustGetSubtree } from './robust_get_subtree';

const nestedIndicator = {
  type: 'file',
  domain: 'zeta.example',
  port: 443,
  file: { hash: { md5: '0cc175b9c0f1b6a831c399e269772661', sha256: 'abc' } },
};

/**
 * Every way of writing `{ threat: { indicator: nestedIndicator } }` with each internal node either
 * nested or dotted. A columnar `_source` is the fully dotted variant; a standard `_source` the fully
 * nested one; the rest are the mixed shapes `robustGet` already supports for single leaves.
 */
const allNotationVariants = (): Array<Record<string, unknown>> => {
  const leaves: Array<[string[], unknown]> = [
    [['threat', 'indicator', 'type'], 'file'],
    [['threat', 'indicator', 'domain'], 'zeta.example'],
    [['threat', 'indicator', 'port'], 443],
    [['threat', 'indicator', 'file', 'hash', 'md5'], '0cc175b9c0f1b6a831c399e269772661'],
    [['threat', 'indicator', 'file', 'hash', 'sha256'], 'abc'],
  ];
  // a "cut" is a set of depths at which the path is split into a new nesting level;
  // every subset of the possible depths is one notation variant
  const allSubsets = (items: number[]): number[][] =>
    items.reduce<number[][]>(
      (subsets, item) => [...subsets, ...subsets.map((subset) => [...subset, item])],
      [[]]
    );
  const variants: Array<Record<string, unknown>> = [];
  allSubsets([1, 2, 3, 4]).forEach((cuts) => {
    const doc: Record<string, unknown> = {};
    leaves.forEach(([parts, value]) => {
      const segments: string[] = [];
      let start = 0;
      cuts.forEach((cut) => {
        if (cut < parts.length) {
          segments.push(parts.slice(start, cut).join('.'));
          start = cut;
        }
      });
      segments.push(parts.slice(start).join('.'));
      let cursor = doc;
      segments.slice(0, -1).forEach((segment) => {
        if (cursor[segment] == null) {
          cursor[segment] = {};
        }
        cursor = cursor[segment] as Record<string, unknown>;
      });
      cursor[segments[segments.length - 1]] = value;
    });
    variants.push(doc);
  });
  return variants;
};

describe('robustGetSubtree', () => {
  it('reads a nested subtree (standard index _source)', () => {
    const document = { threat: { indicator: nestedIndicator, feed: { name: 'f' } }, other: 1 };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual(nestedIndicator);
  });

  it('rebuilds a subtree from dotted keys (logsdb_columnar index _source)', () => {
    const document = {
      '@timestamp': '2026-10-07T00:00:00.000Z',
      'threat.feed.name': 'f',
      'threat.indicator.domain': 'zeta.example',
      'threat.indicator.file.hash.md5': '0cc175b9c0f1b6a831c399e269772661',
      'threat.indicator.file.hash.sha256': 'abc',
      'threat.indicator.port': 443,
      'threat.indicator.type': 'file',
    };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual(nestedIndicator);
  });

  it('returns the same subtree for every mix of nested and dotted notation', () => {
    const variants = allNotationVariants();
    expect(variants).toHaveLength(16);
    variants.forEach((document) => {
      expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual(nestedIndicator);
    });
  });

  it('merges contributions split across a nested object and sibling dotted keys', () => {
    const document = {
      threat: { indicator: { type: 'file' } },
      'threat.indicator.file.hash.md5': 'md5',
      'threat.indicator.domain': 'zeta.example',
    };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual({
      type: 'file',
      domain: 'zeta.example',
      file: { hash: { md5: 'md5' } },
    });
  });

  it('expands dotted keys found inside the subtree itself', () => {
    const document = { threat: { indicator: { 'file.hash.md5': 'md5', type: 'file' } } };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual({
      type: 'file',
      file: { hash: { md5: 'md5' } },
    });
  });

  it('keeps multi-valued leaves as arrays, in order, with duplicates', () => {
    const document = {
      'threat.indicator.domain': ['zz.example', 'aa.example', 'zz.example'],
      'threat.indicator.type': 'url',
    };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual({
      domain: ['zz.example', 'aa.example', 'zz.example'],
      type: 'url',
    });
  });

  describe('nested and dotted keys that resolve to the same leaf', () => {
    // Elasticsearch indexes both into the same field and returns them as one multi-valued field
    // in document order (`fields: { 'threat.indicator.domain': ['a', 'b'] }`), so the enrichment
    // carries both the same way it carries a columnar multi-valued leaf.
    it('merges leaf and leaf, in document order', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: { threat: { indicator: { domain: 'a' } }, 'threat.indicator.domain': 'b' },
        })
      ).toEqual({ domain: ['a', 'b'] });
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: { 'threat.indicator.domain': 'b', threat: { indicator: { domain: 'a' } } },
        })
      ).toEqual({ domain: ['b', 'a'] });
    });

    it('merges leaf and array, in document order', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: {
            threat: { indicator: { domain: 'a' } },
            'threat.indicator.domain': ['b', 'c'],
          },
        })
      ).toEqual({ domain: ['a', 'b', 'c'] });
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: {
            'threat.indicator.domain': ['b', 'c'],
            threat: { indicator: { domain: 'a' } },
          },
        })
      ).toEqual({ domain: ['b', 'c', 'a'] });
    });

    it('merges array and array, in document order, with duplicates', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: {
            threat: { indicator: { domain: ['a', 'b'] } },
            'threat.indicator.domain': ['b', 'c'],
          },
        })
      ).toEqual({ domain: ['a', 'b', 'b', 'c'] });
    });

    it('merges across three notations of the same leaf', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: {
            threat: { indicator: { domain: 'a' }, 'indicator.domain': 'b' },
            'threat.indicator.domain': 'c',
          },
        })
      ).toEqual({ domain: ['a', 'b', 'c'] });
    });

    it('merges values found at the path itself (nested mapping in mixed notation)', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: {
            threat: { indicator: [{ domain: 'a' }] },
            'threat.indicator': [{ domain: 'b' }],
          },
        })
      ).toEqual([{ domain: 'a' }, { domain: 'b' }]);
    });

    it('lets a value win over an empty object at the same leaf', () => {
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: { threat: { indicator: { file: {} } }, 'threat.indicator.file': 'f' },
        })
      ).toEqual({ file: 'f' });
      expect(
        robustGetSubtree({
          path: 'threat.indicator',
          document: { 'threat.indicator.file': 'f', threat: { indicator: { file: {} } } },
        })
      ).toEqual({ file: 'f' });
    });
  });

  it('returns an array of objects as-is when the path itself holds one (nested mapping on columnar)', () => {
    const document = {
      'threat.indicator': [
        { domain: 'zz.example', type: 'zz-type' },
        { domain: 'aa.example', 'file.hash.md5': 'x' },
      ],
    };
    expect(robustGetSubtree({ path: 'threat.indicator', document })).toEqual([
      { domain: 'zz.example', type: 'zz-type' },
      { domain: 'aa.example', file: { hash: { md5: 'x' } } },
    ]);
  });

  it('returns a scalar when the path holds one', () => {
    expect(
      robustGetSubtree({ path: 'threat.indicator', document: { threat: { indicator: 'x' } } })
    ).toBe('x');
    expect(
      robustGetSubtree({ path: 'threat.indicator', document: { 'threat.indicator': 'x' } })
    ).toBe('x');
  });

  it('returns undefined when nothing lives under the path', () => {
    expect(robustGetSubtree({ path: 'threat.indicator', document: {} })).toBeUndefined();
    expect(
      robustGetSubtree({ path: 'threat.indicator', document: { threat: { feed: { name: 'f' } } } })
    ).toBeUndefined();
    expect(
      robustGetSubtree({ path: 'threat.indicator', document: { 'threat.indicators': 'x' } })
    ).toBeUndefined();
    expect(
      robustGetSubtree({ path: 'threat.indicator', document: { threat: 'not an object' } })
    ).toBeUndefined();
  });

  it('does not mutate the input document', () => {
    const document = {
      threat: { indicator: { type: 'file' } },
      'threat.indicator.file.hash.md5': 'md5',
    };
    const snapshot = JSON.parse(JSON.stringify(document));
    const result = robustGetSubtree({ path: 'threat.indicator', document }) as Record<
      string,
      unknown
    >;
    result.type = 'mutated';
    expect(document).toEqual(snapshot);
  });

  it('keeps a value and a longer path that share its prefix, whichever is read first', () => {
    // allowed by Elasticsearch with `subobjects: false`; the longer path stays dotted
    const expected = { latency: 10, 'latency.max': 20, type: 'file' };
    expect(
      robustGetSubtree({
        path: 'threat.indicator',
        document: {
          'threat.indicator.latency': 10,
          'threat.indicator.latency.max': 20,
          'threat.indicator.type': 'file',
        },
      })
    ).toEqual(expected);
    expect(
      robustGetSubtree({
        path: 'threat.indicator',
        document: {
          'threat.indicator.latency.max': 20,
          'threat.indicator.latency': 10,
          'threat.indicator.type': 'file',
        },
      })
    ).toEqual(expected);
    expect(
      robustGetSubtree({
        path: 'threat.indicator',
        document: { threat: { indicator: { 'latency.max': 20, latency: 10, type: 'file' } } },
      })
    ).toEqual(expected);
  });

  it('keeps a field named __proto__ as data rather than as the prototype', () => {
    const result = robustGetSubtree({
      path: 'threat.indicator',
      document: { 'threat.indicator.__proto__': 'x', 'threat.indicator.__proto__.y': 1 },
    }) as Record<string, unknown>;
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.keys(result)).toEqual(['__proto__', '__proto__.y']);
    // (an object literal with a `__proto__` key would set the prototype, so compare the JSON text)
    expect(JSON.stringify(result)).toBe('{"__proto__":"x","__proto__.y":1}');
  });

  it('stays linear in the number of leaves', () => {
    const leafCount = 20000;
    const document: Record<string, unknown> = {};
    for (let i = 0; i < leafCount; i++) {
      document[`threat.indicator.leaf_${i}`] = i;
    }
    const started = Date.now();
    const result = robustGetSubtree({ path: 'threat.indicator', document }) as Record<
      string,
      unknown
    >;
    expect(Object.keys(result)).toHaveLength(leafCount);
    expect(result.leaf_19999).toBe(19999);
    // a quadratic rebuild of this document takes well over a minute
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('handles a one-segment path', () => {
    expect(robustGetSubtree({ path: 'threat', document: { 'threat.feed.name': 'f' } })).toEqual({
      feed: { name: 'f' },
    });
  });
});

describe('expandDottedKeys', () => {
  it('expands dotted keys recursively, including inside arrays', () => {
    expect(expandDottedKeys({ 'a.b': 1, c: { 'd.e': 2 }, f: [{ 'g.h': 3 }, 4] })).toEqual({
      a: { b: 1 },
      c: { d: { e: 2 } },
      f: [{ g: { h: 3 } }, 4],
    });
  });

  it('merges a dotted key into an existing nested object', () => {
    expect(expandDottedKeys({ a: { b: 1 }, 'a.c': 2 })).toEqual({ a: { b: 1, c: 2 } });
  });

  it('returns scalars unchanged', () => {
    expect(expandDottedKeys('x')).toBe('x');
    expect(expandDottedKeys(null)).toBeNull();
  });
});
