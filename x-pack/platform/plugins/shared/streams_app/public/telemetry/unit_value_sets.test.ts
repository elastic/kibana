/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  toDiagnosticCodes,
  toProcessorTypes,
  toSourceType,
  toStorageType,
} from './unit_value_sets';

describe('telemetry allowlists', () => {
  it('replaces unknown component types with other', () => {
    expect(toSourceType('custom_source')).toBe('other');
    expect(toStorageType('custom_destination')).toBe('other');
    expect(toProcessorTypes(['set', 'custom_processor', 'set'])).toEqual(['other', 'set']);
  });

  it('rejects unlisted diagnostics even when they look like known codes', () => {
    expect(
      toDiagnosticCodes([
        'E999_UNLISTED_VALUE',
        'E034_SCHEMA_VIOLATION',
        'private message',
        'unused_field',
      ])
    ).toEqual(['E034_SCHEMA_VIOLATION', 'other', 'unused_field']);
  });
});
