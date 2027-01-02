/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ValidationFuncArg } from '../../../shared_imports';
import { dateMathValidator } from './date_math_validator';

const validate = (value: string) =>
  dateMathValidator({ path: 'to', value } as ValidationFuncArg<Record<string, unknown>, string>);

describe('dateMathValidator', () => {
  test.each(['now', 'now-1m', 'now-3d', 'now+2m'])('accepts "%s"', (value) => {
    expect(validate(value)).toBeUndefined();
  });

  test.each(['random', 'not date math', 'now-1x', 'now+', ''])('rejects "%s"', (value) => {
    expect(validate(value)).toMatchObject({ code: 'ERR_DATE_MATH_INVALID', path: 'to' });
  });
});
