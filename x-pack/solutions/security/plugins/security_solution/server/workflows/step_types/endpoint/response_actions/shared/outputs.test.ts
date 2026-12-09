/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { responseActionStepOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type { ResponseActionStepState } from './dispatch';
import { buildStatusUnreadableOutput } from './outputs';

describe('buildStatusUnreadableOutput', () => {
  it.each(['STATUS_UNREADABLE_LICENSE', 'STATUS_UNREADABLE_FORBIDDEN'] as const)(
    'should report %s with pending dispatched hosts and dropped remaining hosts',
    (errorCode) => {
      const state: ResponseActionStepState = {
        action_id: 'action-1',
        started_at: '2026-12-09T10:00:00.000Z',
        deadline_at: '2026-12-09T10:15:00.000Z',
        endpoint_ids: ['a', 'b', 'c'],
        dispatched_endpoint_ids: ['a', 'b'],
      };
      const output = buildStatusUnreadableOutput(state, errorCode);
      expect(output).toEqual({
        status: 'timed_out',
        error_code: errorCode,
        action_ids: ['action-1'],
        started_at: state.started_at,
        dropped_endpoint_ids: ['c'],
        results: [
          { endpoint_id: 'a', agent_type: 'endpoint', status: 'pending' },
          { endpoint_id: 'b', agent_type: 'endpoint', status: 'pending' },
          { endpoint_id: 'c', agent_type: 'endpoint', status: 'dropped' },
        ],
      });
      expect(responseActionStepOutputSchema.safeParse(output).success).toBe(true);
    }
  );
});
