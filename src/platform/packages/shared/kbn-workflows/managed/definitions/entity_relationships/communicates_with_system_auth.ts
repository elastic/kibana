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
  getAnyFieldNonEmptyFilter,
  getTargetsByActorCommands,
  HOST_ID_FILTER,
  HOST_SCOPED_USER_COMMENT,
  HOST_TARGETS,
  LOOKBACK_30_DAYS,
  SUCCESSFUL_OUTCOME_FILTER,
  USER_ACTOR,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID =
  'system-entity-store-relationships-communicates-with-system-auth';

export const COMMUNICATES_WITH_SYSTEM_AUTH_CONFIG: RelationshipWorkflowConfig = {
  key: 'communicates_with_system_auth',
  maintainerId: 'communicates_with',
  integrationId: 'system_auth',
  label: 'communicates_with (System Auth)',
  description:
    'Finds the hosts each user logged in to over SSH in System Auth events and writes them to the Entity Store as communicates_with relationships.',
  relationships: ['communicates_with'],
  source: {
    index: 'logs-system.auth',
    actorFields: ['user.name'],
    comment: 'A successful SSH login that carries a user name and a host entity id.',
    filters: [
      getAnyFieldNonEmptyFilter(['user.name']),
      HOST_ID_FILTER,
      { term: { 'event.action': 'ssh_login' } },
      SUCCESSFUL_OUTCOME_FILTER,
    ],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment: HOST_SCOPED_USER_COMMENT,
    where: `(MV_CONTAINS(TO_STRING(event.category), "authentication") OR MV_CONTAINS(TO_STRING(event.category), "session"))
    AND event.action == "ssh_login"
    AND event.outcome == "success"`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    hostScopedUsers: true,
    commands: getTargetsByActorCommands('communicates_with'),
  },
};

/**
 * Finds the hosts each user logged in to over SSH in System Auth events and writes them to the
 * Entity Store. Installed once per space on demand, bound to the Entity Store maintainers service
 * account: its scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW =
  defineRelationshipWorkflow(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
    COMMUNICATES_WITH_SYSTEM_AUTH_CONFIG
  );
