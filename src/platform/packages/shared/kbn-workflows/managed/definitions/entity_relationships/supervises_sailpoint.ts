/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineRelationshipWorkflow } from './define_relationship_workflow';
import { getSupervisesEntitySourceConfig } from './supervises_entity_source';

export const ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID =
  'system-entity-store-relationships-supervises-sailpoint';

export const SUPERVISES_SAILPOINT_CONFIG = getSupervisesEntitySourceConfig({
  key: 'supervises_sailpoint',
  integrationId: 'sailpoint_identity_sc',
  integrationName: 'SailPoint',
  entitySources: ['sailpoint_identity_sc', 'sailpoint_identity_sc.identities'],
  namespace: 'sailpoint_identity_sc',
});

/**
 * Finds the users each SailPoint entity of the Entity Store is recorded as managing and writes
 * them to the entity. Installed once per space on demand, bound to the Entity Store maintainers
 * service account: its scheduled trigger needs a space, and its runs read and write as that
 * account.
 */
export const ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  SUPERVISES_SAILPOINT_CONFIG
);
