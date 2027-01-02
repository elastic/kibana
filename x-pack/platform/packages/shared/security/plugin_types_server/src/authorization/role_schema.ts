/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import _ from 'lodash';

import { boundedString, lazySchema, spaceId, z } from '@kbn/zod';

import { GLOBAL_RESOURCE } from './constants';
import { booleanFromString, jsonFromString } from '../schema_utils';

const roleString = (label: string, description: string) =>
  boundedString.warn({ label, maxLength: 4096 }).meta({ description });

const dataSourcePrivilegesEntrySchema = lazySchema(() =>
  jsonFromString(
    z
      .strictObject({
        names: jsonFromString(
          z
            .array(
              boundedString({ maxLength: 1000 }).meta({
                description:
                  'A list of data source names or wildcard patterns to which the permissions in this entry apply.',
              })
            )
            .min(1)
            .max(1000)
        ),
        privileges: jsonFromString(
          z
            .array(z.enum(['create', 'read_metadata', 'delete', 'read', 'manage']))
            .min(1)
            .max(5)
            .meta({
              description:
                'The data source privileges that role members have for the specified data sources.',
            })
        ),
      })
      .meta({
        id: 'security_role_data_source_privileges',
        description: 'The data source privileges entry.',
      })
  )
);

const applicationsSchema = (description: string) =>
  jsonFromString(z.array(boundedString({ maxLength: 100 }).meta({ description })).max(1000));

const globalPrivilegeEntrySchema = lazySchema(() =>
  jsonFromString(
    z
      .strictObject({
        application: jsonFromString(
          z.strictObject({
            manage: jsonFromString(
              z.strictObject({
                applications: applicationsSchema(
                  'A list of application names that the role can manage at the global privilege scope.'
                ),
              })
            ).optional(),
          })
        ).optional(),
        profile: jsonFromString(
          z.strictObject({
            write: jsonFromString(
              z.strictObject({
                applications: applicationsSchema(
                  'A list of application names whose user profile data the role can write at the global privilege scope.'
                ),
              })
            ).optional(),
          })
        ).optional(),
        role: jsonFromString(
          z.looseObject({}).meta({ description: 'Global role privileges.' })
        ).optional(),
        data_source: jsonFromString(z.array(dataSourcePrivilegesEntrySchema).max(1000)).optional(),
      })
      .meta({
        id: 'security_role_global_privileges',
        description: 'Global privileges for the role.',
      })
  )
);

const fieldSecuritySchema = lazySchema(() =>
  jsonFromString(
    z.partialRecord(
      z.enum(['grant', 'except']),
      jsonFromString(
        z
          .array(
            roleString(
              'security.role.field_security',
              'The document fields that the role members have read access to.'
            )
          )
          .max(1000)
      )
    )
  )
);

const remoteClusterAliases = () =>
  jsonFromString(
    z
      .array(
        roleString(
          'security.role.remote_cluster_alias',
          'A list of remote cluster aliases. It supports literal strings as well as wildcards and regular expressions.'
        )
      )
      .min(1)
      .max(1000)
  );

/**
 * Elasticsearch specific portion of the role definition.
 * See more details at https://www.elastic.co/guide/en/elasticsearch/reference/master/security-api.html#security-role-apis.
 */
export const elasticsearchRoleSchema = lazySchema(() =>
  z
    .strictObject({
      cluster: jsonFromString(
        z
          .array(
            roleString(
              'security.role.cluster_privilege',
              'Cluster privileges that define the cluster level actions that users can perform.'
            )
          )
          .max(1000)
      ).optional(),
      remote_cluster: jsonFromString(
        z
          .array(
            jsonFromString(
              z
                .strictObject({
                  privileges: jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.remote_cluster_privilege',
                          'The cluster level privileges for the remote cluster. The allowed values are a subset of the cluster privileges.'
                        )
                      )
                      .min(1)
                      .max(1000)
                  ),
                  clusters: remoteClusterAliases(),
                })
                .meta({
                  id: 'security_role_remote_cluster_privileges',
                  description: 'The remote cluster privileges entry.',
                })
            )
          )
          .max(1000)
      ).optional(),
      indices: jsonFromString(
        z
          .array(
            jsonFromString(
              z
                .strictObject({
                  names: jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.index_name',
                          'The data streams, indices, and aliases to which the permissions in this entry apply. It supports wildcards (*).'
                        )
                      )
                      .min(1)
                      .max(1000)
                  ),
                  field_security: fieldSecuritySchema.optional(),
                  privileges: jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.index_privilege',
                          'The index level privileges that the role members have for the data streams and indices.'
                        )
                      )
                      .min(1)
                      .max(1000)
                  ),
                  query: roleString(
                    'security.role.index_query',
                    'A search query that defines the documents the role members have read access to. A document within the specified data streams and indices must match this query in order for it to be accessible by the role members.'
                  ).optional(),
                  allow_restricted_indices: booleanFromString(
                    z.boolean().meta({
                      description:
                        'Restricted indices are a special category of indices that are used internally to store configuration data and should not be directly accessed. Only internal system roles should normally grant privileges over the restricted indices. Toggling this flag is very strongly discouraged because it could effectively grant unrestricted operations on critical data, making the entire system unstable or leaking sensitive information. If for administrative purposes you need to create a role with privileges covering restricted indices, however, you can set this property to true. In that case, the names field covers the restricted indices too.',
                    })
                  ).optional(),
                })
                .meta({
                  id: 'security_role_indices_privileges',
                  description: 'The indices privileges entry.',
                })
            )
          )
          .max(1000)
      ).optional(),
      remote_indices: jsonFromString(
        z
          .array(
            jsonFromString(
              z
                .strictObject({
                  clusters: remoteClusterAliases(),
                  names: jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.remote_index_name',
                          'A list of remote aliases, data streams, or indices to which the permissions apply. It supports wildcards (*).'
                        )
                      )
                      .min(1)
                      .max(1000)
                  ),
                  field_security: fieldSecuritySchema.optional(),
                  privileges: jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.remote_index_privilege',
                          'The index level privileges that role members have for the specified indices.'
                        )
                      )
                      .min(1)
                      .max(1000)
                  ),
                  query: roleString(
                    'security.role.remote_index_query',
                    'A search query that defines the documents the role members have read access to. A document within the specified data streams and indices must match this query in order for it to be accessible by the role members. '
                  ).optional(),
                  allow_restricted_indices: booleanFromString(
                    z.boolean().meta({
                      description:
                        'Restricted indices are a special category of indices that are used internally to store configuration data and should not be directly accessed. Only internal system roles should normally grant privileges over the restricted indices. Toggling this flag is very strongly discouraged because it could effectively grant unrestricted operations on critical data, making the entire system unstable or leaking sensitive information. If for administrative purposes you need to create a role with privileges covering restricted indices, however, you can set this property to true. In that case, the names field will cover the restricted indices too.',
                    })
                  ).optional(),
                })
                .meta({
                  id: 'security_role_remote_indices_privileges',
                  description: 'The remote indices privileges entry.',
                })
            )
          )
          .max(1000)
      ).optional(),
      run_as: jsonFromString(
        z
          .array(
            roleString(
              'security.role.run_as',
              'A username that members of this role can impersonate.'
            )
          )
          .max(1000)
      ).optional(),
      global: globalPrivilegeEntrySchema.optional(),
    })
    .meta({
      id: 'security_role_elasticsearch',
      description:
        'The Elasticsearch cluster, index, and remote cluster security privileges for the role.',
    })
    .prefault({})
);

const spacesSchema = lazySchema(() =>
  z
    .union([
      jsonFromString(z.array(z.literal(GLOBAL_RESOURCE)).length(1)),
      jsonFromString(
        z
          .array(
            spaceId
              .warn({ label: 'security.role.space' })
              .regex(/^[a-z0-9_-]+$/, "must be lower case, a-z, 0-9, '_', and '-' are allowed")
              .meta({ description: 'A space that the privilege applies to.' })
          )
          .max(1000)
      ),
    ])
    .default([GLOBAL_RESOURCE])
);

const featureNameValueSchema = (description: string) =>
  boundedString
    .warn({ label: 'security.role.feature_privilege', maxLength: 4096 })
    .regex(/^[a-zA-Z0-9_-]+$/, "only a-z, A-Z, 0-9, '_', and '-' are allowed")
    .meta({ description });

/**
 * Kibana specific portion of the role definition. Entries must not apply to the same spaces.
 */
export const getKibanaRoleSchema = (
  getBasePrivilegeNames: () => { global: string[]; space: string[] }
) => {
  const getMemoizedBasePrivilegeNames = _.once(getBasePrivilegeNames);

  return jsonFromString(
    z
      .array(
        jsonFromString(
          z
            .strictObject({
              spaces: spacesSchema,
              base: z
                .union([
                  jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.base_privilege',
                          'A base privilege that grants applies to all spaces.'
                        )
                      )
                      .max(50)
                  ),
                  jsonFromString(
                    z
                      .array(
                        roleString(
                          'security.role.base_privilege',
                          'A base privilege that applies to specific spaces.'
                        )
                      )
                      .max(50)
                  ),
                ])
                .optional(),
              feature: jsonFromString(
                z.record(
                  featureNameValueSchema('The name of a feature.'),
                  jsonFromString(
                    z
                      .array(
                        featureNameValueSchema(
                          'The privileges that the role member has for the feature.'
                        )
                      )
                      .max(1000)
                  )
                )
              ).optional(),
            })
            .superRefine((value, ctx) => {
              if (value.base) {
                const scope =
                  value.spaces.length === 1 && value.spaces[0] === GLOBAL_RESOURCE
                    ? 'global'
                    : 'space';
                value.base.forEach((privilege, index) => {
                  const names = getMemoizedBasePrivilegeNames()[scope];
                  if (!names.includes(privilege)) {
                    ctx.addIssue({
                      code: 'custom',
                      path: ['base', index],
                      message: `unknown ${scope} privilege "${privilege}", must be one of [${names}]`,
                    });
                  }
                });
              }
              if (
                (value.base === undefined || value.base.length === 0) &&
                (value.feature === undefined || Object.values(value.feature).flat().length === 0)
              ) {
                ctx.addIssue({
                  code: 'custom',
                  message: 'either [base] or [feature] is expected, but none of them specified',
                });
              } else if (
                value.base?.length &&
                value.feature &&
                Object.keys(value.feature).length > 0
              ) {
                ctx.addIssue({
                  code: 'custom',
                  message:
                    "definition of [feature] isn't allowed when non-empty [base] is defined.",
                });
              }
            })
            .meta({
              id: 'security_role_kibana_privilege',
              description: 'The Kibana privilege entry for the role.',
            })
        )
      )
      .max(1000)
      .superRefine((value, ctx) => {
        const claimed = new Set<string>();
        for (const { spaces } of value) {
          for (const space of spaces) {
            if (claimed.has(space)) {
              ctx.addIssue({
                code: 'custom',
                message: `more than one privilege is applied to the following spaces: [${space}]`,
              });
              return;
            }
            claimed.add(space);
          }
        }
      })
  );
};

export type ElasticsearchPrivilegesType = z.infer<typeof elasticsearchRoleSchema>;
export type KibanaPrivilegesType = z.infer<ReturnType<typeof getKibanaRoleSchema>>;
