/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { useSessionsOfEntity } from '../../../../entity_analytics/components/ai_security/hooks/use_scoped_sessions';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { useAgentContext } from './agent_context';

jest.mock('../../../../entity_analytics/components/ai_security/hooks/use_scoped_sessions', () => ({
  useSessionsOfEntity: jest.fn(),
}));

const session = (id: string, start: string): SessionRecord =>
  ({
    id,
    vendorSessionId: id,
    kind: 'conversation',
    agentName: 'claude_code',
    requesterEmail: 'a@example.org',
    sources: ['claude_code'],
    start,
  }) as unknown as SessionRecord;

const records = [
  session('old', '2026-12-01T10:00:00Z'),
  session('new', '2026-12-03T10:00:00Z'),
  session('mid', '2026-12-02T10:00:00Z'),
];
const alert = { id: 'x', timestamp: '', ancestry: [], sourceIds: [], sessionId: 'mid' };

describe('useAgentContext', () => {
  beforeEach(() => {
    jest.mocked(useSessionsOfEntity).mockReturnValue({
      data: { records, partial: false, took: 1 },
    } as unknown as ReturnType<typeof useSessionsOfEntity>);
  });

  it('says where the session is among the agent’s, newest first, and how many have an alert', async () => {
    const { result } = renderHook(() => useAgentContext(records[1], 'mid', [alert as never], []));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(result.current).toMatchObject({
      position: 2,
      total: 3,
      withEvidence: 1,
      hereHasEvidence: true,
      kind: 'conversation',
      previousId: 'new',
      nextId: 'old',
      partial: false,
    });
  });

  it('has no previous at the newest end and no next at the oldest', () => {
    const newest = renderHook(() => useAgentContext(records[1], 'new', [], [])).result.current;
    const oldest = renderHook(() => useAgentContext(records[1], 'old', [], [])).result.current;
    expect(newest?.previousId).toBeUndefined();
    expect(oldest?.nextId).toBeUndefined();
  });

  it('is nothing for a session that belongs to no asset, and starts no read', () => {
    const bare = {
      id: 'bare',
      kind: 'endpoint_launch',
      agentName: '',
      sources: [],
      start: '2026-12-01T10:00:00Z',
    } as unknown as SessionRecord;
    jest.mocked(useSessionsOfEntity).mockClear();
    const { result } = renderHook(() => useAgentContext(bare, 'bare', [], []));
    expect(result.current).toBeUndefined();
    expect(
      jest.mocked(useSessionsOfEntity).mock.calls.every(([, enabled]) => enabled === false)
    ).toBe(true);
  });
});
