/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import RULE_SEARCH_YAML from './rule_search.yaml';
import { defineBoundWorkflow } from '../../define_bound_workflow';

export const SECURITY_RULE_SEARCH_WORKFLOW_ID = 'system-security-rule-search';

export const getSecurityRuleSearchWorkflowId = (spaceId: string): string =>
  `${SECURITY_RULE_SEARCH_WORKFLOW_ID}-${spaceId}`;

export const SECURITY_RULE_SEARCH_WORKFLOW = defineBoundWorkflow({
  id: SECURITY_RULE_SEARCH_WORKFLOW_ID,
  pluginId: 'securitySolution',
  yaml: RULE_SEARCH_YAML,
  version: 1,
});
