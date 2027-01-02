/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type Joi from 'joi';
import { metaFields } from '@kbn/config-schema';
import type { OpenAPIV3 } from 'openapi-types';
import { parse } from '../../parse';
import {
  deleteField,
  stripBadDefault,
  processAvailability,
  processDeprecated,
  processDiscontinued,
} from './utils';
import type { IContext } from '../context';

const {
  META_FIELD_X_OAS_MAX_LENGTH,
  META_FIELD_X_OAS_INTEGER,
  META_FIELD_X_OAS_MIN_LENGTH,
  META_FIELD_X_OAS_PLANNED_MAX_LENGTH,
  META_FIELD_X_OAS_PLANNED_MIN_LENGTH,
  META_FIELD_X_OAS_MAX_PROPERTIES,
  META_FIELD_X_OAS_MIN_PROPERTIES,
  META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES,
  X_KIBANA_PLANNED_MAX_LENGTH,
  X_KIBANA_PLANNED_MIN_LENGTH,
} = metaFields;

// Reporting-mode strings enforce no length bound, so they publish the bounds they plan to
// enforce as vendor extensions rather than as `minLength` / `maxLength`.
const renameField = (
  schema: OpenAPIV3.SchemaObject,
  metaField: string,
  extension: string
): void => {
  if (metaField in schema) {
    (schema as Record<string, unknown>)[extension] = (schema as Record<string, unknown>)[metaField];
    deleteField(schema, metaField);
  }
};

export const processNumber = (schema: OpenAPIV3.SchemaObject): void => {
  if (META_FIELD_X_OAS_INTEGER in schema) {
    schema.type = 'integer';
    deleteField(schema, META_FIELD_X_OAS_INTEGER);
  }
};

export const processString = (schema: OpenAPIV3.SchemaObject): void => {
  if (META_FIELD_X_OAS_MIN_LENGTH in schema) {
    schema.minLength = schema[META_FIELD_X_OAS_MIN_LENGTH] as number;
    deleteField(schema, META_FIELD_X_OAS_MIN_LENGTH);
  }
  if (META_FIELD_X_OAS_MAX_LENGTH in schema) {
    schema.maxLength = schema[META_FIELD_X_OAS_MAX_LENGTH] as number;
    deleteField(schema, META_FIELD_X_OAS_MAX_LENGTH);
  }
  renameField(schema, META_FIELD_X_OAS_PLANNED_MIN_LENGTH, X_KIBANA_PLANNED_MIN_LENGTH);
  renameField(schema, META_FIELD_X_OAS_PLANNED_MAX_LENGTH, X_KIBANA_PLANNED_MAX_LENGTH);
};

export const processStream = (schema: OpenAPIV3.SchemaObject): void => {
  schema.type = 'object';
};

const processAdditionalProperties = (ctx: IContext, schema: OpenAPIV3.SchemaObject) => {
  if (META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES in schema) {
    const fn = schema[META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES] as () => Joi.Schema<unknown>;
    const { result: additionalSchema } = parse({ ctx, schema: fn() });
    schema.additionalProperties = additionalSchema;
    deleteField(schema, META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES);
  } else {
    schema.additionalProperties = true;
  }
};

const processPropertiesCount = (schema: OpenAPIV3.SchemaObject) => {
  if (META_FIELD_X_OAS_MIN_PROPERTIES in schema) {
    schema.minProperties = schema[META_FIELD_X_OAS_MIN_PROPERTIES] as number;
    deleteField(schema, META_FIELD_X_OAS_MIN_PROPERTIES);
  }
  if (META_FIELD_X_OAS_MAX_PROPERTIES in schema) {
    schema.maxProperties = schema[META_FIELD_X_OAS_MAX_PROPERTIES] as number;
    deleteField(schema, META_FIELD_X_OAS_MAX_PROPERTIES);
  }
};

export const processRecord = (ctx: IContext, schema: OpenAPIV3.SchemaObject): void => {
  schema.type = 'object';
  processAdditionalProperties(ctx, schema);
  processPropertiesCount(schema);
};

export const processMap = (ctx: IContext, schema: OpenAPIV3.SchemaObject): void => {
  schema.type = 'object';
  processAdditionalProperties(ctx, schema);
  processPropertiesCount(schema);
};

export const processAllTypes = (ctx: IContext, schema: OpenAPIV3.SchemaObject): void => {
  processAvailability(ctx, schema);
  processDeprecated(schema);
  processDiscontinued(schema);
  stripBadDefault(schema);
};

export const processAnyType = (schema: OpenAPIV3.SchemaObject): void => {
  const { description, nullable } = schema;
  for (const key of Object.keys(schema)) {
    deleteField(schema as unknown as Record<any, unknown>, key);
  }
  if (description) {
    schema.description = description;
  }
  if (nullable) {
    (schema as Record<string, unknown>).nullable = nullable;
  }
};

export { processObject } from './object';

export { processEnum } from './enum';

export { processDiscriminator } from './discriminator';
