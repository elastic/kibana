/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import {
  getAuthFieldsPersistedInConfig,
  getAuthFieldsPersistedInConfigFromSpec,
} from './auth_fields_persisted_in_config';
import { generateSecretsSchemaFromSpec } from './generate_secrets_schema_from_spec';

const authSpec = { types: ['aws_credentials', 'aws_identity_federation'] };

describe('getAuthFieldsPersistedInConfigFromSpec', () => {
  it('lists the role ARN of aws_identity_federation and nothing from aws_credentials', () => {
    expect(getAuthFieldsPersistedInConfigFromSpec(authSpec)).toEqual(['roleArn']);
    expect(getAuthFieldsPersistedInConfigFromSpec({ types: ['aws_credentials'] })).toEqual([]);
    expect(getAuthFieldsPersistedInConfigFromSpec(undefined)).toEqual([]);
  });
});

describe('getAuthFieldsPersistedInConfig', () => {
  it('reads the same names from the serialized spec', () => {
    const jsonSchema = z.toJSONSchema(
      z.object({ config: z.object({}), secrets: generateSecretsSchemaFromSpec(authSpec) })
    );
    expect(getAuthFieldsPersistedInConfig(jsonSchema)).toEqual(['roleArn']);
  });

  it('is empty without secrets or marked fields', () => {
    expect(getAuthFieldsPersistedInConfig({ type: 'object', properties: {} })).toEqual([]);
    expect(getAuthFieldsPersistedInConfig(undefined)).toEqual([]);
    expect(
      getAuthFieldsPersistedInConfig({
        properties: { secrets: { properties: { apiKey: { type: 'string' } } } },
      })
    ).toEqual([]);
  });
});
