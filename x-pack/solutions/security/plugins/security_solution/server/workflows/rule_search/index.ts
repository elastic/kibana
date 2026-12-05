/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import { ExecutionError } from '@kbn/workflows/server';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { syncRuleSearchIndexStepDefinition } from '../../../common/workflows/step_types/rule_search';
import {
  rulesChangedEventSchema,
  rulesChangedTriggerDef,
} from '../../../common/workflows/triggers/rules/rules_changed';
import type { RuleAiSearchService } from '../../lib/detection_engine/rule_management/logic/search/ai_search';
import type { StartPlugins } from '../../plugin_contract';

/**
 * Registers the rules changed trigger and the sync step of AI search for installed rules. Both
 * exist only when the feature flag is on, on the server and in the browser.
 */
export const registerRuleSearchWorkflowExtensions = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup,
  {
    ruleAiSearch,
    getStartServices,
  }: {
    ruleAiSearch: RuleAiSearchService;
    getStartServices: StartServicesAccessor<StartPlugins>;
  }
): void => {
  if (!ruleAiSearch.isFeatureFlagEnabled) {
    return;
  }
  workflowsExtensions.registerTriggerDefinition(rulesChangedTriggerDef);
  workflowsExtensions.registerStepDefinition(
    createServerStepDefinition({
      ...syncRuleSearchIndexStepDefinition,
      handler: async ({ contextManager }) => {
        const { workflow, event } = contextManager.getContext();
        const { spaceId } = workflow;
        if (workflow.id !== ruleAiSearch.getWorkflowId(spaceId)) {
          throw new ExecutionError({
            type: 'RuleSearchWrongWorkflow',
            message: 'This step runs only in the AI search workflow of the space.',
            retryable: false,
          });
        }

        const [core, plugins] = await getStartServices();
        const request = contextManager.getFakeRequest();
        // No fallback to a user API key: the run reads rules with the identity of the account.
        if (core.security.authc.getPrincipal(request)?.type !== 'service_account') {
          throw new ExecutionError({
            type: 'RuleSearchNotServiceAccount',
            message:
              'This workflow must run as the rule search service account. Turn AI search off and on again in the rule settings.',
            retryable: false,
          });
        }
        const gate = await ruleAiSearch.checkGate(request);
        if (!gate.open) {
          throw new ExecutionError({
            type: 'RuleAiSearchUnavailable',
            message: `AI search for rules is not available: ${gate.reason}`,
            details: { reason: gate.reason },
            retryable: false,
          });
        }

        // A run that the rules changed event started syncs the rules of the event. Scheduled and
        // manual runs, and an event with no ids, compare all rules of the space.
        const parsedEvent = rulesChangedEventSchema.safeParse(event ?? {});
        const ruleIds = parsedEvent.success ? parsedEvent.data.ruleIds : undefined;
        const rulesClient = await plugins.alerting.getRulesClientWithRequest(request);
        const output = await ruleAiSearch.sync({ rulesClient, spaceId, ruleIds });
        return { output };
      },
    })
  );
};
