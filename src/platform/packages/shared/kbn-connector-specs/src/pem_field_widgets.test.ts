/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import * as connectorsSpecs from './all_specs';
import * as authTypeSpecs from './all_auth_types';
import type { ConnectorSpec } from './connector_spec';
import { getSchemaForAuthType } from './lib/get_schema_for_auth_type';
import type { BaseMetadata } from './connector_spec_ui';
import { getMeta } from './connector_spec_ui';

// Single-line inputs drop line breaks, so a pasted PEM block is stored as text Node can't parse.
// PEM fields take the file instead, the same way for every auth type.
const PEM_WIDGET = 'fileUpload';
const PEM_LABEL = /\bPEM\b/;

// Metadata can sit on the field or on what it wraps, as with `.meta({...}).optional()`.
const fieldMeta = (field: z.ZodType): BaseMetadata => {
  const inner =
    field instanceof z.ZodOptional ||
    field instanceof z.ZodDefault ||
    field instanceof z.ZodNullable
      ? fieldMeta(field.unwrap() as z.ZodType)
      : {};
  return { ...inner, ...getMeta(field) };
};

const findPemFieldsWithoutFileUpload = (schema: z.ZodType, path: string): string[] => {
  if (!(schema instanceof z.ZodObject)) {
    return [];
  }
  return Object.entries(schema.shape as Record<string, z.ZodType>).flatMap(([key, field]) => {
    const { label, widget } = fieldMeta(field);
    return typeof label === 'string' && PEM_LABEL.test(label) && widget !== PEM_WIDGET
      ? [`${path}.${key} ("${label}") has widget ${String(widget ?? 'default')}`]
      : [];
  });
};

describe('fields that hold PEM text', () => {
  it.each(
    Object.entries(authTypeSpecs).filter(
      ([, spec]) => typeof spec === 'object' && spec !== null && 'schema' in spec
    )
  )('auth type %s uses a file upload for them', (name, spec) => {
    expect(findPemFieldsWithoutFileUpload((spec as { schema: z.ZodType }).schema, name)).toEqual(
      []
    );
  });

  it.each(Object.entries(connectorsSpecs) as Array<[string, ConnectorSpec]>)(
    'connector %s uses a file upload for them',
    (name, { schema, auth }) => {
      const found = [
        ...(schema ? findPemFieldsWithoutFileUpload(schema, `${name}.config`) : []),
        ...(auth?.types ?? []).flatMap((entry) => {
          const type = typeof entry === 'string' ? entry : entry.type;
          return findPemFieldsWithoutFileUpload(
            getSchemaForAuthType(entry).schema,
            `${name}.auth.${type}`
          );
        }),
      ];
      expect(found).toEqual([]);
    }
  );

  it('reports a PEM field without a file upload', () => {
    const schema = z.object({
      caCert: z.string().meta({ label: 'CA certificate (PEM)', sensitive: true }),
      key: z.string().meta({ label: 'Private key (PEM)', widget: 'fileUpload' }),
    });

    expect(findPemFieldsWithoutFileUpload(schema, 'auth')).toEqual([
      'auth.caCert ("CA certificate (PEM)") has widget default',
    ]);
  });
});
