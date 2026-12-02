/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEntityNameFallback } from './get_entity_name_fallback';

const IDENTITY_FIELDS = ['host.id', 'host.name', 'host.hostname'];

describe('getEntityNameFallback', () => {
  it('returns the first identity field with a value, in ranking order', () => {
    expect(
      getEntityNameFallback(
        { 'host.id': 'abc123', 'host.name': null, 'host.hostname': 'web-001' },
        IDENTITY_FIELDS
      )
    ).toBe('abc123');
  });

  it('skips identity fields without a value', () => {
    expect(
      getEntityNameFallback(
        { 'host.id': null, 'host.name': null, 'host.hostname': 'web-001' },
        IDENTITY_FIELDS
      )
    ).toBe('web-001');
  });

  it('treats a missing field and a multi-value cell without values as having no value', () => {
    expect(
      getEntityNameFallback({ 'host.name': [], 'host.hostname': ['web-001'] }, IDENTITY_FIELDS)
    ).toEqual(['web-001']);
  });

  it('keeps a falsy value that renders as text', () => {
    expect(getEntityNameFallback({ 'host.id': 0 }, IDENTITY_FIELDS)).toBe(0);
  });

  it('returns null when no identity field has a value', () => {
    expect(
      getEntityNameFallback({ 'host.id': null, 'host.name': [null] }, IDENTITY_FIELDS)
    ).toBeNull();
    expect(getEntityNameFallback({ 'host.id': 'abc123' }, [])).toBeNull();
  });
});
