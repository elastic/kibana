/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalTools, ToolResultType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore, isInternalTool } from '@kbn/agent-builder-common/tools';
import { MAX_RECALL_QUERY_LENGTH, type RecallResult } from '@kbn/context-engine-common';
import {
  createContextEngineServiceMock,
  createToolHandlerContextMock,
} from '../../../../test_utils/runner';
import { createRecallTool } from './recall';

describe('recall tool', () => {
  const setup = () => {
    const contextEngine = createContextEngineServiceMock();
    const tool = createRecallTool({ contextEngine, aiIndexIds: ['runbooks', 'elastic'] });
    const recall = (query: string) => tool.handler({ query }, createToolHandlerContextMock());
    return { contextEngine, tool, recall };
  };

  it('is an internal tool whose results are kept in the filestore', () => {
    const { tool } = setup();

    expect(tool.id).toBe(internalTools.recall);
    expect(tool.id).toBe('recall');
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(false);
  });

  it('takes only a query from the model', () => {
    const { tool } = setup();

    expect(Object.keys(tool.schema.shape)).toEqual(['query']);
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

  it('returns the recalled results, Knowledge Indicators and memories alike', async () => {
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
