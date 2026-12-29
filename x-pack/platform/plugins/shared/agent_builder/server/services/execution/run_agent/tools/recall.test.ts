/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalTools, ToolResultType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore, isInternalTool } from '@kbn/agent-builder-common/tools';
import {
  MAX_MEMORY_ID_LENGTH,
  MAX_RECALL_QUERY_LENGTH,
  MAX_RECALL_SESSION_IDS,
  type RecallResult,
} from '@kbn/context-engine-common';
import {
  createContextEngineServiceMock,
  createToolHandlerContextMock,
} from '../../../../test_utils/runner';
import { createRecallTool } from './recall';

describe('recall tool', () => {
  const setup = () => {
    const contextEngine = createContextEngineServiceMock();
    const tool = createRecallTool({ contextEngine, aiIndexIds: ['runbooks', 'elastic'] });
    const recall = (
      query: string,
      params: Omit<Parameters<typeof tool.handler>[0], 'query'> = {}
    ) => tool.handler({ query, ...params }, createToolHandlerContextMock());
    return { contextEngine, tool, recall };
  };

  it('is an internal tool whose results are kept in the filestore', () => {
    const { tool } = setup();

    expect(tool.id).toBe(internalTools.recall);
    expect(tool.id).toBe('recall');
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(false);
  });

  it('takes a query from the model, and optionally where to search and in which conversations', () => {
    const { tool } = setup();

    expect(Object.keys(tool.schema.shape)).toEqual(['query', 'include', 'session_ids']);
  });

  it.each([
    ['an empty include', { include: [] }],
    ['an unknown source', { include: ['ai_index:runbooks'] }],
    ['an empty session_ids', { include: ['session_events'], session_ids: [] }],
    ['an empty session id', { include: ['session_events'], session_ids: [''] }],
    ['a blank session id', { include: ['session_events'], session_ids: [' '] }],
    [
      'more session ids than the recall route allows',
      {
        include: ['session_events'],
        session_ids: Array.from({ length: MAX_RECALL_SESSION_IDS + 1 }, (_, i) => `s${i}`),
      },
    ],
    [
      'a session id longer than the recall route allows',
      { include: ['session_events'], session_ids: ['s'.repeat(MAX_MEMORY_ID_LENGTH + 1)] },
    ],
  ])('rejects %s', (_case, params) => {
    const { tool } = setup();

    expect(tool.schema.safeParse({ query: 'staging cluster', ...params }).success).toBe(false);
  });

  it('accepts every source, and as many session ids as the recall route allows', () => {
    const { tool } = setup();

    expect(
      tool.schema.safeParse({
        query: 'staging cluster',
        include: ['ai_indices', 'session_events', 'session_memory'],
        session_ids: Array.from({ length: MAX_RECALL_SESSION_IDS }, (_, i) => `s${i}`),
      }).success
    ).toBe(true);
  });

  it.each([
    ['an empty query', ''],
    ['a blank query', '   '],
    ['a query longer than the recall route allows', 'a'.repeat(MAX_RECALL_QUERY_LENGTH + 1)],
  ])('rejects %s', (_case, query) => {
    const { tool } = setup();

    expect(tool.schema.safeParse({ query }).success).toBe(false);
  });

  it('accepts a query as long as the recall route allows', () => {
    const { tool } = setup();

    expect(tool.schema.safeParse({ query: 'a'.repeat(MAX_RECALL_QUERY_LENGTH) }).success).toBe(
      true
    );
  });

  it("searches the agent's AI Indices with the query", async () => {
    const { contextEngine, recall } = setup();

    await recall('who is on call?');

    expect(contextEngine.recall).toHaveBeenCalledTimes(1);
    expect(contextEngine.recall).toHaveBeenCalledWith({
      query: 'who is on call?',
      aiIndexIds: ['runbooks', 'elastic'],
    });
  });

  it('tells the model the session_id of the conversation it runs in', () => {
    const tool = createRecallTool({
      contextEngine: createContextEngineServiceMock(),
      aiIndexIds: ['runbooks'],
      sessionId: 'conversation-1',
    });

    expect(tool.description).toContain(
      "This conversation's session_id is conversation-1. session_events results with that session_id are earlier messages of this conversation"
    );
  });

  it('names no session_id when the run has no conversation', () => {
    const { tool } = setup();

    expect(tool.description).not.toContain("This conversation's session_id");
  });

  it('searches the sources and conversations the model chose', async () => {
    const { contextEngine, recall } = setup();

    await recall('staging cluster', {
      include: ['session_events'],
      session_ids: ['conversation-1'],
    });

    expect(contextEngine.recall).toHaveBeenCalledWith({
      query: 'staging cluster',
      aiIndexIds: ['runbooks', 'elastic'],
      include: ['session_events'],
      sessionIds: ['conversation-1'],
    });
  });

  it.each([
    ['no include', {}],
    ['only the AI Indices', { include: ['ai_indices' as const] }],
  ])('returns a tool error, without recalling, for session_ids with %s', async (_case, params) => {
    const { contextEngine, recall } = setup();

    await expect(
      recall('staging cluster', { ...params, session_ids: ['conversation-1'] })
    ).resolves.toEqual({
      results: [
        expect.objectContaining({
          type: ToolResultType.error,
          data: {
            message:
              'session_ids only narrows session_events and session_memory. Add one of them to include.',
          },
        }),
      ],
    });
    expect(contextEngine.recall).not.toHaveBeenCalled();
  });

  it('returns the recalled results, from every source alike', async () => {
    const { contextEngine, recall } = setup();
    const results: RecallResult[] = [
      { id: 'ki-1', source: 'ai_index:runbooks', content: 'Ada is on call this week.' },
      {
        id: 'memory-1',
        session_id: 'conversation-1',
        source: 'session_memory',
        date: '2026-12-03T10:00:00.000Z',
        content: 'The staging cluster is called blue-heron.',
      },
      {
        id: 'round-1:user',
        session_id: 'conversation-2',
        source: 'session_events',
        date: '2026-12-04T09:00:00.000Z',
        role: 'user',
        content: 'Our payments staging cluster is called blue-heron.',
      },
    ];
    contextEngine.recall.mockResolvedValue(results);

    await expect(recall('who is on call?')).resolves.toEqual({
      results: [expect.objectContaining({ type: ToolResultType.other, data: { results } })],
    });
  });

  it('returns a tool error, without throwing, when recall fails', async () => {
    const { contextEngine, recall } = setup();
    contextEngine.recall.mockRejectedValue(
      new Error('Context Engine is turned off in this space.')
    );

    await expect(recall('who is on call?')).resolves.toEqual({
      results: [
        expect.objectContaining({
          type: ToolResultType.error,
          data: { message: 'Recall failed: Context Engine is turned off in this space.' },
        }),
      ],
    });
  });
});
