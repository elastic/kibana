/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';
import { getUnauthorizedIndexNames } from './get_unauthorized_index_names';

const esError = (reason: string, type = 'security_exception'): IEsError => ({
  statusCode: 403,
  message: type,
  attributes: { error: { type, reason } },
});

const PREFIX =
  'action [indices:data/read/esql/search_shards] is unauthorized for user [no_access_test] with effective roles [no_access_test]';
const SUFFIX = ', this action is granted by the index privileges [read,all]';

describe('getUnauthorizedIndexNames', () => {
  // Reasons in the format Elasticsearch returns them.
  it.each([
    ['one index', `${PREFIX} on indices [secret-a]${SUFFIX}`, ['secret-a']],
    [
      'several indices',
      `${PREFIX} on indices [secret-a,secret-b]${SUFFIX}`,
      ['secret-a', 'secret-b'],
    ],
    [
      'only restricted indices',
      `${PREFIX} on restricted indices [.security-7]${SUFFIX}`,
      ['.security-7'],
    ],
    [
      'regular and restricted indices',
      `${PREFIX} on indices [secret-a] and restricted indices [.security-7]${SUFFIX}`,
      ['secret-a', '.security-7'],
    ],
    [
      'a name with a bracket next to another index',
      `${PREFIX} on indices [secret]x,secret-b]${SUFFIX}`,
      ['secret]x', 'secret-b'],
    ],
  ])('returns the names for %s', (_, reason, expectedNames) => {
    expect(getUnauthorizedIndexNames(esError(reason))).toEqual(expectedNames);
  });

  it('returns an empty list when the error names no indices', () => {
    expect(getUnauthorizedIndexNames(esError(`${PREFIX}${SUFFIX}`))).toEqual([]);
  });

  it('returns an empty list for other error types', () => {
    const reason = `${PREFIX} on indices [secret-a]${SUFFIX}`;
    expect(getUnauthorizedIndexNames(esError(reason, 'verification_exception'))).toEqual([]);
  });
});
