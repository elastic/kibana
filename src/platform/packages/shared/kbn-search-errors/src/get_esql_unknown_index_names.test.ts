/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';
import { getEsqlUnknownIndexNames } from './get_esql_unknown_index_names';

const verificationError = (reason: string): IEsError => ({
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
});

describe('getEsqlUnknownIndexNames', () => {
  // Reasons as Elasticsearch returns them.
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
    [
      'a missing index behind several views',
      'Unknown index [pm-missing-view-source] referenced by views [my_view], [other_view]',
      ['pm-missing-view-source'],
    ],
    [
      'an async result read after it failed',
      'verification_exception: Unknown index [pm-missing-a,pm-missing-b]',
      ['pm-missing-a', 'pm-missing-b'],
    ],
    ['a SQL query', 'Found 1 problem\nline 1:15: Unknown index [pm-missing-a]', ['pm-missing-a']],
    [
      'a name with a bracket next to another source',
      'Unknown index [logs]x,pm-missing-b]',
      ['logs]x', 'pm-missing-b'],
    ],
    ['a name with a bracket before a semicolon', 'Unknown index [logs];x]', ['logs];x']],
  ])('returns the names for %s', (_, reason, expectedNames) => {
    expect(getEsqlUnknownIndexNames(verificationError(reason))).toEqual(expectedNames);
  });

  it('returns an empty list for other verification problems', () => {
    expect(
      getEsqlUnknownIndexNames(
        verificationError('Found 1 problem\nline 1:51: Unknown column [not_a_field]')
      )
    ).toEqual([]);
  });
});
