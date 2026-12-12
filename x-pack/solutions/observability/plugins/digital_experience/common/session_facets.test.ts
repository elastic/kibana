/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { FILTER_VALUE_CAP } from './filter_values';
import {
  decodeSessionFacets,
  encodeSessionFacets,
  sessionFacetsParamIssue,
  SESSION_FACETS_PARAM_MAX_LENGTH,
} from './session_facets';

const include = (value: string) => ({ value, exclude: false });
const exclude = (value: string) => ({ value, exclude: true });

describe('session facets', () => {
  it('keeps single includes in scalar params and omits empty selections', () => {
    const query = { browser: 'Chrome', os: 'Linux', country: 'NL', entryPage: '/cart?a=b' };
    expect(encodeSessionFacets(decodeSessionFacets(query))).toEqual(query);
    expect(encodeSessionFacets({ browser: [] })).toEqual({});
  });

  it('round trips only complex selections in facets', () => {
    const complex = {
      browser: [include('Chrome'), exclude('Safari'), include('Firefox')],
      entryPage: [exclude("/cart/!('a,b')")],
    };
    const filters = { ...complex, country: [include('DE')] };
    const query = encodeSessionFacets(filters);
    expect(query).toEqual({ country: 'DE', facets: encode(complex) });
    expect(sessionFacetsParamIssue(encode(complex))).toBeUndefined();
    expect(decodeSessionFacets(query)).toEqual(filters);
  });

  it.each([
    '',
    'broken',
    'x'.repeat(SESSION_FACETS_PARAM_MAX_LENGTH + 1),
    encode({}),
    encode({ other: [exclude('Chrome')] }),
    encode({ browser: [include('Chrome')] }),
    encode({ os: [] }),
    encode({ os: [exclude('')] }),
    encode({ os: [{ value: 'macOS', exclude: 'true' }] }),
    encode({ os: [{ ...exclude('macOS'), extra: true }] }),
    encode({ country: [exclude('a'.repeat(17))] }),
    encode({ entryPage: [exclude('/'.repeat(1025))] }),
    encode({ browser: [include('Chrome'), exclude('Chrome')] }),
    encode({ browser: Array.from({ length: FILTER_VALUE_CAP + 1 }, (_, i) => include(`${i}`)) }),
  ])('rejects malformed facets #%# without losing valid scalar filters', (facets) => {
    expect(sessionFacetsParamIssue(facets)).toBeDefined();
    expect(decodeSessionFacets({ facets, country: 'NL' })).toEqual({ country: [include('NL')] });
  });
});
