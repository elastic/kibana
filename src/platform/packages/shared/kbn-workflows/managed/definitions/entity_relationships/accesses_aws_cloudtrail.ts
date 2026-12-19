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
  ACCESS_FREQUENCY_COMMANDS,
  ACCESS_FREQUENCY_RELATIONSHIPS,
  FREQUENT_ACCESS_THRESHOLD,
  HOST_ID_FILTER,
  HOST_TARGETS,
  LOOKBACK_30_DAYS,
  SUCCESSFUL_OUTCOME_FILTER,
  USER_ACTOR,
  USER_ID_FIELDS,
  USER_ID_FILTER,
  USER_OF_EVENT_COMMENT,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID =
  'system-entity-store-relationships-accesses-aws-cloudtrail';

export const ACCESSES_AWS_CLOUDTRAIL_CONFIG: RelationshipWorkflowConfig = {
  key: 'accesses_aws_cloudtrail',
  maintainerId: 'accesses_frequently_and_infrequently',
  integrationId: 'aws_cloudtrail',
  label: 'accesses (AWS CloudTrail)',
  description:
    'Finds the hosts each user opened a session on in AWS CloudTrail events and writes them to the Entity Store as accesses_frequently or accesses_infrequently relationships, by how often the user opened one.',
  relationships: ACCESS_FREQUENCY_RELATIONSHIPS,
  source: {
    index: 'logs-aws.cloudtrail',
    actorFields: USER_ID_FIELDS,
    comment: 'A successful session start that carries a user entity id and a host entity id.',
    filters: [
      USER_ID_FILTER,
      HOST_ID_FILTER,
      { terms: { 'event.action': ['StartSession', 'SendSSHPublicKey'] } },
      SUCCESSFUL_OUTCOME_FILTER,
    ],
  },
  window: LOOKBACK_30_DAYS,
  consts: [FREQUENT_ACCESS_THRESHOLD],
  targets: {
    comment: USER_OF_EVENT_COMMENT,
    where: `event.module == "aws"
    AND event.action IN ("StartSession", "SendSSHPublicKey")
    AND event.outcome == "success"`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    commands: ACCESS_FREQUENCY_COMMANDS,
  },
};

/**
 * Finds the hosts each user opened a session on in AWS CloudTrail events and writes them to the
 * Entity Store, split by how often the user opened one. Installed once per space on demand, bound
 * to the Entity Store maintainers service account: its scheduled trigger needs a space, and its
 * runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ACCESSES_AWS_CLOUDTRAIL_CONFIG
);
