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

export const ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID =
  'system-entity-store-relationships-supervises-okta';

export const SUPERVISES_OKTA_CONFIG = getSupervisesEntitySourceConfig({
  key: 'supervises_okta',
  integrationId: 'entityanalytics_okta',
  integrationName: 'Okta',
  entitySources: ['entityanalytics_okta', 'entityanalytics_okta.user'],
  namespace: 'okta',
});

/**
 * Finds the users each Okta entity of the Entity Store is recorded as managing and writes them to
 * the entity. Installed once per space on demand, bound to the Entity Store maintainers service
 * account: its scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  SUPERVISES_OKTA_CONFIG
);
