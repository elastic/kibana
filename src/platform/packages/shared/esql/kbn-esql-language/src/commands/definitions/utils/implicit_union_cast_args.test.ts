/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Parser } from '@elastic/esql';
import type { ESQLColumn, ESQLFunction } from '@elastic/esql/types';
import type { ESQLColumnData } from '../../registry/types';
import { getExpressionType } from './expressions';
import { applyImplicitUnionCastArgTypes, hasImplicitUnionCast } from './implicit_union_cast_args';

const buildColumn = (name: string, originalTypes: string[]): ESQLColumnData => ({
  name,
  type: 'unsupported',
  hasConflict: true,
  originalTypes,
  userDefined: false,
});

const columns = new Map<string, ESQLColumnData>([
  ['metric', buildColumn('metric', ['aggregate_metric_double', 'double'])],
  ['mixed', buildColumn('mixed', ['aggregate_metric_double', 'long', 'integer'])],
  [
    'allNumeric',
    buildColumn('allNumeric', [
      'aggregate_metric_double',
      'long',
      'integer',
      'unsigned_long',
      'double',
      'short',
      'byte',
      'float',
      'half_float',
      'scaled_float',
    ]),
  ],
  ['withKeyword', buildColumn('withKeyword', ['aggregate_metric_double', 'keyword'])],
  ['withCounter', buildColumn('withCounter', ['aggregate_metric_double', 'counter_double'])],
  ['onlyMetric', buildColumn('onlyMetric', ['aggregate_metric_double'])],
  ['textOrKeyword', buildColumn('textOrKeyword', ['text', 'keyword'])],
  ['plain', { name: 'plain', type: 'double', userDefined: false } as ESQLColumnData],
]);

const parseFunction = (query: string): ESQLFunction => {
  const { root } = Parser.parseExpression(query);
  return root as ESQLFunction;
};

const firstColumn = (query: string): ESQLColumn => parseFunction(query).args[0] as ESQLColumn;

describe('implicit union casts', () => {
  describe('getExpressionType', () => {
    it.each([
      ['max(metric)', 'double'],
      ['min(metric)', 'double'],
      ['sum(metric)', 'double'],
      ['avg(metric)', 'double'],
      ['median(metric)', 'double'],
      ['count(metric)', 'long'],
      ['AVG(metric)', 'double'],
      ['avg(mixed)', 'double'],
      ['avg(allNumeric)', 'double'],
    ])('types %s as %s', (query, expected) => {
      expect(getExpressionType(parseFunction(query), columns)).toBe(expected);
    });

    it.each(['==', '!=', '>', '>=', '<', '<='])('types a comparison with %s as boolean', (op) => {
      expect(getExpressionType(parseFunction(`metric ${op} 1`), columns)).toBe('boolean');
      expect(getExpressionType(parseFunction(`1 ${op} metric`), columns)).toBe('boolean');
    });

    it.each(['avg(withKeyword)', 'avg(withCounter)', 'avg(onlyMetric)', 'avg(textOrKeyword)'])(
      'keeps %s untyped because no cast applies',
      (query) => {
        expect(getExpressionType(parseFunction(query), columns)).toBe('unknown');
      }
    );

    it('does not change the type of a non-conflicting column', () => {
      expect(getExpressionType(parseFunction('max(plain)'), columns)).toBe('double');
    });
  });

  describe('hasImplicitUnionCast', () => {
    it('applies to the first argument of a function', () => {
      expect(hasImplicitUnionCast('avg', 0, firstColumn('avg(metric)'), columns)).toBe(true);
    });

    it('does not apply to later arguments of a function', () => {
      expect(hasImplicitUnionCast('percentile', 1, firstColumn('avg(metric)'), columns)).toBe(
        false
      );
    });

    it('applies to either operand of a comparison, by symbol', () => {
      expect(hasImplicitUnionCast('>', 0, firstColumn('avg(metric)'), columns)).toBe(true);
      expect(hasImplicitUnionCast('>', 1, firstColumn('avg(metric)'), columns)).toBe(true);
    });

    it('does not apply to a function without an entry', () => {
      expect(hasImplicitUnionCast('length', 0, firstColumn('avg(metric)'), columns)).toBe(false);
    });

    it('does not apply to a non-conflicting column', () => {
      expect(hasImplicitUnionCast('avg', 0, firstColumn('avg(plain)'), columns)).toBe(false);
    });
  });

  describe('applyImplicitUnionCastArgTypes', () => {
    it('keeps the argument types when there are no columns', () => {
      const fn = parseFunction('avg(metric)');

      expect(applyImplicitUnionCastArgTypes('avg', fn.args, ['unknown'], undefined)).toEqual([
        'unknown',
      ]);
    });

    it('only rewrites the field argument of a function', () => {
      const fn = parseFunction('percentile(metric, metric)');

      expect(
        applyImplicitUnionCastArgTypes('percentile', fn.args, ['unknown', 'unknown'], columns)
      ).toEqual(['double', 'unknown']);
    });
  });
});
