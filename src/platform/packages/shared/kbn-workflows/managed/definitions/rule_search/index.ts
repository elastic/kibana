/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IBoundWorkflowValues } from '../../define_bound_workflow';
import { renderRunAs } from '../../render_bound_yaml';
import type { ManagedWorkflowDefinition } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID = 'system-security-installed-rule-search';

/**
 * Keeps the AI search index of installed detection rules up to date in one space. Security
 * Solution installs it per space, with the space id as the id suffix, bound to the rule search
 * service account, when an admin turns AI search on.
 */
export const SECURITY_RULE_SEARCH_INDEX_WORKFLOW = {
  id: SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID,
  pluginId: 'securitySolution',
  version: 2,
  billable: false,
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
  visibility: { solutions: ['security'] },
  yamlTemplate: ({ serviceAccountId }: IBoundWorkflowValues): string =>
    renderRunAs(readManagedWorkflowYaml(__dirname, 'rule_search.yaml'), serviceAccountId),
} as const satisfies ManagedWorkflowDefinition<IBoundWorkflowValues>;
