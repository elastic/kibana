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
import type { SuspendProcessRequestBody } from '../../../../../../common/api/endpoint/actions/response_actions/suspend_process/suspend_process';
import { SUSPEND_PROCESS_ROUTE } from '../../../../../../common/endpoint/constants';
import { suspendProcessStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/suspend_process/suspend_process_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { SuspendProcessInput } from '../../../../../../common/workflows/step_types/endpoint/response_actions/suspend_process/suspend_process_step_common';
import { toProcessTargetParameters } from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_target';
import { toProcessResultFields } from '../shared/process_result_fields';
import type { ValidatedResponseActionInput } from '../shared/validate_input';
import { validateResponseActionInput } from '../shared/validate_input';
import { dispatchResponseAction, responseActionStepStateSchema } from '../shared/dispatch';
import { firstPollDelayMs, pollResponseAction } from '../shared/poll';

const SUSPEND_STEP_KIND = 'confirm';

export const toSuspendProcessParameters = (
  input: SuspendProcessInput
): Extract<SuspendProcessRequestBody['parameters'], { pid: number } | { entity_id: string }> =>
  toProcessTargetParameters(input);

export const createSuspendProcessStepDefinition = (): ServerPollStepDefinition<
  typeof suspendProcessStepCommonDefinition.inputSchema,
  typeof suspendProcessStepCommonDefinition.outputSchema,
  z.ZodObject,
  typeof responseActionStepStateSchema
> =>
  createPollServerStepDefinition({
    ...suspendProcessStepCommonDefinition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[SUSPEND_STEP_KIND] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      try {
        input = validateResponseActionInput(context.input, {
          inputSchema: suspendProcessStepCommonDefinition.inputSchema,
          kind: SUSPEND_STEP_KIND,
          toParameters: toSuspendProcessParameters,
          stepId: suspendProcessStepCommonDefinition.id,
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
        path: SUSPEND_PROCESS_ROUTE,
        stepId: suspendProcessStepCommonDefinition.id,
        privilege: 'canSuspendProcess',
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
        stepId: suspendProcessStepCommonDefinition.id,
        toResultFields: toProcessResultFields,
      }),
  });
