/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countryName } from './country_name';

describe('countryName', () => {
  it('names a country by its ISO code', () => {
    expect(countryName('DE')).toBe('Germany');
  });

  it('keeps a value that is not a region code', () => {
    expect(countryName('not a code')).toBe('not a code');
    expect(countryName('')).toBe('');
  });
});
