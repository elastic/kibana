/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';

export const configSchema = schema.object({
  semanticRegistries: schema.arrayOf(
    schema.object({
      id: schema.string({ minLength: 1 }),
      path: schema.string({ minLength: 1 }),
    }),
    { defaultValue: [] }
  ),
});

export type FieldsMetadataConfig = TypeOf<typeof configSchema>;
