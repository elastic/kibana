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
import { UNISOLATE_HOST_ROUTE_V2 } from '../../../../../../common/endpoint/constants';
import { releaseHostStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import type { EndpointAppContextService } from '../../../../../endpoint/endpoint_app_context_services';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ValidatedResponseActionInput } from '../shared/validate_input';
import { validateResponseActionInput } from '../shared/validate_input';
import type {
  ResponseActionRequirements,
  ResponseActionStatusUnreadableCode,
} from '../shared/preflight';
import { runResponseActionPreflight } from '../shared/preflight';
import { buildStatusUnreadableOutput } from '../shared/outputs';
import { dispatchResponseAction, responseActionStepStateSchema } from '../shared/dispatch';
import { firstPollDelayMs, pollResponseAction } from '../shared/poll';

const RELEASE_STEP_KIND = 'confirm';
const RELEASE_REQUIREMENTS = {
  license: 'none',
  privileges: ['canReadSecuritySolution', 'canUnIsolateHost'],
  productFeatures: [ProductFeatureSecurityKey.endpointHostIsolation],
} as const satisfies ResponseActionRequirements;

export const createReleaseHostStepDefinition = ({
  endpointAppContextService,
}: {
  endpointAppContextService: EndpointAppContextService;
}): ServerPollStepDefinition<
  typeof releaseHostStepCommonDefinition.inputSchema,
  typeof releaseHostStepCommonDefinition.outputSchema,
  z.ZodObject,
  typeof responseActionStepStateSchema
> =>
  createPollServerStepDefinition({
    ...releaseHostStepCommonDefinition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[RELEASE_STEP_KIND] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      let statusUnreadable: ResponseActionStatusUnreadableCode | undefined;
      try {
        input = validateResponseActionInput(context.input, {
          inputSchema: releaseHostStepCommonDefinition.inputSchema,
          kind: RELEASE_STEP_KIND,
          stepId: releaseHostStepCommonDefinition.id,
        });
        if (input instanceof ExecutionError) return { error: input };
        const preflight = await runResponseActionPreflight(
          endpointAppContextService,
          context.contextManager.getFakeRequest(),
          RELEASE_REQUIREMENTS
        );
        if (preflight.kind === 'refused') return { error: preflight.error };
        statusUnreadable = preflight.statusUnreadable;
      } catch (error) {
        // A retry is safe here because no action has been dispatched.
        return {
          error: ExecutionError.fromError(
            error instanceof Error ? error : new Error('Response action pre-flight failed')
          ),
        };
      }
      const outcome = await dispatchResponseAction(context, {
        path: UNISOLATE_HOST_ROUTE_V2,
        stepId: releaseHostStepCommonDefinition.id,
        privilege: 'canUnIsolateHost',
        input,
      });
      if (outcome.kind === 'dispatched') {
        if (statusUnreadable) {
          return { output: buildStatusUnreadableOutput(outcome.state, statusUnreadable) };
        }
        return {
          state: outcome.state,
          nextPollDelayMs: firstPollDelayMs(outcome.state.deadline_at),
        };
      }
      if (outcome.kind === 'rejected') return { error: outcome.error };
      return { output: outcome.output };
    },
    poll: (context) => pollResponseAction(context, { stepId: releaseHostStepCommonDefinition.id }),
  });
