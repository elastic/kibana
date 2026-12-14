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
  EXCLUDED_USER_NAMES,
  FREQUENT_ACCESS_THRESHOLD,
  getAnyFieldNonEmptyFilter,
  HOST_ID_FILTER,
  HOST_SCOPED_USER_COMMENT,
  HOST_TARGETS,
  LOOKBACK_30_DAYS,
  SUCCESSFUL_OUTCOME_FILTER,
  toEsqlList,
  USER_ACTOR,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID =
  'system-entity-store-relationships-accesses-system-security';

export const ACCESSES_SYSTEM_SECURITY_CONFIG: RelationshipWorkflowConfig = {
  key: 'accesses_system_security',
  maintainerId: 'accesses_frequently_and_infrequently',
  integrationId: 'system_security',
  label: 'accesses (System Security)',
  description:
    'Finds the hosts each user logged on to in System Security events and writes them to the Entity Store as accesses_frequently or accesses_infrequently relationships, by how often the user logged on.',
  relationships: ACCESS_FREQUENCY_RELATIONSHIPS,
  source: {
    index: 'logs-system.security',
    actorFields: ['user.name'],
    comment: 'A successful Windows logon that carries a user name and a host entity id.',
    filters: [
      getAnyFieldNonEmptyFilter(['user.name']),
      HOST_ID_FILTER,
      { terms: { 'event.action': ['logged-in', 'logged-in-explicit'] } },
      SUCCESSFUL_OUTCOME_FILTER,
    ],
  },
  window: LOOKBACK_30_DAYS,
  consts: [FREQUENT_ACCESS_THRESHOLD],
  targets: {
    comment: HOST_SCOPED_USER_COMMENT,
    where: `event.action IN ("logged-in", "logged-in-explicit")
    AND event.code IN ("4624", "4648")
    AND winlog.logon.type IN ("Interactive", "RemoteInteractive", "CachedInteractive")
    AND event.outcome == "success"
    AND NOT user.name IN (${toEsqlList(EXCLUDED_USER_NAMES)})`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    hostScopedUsers: true,
    commands: ACCESS_FREQUENCY_COMMANDS,
  },
};

/**
 * Finds the hosts each user logged on to in System Security events and writes them to the Entity
 * Store, split by how often the user logged on. Installed once per space on demand, bound to the
 * Entity Store maintainers service account: its scheduled trigger needs a space, and its runs read
 * and write as that account.
 */
export const ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ACCESSES_SYSTEM_SECURITY_CONFIG
);
