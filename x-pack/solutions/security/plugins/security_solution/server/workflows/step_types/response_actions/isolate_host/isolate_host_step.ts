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
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { ISOLATE_HOST_ROUTE_V2 } from '../../../../../common/endpoint/constants';
import { isolateHostStepCommonDefinition } from '../../../../../common/workflows/step_types/response_actions/isolate_host/isolate_host_step_common';
import type { EndpointAppContextService } from '../../../../endpoint/endpoint_app_context_services';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ValidatedResponseActionInput } from '../factory/validate_input';
import { validateResponseActionInput } from '../factory/validate_input';
import { runResponseActionPreflight } from '../factory/preflight';
import { dispatchResponseAction, responseActionStepStateSchema } from '../factory/dispatch';
import { nextPollDelayMs, pollResponseAction } from '../factory/poll';

const ISOLATE_STEP_KIND = 'confirm';
const ISOLATE_ROUTE = ISOLATE_HOST_ROUTE_V2;
const ISOLATE_REQUIREMENTS = {
  privileges: [
    'canReadSecuritySolution',
    'canIsolateHost',
    'canAccessEndpointActionsLogManagement',
  ],
  productFeatures: [ProductFeatureSecurityKey.endpointResponseActions],
} as const;

export const createIsolateHostStepDefinition = ({
  endpointAppContextService,
}: {
  endpointAppContextService: EndpointAppContextService;
}): ServerPollStepDefinition<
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
        const error = await runResponseActionPreflight(
          endpointAppContextService,
          context.contextManager.getFakeRequest(),
          ISOLATE_REQUIREMENTS,
          context.logger
        );
        if (error) return { error };
      } catch (error) {
        // Deliberately uncoded and retryable (design D5): it happens before dispatch, so a retry cannot
        // create a second action, unlike the coded pre-flight refusals above.
        return {
          error: ExecutionError.fromError(
            error instanceof Error ? error : new Error('Response action pre-flight failed')
          ),
        };
      }
      const outcome = await dispatchResponseAction(context, {
        path: ISOLATE_ROUTE,
        stepId: isolateHostStepCommonDefinition.id,
        privilege: 'canIsolateHost',
        input,
      });
      if (outcome.kind === 'dispatched') {
        return { state: outcome.state, nextPollDelayMs: nextPollDelayMs(outcome.state.deadline_at) };
      }
      if (outcome.kind === 'rejected') return { error: outcome.error };
      return { output: outcome.output };
    },
    poll: (context) => pollResponseAction(context, { stepId: isolateHostStepCommonDefinition.id }),
  });
