/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { AgentGroupRow } from '../types';
import { useAssetSessions } from './use_asset_sessions';

const post = jest.fn();
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { http: { post } } }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'demo' }));

it('reads the exact asset through the scoped route and keeps the partial result', async () => {
  const row: AgentGroupRow = {
    key: 'install|claude_code|machine-id|',
    kind: 'install',
    toolName: 'claude_code',
    hostId: 'machine-id',
    sources: ['endpoint'],
    counts: { endpoint_launch: 1 },
    machines: [{ hostId: 'machine-id' }],
    unattendedSessions: 0,
    openAlerts: 0,
    recentSevereAlerts: 0,
  };
  post.mockResolvedValue({
    sessions: [
      {
        ai_agent_session: { kind: 'endpoint_launch', sources: ['endpoint'] },
        gen_ai: { agent: { name: 'claude_code' } },
        event: { start: '2026-12-04T10:00:00.000Z' },
        process: { entity_id: 'launch-1' },
        host: { id: 'machine-id' },
      },
    ],
    partial: true,
    took: 12,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(() => useAssetSessions(row), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(post).toHaveBeenCalledTimes(1);
  const [[path, { body }]] = post.mock.calls;
  expect(path).toBe('/internal/security_solution/ai_agent_sessions/for_entity');
  expect(JSON.parse(body)).toEqual({
    asset: { groupKey: row.key, agentName: row.toolName, hostId: 'machine-id' },
  });
  expect(result.current.data).toMatchObject({
    partial: true,
    records: [{ id: 'launch-1', hostId: 'machine-id' }],
  });
});
