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
import { getEsqlUnknownIndexNames } from './get_esql_unknown_index_names';

const createError = (error: estypes.ErrorCause): IEsError => ({
  statusCode: 400,
  message: error.type,
  attributes: { error },
});

const verificationError = (reason: string): IEsError =>
  createError({ type: 'verification_exception', reason });

describe('getEsqlUnknownIndexNames', () => {
  // Reasons returned by Elasticsearch for the cases listed in the PR description.
  it.each([
    ['one missing source', 'Unknown index [pm-missing-logs]', ['pm-missing-logs']],
    [
      'several sources in one FROM',
      'Unknown index [pm-missing-a,pm-missing-b]',
      ['pm-missing-a', 'pm-missing-b'],
    ],
    ['the same source twice', 'Unknown index [pm-missing-a,pm-missing-a]', ['pm-missing-a']],
    [
      'a wildcard next to a missing source',
      'Unknown index [pm-nope-*,pm-missing-a]',
      ['pm-nope-*', 'pm-missing-a'],
    ],
    [
      'missing LOOKUP JOIN indices',
      'Found 2 problems\nline 1:44: Unknown index [lookup-a]\nline 1:80: Unknown index [lookup-b]',
      ['lookup-a', 'lookup-b'],
    ],
    [
      'missing indices on several clusters',
      'Unknown index [pm-missing-a]; Unknown index [my_remote:logs-web]',
      ['pm-missing-a', 'my_remote:logs-web'],
    ],
    [
      'a missing index behind a view',
      'Unknown index [pm-missing-view-source] referenced by view [my_view]',
      ['pm-missing-view-source'],
    ],
  ])('returns the names for %s', (_, reason, expectedNames) => {
    expect(getEsqlUnknownIndexNames(verificationError(reason))).toEqual(expectedNames);
  });

  it('trims spaces around the names', () => {
    expect(getEsqlUnknownIndexNames(verificationError('Unknown index [logs-a, logs-b]'))).toEqual([
      'logs-a',
      'logs-b',
    ]);
  });

  it('finds the names in a nested cause', () => {
    const err = createError({
      type: 'status_exception',
      reason: 'Async search failed',
      caused_by: { type: 'verification_exception', reason: 'Unknown index [pm-missing-logs]' },
    });

    expect(getEsqlUnknownIndexNames(err)).toEqual(['pm-missing-logs']);
  });

  it('returns an empty list for other verification problems', () => {
    expect(
      getEsqlUnknownIndexNames(
        verificationError('Found 1 problem\nline 1:51: Unknown column [not_a_field]')
      )
    ).toEqual([]);
  });

  it('returns an empty list when the error has no Elasticsearch body', () => {
    expect(getEsqlUnknownIndexNames({ statusCode: 500, message: 'Internal Server Error' })).toEqual(
      []
    );
  });
});
