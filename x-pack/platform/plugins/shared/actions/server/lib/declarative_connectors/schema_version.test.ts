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
  it('puts the implemented features at schemaVersion 2 and the planned ones at 3', () => {
    expect(SCHEMA_VERSION_FEATURES).toEqual({
      conditional_values: 2,
      request_variants: 2,
      template_filters: 2,
      input_constraints: 3,
      response_types: 3,
      pagination: 3,
      multiple_urls: 3,
    });
  });

  it('needs no version above the supported one for an implemented feature', () => {
    for (const feature of ['conditional_values', 'request_variants', 'template_filters'] as const) {
      expect(SCHEMA_VERSION_FEATURES[feature]).toBeLessThanOrEqual(SUPPORTED_SCHEMA_VERSION);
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
      getSchemaVersionFeatureError({ schemaVersion: 2 }, ['request_variants', 'template_filters'])
    ).toBeUndefined();
  });

  it('names each feature newer than the declared version once', () => {
    const error = getSchemaVersionFeatureError({ schemaVersion: 1 }, [
      'request_variants',
      'request_variants',
      'conditional_values',
    ]);
    expect(error).toBeInstanceOf(DeclarativeConnectorSpecError);
    expect(error?.message).toBe(
      'Declarative connector definition declares schemaVersion 1 but uses "request_variants" (needs schemaVersion 2), "conditional_values" (needs schemaVersion 2).'
    );
  });
});
