/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { boundedString, z } from '@kbn/zod';

import { getPutPayloadSchema } from './put_payload';
import { MAX_NAME_LENGTH } from '../../../../../common/constants';
import { jsonFromString } from '../../../schemas';

export const MAX_BULK_ROLES = 1000;

export function getBulkCreateOrUpdatePayloadSchema(
  getBasePrivilegeNames: () => { global: string[]; space: string[] }
) {
  return jsonFromString(
    z
      .strictObject({
        roles: jsonFromString(
          z
            .record(
              boundedString({ minLength: 1, maxLength: MAX_NAME_LENGTH }),
              getPutPayloadSchema(getBasePrivilegeNames)
            )
            .refine((roles) => Object.keys(roles).length > 0, 'cannot be empty')
            .refine(
              (roles) => Object.keys(roles).length <= MAX_BULK_ROLES,
              `cannot contain more than ${MAX_BULK_ROLES} roles`
            )
        ),
      })
      .meta({
        id: 'security_roles_bulk_create_or_update_payload',
        description: 'The request body for bulk creating or updating roles.',
      })
  );
}

export type BulkCreateOrUpdateRolesPayloadSchemaType = z.output<
  ReturnType<typeof getBulkCreateOrUpdatePayloadSchema>
>;
