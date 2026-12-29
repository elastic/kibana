/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchRoleSchema } from '@kbn/security-plugin-types-server';
import { lazySchema, z } from '@kbn/zod';

const metadataSchema = lazySchema(() =>
  z.record(
    z
      .string()
      .describe('A metadata dictionary. Keys that begin with `_` are reserved for system usage.'),
    z.any()
  )
);

const roleKibanaPrivilegeResponseSchema = lazySchema(() =>
  z
    .strictObject({
      spaces: z.array(
        z
          .string()
          .describe('A space that the privilege applies to. The wildcard `*` indicates all spaces.')
      ),
      base: z.array(z.string().describe('A base Kibana privilege.')),
      feature: z.record(
        z.string().describe('The name of a Kibana feature.'),
        z.array(z.string().describe('A privilege the role member has for the feature.'))
      ),
      _reserved: z
        .array(z.string().describe('A reserved Kibana privilege granted globally.'))
        .optional(),
    })
    .meta({
      id: 'security_role_kibana_privilege_response',
      description: 'A Kibana privilege entry returned for a role.',
    })
);

const roleKibanaApplicationSchema = lazySchema(() =>
  z
    .strictObject({
      application: z.string(),
      privileges: z.array(z.string()),
      resources: z.array(z.string()),
    })
    .meta({
      id: 'security_role_kibana_application',
      description: 'A raw Elasticsearch application privilege entry tied to Kibana.',
    })
);

const roleTransformErrorSchema = lazySchema(() =>
  z
    .strictObject({
      reason: z.string().describe('The reason the role could not be fully transformed.'),
      state: z.array(roleKibanaApplicationSchema).optional(),
    })
    .meta({
      id: 'security_role_transform_error',
      description:
        'Diagnostic information about a role whose Kibana privileges could not be transformed.',
    })
);

export const roleResponseSchema = lazySchema(() =>
  z
    .strictObject({
      name: z.string().describe('The role name.'),
      description: z.string().describe('A description for the role.').optional(),
      elasticsearch: elasticsearchRoleSchema.unwrap(),
      kibana: z.array(roleKibanaPrivilegeResponseSchema),
      metadata: metadataSchema.optional(),
      transient_metadata: metadataSchema.optional(),
      _transform_error: z.array(roleTransformErrorSchema).optional(),
      _unrecognized_applications: z
        .array(
          z
            .string()
            .describe('Application names found on the role that are not recognized by Kibana.')
        )
        .optional(),
    })
    .meta({
      id: 'security_role_response',
      description: 'A Kibana role definition returned by the Roles API.',
    })
);

export const getRolesResponseSchema = lazySchema(() => z.array(roleResponseSchema));

export const queryRolesResponseSchema = lazySchema(() =>
  z
    .strictObject({
      roles: z.array(roleResponseSchema),
      count: z.number().describe('The number of roles returned in this response page.'),
      total: z.number().describe('The total number of roles that match the query.'),
    })
    .meta({
      id: 'security_query_roles_response',
      description: 'The response payload for a roles query.',
    })
);

const bulkRolesErrorDetailsSchema = lazySchema(() =>
  z.record(
    z.string().describe('The role name.'),
    z
      .strictObject({
        type: z.string().describe('The error type.'),
        reason: z.string().describe('A human readable error reason.'),
      })
      .meta({
        id: 'security_bulk_roles_error_detail',
        description: 'Error information for a single role in a bulk create-or-update request.',
      })
  )
);

export const bulkCreateOrUpdateRolesResponseSchema = lazySchema(() =>
  z
    .strictObject({
      created: z.array(z.string().describe('The name of a role that was created.')).optional(),
      updated: z.array(z.string().describe('The name of a role that was updated.')).optional(),
      noop: z
        .array(z.string().describe('The name of a role that was unchanged by the request.'))
        .optional(),
      errors: bulkRolesErrorDetailsSchema.optional(),
    })
    .meta({
      id: 'security_bulk_create_or_update_roles_response',
      description: 'The response payload for the bulk create-or-update roles API.',
    })
);
