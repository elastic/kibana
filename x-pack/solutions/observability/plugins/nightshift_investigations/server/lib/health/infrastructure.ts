/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../common';
import type { HealthCheck } from '../../../common/health';
import { getInvestigationInfrastructureIssue } from '../../is_investigation_available';
import {
  getHealthAgentMissingMessage,
  getHealthEntryPointNotReadyMessage,
  getHealthFlagOffMessage,
  getHealthMissingPluginMessage,
  getHealthServiceAccountNotSetUpMessage,
  getHealthServiceAccountsDisabledMessage,
} from '../../routes/error_messages';
import type { HealthContext } from './types';

const problem = (item: string, reason: string): HealthCheck => ({
  area: 'infrastructure',
  status: 'error',
  item,
  reason,
  fix: 'configure',
});

export const checkInfrastructure = async ({
  request,
  spaceId,
  infrastructure,
  serviceAccount,
  agentBuilder,
}: HealthContext): Promise<HealthCheck[]> => {
  const issue = await getInvestigationInfrastructureIssue({ ...infrastructure, spaceId });
  if (issue) {
    switch (issue.kind) {
      case 'flagOff':
        return [problem('nightshift', getHealthFlagOffMessage())];
      case 'missingPlugin':
        return [problem(issue.plugin, getHealthMissingPluginMessage(issue.plugin))];
      case 'serviceAccountsDisabled':
        return [problem('serviceAccounts', getHealthServiceAccountsDisabledMessage())];
      case 'entryPointNotReady':
        return [problem('workflow', getHealthEntryPointNotReadyMessage())];
    }
  }

  const checks: HealthCheck[] = [];
  const status = await serviceAccount.getStatus(request, spaceId);
  if (!status.bound) {
    checks.push(problem('serviceAccount', getHealthServiceAccountNotSetUpMessage()));
  }
  status.boundWorkflows
    .filter(({ installed, valid, enabled }) => !installed || valid === false || enabled === false)
    .forEach(({ workflowId }) =>
      checks.push(problem(workflowId, getHealthEntryPointNotReadyMessage()))
    );

  const registry = await agentBuilder?.agents.getRegistry({ request });
  if (registry && !(await registry.has(NIGHTSHIFT_INVESTIGATION_AGENT_ID))) {
    checks.push(problem(NIGHTSHIFT_INVESTIGATION_AGENT_ID, getHealthAgentMissingMessage()));
  }
  return checks;
};
