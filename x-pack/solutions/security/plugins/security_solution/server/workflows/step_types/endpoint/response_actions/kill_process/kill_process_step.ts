/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { ServerPollStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { createPollServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { KillProcessRequestBody } from '../../../../../../common/api/endpoint/actions/response_actions/kill_process/kill_process';
import { KILL_PROCESS_ROUTE } from '../../../../../../common/endpoint/constants';
import { killProcessStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/kill_process/kill_process_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { KillProcessInput } from '../../../../../../common/workflows/step_types/endpoint/response_actions/kill_process/kill_process_step_common';
import { toProcessTargetParameters } from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_target';
import { toProcessResultFields } from '../shared/process_result_fields';
import type { DispatchErrorRule } from '../shared/errors';
import { UNSUPPORTED_AGENT_CAPABILITY_RULE } from '../shared/errors';
import type { ValidatedResponseActionInput } from '../shared/validate_input';
import { validateResponseActionInput } from '../shared/validate_input';
import { dispatchResponseAction, responseActionStepStateSchema } from '../shared/dispatch';
import { firstPollDelayMs, pollResponseAction } from '../shared/poll';

const KILL_STEP_KIND = 'confirm';
const KILL_ERROR_RULES = [
  UNSUPPORTED_AGENT_CAPABILITY_RULE,
] as const satisfies readonly DispatchErrorRule[];

/**
 * Maps a validated process target and optional descendants flag to route parameters. Typed against the route
 * body, so a renamed or mistyped key fails the type check instead of the route at run time.
 */
export const toKillProcessParameters = (
  input: KillProcessInput
): Extract<KillProcessRequestBody['parameters'], { pid: number } | { entity_id: string }> => ({
  ...toProcessTargetParameters(input),
  ...(input.kill_descendants === true ? { kill_descendants: true } : {}),
});

export const createKillProcessStepDefinition = (): ServerPollStepDefinition<
  typeof killProcessStepCommonDefinition.inputSchema,
  typeof killProcessStepCommonDefinition.outputSchema,
  z.ZodObject,
  typeof responseActionStepStateSchema
> =>
  createPollServerStepDefinition({
    ...killProcessStepCommonDefinition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[KILL_STEP_KIND] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      try {
        input = validateResponseActionInput(context.input, {
          inputSchema: killProcessStepCommonDefinition.inputSchema,
          kind: KILL_STEP_KIND,
          toParameters: toKillProcessParameters,
          stepId: killProcessStepCommonDefinition.id,
        });
        if (input instanceof ExecutionError) return { error: input };
      } catch (error) {
        // A retry is safe here because no action has been dispatched.
        return {
          error: ExecutionError.fromError(
            error instanceof Error ? error : new Error('Response action input validation failed')
          ),
        };
      }
      // No privilege or license check here: the route enforces both as the run's user, and a 401/403
      // from the POST is mapped to `MISSING_PRIVILEGE`.
      const outcome = await dispatchResponseAction(context, {
        path: KILL_PROCESS_ROUTE,
        stepId: killProcessStepCommonDefinition.id,
        privilege: 'canKillProcess',
        errorRules: KILL_ERROR_RULES,
        input,
      });
      if (outcome.kind === 'dispatched') {
        return {
          state: outcome.state,
          nextPollDelayMs: firstPollDelayMs(outcome.state.deadline_at),
        };
      }
      if (outcome.kind === 'rejected') return { error: outcome.error };
      return { output: outcome.output };
    },
    poll: (context) =>
      pollResponseAction(context, {
        stepId: killProcessStepCommonDefinition.id,
        toResultFields: toProcessResultFields,
      }),
  });
