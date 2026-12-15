/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const AGENTBUILDER_FEATURE_ID = 'agentBuilder';
export const AGENTBUILDER_FEATURE_NAME = 'Agent Builder';
export const AGENTBUILDER_APP_ID = 'agent_builder';
export const AGENTBUILDER_PATH = '/app/arc/chat';
export const ARC_ROOT_REDIRECT_APP_ID = 'arc_root';
export const ARC_ROOT_PATH = '/app/arc';
export const AGENTBUILDER_LEGACY_REDIRECT_APP_ID = 'agent_builder_legacy_redirect';
export const AGENTBUILDER_LEGACY_PATH = '/app/agent_builder';
export const AGENT_BUILDER_FULL_TITLE = i18n.translate('xpack.agentBuilder.app.fullTitle', {
  defaultMessage: 'Arc',
});
export const AGENT_BUILDER_SHORT_TITLE = i18n.translate('xpack.agentBuilder.app.shortTitle', {
  defaultMessage: 'Arc',
});

export const uiPrivileges = {
  /** Read access: view Agent Builder and read-only actions */
  show: 'show',
  /** Create/update/delete for areas not covered by sub-features. */
  write: 'write',
  manageAgents: 'manageAgents',
  manageTools: 'manageTools',
  manageSkills: 'manageSkills',
  /** Chat with agents that run as a bound service account. */
  invokeBoundAgents: 'invokeBoundAgents',
};

export const apiPrivileges = {
  /** Access to GET APIs for areas not covered by sub-features. */
  readAgentBuilder: `${AGENTBUILDER_FEATURE_ID}:read`,
  /** Access to POST/PUT/DELETE APIs for areas not covered by sub-features. */
  writeAgentBuilder: `${AGENTBUILDER_FEATURE_ID}:write`,
  manageAgents: `${AGENTBUILDER_FEATURE_ID}:manageAgents`,
  manageTools: `${AGENTBUILDER_FEATURE_ID}:manageTools`,
  manageSkills: `${AGENTBUILDER_FEATURE_ID}:manageSkills`,
  invokeBoundAgents: `${AGENTBUILDER_FEATURE_ID}:invokeBoundAgents`,
};

export const subFeaturePrivilegeIds = {
  manageAgents: 'manage_agents',
  manageTools: 'manage_tools',
  manageSkills: 'manage_skills',
  invokeBoundAgents: 'invoke_bound_agents',
} as const;
