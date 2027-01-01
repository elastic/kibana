/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SUPPORTED_SCHEMA_VERSION, assertSupportedSchemaVersion } from './schema_version';
import { DeclarativeConnectorSpecError } from './types';

describe('assertSupportedSchemaVersion', () => {
  it('accepts the supported version', () => {
    expect(() =>
      assertSupportedSchemaVersion({ schemaVersion: SUPPORTED_SCHEMA_VERSION })
    ).not.toThrow();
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
