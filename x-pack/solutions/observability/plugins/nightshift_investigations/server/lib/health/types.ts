/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { AlertingServerStart } from '@kbn/alerting-plugin/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { GetWorkflowsManagement } from '../../routes/types';
import type { SlackChannelBindingChecker } from '../../types';
import type { InvestigationInfrastructureAvailabilityDependencies } from '../../is_investigation_available';
import type { InvestigatorServiceAccountService } from '../service_account/investigator_service_account';
import type { NightshiftAutomationRecord } from '../automations/types';

export interface HealthPluginDeps {
  infrastructure: InvestigationInfrastructureAvailabilityDependencies;
  actions?: ActionsPluginStart;
  alerting?: AlertingServerStart;
  agentBuilder?: AgentBuilderPluginStart;
  inference?: InferenceServerStart;
  savedObjects?: CoreStart['savedObjects'];
  uiSettings?: CoreStart['uiSettings'];
}

export interface HealthContext extends HealthPluginDeps {
  request: KibanaRequest;
  spaceId: string;
  serviceAccount: InvestigatorServiceAccountService;
  getAutomations: () => Promise<NightshiftAutomationRecord[]>;
  getWorkflowsManagement: GetWorkflowsManagement;
  slackChannelBindingChecker?: SlackChannelBindingChecker;
}
