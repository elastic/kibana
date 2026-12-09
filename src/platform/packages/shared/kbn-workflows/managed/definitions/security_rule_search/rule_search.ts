/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManagedWorkflowDefinition } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const SECURITY_RULE_SEARCH_WORKFLOW_ID = 'system-security-rule-search';

export const getSecurityRuleSearchWorkflowId = (spaceId: string): string =>
  `${SECURITY_RULE_SEARCH_WORKFLOW_ID}-${spaceId}`;

export const SECURITY_RULE_SEARCH_WORKFLOW = {
  id: SECURITY_RULE_SEARCH_WORKFLOW_ID,
  pluginId: 'securitySolution',
  version: 1,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'rule_search.yaml');
  },
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition;
