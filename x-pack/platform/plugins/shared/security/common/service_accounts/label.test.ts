/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getServiceAccountLabel } from './label';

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
