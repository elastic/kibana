/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  sweepInvestigationFailures,
  type InvestigationFailureSweepDeps,
} from '../lib/investigation_failure_sweep';
import { sweepInvestigationFailuresStepCommonDefinition } from '../../common/workflows/steps/sweep_investigation_failures';

/** Adapts the authenticated workflow step context to the failure sweep. */
export const sweepInvestigationFailuresStepDefinition = (deps: InvestigationFailureSweepDeps) =>
  createServerStepDefinition({
    ...sweepInvestigationFailuresStepCommonDefinition,
    handler: async (context) => {
      const { workflow, execution, kibanaUrl } = context.contextManager.getContext();
      if (execution.isTestRun) return { output: { checked: 0, errors: 0, checkpoint: {} } };
      const output = await sweepInvestigationFailures(deps, {
        request: context.contextManager.getFakeRequest(),
        spaceId: workflow.spaceId,
        workflowId: workflow.id,
        kibanaUrl,
        logger: context.logger,
        abortSignal: context.abortSignal,
      });
      return { output };
    },
  });
