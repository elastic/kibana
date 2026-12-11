/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  sweepInvestigationFailures,
  type InvestigationFailureSweepDeps,
} from '../lib/investigation_failure_sweep';
import { sweepInvestigationFailuresStepCommonDefinition } from '../../common/workflows/steps/sweep_investigation_failures';
import type { AlertOutcomeServices } from '../alert_outcomes/deps';
import { pollAlertOutcomes, type PollAlertOutcomesResult } from '../alert_outcomes/poll';

/** Alert outcome checks share the sweep's run, so they get a slice of it after reconciliation. */
export const ALERT_OUTCOME_POLL_BUDGET_MS = 60_000;
/** Leaves room in the sweep workflow's 4m timeout to save the checkpoint. */
export const SWEEP_STEP_BUDGET_MS = 3.5 * 60_000;

export type SweepStepDeps = InvestigationFailureSweepDeps & {
  alertOutcomes?: Pick<AlertOutcomeServices, 'isEnabled' | 'getPollDeps'>;
};

/** Adapts the authenticated workflow step context to the failure sweep. */
export const sweepInvestigationFailuresStepDefinition = (deps: SweepStepDeps) =>
  createServerStepDefinition({
    ...sweepInvestigationFailuresStepCommonDefinition,
    handler: async (context) => {
      const startedAt = Date.now();
      const { workflow, execution, kibanaUrl } = context.contextManager.getContext();
      if (execution.isTestRun) return { output: { checked: 0, errors: 0, checkpoint: {} } };
      const request = context.contextManager.getFakeRequest();
      const output = await sweepInvestigationFailures(deps, {
        request,
        spaceId: workflow.spaceId,
        workflowId: workflow.id,
        kibanaUrl,
        logger: context.logger,
        abortSignal: context.abortSignal,
      });
      const alertOutcomes = await pollWithinBudget(deps, {
        request,
        spaceId: workflow.spaceId,
        deadline: Math.min(
          Date.now() + ALERT_OUTCOME_POLL_BUDGET_MS,
          startedAt + SWEEP_STEP_BUDGET_MS
        ),
        abortSignal: context.abortSignal,
        logger: context.logger,
      });
      if (alertOutcomes) {
        context.logger.debug(
          `Alert outcome poll in space ${workflow.spaceId}: ${JSON.stringify(alertOutcomes)}`
        );
      }
      // The poll summary is logged, not returned: the step's output schema is the checkpoint's.
      return { output };
    },
  });

const pollWithinBudget = async (
  { alertOutcomes }: SweepStepDeps,
  {
    request,
    spaceId,
    deadline,
    abortSignal,
    logger,
  }: {
    request: KibanaRequest;
    spaceId: string;
    deadline: number;
    abortSignal: AbortSignal;
    logger: Pick<Logger, 'warn'>;
  }
): Promise<PollAlertOutcomesResult | undefined> => {
  if (!alertOutcomes?.isEnabled() || abortSignal.aborted) return undefined;
  // The poll clients take their space from the request, while records are selected by `spaceId`.
  if (request.spaceId !== spaceId) {
    logger.warn(
      `Skipped checking alert outcomes in space ${spaceId}: the sweep request is scoped to space ${request.spaceId}`
    );
    return { checked: 0, recovered: 0, stopped: 0, errors: 1, timed_out: false };
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  abortSignal.addEventListener('abort', abort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<PollAlertOutcomesResult>((resolve) => {
    timer = setTimeout(
      () => {
        controller.abort();
        resolve({ checked: 0, recovered: 0, stopped: 0, errors: 0, timed_out: true });
      },
      Math.max(0, deadline - Date.now())
    );
  });
  const poll = (async () => {
    const pollDeps = await alertOutcomes.getPollDeps(request, spaceId);
    return pollAlertOutcomes(pollDeps, { spaceId, deadline, abortSignal: controller.signal });
  })();
  // Settles the losing promise of the race, so a late failure is never unhandled.
  poll.catch(() => {});
  try {
    // A source call that ignores the deadline must not hold the sweep past its checkpoint save.
    return await Promise.race([poll, timedOut]);
  } catch (error) {
    // Polling never fails failure reconciliation, whose checkpoint the sweep must save.
    logger.warn(
      `Could not check alert outcomes in space ${spaceId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { checked: 0, recovered: 0, stopped: 0, errors: 1, timed_out: false };
  } finally {
    clearTimeout(timer);
    controller.abort();
    abortSignal.removeEventListener('abort', abort);
  }
};
