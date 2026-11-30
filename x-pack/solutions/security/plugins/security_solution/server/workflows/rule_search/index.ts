/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient, KibanaRequest, StartServicesAccessor } from '@kbn/core/server';
import { z } from '@kbn/zod/v4';
import { schema } from '@kbn/config-schema';
import {
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
} from '@kbn/management-settings-ids';
import {
  RULES_API_READ,
  RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE,
} from '@kbn/security-solution-features/constants';
import { SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID } from '@kbn/workflows/managed';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  RULE_AI_SEARCH_SETTINGS_URL,
  RULE_AI_SEARCH_WORKFLOW_BATCH_SIZE,
} from '../../../common/detection_engine/rule_management/ai_search';
import { ruleSearchStepDefinition } from '../../../common/workflows/step_types/rule_search';
import { APP_ID } from '../../../common/constants';
import {
  getRuleSearchIndexStatus,
  hasRuleSearchModel,
  makeRuleSearchRepository,
  resetRuleSearchIndexStatus,
  synchronizeInstalledRuleSearch,
} from '../../lib/detection_engine/rule_management/logic/search/installed_rule_search_index';
import type { StartPlugins } from '../../plugin';
import type { SecuritySolutionPluginRouter } from '../../types';
import { initSecurityManagedWorkflowsClient } from '../managed_workflows';

const ruleIdsSchema = () =>
  z.array(z.string().min(1).max(256)).max(RULE_AI_SEARCH_WORKFLOW_BATCH_SIZE).optional();

const workflowIdForSpace = (spaceId: string) =>
  `${SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID}-${spaceId}`;

export const isRuleAiSearchAllowed = async (uiSettings: Pick<IUiSettingsClient, 'get'>) => {
  const [connector, defaultOnly] = await Promise.all([
    uiSettings.get<string>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR),
    uiSettings.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY),
  ]);
  return !defaultOnly || !['NO_DEFAULT_MODEL', 'NO_DEFAULT_CONNECTOR'].includes(connector);
};

export const isRuleSearchWorkflowEnabled = async (
  workflows: WorkflowsExtensionsServerPluginStart | undefined,
  spaceId: string
) => {
  if (!workflows) return false;
  const client = await initSecurityManagedWorkflowsClient(workflows);
  const state = await client.getWorkflowStatus(SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
    spaceId,
    workflowId: workflowIdForSpace(spaceId),
  });
  return state.enabled === true;
};

export const registerRuleSearchWorkflowStep = (
  workflows: WorkflowsExtensionsServerPluginSetup,
  getStartServices: StartServicesAccessor<StartPlugins>
): void => {
  workflows.registerStepDefinition(
    createServerStepDefinition({
      ...ruleSearchStepDefinition,
      handler: async ({ contextManager }) => {
        const { workflow, inputs } = contextManager.getContext();
        if (workflow.id !== workflowIdForSpace(workflow.spaceId)) {
          throw new Error('This step belongs to the installed rule search workflow');
        }

        const [core, plugins] = await getStartServices();
        if (!(await isRuleSearchWorkflowEnabled(plugins.workflowsExtensions, workflow.spaceId))) {
          return { output: { checked: 0, indexed: 0, deleted: 0 } };
        }
        const request = contextManager.getFakeRequest();
        const uiSettings = core.uiSettings.asScopedToClient(
          core.savedObjects.getScopedClient(request)
        );
        if (!(await isRuleAiSearchAllowed(uiSettings))) {
          return { output: { checked: 0, indexed: 0, deleted: 0 } };
        }
        const output = await synchronizeInstalledRuleSearch({
          client: core.elasticsearch.client.asInternalUser,
          repository: makeRuleSearchRepository(core),
          spaceId: workflow.spaceId,
          ruleIds: ruleIdsSchema().parse(inputs?.ruleIds),
        });
        return { output };
      },
    })
  );
};

export const scheduleInstalledRuleSearch = async ({
  workflows,
  spaceId,
  request,
  ruleIds,
}: {
  workflows: WorkflowsExtensionsServerPluginStart | undefined;
  spaceId: string;
  request: KibanaRequest;
  ruleIds: string[];
}): Promise<void> => {
  if (
    ruleIds.length === 0 ||
    !workflows ||
    !(await isRuleSearchWorkflowEnabled(workflows, spaceId))
  ) {
    return;
  }
  const client = await initSecurityManagedWorkflowsClient(workflows);
  for (let offset = 0; offset < ruleIds.length; offset += RULE_AI_SEARCH_WORKFLOW_BATCH_SIZE) {
    await client.execute(request, SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
      spaceId,
      workflowId: workflowIdForSpace(spaceId),
      inputs: { ruleIds: ruleIds.slice(offset, offset + RULE_AI_SEARCH_WORKFLOW_BATCH_SIZE) },
    });
  }
};

export const registerRuleSearchSettingsRoutes = (
  router: SecuritySolutionPluginRouter,
  getStartServices: StartServicesAccessor<StartPlugins>
): void => {
  router.versioned
    .get({
      path: RULE_AI_SEARCH_SETTINGS_URL,
      access: 'internal',
      security: { authz: { requiredPrivileges: [RULES_API_READ] } },
    })
    .addVersion({ version: '1', validate: false }, async (context, request, response) => {
      const { core, securitySolution } = await context.resolve(['core', 'securitySolution']);
      const [, { workflowsExtensions }] = await getStartServices();
      const spaceId = securitySolution.getSpaceId();
      const es = core.elasticsearch.client.asInternalUser;
      try {
        if (
          !workflowsExtensions ||
          !(await isRuleAiSearchAllowed(core.uiSettings.client)) ||
          !(await hasRuleSearchModel(es)) ||
          !(await workflowsExtensions.getClient(request)).isWorkflowsAvailable
        ) {
          return response.ok({ body: { status: 'unavailable' } });
        }
        const enabled = await isRuleSearchWorkflowEnabled(workflowsExtensions, spaceId);
        const status = enabled ? await getRuleSearchIndexStatus(es, spaceId) : 'off';
        return response.ok({ body: { status, workflowId: workflowIdForSpace(spaceId) } });
      } catch (error) {
        securitySolution
          .getLogger()
          .warn('Could not read installed rule AI search status', { error });
        return response.ok({ body: { status: 'unavailable' } });
      }
    });

  router.versioned
    .post({
      path: RULE_AI_SEARCH_SETTINGS_URL,
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: [RULES_API_READ, RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE],
        },
      },
    })
    .addVersion(
      { version: '1', validate: { request: { body: schema.object({}) } } },
      async (context, request, response) => {
        const { core, securitySolution } = await context.resolve(['core', 'securitySolution']);
        const [, { workflowsExtensions }] = await getStartServices();
        const spaceId = securitySolution.getSpaceId();
        const es = core.elasticsearch.client.asInternalUser;
        if (
          !workflowsExtensions ||
          !(await isRuleAiSearchAllowed(core.uiSettings.client)) ||
          !(await hasRuleSearchModel(es))
        ) {
          return response.badRequest({
            body: 'AI search requires Elastic Workflows and a supported embedding endpoint',
          });
        }
        const client = await workflowsExtensions.getClient(request);
        if (!client.isWorkflowsAvailable) {
          return response.badRequest({ body: 'Elastic Workflows is unavailable' });
        }

        const workflowId = workflowIdForSpace(spaceId);
        if (!(await isRuleSearchWorkflowEnabled(workflowsExtensions, spaceId))) {
          await resetRuleSearchIndexStatus(es, spaceId);
        }
        await client.managedWorkflows.install(APP_ID, SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
          spaceId,
          workflowId,
        });
        return response.ok({ body: { workflowId } });
      }
    );
};
