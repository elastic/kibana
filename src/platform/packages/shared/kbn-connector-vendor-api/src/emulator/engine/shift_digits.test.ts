/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { shiftDigits } from './shift_digits';

describe('shiftDigits', () => {
  it.each([
    ['C1', 4, 'C5'],
    ['19', 2, '21'],
    ['a-09', 1, 'a-10'],
    ['00000000-0000-4000-8000-000000000000', 2, '00000000-0000-4000-8000-000000000002'],
    ['3fa85f64-5717-4562-b3fc-2c963f66afa9', 1, '3fa85f64-5717-4562-b3fc-2c963f67afa0'],
  ])('counts %s up by %i to %s', (value, by, expected) => {
    expect(shiftDigits(value, by)).toBe(expected);
  });

  it.each([
    ['without digits', 'string', 1],
    ['when the count outgrows the digits', 'C9', 1],
  ])('gives undefined %s', (_, value, by) => {
    expect(shiftDigits(value, by)).toBeUndefined();
  });
});
