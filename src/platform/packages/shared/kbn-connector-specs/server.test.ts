/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { authTypeSpecs as authTypeDefinitions } from '.';
import type { BaseMetadata } from './src/connector_spec_ui';
import { AUTH_TYPE_DISCRIMINATOR, getSchemaForAuthType } from './src/lib/get_schema_for_auth_type';
import { authTypeSpecs as serverAuthTypeSpecs } from './server';

const getSerializedFields = (schema: z.ZodObject): Record<string, BaseMetadata> =>
  (z.toJSONSchema(schema).properties ?? {}) as Record<string, BaseMetadata>;

describe('auth type contracts', () => {
  it('exports the same auth type names from both package entry points', () => {
    expect(Object.keys(serverAuthTypeSpecs).sort()).toEqual(
      Object.keys(authTypeDefinitions).sort()
    );
  });

  it('uses unique auth type IDs', () => {
    const ids = Object.values(serverAuthTypeSpecs).map(({ id }) => id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);

    expect(duplicates).toEqual([]);
  });

  describe.each(Object.entries(serverAuthTypeSpecs))('%s', (exportName, serverSpec) => {
    const definition = authTypeDefinitions[exportName as keyof typeof authTypeDefinitions];

    it('keeps the ID, schema and credential mode consistent across both exports', () => {
      expect(serverSpec.id).toMatch(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
      expect(serverSpec.id).toBe(definition.id);
      expect(serverSpec.schema).toBe(definition.schema);
      expect(['shared', 'per-user']).toContain(definition.authMode ?? 'shared');
      expect(serverSpec.authMode ?? 'shared').toBe(definition.authMode ?? 'shared');
    });

    it('provides a server configuration function', () => {
      expect(serverSpec.configure).toEqual(expect.any(Function));
      if (serverSpec !== definition) {
        expect(definition).not.toHaveProperty('configure');
      }
    });

    it('provides a labeled object schema with the auth type discriminator', () => {
      expect(definition.schema).toBeInstanceOf(z.ZodObject);
      expect(definition.schema.meta()?.label).toMatch(/\S/);
      expect(definition.schema.shape).not.toHaveProperty(AUTH_TYPE_DISCRIMINATOR);

      const { schema } = getSchemaForAuthType(definition.id);

      expect(schema.meta()?.label).toBe(definition.schema.meta()?.label);
      expect(schema.meta()?.authMode).toBe(definition.authMode ?? 'shared');
      expect(schema.shape[AUTH_TYPE_DISCRIMINATOR]).toBeInstanceOf(z.ZodLiteral);
      expect(schema.shape[AUTH_TYPE_DISCRIMINATOR].parse(definition.id)).toBe(definition.id);
    });

    it('labels visible fields and preserves sensitive field metadata', () => {
      const { schema } = getSchemaForAuthType(definition.id);
      const originalFields = getSerializedFields(definition.schema);
      const fields = getSerializedFields(schema);
      const violations: string[] = [];

      for (const [fieldName, field] of Object.entries(fields)) {
        if (fieldName === AUTH_TYPE_DISCRIMINATOR) {
          continue;
        }

        const { hidden, label, sensitive } = field;
        if (hidden !== true && (typeof label !== 'string' || label.trim().length === 0)) {
          violations.push(`${fieldName} must have a label or be hidden`);
        }
        if (originalFields[fieldName]?.sensitive === true && sensitive !== true) {
          violations.push(`${fieldName} must remain sensitive after schema normalization`);
        }
      }

      expect(violations).toEqual([]);
    });
  });
});
