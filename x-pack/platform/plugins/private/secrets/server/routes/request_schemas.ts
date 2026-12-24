/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  AWS_SSM_PROVIDER_TYPE,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_NAME_MAX_LENGTH,
  SECRET_PROVIDER_ID_MAX_LENGTH,
  SECRET_PROVIDER_NAME_MAX_LENGTH,
  SECRET_VALUE_MAX_LENGTH,
} from '@kbn/secrets';
import {
  SECRET_PROVIDER_AUTH_TYPE_MAX_LENGTH,
  SECRET_PROVIDER_CREDENTIAL_FIELD_NAME_MAX_LENGTH,
  SECRET_PROVIDER_CREDENTIAL_FIELDS_MAX,
} from '../saved_objects/secret_provider_saved_object';

// The schemas only bound the input. The secrets client checks the rules, such as the name
// format and the minimum value length, and reports a broken one as `SecretValidationError`.
const nameSchema = schema.boundedString({ maxLength: SECRET_NAME_MAX_LENGTH });
const valueSchema = schema.boundedString({ maxLength: SECRET_VALUE_MAX_LENGTH });
const descriptionSchema = schema.maybe(
  schema.description({ maxLength: SECRET_DESCRIPTION_MAX_LENGTH })
);

/** The path parameters of a route that acts on one secret. */
export const secretNameParamsSchema = schema.object({ name: nameSchema });

/** The body of a route that creates a secret. */
export const createSecretBodySchema = schema.object({
  name: nameSchema,
  description: descriptionSchema,
  value: valueSchema,
});

/** The body of a route that updates a secret. The name comes from the path and never changes. */
export const updateSecretBodySchema = schema.object({
  description: descriptionSchema,
  value: schema.maybe(valueSchema),
});

const PROVIDER_CONFIG_FIELDS_MAX = 16;
const PROVIDER_CONFIG_FIELD_NAME_MAX_LENGTH = 64;
const PROVIDER_CONFIG_VALUE_MAX_LENGTH = 2048;

// As for secrets, the schemas of secret providers only bound the input. The secret providers
// client checks the rules, and the rules of the provider type check `authType`, `config` and
// `credentials`.
const providerIdSchema = schema.boundedString({ maxLength: SECRET_PROVIDER_ID_MAX_LENGTH });
const providerNameSchema = schema.displayName({
  minLength: 0,
  maxLength: SECRET_PROVIDER_NAME_MAX_LENGTH,
});
// Lists the provider types a request may name. A new type is added here.
const providerTypeSchema = schema.oneOf([schema.literal(AWS_SSM_PROVIDER_TYPE)]);
const providerAuthTypeSchema = schema.boundedString({
  maxLength: SECRET_PROVIDER_AUTH_TYPE_MAX_LENGTH,
});
const providerConfigSchema = schema.recordOf(
  schema.boundedString({ maxLength: PROVIDER_CONFIG_FIELD_NAME_MAX_LENGTH }),
  schema.oneOf([
    schema.boundedString({ maxLength: PROVIDER_CONFIG_VALUE_MAX_LENGTH }),
    schema.number(),
    schema.boolean(),
  ]),
  { maxSize: PROVIDER_CONFIG_FIELDS_MAX }
);
// Bounded as the saved object bounds the credentials it stores encrypted.
const providerCredentialsSchema = schema.recordOf(
  schema.boundedString({ maxLength: SECRET_PROVIDER_CREDENTIAL_FIELD_NAME_MAX_LENGTH }),
  schema.boundedString({ maxLength: SECRET_VALUE_MAX_LENGTH }),
  { maxSize: SECRET_PROVIDER_CREDENTIAL_FIELDS_MAX }
);

/** The path parameters of a route that acts on one secret provider. */
export const secretProviderIdParamsSchema = schema.object({ id: providerIdSchema });

/** The body of a route that creates a secret provider. Without an id, one is derived from the name. */
export const createSecretProviderBodySchema = schema.object({
  id: schema.maybe(providerIdSchema),
  name: providerNameSchema,
  description: descriptionSchema,
  type: providerTypeSchema,
  authType: providerAuthTypeSchema,
  config: providerConfigSchema,
  credentials: providerCredentialsSchema,
});

/**
 * The body of a route that updates a secret provider. The id comes from the path, and neither
 * it, the type nor the auth type ever changes.
 */
export const updateSecretProviderBodySchema = schema.object({
  name: schema.maybe(providerNameSchema),
  description: descriptionSchema,
  config: schema.maybe(providerConfigSchema),
  credentials: schema.maybe(providerCredentialsSchema),
});
