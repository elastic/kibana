/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import INSTALLED_RULE_SEARCH_YAML from './installed_rule_search.yaml';
import { defineBoundWorkflow } from '../../define_bound_workflow';

export const SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID = 'system-security-installed-rule-search';

/** Document id of the workflow installed in a space (installed with `workflowIdSuffix`). */
export const getSecurityInstalledRuleSearchWorkflowId = (spaceId: string): string =>
  `${SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID}-${spaceId}`;

/**
 * Keeps the AI search index of the installed detection rules of one space up to date. Security
 * Solution installs it per space, with the space id as the id suffix, bound to the rule search
 * service account, when an admin turns AI search on in Rule settings.
 */
export const SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW = defineBoundWorkflow({
  id: SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID,
  pluginId: 'securitySolution',
  yaml: INSTALLED_RULE_SEARCH_YAML,
  version: 1,
});
