/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IEsError } from './types';
import { getNotFoundIndexNames } from './get_not_found_index_names';

const esError = (error: estypes.ErrorCause): IEsError => ({
  statusCode: 404,
  message: error.type,
  attributes: { error },
});

describe('getNotFoundIndexNames', () => {
  it('returns the name of one missing source', () => {
    expect(
      getNotFoundIndexNames(
        esError({
          type: 'index_not_found_exception',
          reason: 'no such index [pm-missing-logs]',
          'resource.type': 'index_or_alias',
          'resource.id': 'pm-missing-logs',
          index_uuid: '_na_',
          index: 'pm-missing-logs',
        })
      )
    ).toEqual(['pm-missing-logs']);
  });

  it('returns every name of a missing index expression, without duplicates', () => {
    expect(
      getNotFoundIndexNames(
        esError({
          type: 'index_not_found_exception',
          reason: 'no such index [null]',
          'resource.type': 'index_expression',
          'resource.id': ['pm-missing-a', 'pm-missing-b', 'pm-missing-a'],
        })
      )
    ).toEqual(['pm-missing-a', 'pm-missing-b']);
  });

  it('returns an empty list when the error does not name a resource', () => {
    expect(
      getNotFoundIndexNames(
        esError({
          type: 'index_not_found_exception',
          // As returned for a wildcard that matches nothing. The reason names the pattern, but it is not read.
          reason: 'no such index [pm-nope-*]',
        })
      )
    ).toEqual([]);
  });

  it('returns an empty list when no indices exist at all', () => {
    expect(
      getNotFoundIndexNames(
        // Taken from Elasticsearch's IndexNameExpressionResolver source, not from an observed response.
        esError({
          type: 'index_not_found_exception',
          reason: 'no such index [_all] and no indices exist',
          'resource.type': 'index_or_alias',
          'resource.id': '_all',
        })
      )
    ).toEqual([]);
  });

  it('returns an empty list for another error that names a resource', () => {
    expect(
      getNotFoundIndexNames(
        esError({
          type: 'aliases_not_found_exception',
          reason: 'aliases [pm-missing-alias] missing',
          'resource.type': 'aliases',
          'resource.id': 'pm-missing-alias',
        })
      )
    ).toEqual([]);
  });
});
