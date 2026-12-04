/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { hasUsableKeys, useSessionById, useSessionsOfEntity } from './use_scoped_sessions';

const post = jest.fn();
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { http: { post } } }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'demo' }));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

const summary = {
  ai_agent_session: {
    id: 'conv-1',
    kind: 'conversation',
    sources: ['claude_code'],
    requester_email: 'a@example.org',
  },
  gen_ai: { agent: { name: 'claude_code' } },
  event: { start: '2026-12-04T10:00:00.000Z' },
};

describe('scoped session reads', () => {
  beforeEach(() => post.mockReset());

  it('reads nothing for a person with no usable keys: an empty result and no request', async () => {
    expect(hasUsableKeys({ accounts: [], emails: [] })).toBe(false);
    expect(hasUsableKeys(undefined)).toBe(false);
    const { result } = renderHook(() => useSessionsOfEntity({ accounts: [], emails: [] }), {
      wrapper,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(post).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it('reads the sessions of an account through the scoped route, and passes on that the read was partial', async () => {
    post.mockResolvedValue({ sessions: [summary], partial: true, took: 12, queries: 3 });
    const { result } = renderHook(
      () => useSessionsOfEntity({ accounts: [{ tool: 'claude_code', email: 'a@example.org' }] }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/internal/security_solution/ai_agent_sessions/for_entity');
    expect(result.current.data?.partial).toBe(true);
    expect(result.current.data?.records.map(({ id }) => id)).toEqual(['conv-1']);
  });

  it('reads one session by its ID, and gives no record when the records read do not have it', async () => {
    post.mockResolvedValue({ partial: false, took: 5, queries: 2 });
    const { result } = renderHook(() => useSessionById('gone'), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(post.mock.calls[0][0]).toBe('/internal/security_solution/ai_agent_sessions/get');
    expect(result.current.data?.record).toBeUndefined();
    expect(result.current.data?.partial).toBe(false);
  });
});
