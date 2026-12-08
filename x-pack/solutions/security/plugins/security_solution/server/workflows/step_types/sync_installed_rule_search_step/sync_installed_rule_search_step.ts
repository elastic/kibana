/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { getSecurityInstalledRuleSearchWorkflowId } from '@kbn/workflows/managed';
import { ExecutionError } from '@kbn/workflows/server';
import { syncInstalledRuleSearchStepCommonDefinition } from '../../../../common/workflows/step_types/sync_installed_rule_search_step/sync_installed_rule_search_step_common';
import {
  RuleAiSearchError,
  type RuleAiSearchService,
} from '../../../lib/detection_engine/rule_management/logic/search/ai_search';

/** Must match `settings.timeout` of the managed workflow `installed_rule_search.yaml`. */
const WORKFLOW_TIMEOUT_MS = 30 * 60 * 1000;

export const createSyncInstalledRuleSearchStepDefinition = (ruleAiSearch: RuleAiSearchService) =>
  createServerStepDefinition({
    ...syncInstalledRuleSearchStepCommonDefinition,
    handler: async (context) => {
      const { workflow, execution } = context.contextManager.getContext();
      const { spaceId } = workflow;
      if (workflow.id !== getSecurityInstalledRuleSearchWorkflowId(spaceId)) {
        throw new ExecutionError({
          type: 'RuleSearchWrongWorkflow',
          message: 'This step runs only in the AI search workflow of the space.',
          retryable: false,
        });
      }

      try {
        const result = await ruleAiSearch.sync({
          request: context.contextManager.getFakeRequest(),
          spaceId,
          rebuild: context.input.rebuild === true,
          abortSignal: context.abortSignal,
          deadline: new Date(execution.startedAt.getTime() + WORKFLOW_TIMEOUT_MS),
        });
        context.logger.info(
          `AI search sync of space [${spaceId}]: ${result.rulesCompared} rules compared, ${
            result.documentsWritten
          } written, ${result.documentsTimeUpdated} time-only updates, ${
            result.documentsDeleted
          } deleted${result.completed ? '' : ', stopped before the end'}`
        );
        return { output: result };
      } catch (error) {
        if (error instanceof RuleAiSearchError) {
          throw new ExecutionError({
            type: 'RuleAiSearchUnavailable',
            message: error.message,
            details: { reason: error.reason },
            retryable: false,
          });
        }
        throw error;
      }
    },
  });
