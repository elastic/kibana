/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../connector_spec';
import { getMeta } from '../connector_spec_ui';
import { AUTH_TYPE_DISCRIMINATOR, getSchemaForAuthType } from './get_schema_for_auth_type';

/** Names of the auth fields marked `persistInConfig` across every auth type of a spec. */
export const getAuthFieldsPersistedInConfigFromSpec = (
  authSpec: ConnectorSpec['auth']
): string[] => {
  const names = new Set<string>();
  for (const authTypeDef of authSpec?.types ?? []) {
    const { schema } = getSchemaForAuthType(authTypeDef);
    for (const [name, field] of Object.entries(schema.shape)) {
      if (name !== AUTH_TYPE_DISCRIMINATOR && getMeta(field).persistInConfig === true) {
        names.add(name);
      }
    }
  }
  return [...names];
};

interface JsonSchemaObject {
  properties?: Record<string, JsonSchemaObject & { persistInConfig?: unknown }>;
  oneOf?: JsonSchemaObject[];
  anyOf?: JsonSchemaObject[];
}

/** Same as `getAuthFieldsPersistedInConfigFromSpec`, read from a serialized (JSON Schema) spec. */
export const getAuthFieldsPersistedInConfig = (jsonSchema: unknown): string[] => {
  const secrets = (jsonSchema as JsonSchemaObject | undefined)?.properties?.secrets;
  if (!secrets) return [];
  const options = secrets.oneOf ?? secrets.anyOf ?? [secrets];
  const names = new Set<string>();
  for (const option of options) {
    for (const [name, field] of Object.entries(option.properties ?? {})) {
      if (name !== AUTH_TYPE_DISCRIMINATOR && field?.persistInConfig === true) {
        names.add(name);
      }
    }
  }
  return [...names];
};
