/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_ACCOUNT_NAME_REGEX } from './constants';
import { toServiceAccountName } from './to_service_account_name';

describe('toServiceAccountName', () => {
  it.each([
    ['Night Operator', 'night-operator'],
    ['  My  Account!! ', 'my-account'],
    ['A - B', 'a-b'],
    ['_x_', 'x'],
    ['Alert Zero: Worker #1', 'alert-zero-worker-1'],
    ['snake_case_stays', 'snake_case_stays'],
    ['日本語', ''],
    ['', ''],
  ])('turns %j into %j', (fullName, expected) => {
    expect(toServiceAccountName(fullName)).toBe(expected);
  });

  it('leaves a 100-character value of `a` unchanged', () => {
    expect(toServiceAccountName('a'.repeat(100))).toBe('a'.repeat(100));
  });

  it('caps the length of the name', () => {
    expect(toServiceAccountName('a'.repeat(200))).toHaveLength(128);
  });

  it.each(['Night Operator', '  My  Account!! ', '_x_', 'Alert Zero: Worker #1', '---a---'])(
    'gives a name that satisfies the name rules for %j',
    (fullName) => {
      expect(toServiceAccountName(fullName)).toMatch(SERVICE_ACCOUNT_NAME_REGEX);
    }
  );
});
