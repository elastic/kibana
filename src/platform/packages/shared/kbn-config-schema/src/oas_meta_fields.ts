/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * These fields are used in Joi meta to capture additional information used
 * by OpenAPI spec generator.
 */
export const META_FIELD_X_OAS_OPTIONAL = 'x-oas-optional' as const;
export const META_FIELD_X_OAS_INTEGER = 'x-oas-integer' as const;
export const META_FIELD_X_OAS_MIN_LENGTH = 'x-oas-min-length' as const;
export const META_FIELD_X_OAS_MAX_LENGTH = 'x-oas-max-length' as const;
/** Advisory bounds of a reporting-mode string, rewritten to vendor extensions by the OAS generator. */
export const META_FIELD_X_OAS_PLANNED_MIN_LENGTH = 'x-oas-planned-min-length' as const;
export const META_FIELD_X_OAS_PLANNED_MAX_LENGTH = 'x-oas-planned-max-length' as const;
export const META_FIELD_X_OAS_MIN_PROPERTIES = 'x-oas-min-properties' as const;
export const META_FIELD_X_OAS_MAX_PROPERTIES = 'x-oas-max-properties' as const;
export const META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES =
  'x-oas-get-additional-properties' as const;
export const META_FIELD_X_OAS_DEPRECATED = 'x-oas-deprecated' as const;
export const META_FIELD_X_OAS_DISCRIMINATOR = 'x-oas-discriminator' as const;
/** An internal meta field used to indicate that the "default" special case handler in a discriminator */
export const META_FIELD_X_OAS_DISCRIMINATOR_DEFAULT_CASE =
  'x-oas-discriminator-default-case' as const;
export const META_FIELD_X_OAS_ANY = 'x-oas-any-type' as const;
export const META_FIELD_X_OAS_DISCONTINUED = 'x-oas-discontinued' as const;
export const META_FIELD_X_OAS_AVAILABILITY = 'x-oas-availability' as const;

/** Names the planned-length meta fields take in the generated OpenAPI document. */
export {
  X_KIBANA_PLANNED_MIN_LENGTH,
  X_KIBANA_PLANNED_MAX_LENGTH,
} from '@kbn/schema-string-helpers';
