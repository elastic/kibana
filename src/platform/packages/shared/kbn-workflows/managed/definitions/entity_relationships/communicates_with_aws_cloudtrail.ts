/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineRelationshipWorkflow } from './define_relationship_workflow';
import {
  getTargetsByActorCommands,
  LOOKBACK_30_DAYS,
  toEsqlList,
  USER_ACTOR,
  USER_ID_FIELDS,
  USER_ID_FILTER,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID =
  'system-entity-store-relationships-communicates-with-aws-cloudtrail';

const HUMAN_IDENTITY_TYPES = [
  'IAMUser',
  'AssumedRole',
  'Root',
  'FederatedUser',
  'IdentityCenterUser',
];

export const COMMUNICATES_WITH_AWS_CLOUDTRAIL_CONFIG: RelationshipWorkflowConfig = {
  key: 'communicates_with_aws_cloudtrail',
  maintainerId: 'communicates_with',
  integrationId: 'aws_cloudtrail',
  label: 'communicates_with (AWS CloudTrail)',
  description:
    'Finds the hosts each user acted on in AWS CloudTrail events and writes them to the Entity Store as communicates_with relationships.',
  relationships: ['communicates_with'],
  source: {
    index: 'logs-aws.cloudtrail',
    actorFields: USER_ID_FIELDS,
    comment: 'An event that carries a user entity id and the entity id of the host it acted on.',
    filters: [USER_ID_FILTER, { exists: { field: 'host.target.entity.id' } }],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment:
      'The filter matches any event that shares a field value with the page, which is more than the actors of the page, but each event still resolves to one user id, so no row is made up. The step derives the user id as the Entity Store does and drops the events without one. The host is the one the event acted on, which the event names by its entity id, so the commands prefix that id instead of deriving one.',
    where: `aws.cloudtrail.user_identity.type IN (${toEsqlList(HUMAN_IDENTITY_TYPES)})
    AND host.target.entity.id IS NOT NULL`,
    entityIds: [USER_ACTOR],
    commands: `| EVAL targetEntityId = CONCAT("host:", host.target.entity.id)
| MV_EXPAND targetEntityId
| WHERE COALESCE(targetEntityId, "") != ""
${getTargetsByActorCommands('communicates_with')}`,
  },
};

/**
 * Finds the hosts each user acted on in AWS CloudTrail events and writes them to the Entity Store.
 * Installed once per space on demand, bound to the Entity Store maintainers service account: its
 * scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW =
  defineRelationshipWorkflow(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
    COMMUNICATES_WITH_AWS_CLOUDTRAIL_CONFIG
  );
