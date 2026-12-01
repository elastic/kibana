/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { PollHandlerContext } from '@kbn/workflows-extensions/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { ACTION_DETAILS_ROUTE } from '../../../../../common/endpoint/constants';
import { RESPONSE_ACTION_AGENT_TYPE } from '../../../../../common/endpoint/service/response_actions/constants';
import type { ActionDetails } from '../../../../../common/endpoint/types/actions';
import {
  toEndpointResults,
  deriveStepStatus,
} from '../../../../../common/workflows/step_types/response_actions/helpers';
import type {
  ResponseActionStepCommonInput,
  ResponseActionStepOutput,
} from '../../../../../common/workflows/step_types/response_actions/schemas';
import { RESPONSE_ACTION_API_HEADERS } from './dispatch';
import type { responseActionStepStateSchema } from './dispatch';
import { buildFallbackResults, buildTerminalOutput } from './outputs';

export const pollResponseAction = async (
  {
    contextManager,
    logger,
    state,
    input,
    attempt,
  }: Pick<
    PollHandlerContext<
      z.ZodType<ResponseActionStepCommonInput>,
      z.ZodObject,
      typeof responseActionStepStateSchema
    >,
    'contextManager' | 'logger' | 'state' | 'input' | 'attempt'
  >,
  { stepId }: { stepId: string }
): Promise<{ output: ResponseActionStepOutput } | Record<string, never>> => {
  try {
    if (!state) {
      logger.error(`${stepId}: missing response action state`);
      return {
        output: buildTerminalOutput({
          status: 'failed',
          errorCode: 'ACTION_NOT_VISIBLE',
          actionIds: [],
          startedAt: new Date().toISOString(),
          results: buildFallbackResults({
            endpoint_ids: input.endpoint_ids,
            dispatched_endpoint_ids: input.endpoint_ids,
          }),
        }),
      };
    }
    const deadlinePassed = !(Date.now() < Date.parse(state.deadline_at));
    const { body } = await contextManager.callKibanaApi<{ data?: Partial<ActionDetails> }>({
      method: 'GET',
      path: ACTION_DETAILS_ROUTE.replace('{action_id}', encodeURIComponent(state.action_id)),
      headers: { ...RESPONSE_ACTION_API_HEADERS },
    });
    const data = body?.data;
    if (!data || !Array.isArray(data.agents)) throw new Error('Unusable action details response');
    const { agents, agentState, hosts, agentType } = data;
    const results = toEndpointResults(
      {
        agents,
        agentState: agentState ?? {},
        hosts: hosts ?? {},
        agentType:
          RESPONSE_ACTION_AGENT_TYPE.find((supported) => supported === agentType) ?? 'endpoint',
      },
      state.endpoint_ids
    );
    const status = deriveStepStatus(results, deadlinePassed);
    if (!status) return {};
    return {
      output: buildTerminalOutput({
        status,
        actionIds: [state.action_id],
        startedAt: state.started_at,
        results,
      }),
    };
  } catch (error) {
    const results = buildFallbackResults(
      state ?? { endpoint_ids: input.endpoint_ids, dispatched_endpoint_ids: input.endpoint_ids }
    );
    const terminal = (
      status: ResponseActionStepOutput['status'],
      errorCode?: ResponseActionStepOutput['error_code']
    ) => ({
      output: buildTerminalOutput({
        status,
        errorCode,
        actionIds: state ? [state.action_id] : [],
        startedAt: state?.started_at ?? new Date().toISOString(),
        results,
      }),
    });
    if (error instanceof KibanaApiCallError) {
      if (error.status === 404) return terminal('failed', 'ACTION_NOT_VISIBLE');
      if ([401, 403].includes(error.status))
        return terminal('failed', 'STATUS_UNREADABLE_FORBIDDEN');
    }
    logger.warn(
      `${stepId}: action ${state?.action_id ?? 'unknown'}, poll attempt ${attempt}: ${error instanceof Error ? error.message : 'Unknown poll error'}`
    );
    if (state && Date.now() < Date.parse(state.deadline_at)) return {};
    return terminal(deriveStepStatus(results, true) ?? 'failed');
  }
};
