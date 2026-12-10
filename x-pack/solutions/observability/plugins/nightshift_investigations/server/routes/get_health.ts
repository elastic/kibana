/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { AUTOMATION_LIST_FIND_OPTIONS } from './automations/list_automations';
import type { NightshiftAutomationAttributes } from '../lib/automations/types';
import { checkAlertTriggers } from '../lib/health/alert_triggers';
import { checkAutomations } from '../lib/health/automations';
import { checkConnectors } from '../lib/health/connectors';
import { checkInfrastructure } from '../lib/health/infrastructure';
import { checkModel } from '../lib/health/model';
import { getHealthSummary } from '../lib/health/summary';
import { runHealthChecks } from '../lib/health/run_checks';

export const getHealthRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/health',
  options: {
    access: 'internal',
    summary: 'Get Nightshift health',
  },
  security: {
    authz: { requiredPrivileges: ['read_nightshift'] },
  },
  params: lazySchema(() => z.object({})),
  handler: async ({
    request,
    context,
    getAutomationsSoClient,
    getWorkflowsManagement,
    getInvestigatorServiceAccountService,
    getSlackChannelBindingChecker,
    getHealthPluginDeps,
  }) => {
    const spaceId =
      (await context.core).savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
    const soClient = getAutomationsSoClient(request, spaceId);
    let automations: Promise<Array<NightshiftAutomationAttributes & { id: string }>> | undefined;
    const getAutomations = () => {
      automations ??= soClient
        .find<NightshiftAutomationAttributes>(AUTOMATION_LIST_FIND_OPTIONS)
        .then(({ saved_objects: objects }) =>
          objects.map(({ id, attributes }) => ({ id, ...attributes }))
        );
      return automations;
    };

    const health = {
      ...getHealthPluginDeps(request),
      request,
      spaceId,
      getAutomations,
      getWorkflowsManagement,
      serviceAccount: getInvestigatorServiceAccountService(),
      slackChannelBindingChecker: getSlackChannelBindingChecker(),
    };

    const [result, summary] = await Promise.all([
      runHealthChecks({
        infrastructure: () => checkInfrastructure(health),
        automations: () => checkAutomations(health),
        model: () => checkModel(health),
        connectors: () => checkConnectors(health),
        alert_triggers: () => checkAlertTriggers(health),
      }),
      getAutomations().then(getHealthSummary, () => undefined),
    ]);
    return { ...result, summary };
  },
});
