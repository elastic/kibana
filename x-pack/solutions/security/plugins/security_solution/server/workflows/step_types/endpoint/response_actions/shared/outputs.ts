/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ResponseActionStepStatus,
  ResponseActionStepOutputErrorCode,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import type {
  ResponseActionStepEndpointResult,
  ResponseActionStepOutput,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import {
  deriveStepStatus,
  toEndpointResults,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/helpers';
import type { ResponseActionStepState } from './dispatch';
import type { ResponseActionStatusUnreadableCode } from './preflight';

export const buildFallbackResults = ({
  endpoint_ids: endpointIds,
  dispatched_endpoint_ids: dispatchedEndpointIds,
}: Pick<
  ResponseActionStepState,
  'endpoint_ids' | 'dispatched_endpoint_ids'
>): ResponseActionStepEndpointResult[] =>
  toEndpointResults(
    { agents: dispatchedEndpointIds, agentState: {}, hosts: {}, agentType: 'endpoint' },
    endpointIds
  );

export const buildTerminalOutput = ({
  status,
  errorCode,
  actionIds,
  startedAt,
  results,
}: {
  status: ResponseActionStepStatus;
  errorCode?: ResponseActionStepOutputErrorCode;
  actionIds: string[];
  startedAt: string;
  results: ResponseActionStepEndpointResult[];
}): ResponseActionStepOutput => ({
  status,
  ...(errorCode !== undefined ? { error_code: errorCode } : {}),
  action_ids: actionIds,
  started_at: startedAt,
  dropped_endpoint_ids: results
    .filter(({ status: resultStatus }) => resultStatus === 'dropped')
    .map(({ endpoint_id: endpointId }) => endpointId),
  results,
});

export const buildUnconfirmedOutput = (
  endpointIds: readonly string[],
  startedAt: string
): ResponseActionStepOutput =>
  buildTerminalOutput({
    status: 'failed',
    errorCode: 'DISPATCH_UNCONFIRMED',
    actionIds: [],
    startedAt,
    results: endpointIds.map((endpointId) => ({
      endpoint_id: endpointId,
      agent_type: 'endpoint',
      status: 'pending',
    })),
  });

export const buildStatusUnreadableOutput = (
  state: ResponseActionStepState,
  errorCode: ResponseActionStatusUnreadableCode
): ResponseActionStepOutput => {
  const results = buildFallbackResults(state);
  return buildTerminalOutput({
    status: deriveStepStatus(results, true) ?? 'failed',
    errorCode,
    actionIds: [state.action_id],
    startedAt: state.started_at,
    results,
  });
};
