/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityPutRoleRequest } from '@elastic/elasticsearch/lib/api/types';

type RoleDescriptor = Omit<SecurityPutRoleRequest, 'name'>;

/**
 * The service account every entity relationship workflow runs as. There is one per deployment,
 * shared by every maintainer and every space; the workflows installed in a space decide where it
 * acts. The Entity Store never creates it: the install route is given its id.
 */
export const ENTITY_STORE_MAINTAINERS_SERVICE_ACCOUNT_NAME = 'entity_store_maintainers';

/** Ids are opaque: `kibana/<name>` on stateful, a generated id on Serverless. */
export const SERVICE_ACCOUNT_ID_MAX_LENGTH = 1024;

/**
 * Returns the name of the role the maintainers service account must hold: named like the account
 * on stateful, and with the `_` prefix of a predefined role on Serverless.
 */
export const getMaintainersRoleName = ({ isServerless }: { isServerless: boolean }): string =>
  isServerless
    ? `_${ENTITY_STORE_MAINTAINERS_SERVICE_ACCOUNT_NAME}`
    : ENTITY_STORE_MAINTAINERS_SERVICE_ACCOUNT_NAME;

/**
 * The events and entity analytics documents the relationship maintainers read, in every space.
 * One entry per index pattern of the maintainer configs in Security Solution
 * (`server/lib/entity_analytics/maintainers`); the maintainers that read the entities themselves
 * are covered by the entity grant below.
 */
const MAINTAINER_SOURCE_INDEX_PATTERNS = [
  'logs-aws.cloudtrail-*',
  'logs-crowdstrike.fdr-*',
  'logs-endpoint.events.security-*',
  'logs-entityanalytics_entra_id.device-*',
  'logs-google_workspace.users-*',
  'logs-jamf_pro.events-*',
  'logs-system.auth-*',
  'logs-system.security-*',
  'logs-workday.user-*',
] as const;

/**
 * The privileges the maintainers role needs. The Entity Store never creates or changes the role:
 * the install route only checks that it exists. Until Elasticsearch ships it as a reserved role
 * and elasticsearch-controller as the predefined `_entity_store_maintainers`, it is created by
 * whoever sets up the deployment, with these privileges.
 */
export const ENTITY_STORE_MAINTAINERS_ROLE: RoleDescriptor = {
  description:
    'Privileges for the service account the Entity Store relationship maintainers run as. Assigned by Kibana; do not assign to users.',
  // The `entityStore.clearRelationships` step clears the relationships in a background task and
  // reads that task until it is done.
  cluster: ['monitor'],
  indices: [
    {
      names: [...MAINTAINER_SOURCE_INDEX_PATTERNS],
      privileges: ['read', 'view_index_metadata'],
      allow_restricted_indices: false,
    },
    {
      // The latest entities, by alias and by index. `write` covers the partial updates that set
      // the relationships; the legacy `.entities.v2.latest.security_<space>` name matches too.
      names: ['entities-latest-*', '.entities.v2.latest.*'],
      privileges: ['read', 'write', 'view_index_metadata'],
      allow_restricted_indices: false,
    },
  ],
  applications: [
    {
      application: 'kibana-.kibana',
      // The Security privilege carries the `securitySolution` and
      // `securitySolution-entity-analytics` API privileges that the Entity Store relationship
      // steps require of the identity they run as. The Workflows privilege lets
      // `workflow.getLastRun` read the earlier runs of the workflow it is used in.
      privileges: ['feature_siemV5.read', 'feature_workflowsManagement.read'],
      resources: ['*'],
    },
  ],
  run_as: [],
};
