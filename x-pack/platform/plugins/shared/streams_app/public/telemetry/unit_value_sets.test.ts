/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitChange } from '../services/unit_changes';
import {
  toChangedNodeTypes,
  toClientProblemCodes,
  toDiagnosticCodes,
  toFormStorageType,
  toProcessorTypes,
  toSourceType,
  toStorageType,
} from './unit_value_sets';

describe('unit value sets', () => {
  it('maps source types and sends unknown ones as other', () => {
    expect(toSourceType('otlp')).toBe('otlp');
    expect(toSourceType('es_prometheus_remote_write')).toBe('es_prometheus_remote_write');
    expect(toSourceType('kafka')).toBe('other');
  });

  it('maps destination types to storage types', () => {
    expect(toStorageType('elasticsearch')).toBe('local_elasticsearch');
    expect(toStorageType('remote_elasticsearch')).toBe('remote_elasticsearch');
    expect(toStorageType('s3')).toBe('external');
    expect(toStorageType('gcs')).toBe('other');
  });

  it('maps create form storage kinds to storage types', () => {
    expect(toFormStorageType('local_elasticsearch')).toBe('local_elasticsearch');
    expect(toFormStorageType('remote_elasticsearch')).toBe('remote_elasticsearch');
    expect(toFormStorageType('external_storage')).toBe('external');
    expect(toFormStorageType('something')).toBe('other');
  });

  it('keeps known processor types, maps the rest to other, and returns a unique sorted list', () => {
    expect(toProcessorTypes(['set', 'custom_thing', 'set'])).toEqual(['other', 'set']);
    expect(toProcessorTypes([])).toEqual([]);
  });

  it('sends server diagnostic codes only when they match the allowlist', () => {
    expect(
      toDiagnosticCodes([
        'unused_field',
        'made_up',
        'E034_SCHEMA_VIOLATION',
        'E034_SCHEMA_VIOLATION',
        'E1_bad code',
      ])
    ).toEqual(['E034_SCHEMA_VIOLATION', 'other', 'unused_field']);
  });

  it('keeps every code on the allowlist', () => {
    const codes = [
      'E012_TELEMETRY_SCOPE_MISMATCH',
      'E028_INVALID_CONFIG_TYPE',
      'E040_ROUTE_NO_SHARED_SIGNAL',
      'invalid_ottl',
      'unknown_reference',
    ];
    expect(toDiagnosticCodes(codes)).toEqual(codes);
  });

  it('maps a well-formed code that is not on the allowlist to other', () => {
    expect(toDiagnosticCodes(['E999_UNLISTED_VALUE', 'E101_OTTL_PARSE'])).toEqual(['other']);
  });

  it('returns the unique sorted kinds of the changes', () => {
    const changes: UnitChange[] = [
      { kind: 'source', op: 'added', id: 'a', name: 'secret-name' },
      { kind: 'source', op: 'removed', id: 'b', name: 'other-name' },
      { kind: 'other' },
    ];
    expect(toChangedNodeTypes(changes)).toEqual(['other', 'source']);
  });

  it('lists the client problem codes once each, in sorted order', () => {
    expect(
      toClientProblemCodes([
        { code: 'unfed_destination' },
        { code: 'duplicate_source_ids' },
        { code: 'unfed_destination' },
      ])
    ).toEqual(['duplicate_source_ids', 'unfed_destination']);
  });
});
