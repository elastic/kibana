/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, lazySchema, z } from '@kbn/zod';

import { elasticsearchRoleSchema, getKibanaRoleSchema } from '../../authorization';
import { booleanFromString, jsonFromString } from '../../schema_utils';

/** Elasticsearch itself rejects API key names longer than 256 characters. */
const MAX_API_KEY_NAME_LENGTH = 256;
/** Elasticsearch mints API key IDs as 20-character base64 UUIDs; 256 leaves ample headroom. */
const MAX_API_KEY_ID_LENGTH = 256;
/** An Elasticsearch time value, e.g. `30d` or `1000ms`. */
const MAX_EXPIRATION_LENGTH = 64;
/** Matches the Elasticsearch role name ceiling. */
const MAX_ROLE_DESCRIPTOR_NAME_LENGTH = 1024;
/** Index names are capped at 255 bytes; leaves room for long `/regex/` patterns over them. */
const MAX_INDEX_NAME_EXPRESSION_LENGTH = 4096;

const roleDescriptorsSchema = lazySchema(() =>
  jsonFromString(
    z.record(
      boundedString({ maxLength: MAX_ROLE_DESCRIPTOR_NAME_LENGTH }),
      jsonFromString(z.looseObject({}))
    )
  )
);
const metadataSchema = lazySchema(() => jsonFromString(z.looseObject({})));
const accessSchema = lazySchema(() =>
  jsonFromString(
    z.looseObject({
      search: jsonFromString(
        z
          .array(
            jsonFromString(
              z.strictObject({
                names: jsonFromString(
                  z.array(boundedString({ maxLength: MAX_INDEX_NAME_EXPRESSION_LENGTH })).max(100)
                ),
                query: z.any().optional(),
                field_security: z.any().optional(),
                allow_restricted_indices: booleanFromString().optional(),
              })
            )
          )
          .max(100)
      ).optional(),
      replication: jsonFromString(
        z
          .array(
            jsonFromString(
              z.strictObject({
                names: jsonFromString(
                  z.array(boundedString({ maxLength: MAX_INDEX_NAME_EXPRESSION_LENGTH })).max(100)
                ),
                allow_restricted_indices: booleanFromString().optional(),
              })
            )
          )
          .max(100)
      ).optional(),
    })
  ).prefault({})
);

export const restApiKeySchema = lazySchema(() =>
  jsonFromString(
    z.strictObject({
      type: z.literal('rest').optional(),
      name: boundedString({ maxLength: MAX_API_KEY_NAME_LENGTH }),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      role_descriptors: roleDescriptorsSchema.default({}),
      metadata: metadataSchema.optional(),
    })
  )
);

export const getRestApiKeyWithKibanaPrivilegesSchema = (
  getBasePrivilegeNames: Parameters<typeof getKibanaRoleSchema>[0]
) =>
  jsonFromString(
    z.strictObject({
      type: z.literal('rest').optional(),
      name: boundedString({ maxLength: MAX_API_KEY_NAME_LENGTH }),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      metadata: metadataSchema.optional(),
      kibana_role_descriptors: jsonFromString(
        z.record(
          boundedString({ maxLength: MAX_ROLE_DESCRIPTOR_NAME_LENGTH }),
          jsonFromString(
            z.strictObject({
              elasticsearch: jsonFromString(
                z.looseObject(elasticsearchRoleSchema.unwrap().shape)
              ).prefault({}),
              kibana: getKibanaRoleSchema(getBasePrivilegeNames),
            })
          )
        )
      ),
    })
  );

export const crossClusterApiKeySchema = lazySchema(() =>
  jsonFromString(
    z.strictObject({
      type: z.literal('cross_cluster'),
      name: boundedString({ maxLength: MAX_API_KEY_NAME_LENGTH }),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      metadata: metadataSchema.optional(),
      certificate_identity: boundedString({ maxLength: 1024 }).optional(),
      access: accessSchema,
    })
  )
);

export const updateRestApiKeySchema = lazySchema(() =>
  jsonFromString(
    z.strictObject({
      id: boundedString({ maxLength: MAX_API_KEY_ID_LENGTH }),
      type: z.literal('rest').optional(),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      role_descriptors: roleDescriptorsSchema.default({}),
      metadata: metadataSchema.optional(),
    })
  )
);

export const updateCrossClusterApiKeySchema = lazySchema(() =>
  jsonFromString(
    z.strictObject({
      id: boundedString({ maxLength: MAX_API_KEY_ID_LENGTH }),
      type: z.literal('cross_cluster'),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      metadata: metadataSchema.optional(),
      // `null` explicitly clears a previously assigned certificate identity.
      certificate_identity: boundedString({ maxLength: 1024 }).nullable().optional(),
      access: accessSchema,
    })
  )
);

export const getUpdateRestApiKeyWithKibanaPrivilegesSchema = (
  getBasePrivilegeNames: Parameters<typeof getKibanaRoleSchema>[0]
) =>
  jsonFromString(
    z.strictObject({
      type: z.literal('rest').optional(),
      expiration: boundedString({ maxLength: MAX_EXPIRATION_LENGTH }).optional(),
      metadata: metadataSchema.optional(),
      id: boundedString({ maxLength: MAX_API_KEY_ID_LENGTH }),
      kibana_role_descriptors: jsonFromString(
        z.record(
          boundedString({ maxLength: MAX_ROLE_DESCRIPTOR_NAME_LENGTH }),
          jsonFromString(
            z.strictObject({
              elasticsearch: jsonFromString(
                z.looseObject(elasticsearchRoleSchema.unwrap().shape)
              ).prefault({}),
              kibana: getKibanaRoleSchema(getBasePrivilegeNames),
            })
          )
        )
      ),
    })
  );
