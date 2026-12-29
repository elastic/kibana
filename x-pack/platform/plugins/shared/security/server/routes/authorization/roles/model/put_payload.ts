/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchRoleSchema, getKibanaRoleSchema } from '@kbn/security-plugin-types-server';
import { boundedString, description, z } from '@kbn/zod';

import type { ElasticsearchRole } from '../../../../authorization';
import { transformPrivilegesToElasticsearchPrivileges } from '../../../../lib';
import { jsonFromString } from '../../../schemas';

export const transformPutPayloadToElasticsearchRole = (
  rolePayload: RolePayloadSchemaType,
  application: string,
  allExistingApplications: ElasticsearchRole['applications'] = []
) => {
  const {
    elasticsearch = {
      remote_cluster: undefined,
      cluster: undefined,
      indices: undefined,
      remote_indices: undefined,
      run_as: undefined,
      global: undefined,
    },
    kibana = [],
  } = rolePayload;
  const otherApplications = allExistingApplications.filter(
    (roleApplication) => roleApplication.application !== application
  );

  return {
    ...(rolePayload.description && { description: rolePayload.description }),
    metadata: rolePayload.metadata,
    cluster: elasticsearch.cluster || [],
    remote_cluster: elasticsearch.remote_cluster,
    indices: elasticsearch.indices || [],
    remote_indices: elasticsearch.remote_indices,
    run_as: elasticsearch.run_as || [],
    ...(elasticsearch.global ? { global: elasticsearch.global } : {}),
    applications: [
      ...transformPrivilegesToElasticsearchPrivileges(application, kibana),
      ...otherApplications,
    ],
  } as Omit<ElasticsearchRole, 'name'>;
};

export function getPutPayloadSchema(
  getBasePrivilegeNames: () => { global: string[]; space: string[] }
) {
  return jsonFromString(
    z
      .strictObject({
        /**
         * Optional text to describe the Role
         */
        description: description({ maxLength: 2048 })
          .describe('A description for the role.')
          .optional(),

        /**
         * An optional meta-data dictionary. Within the metadata, keys that begin with _ are reserved
         * for system usage.
         */
        metadata: jsonFromString(
          z.record(
            boundedString
              .warn({ maxLength: 1024, label: 'security.role.metadata_key' })
              .describe(
                'A metadata dictionary. Keys that begin with `_` are reserved for system usage.'
              ),
            z.any().nullable()
          )
        ).optional(),

        /**
         * Elasticsearch specific portion of the role definition.
         */
        elasticsearch: jsonFromString(elasticsearchRoleSchema.unwrap()).prefault({}),

        /**
         * Kibana specific portion of the role definition.
         */
        kibana: getKibanaRoleSchema(getBasePrivilegeNames).optional(),
      })
      .meta({
        id: 'security_role_put_payload',
        description: 'The role definition to create or update.',
      })
  ).prefault({});
}

export type RolePayloadSchemaType = z.output<ReturnType<typeof getPutPayloadSchema>>;
