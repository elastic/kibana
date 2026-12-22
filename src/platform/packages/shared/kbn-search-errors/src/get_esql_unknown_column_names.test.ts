/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';
import { getEsqlUnknownColumnNames } from './get_esql_unknown_column_names';

const verificationError = (reason: string): IEsError => ({
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
});

describe('getEsqlUnknownColumnNames', () => {
  // Reasons as Elasticsearch returns them.
  it.each([
    [
      'a missing column',
      'Found 1 problem\nline 1:51: Unknown column [not_a_field]',
      ['not_a_field'],
    ],
    [
      'a missing column with a suggestion',
      'Found 1 problem\nline 1:63: Unknown column [Carier], did you mean [Carrier]?',
      ['Carier'],
    ],
    [
      'a missing column next to another problem',
      'Found 2 problems\nline 1:56: Unknown column [nope_a]\nline 1:72: argument of [ABS(Carrier)] must be [numeric], found value [Carrier] type [keyword]',
      ['nope_a'],
    ],
  ])('returns the name of %s', (_, reason, expectedNames) => {
    expect(getEsqlUnknownColumnNames(verificationError(reason))).toEqual(expectedNames);
  });
});
