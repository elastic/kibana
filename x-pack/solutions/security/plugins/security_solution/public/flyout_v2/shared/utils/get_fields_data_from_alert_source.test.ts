/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createGetFieldsDataFromAlertSource } from './get_fields_data_from_alert_source';

describe('createGetFieldsDataFromAlertSource', () => {
  it('returns host.name and user.name from flat ECS slices on _source', () => {
    const getFieldsData = createGetFieldsDataFromAlertSource({
      host: { name: 'host-a', id: 'uuid-host' },
      user: { name: 'alice' },
      '@timestamp': '2025-01-01T00:00:00.000Z',
    });

    expect(getFieldsData('host.name')).toBe('host-a');
    expect(getFieldsData('user.name')).toBe('alice');
    expect(getFieldsData('host.id')).toBe('uuid-host');
    expect(getFieldsData('@timestamp')).toBe('2025-01-01T00:00:00.000Z');
  });

  it('returns undefined for missing fields', () => {
    const getFieldsData = createGetFieldsDataFromAlertSource({ host: { name: 'h' } });

    expect(getFieldsData('user.name')).toBeUndefined();
  });

  describe('flat keys, as returned by a logsdb_columnar index', () => {
    it('returns host and user fields from one-level flat keys', () => {
      const getFieldsData = createGetFieldsDataFromAlertSource({
        'host.name': 'host-a',
        'host.id': 'uuid-host',
        'user.name': 'alice',
        '@timestamp': '2025-01-01T00:00:00.000Z',
      });

      expect(getFieldsData('host.name')).toBe('host-a');
      expect(getFieldsData('host.id')).toBe('uuid-host');
      expect(getFieldsData('user.name')).toBe('alice');
      expect(getFieldsData('@timestamp')).toBe('2025-01-01T00:00:00.000Z');
    });

    it('coerces a flat array value the same way as the nested path', () => {
      const getFieldsData = createGetFieldsDataFromAlertSource({
        'host.name': ['host-a'],
        'user.name': [],
      });

      expect(getFieldsData('host.name')).toBe('host-a');
      expect(getFieldsData('user.name')).toBeUndefined();
    });

    it('leaves deeper flat keys unresolved', () => {
      const getFieldsData = createGetFieldsDataFromAlertSource({
        'host.os.name': 'Windows',
        'host.name': 'host-a',
      });

      expect(getFieldsData('host.os.name')).toBeUndefined();
      expect(getFieldsData('host.name')).toBe('host-a');
    });

    it('prefers the nested object when both shapes are present', () => {
      const getFieldsData = createGetFieldsDataFromAlertSource({
        host: { name: 'nested-host' },
        'host.name': 'flat-host',
        'host.id': 'flat-id',
      });

      expect(getFieldsData('host.name')).toBe('nested-host');
      expect(getFieldsData('host.id')).toBe('flat-id');
    });

    it('gives the same values for flat and nested source', () => {
      const nested = createGetFieldsDataFromAlertSource({
        host: { name: 'host-a', id: 'uuid-host' },
        user: { name: 'alice' },
      });
      const flat = createGetFieldsDataFromAlertSource({
        'host.name': 'host-a',
        'host.id': 'uuid-host',
        'user.name': 'alice',
      });

      for (const field of ['host.name', 'host.id', 'user.name']) {
        expect(flat(field)).toBe(nested(field));
      }
    });
  });
});
