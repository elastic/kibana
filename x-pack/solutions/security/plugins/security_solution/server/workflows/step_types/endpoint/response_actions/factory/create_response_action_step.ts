/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { BaseStepDefinition } from '@kbn/workflows';
import { ExecutionError } from '@kbn/workflows/server';
import type { ServerPollStepDefinition } from '@kbn/workflows-extensions/server';
import { createPollServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { EndpointAuthz } from '../../../../../../common/endpoint/types/authz';
import type { ResponseActionStepKind } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import type {
  ResponseActionStepCommonInput,
  ResponseActionStepOutput,
  ResponseActionStepSharedResultKey,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type { EndpointAppContextService } from '../../../../../endpoint/endpoint_app_context_services';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ValidatedResponseActionInput } from './validate_input';
import { validateResponseActionInput } from './validate_input';
import type { ResponseActionRequirements } from './preflight';
import { runResponseActionPreflight } from './preflight';
import type { DispatchErrorRule } from './errors';
import { assertValidDispatchErrorRules } from './errors';
import { dispatchResponseAction, responseActionStepStateSchema } from './dispatch';
import type { ResponseActionStepResultFieldsArgs } from './poll';
import { firstPollDelayMs, pollResponseAction } from './poll';

export type { ResponseActionStepResultFieldsArgs } from './poll';

/** The step-specific per-host fields its output schema declares, minus the shared result keys. */
export type ResponseActionStepResultFields<TOutputSchema extends z.ZodType<ResponseActionStepOutput>> =
  Partial<Omit<z.infer<TOutputSchema>['results'][number], ResponseActionStepSharedResultKey>>;

export interface ResponseActionStepSpec<
  TInputSchema extends z.ZodType<ResponseActionStepCommonInput>,
  TOutputSchema extends z.ZodType<ResponseActionStepOutput>,
> {
  definition: BaseStepDefinition<TInputSchema, TOutputSchema>;
  kind: ResponseActionStepKind;
  route: string;
  requirements: ResponseActionRequirements;
  dispatchPrivilege: keyof EndpointAuthz;
  errorRules?: readonly DispatchErrorRule[];
  /**
   * Per-host extra fields for terminal outputs. Shared keys are ignored, and a host whose fields fail
   * `definition.outputSchema` keeps only its shared fields.
   */
  toResultFields?: (
    args: ResponseActionStepResultFieldsArgs<z.infer<TInputSchema>>
  ) => ResponseActionStepResultFields<TOutputSchema> | undefined;
}

export interface ResponseActionStepFactoryDeps {
  endpointAppContextService: Pick<
    EndpointAppContextService,
    'getEndpointAuthz' | 'getLicenseService' | 'getProductFeaturesService'
  >;
}

/** Builds a response action step with shared validation, dispatch and polling guarantees. */
export const createResponseActionStepDefinition = <
  TInputSchema extends z.ZodType<ResponseActionStepCommonInput>,
  TOutputSchema extends z.ZodType<ResponseActionStepOutput>,
>(
  spec: ResponseActionStepSpec<TInputSchema, TOutputSchema>,
  { endpointAppContextService }: ResponseActionStepFactoryDeps
): ServerPollStepDefinition<
  TInputSchema,
  z.ZodType<ResponseActionStepOutput>,
  z.ZodObject,
  typeof responseActionStepStateSchema
> & { outputSchema: TOutputSchema } => {
  const { definition, kind, route, requirements, dispatchPrivilege, errorRules, toResultFields } =
    spec;
  const { id: stepId, inputSchema } = definition;
  assertValidDispatchErrorRules(errorRules ?? [], stepId);
  // A 403 on dispatch is reported as missing `dispatchPrivilege`; the pre-flight must have checked it.
  if (!requirements.privileges.includes(dispatchPrivilege)) {
    throw new Error(
      `${stepId}: dispatchPrivilege ${dispatchPrivilege} must be listed in requirements.privileges`
    );
  }

  const step = createPollServerStepDefinition<
    TInputSchema,
    z.ZodType<ResponseActionStepOutput>,
    z.ZodObject,
    typeof responseActionStepStateSchema
  >({
    ...definition,
    stateSchema: responseActionStepStateSchema,
    policy: { ...RESPONSE_ACTION_STEP_POLL_POLICY },
    ceilings: { ...RESPONSE_ACTION_STEP_POLL_CEILINGS[kind] },
    start: async (context) => {
      let input: ValidatedResponseActionInput | ExecutionError;
      try {
        input = validateResponseActionInput(context.input, { inputSchema, kind, stepId });
        if (input instanceof ExecutionError) return { error: input };
        const error = await runResponseActionPreflight(
          endpointAppContextService,
          context.contextManager.getFakeRequest(),
          requirements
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
        path: route,
        stepId,
        privilege: dispatchPrivilege,
        input,
        errorRules,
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
        stepId,
        outputSchema: definition.outputSchema,
        toResultFields,
      }),
  });
  return { ...step, outputSchema: definition.outputSchema };
};
