/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEntityId, getEntityIdField } from './get_entity_id';

describe('getEntityIdField', () => {
  it('returns the name of the id column', () => {
    expect(
      getEntityIdField([
        { name: 'host.name', kind: 'identity' },
        { name: 'entity.id', kind: 'id' },
      ])
    ).toBe('entity.id');
  });

  it('returns undefined when no column is the id', () => {
    expect(getEntityIdField([{ name: 'host.name', kind: 'identity' }])).toBeUndefined();
  });
});

describe('getEntityId', () => {
  it('returns the id of the row as a string', () => {
    expect(getEntityId({ 'entity.id': 'host-1' }, 'entity.id')).toBe('host-1');
    expect(getEntityId({ 'entity.id': 0 }, 'entity.id')).toBe('0');
  });

  it('returns the first value of a multi-value id', () => {
    expect(getEntityId({ 'entity.id': ['host-1', 'host-2'] }, 'entity.id')).toBe('host-1');
  });

  it('returns undefined when the id is null or missing', () => {
    expect(getEntityId({ 'entity.id': null }, 'entity.id')).toBeUndefined();
    expect(getEntityId({}, 'entity.id')).toBeUndefined();
  });
});
