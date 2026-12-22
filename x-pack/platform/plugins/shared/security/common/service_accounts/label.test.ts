/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getServiceAccountLabel, getServiceAccountSecondaryName } from './label';

describe('getServiceAccountLabel', () => {
  it('prefers the full name', () => {
    expect(getServiceAccountLabel({ fullName: 'Night Operator', name: 'night-operator' })).toBe(
      'Night Operator'
    );
  });

  it('trims the full name', () => {
    expect(getServiceAccountLabel({ fullName: '  Night Operator ', name: 'night-operator' })).toBe(
      'Night Operator'
    );
  });

  it.each([undefined, '', '   '])('falls back to the name for a full name of %j', (fullName) => {
    expect(getServiceAccountLabel({ fullName, name: 'night-operator' })).toBe('night-operator');
  });
});

describe('getServiceAccountSecondaryName', () => {
  it('returns the name when it differs from the full name', () => {
    expect(getServiceAccountSecondaryName({ fullName: 'Night Operator', name: 'night-op' })).toBe(
      'night-op'
    );
  });

  it('returns nothing when the name equals the full name, ignoring surrounding whitespace', () => {
    expect(
      getServiceAccountSecondaryName({ fullName: 'night-op', name: 'night-op' })
    ).toBeUndefined();
    expect(
      getServiceAccountSecondaryName({ fullName: ' night-op ', name: 'night-op' })
    ).toBeUndefined();
  });

  it('returns nothing when there is no full name', () => {
    expect(getServiceAccountSecondaryName({ name: 'night-op' })).toBeUndefined();
    expect(getServiceAccountSecondaryName({ fullName: '  ', name: 'night-op' })).toBeUndefined();
  });

  it('returns nothing when there is no name', () => {
    expect(getServiceAccountSecondaryName({ fullName: 'Night Operator' })).toBeUndefined();
    expect(
      getServiceAccountSecondaryName({ fullName: 'Night Operator', name: '' })
    ).toBeUndefined();
  });
});
