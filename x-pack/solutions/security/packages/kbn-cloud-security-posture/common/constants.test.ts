/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityStoreEuidApi } from '@kbn/entity-store/common/euid_helpers';
import { getEntitySourceFieldsFromRecord } from './constants';

const IDENTITY_SOURCE_FIELDS: Record<string, string[]> = {
  user: ['user.name', 'user.email', 'host.id'],
  host: ['host.id', 'host.name'],
  service: ['service.name'],
  generic: ['entity.id'],
};

const euidApi = {
  euid: {
    getEuidSourceFields: (type: string) => ({ identitySourceFields: IDENTITY_SOURCE_FIELDS[type] }),
  },
  getBuiltInEntityDefinition: (type: string) => type,
} as unknown as EntityStoreEuidApi;

const sourceFieldsOf = (entityId: string, record: object) =>
  getEntitySourceFieldsFromRecord({ entityId, record, euidApi });

describe('getEntitySourceFieldsFromRecord', () => {
  it("keeps the identity fields of the entity's type and the namespace fields", () => {
    expect(
      sourceFieldsOf('user:alice@h1@local', {
        'user.name': 'alice',
        'host.id': 'h1',
        'event.dataset': 'gcp.audit',
        'cloud.provider': 'gcp',
      })
    ).toEqual({
      'user.name': 'alice',
      'host.id': 'h1',
      'event.dataset': 'gcp.audit',
      'cloud.provider': 'gcp',
    });
  });

  it('drops every other field of the record', () => {
    expect(
      sourceFieldsOf('host:h1', {
        'host.id': 'h1',
        'host.name': 'h1-name',
        'user.name': 'alice',
        'entity.name': 'h1',
      })
    ).toEqual({ 'host.id': 'h1', 'host.name': 'h1-name' });
  });

  it('reads a nested record the same as a flat one', () => {
    expect(
      sourceFieldsOf('user:alice@h1@local', {
        user: { name: 'alice' },
        host: { id: 'h1' },
        event: { dataset: 'gcp.audit', kind: ['event', 'signal'] },
      })
    ).toEqual({
      'user.name': 'alice',
      'host.id': 'h1',
      'event.dataset': 'gcp.audit',
      'event.kind': ['event', 'signal'],
    });
  });

  it('turns values into strings and keeps multi-valued fields as arrays', () => {
    expect(sourceFieldsOf('host:h1', { 'host.id': 7, 'host.name': ['a', 2] })).toEqual({
      'host.id': '7',
      'host.name': ['a', '2'],
    });
  });

  it('skips fields the record does not have', () => {
    expect(sourceFieldsOf('host:h1', { 'host.id': 'h1', 'host.name': null })).toEqual({
      'host.id': 'h1',
    });
  });

  it('uses the generic identity fields for an id without a known type prefix', () => {
    expect(sourceFieldsOf('abc-123', { 'entity.id': 'abc-123', 'host.id': 'h1' })).toEqual({
      'entity.id': 'abc-123',
    });
  });

  it('returns the same fields when given its own output', () => {
    const once = sourceFieldsOf('user:alice@h1@local', { user: { name: 'alice' } });

    expect(sourceFieldsOf('user:alice@h1@local', once)).toEqual(once);
  });
});
