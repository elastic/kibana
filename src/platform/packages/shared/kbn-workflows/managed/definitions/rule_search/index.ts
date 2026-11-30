/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ManagedWorkflowDefinition } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID = 'system-security-installed-rule-search';

export const SECURITY_RULE_SEARCH_INDEX_WORKFLOW = {
  id: SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID,
  pluginId: 'securitySolution',
  version: 1,
  billable: false,
  management: {
    lifecycle: 'dynamic',
    enablement: 'restorable',
    versionStrategy: 'auto',
  },
  visibility: { solutions: ['security'] },
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'rule_search.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
