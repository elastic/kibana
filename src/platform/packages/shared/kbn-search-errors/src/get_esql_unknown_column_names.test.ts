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

const esError = (reason: string, type = 'verification_exception'): IEsError => ({
  statusCode: 400,
  message: type,
  attributes: { error: { type, reason } },
});

describe('getEsqlUnknownColumnNames', () => {
  // Reasons as Elasticsearch returns them.
  it.each([
    [
      'one missing column',
      'Found 1 problem\nline 1:51: Unknown column [not_a_field]',
      ['not_a_field'],
    ],
    [
      'several missing columns',
      'Found 2 problems\nline 1:72: Unknown column [nope_b]\nline 1:61: Unknown column [nope_a]',
      ['nope_b', 'nope_a'],
    ],
    [
      'the same column twice',
      'Found 2 problems\nline 1:61: Unknown column [nope_a]\nline 1:78: Unknown column [nope_a]',
      ['nope_a'],
    ],
    [
      'a column with one suggestion',
      'Found 1 problem\nline 1:63: Unknown column [Carier], did you mean [Carrier]?',
      ['Carier'],
    ],
    [
      'a column with several suggestions',
      'Found 1 problem\nline 1:61: Unknown column [DistanceK], did you mean any of [DistanceKm, DistanceMi]?',
      ['DistanceK'],
    ],
    [
      'a name with spaces',
      'Found 1 problem\nline 1:63: Unknown column [my missing field]',
      ['my missing field'],
    ],
    [
      'a name with brackets',
      'Found 1 problem\nline 1:63: Unknown column [odd]name[x]',
      ['odd]name[x'],
    ],
    [
      'a missing column next to another problem',
      'Found 2 problems\nline 1:56: Unknown column [nope_a]\nline 1:72: argument of [ABS(Carrier)] must be [numeric], found value [Carrier] type [keyword]',
      ['nope_a'],
    ],
    [
      'a missing column inside a view',
      'Found 1 problem\nline 1:20 (in view [my_view]): Unknown column [nope_a]',
      ['nope_a'],
    ],
    [
      'an async result read after it failed',
      'verification_exception: Found 1 problem\nline 1:51: Unknown column [not_a_field]',
      ['not_a_field'],
    ],
    ['a reason without a position', 'Unknown column [not_a_field]', ['not_a_field']],
  ])('returns the names for %s', (_, reason, expectedNames) => {
    expect(getEsqlUnknownColumnNames(esError(reason))).toEqual(expectedNames);
  });

  it.each([
    ['a missing index', esError('Unknown index [pm-missing-a]')],
    [
      'an unknown function',
      esError('Found 1 problem\nline 1:56: Unknown function [nofunc], did you mean [round]?'),
    ],
    [
      'a problem that only quotes the text',
      esError(
        'Found 1 problem\nline 1:56: argument of [ABS("Unknown column [x]")] must be [numeric], found value ["Unknown column [x]"] type [Unknown column [x]'
      ),
    ],
    [
      'another type of error',
      esError('line 1:51: Unknown column [not_a_field]', 'parsing_exception'),
    ],
  ])('returns an empty list for %s', (_, error) => {
    expect(getEsqlUnknownColumnNames(error)).toEqual([]);
  });
});
