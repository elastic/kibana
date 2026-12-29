/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SCHEMA_VERSION_FEATURES,
  SUPPORTED_SCHEMA_VERSION,
  assertSupportedSchemaVersion,
  getSchemaVersionFeatureError,
} from './schema_version';
import { DeclarativeConnectorSpecError } from './types';

describe('SCHEMA_VERSION_FEATURES', () => {
  it('lists every planned format feature at schemaVersion 2', () => {
    expect(SCHEMA_VERSION_FEATURES).toEqual({
      conditional_values: 2,
      request_variants: 2,
      template_filters: 2,
      input_constraints: 2,
      response_types: 2,
      pagination: 2,
      multiple_urls: 2,
    });
  });

  it('never needs a version above the supported one', () => {
    for (const version of Object.values(SCHEMA_VERSION_FEATURES)) {
      expect(version).toBeLessThanOrEqual(SUPPORTED_SCHEMA_VERSION);
    }
  });
});

describe('assertSupportedSchemaVersion', () => {
  it.each([1, SUPPORTED_SCHEMA_VERSION])('accepts schemaVersion %s', (schemaVersion) => {
    expect(() => assertSupportedSchemaVersion({ schemaVersion })).not.toThrow();
  });

  it('refuses a higher version, naming it and the supported maximum', () => {
    const future = SUPPORTED_SCHEMA_VERSION + 1;
    expect(() => assertSupportedSchemaVersion({ schemaVersion: future })).toThrow(
      new DeclarativeConnectorSpecError(
        `Declarative connector definition uses schemaVersion ${future}, but this Kibana supports up to schemaVersion ${SUPPORTED_SCHEMA_VERSION}.`
      )
    );
  });

  it.each([undefined, null, 'x', [], { schemaVersion: '9' }, { schemaVersion: 1.5 }])(
    'leaves malformed input %j to schema validation',
    (parsed) => {
      expect(() => assertSupportedSchemaVersion(parsed)).not.toThrow();
    }
  );
});

describe('getSchemaVersionFeatureError', () => {
  it('returns undefined when no feature is used', () => {
    expect(getSchemaVersionFeatureError({ schemaVersion: 1 }, [])).toBeUndefined();
  });

  it('returns undefined when the declared version covers every feature', () => {
    expect(
      getSchemaVersionFeatureError({ schemaVersion: 2 }, ['pagination', 'template_filters'])
    ).toBeUndefined();
  });

  it('names each feature newer than the declared version once', () => {
    const error = getSchemaVersionFeatureError({ schemaVersion: 1 }, [
      'pagination',
      'pagination',
      'multiple_urls',
    ]);
    expect(error).toBeInstanceOf(DeclarativeConnectorSpecError);
    expect(error?.message).toBe(
      'Declarative connector definition declares schemaVersion 1 but uses "pagination" (needs schemaVersion 2), "multiple_urls" (needs schemaVersion 2).'
    );
  });
});
