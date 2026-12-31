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
import { GET_PROCESSES_ROUTE } from '../../../../../../common/endpoint/constants';
import { getRunningProcessesStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import {
  GET_RUNNING_PROCESSES_DEFAULT_MAX_PROCESSES,
  GET_RUNNING_PROCESSES_MAX_PROCESSES,
  GET_RUNNING_PROCESSES_MAX_PROCESSES_PATTERN,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_list';
import type { GetRunningProcessesInput } from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import { buildProcessListResultFields } from '../shared/process_list_result_fields';
import type { ValidatedResponseActionInput } from '../shared/validate_input';
import { validateResponseActionInput } from '../shared/validate_input';
import { dispatchResponseAction, responseActionStepStateSchema } from '../shared/dispatch';
import { firstPollDelayMs, pollResponseAction } from '../shared/poll';

const GET_PROCESSES_STEP_KIND = 'retrieve';

const resolveMaxProcesses = ({ max_processes: value }: GetRunningProcessesInput): number => {
  const parsed =
    typeof value === 'string' && GET_RUNNING_PROCESSES_MAX_PROCESSES_PATTERN.test(value)
      ? Number(value)
      : value;
  return typeof parsed === 'number' &&
    Number.isInteger(parsed) &&
    parsed >= 1 &&
    parsed <= GET_RUNNING_PROCESSES_MAX_PROCESSES
    ? parsed
    : GET_RUNNING_PROCESSES_DEFAULT_MAX_PROCESSES;
};

export const createGetRunningProcessesStepDefinition = (): ServerPollStepDefinition<
  typeof getRunningProcessesStepCommonDefinition.inputSchema,
  typeof getRunningProcessesStepCommonDefinition.outputSchema,
  z.ZodObject,
  typeof responseActionStepStateSchema
> =>
  createPollServerStepDefinition({
    ...getRunningProcessesStepCommonDefinition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[GET_PROCESSES_STEP_KIND] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      try {
        input = validateResponseActionInput(context.input, {
          inputSchema: getRunningProcessesStepCommonDefinition.inputSchema,
          kind: GET_PROCESSES_STEP_KIND,
          stepId: getRunningProcessesStepCommonDefinition.id,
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
        path: GET_PROCESSES_ROUTE,
        stepId: getRunningProcessesStepCommonDefinition.id,
        privilege: 'canGetRunningProcesses',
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
        stepId: getRunningProcessesStepCommonDefinition.id,
        toResultFields: buildProcessListResultFields(resolveMaxProcesses(context.input)),
      }),
  });
