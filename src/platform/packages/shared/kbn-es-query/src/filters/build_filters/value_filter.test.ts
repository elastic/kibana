/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildEsqlFilter, buildValueFilter } from './value_filter';

const dataset = { id: 'logs', title: 'logs' };
const field = { name: 'size', type: 'string' };

describe('buildValueFilter', () => {
  it('keeps one value with a phrase filter', () => {
    expect(buildValueFilter(field, 'big', dataset)).toMatchObject({
      meta: { index: 'logs' },
      query: { match_phrase: { size: 'big' } },
    });
  });

  it('keeps several values with a phrases filter', () => {
    expect(buildValueFilter(field, ['big', 'small'], dataset).meta).toMatchObject({
      index: 'logs',
      type: 'phrases',
      params: ['big', 'small'],
    });
  });

  it.each([null, undefined])('keeps no value (%p) with a negated exists filter', (value) => {
    expect(buildValueFilter(field, value, dataset)).toEqual({
      meta: { index: 'logs', negate: true },
      query: { exists: { field: 'size' } },
    });
  });

  it('takes a "__missing__" text for a value, as it is one in a document', () => {
    expect(buildValueFilter(field, '__missing__', dataset).query).toEqual({
      match_phrase: { size: '__missing__' },
    });
  });
});

describe('buildEsqlFilter', () => {
  it('builds the same filter as buildValueFilter, marked as an ES|QL one', () => {
    for (const value of ['big', ['big', 'small'], null]) {
      const { meta, ...rest } = buildEsqlFilter(field, value, dataset);
      const { meta: valueMeta, ...valueRest } = buildValueFilter(field, value, dataset);
      expect(rest).toEqual(valueRest);
      expect(meta).toEqual({ ...valueMeta, kind: 'esql' });
    }
  });
});
