/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { decodeTabFacets, encodeTabFacets, TAB_FACETS_MAX_LENGTH } from './tab_facets';

const include = (value: string) => ({ value, exclude: false });

describe('tab facets', () => {
  it('keeps only tab-specific selections, including exclusions', () => {
    const method = [include('GET'), { value: 'POST', exclude: true }];
    const facets = encodeTabFacets('network', {
      browser: [include('Firefox')],
      method,
      domain: [],
    });
    expect(decodeTabFacets('network', facets)).toEqual({ method });
    expect(decodeTabFacets('errors', facets)).toBeUndefined();
    expect(encodeTabFacets('network', { method: [] })).toBeUndefined();
  });

  it('keeps error types separate from HTTP filters', () => {
    const filters = { errorType: [include('TypeError')] };
    const facets = encodeTabFacets('errors', filters);
    expect(decodeTabFacets('errors', facets)).toEqual(filters);
    expect(decodeTabFacets('network', facets)).toBeUndefined();
  });

  it.each([
    {},
    { method: [] },
    { method: [include('GET'), { value: 'GET', exclude: true }] },
    { domain: [include('')] },
    { statusCode: [include('500 OR true')] },
    { statusCode: [include('600')] },
    { requestUrl: [include('x'.repeat(1025))] },
    { method: Array.from({ length: 11 }, (_, i) => include(`METHOD${i}`)) },
    { browser: [include('Chrome')] },
  ])('rejects an invalid selection: %j', (input) => {
    expect(decodeTabFacets('network', encode(input))).toBeUndefined();
  });

  it('bounds the whole encoded parameter', () => {
    const facets = encode({
      requestUrl: Array.from({ length: 9 }, (_, i) => include(`${i}${'a'.repeat(1000)}`)),
    });
    expect(facets.length).toBeGreaterThan(TAB_FACETS_MAX_LENGTH);
    expect(decodeTabFacets('network', facets)).toBeUndefined();
  });
});
