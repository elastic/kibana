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
import { ISOLATE_HOST_ROUTE_V2 } from '../../../../../../common/endpoint/constants';
import { isolateHostStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ValidatedResponseActionInput } from '../shared/validate_input';
import { validateResponseActionInput } from '../shared/validate_input';
import { dispatchResponseAction, responseActionStepStateSchema } from '../shared/dispatch';
import { firstPollDelayMs, pollResponseAction } from '../shared/poll';

const ISOLATE_STEP_KIND = 'confirm';
export const createIsolateHostStepDefinition = (): ServerPollStepDefinition<
  typeof isolateHostStepCommonDefinition.inputSchema,
  typeof isolateHostStepCommonDefinition.outputSchema,
  z.ZodObject,
  typeof responseActionStepStateSchema
> =>
  createPollServerStepDefinition({
    ...isolateHostStepCommonDefinition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[ISOLATE_STEP_KIND] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      try {
        input = validateResponseActionInput(context.input, {
          inputSchema: isolateHostStepCommonDefinition.inputSchema,
          kind: ISOLATE_STEP_KIND,
          stepId: isolateHostStepCommonDefinition.id,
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
        path: ISOLATE_HOST_ROUTE_V2,
        stepId: isolateHostStepCommonDefinition.id,
        privilege: 'canIsolateHost',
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
    poll: (context) => pollResponseAction(context, { stepId: isolateHostStepCommonDefinition.id }),
  });
