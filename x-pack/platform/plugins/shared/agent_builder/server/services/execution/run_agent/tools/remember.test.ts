/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalTools, ToolResultType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore, isInternalTool } from '@kbn/agent-builder-common/tools';
import { MAX_KI_CONTENT_LENGTH, MAX_MEMORY_ID_LENGTH } from '@kbn/context-engine-common';
import {
  createContextEngineServiceMock,
  createToolHandlerContextMock,
} from '../../../../test_utils/runner';
import { createRememberTool } from './remember';

describe('remember tool', () => {
  const setup = () => {
    const contextEngine = createContextEngineServiceMock();
    const tool = createRememberTool({
      contextEngine,
      sessionId: 'conversation-1',
      aiIndexIds: ['runbooks'],
    });
    const remember = (params: { content: string; id?: string }) =>
      tool.handler(params, createToolHandlerContextMock());
    return { contextEngine, tool, remember };
  };

  it('is an internal tool whose results stay out of the filestore', () => {
    const { tool } = setup();

    expect(tool.id).toBe(internalTools.remember);
    expect(tool.id).toBe('remember');
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(true);
  });

  it('takes only the content and an id to revise from the model', () => {
    const { tool } = setup();

    expect(Object.keys(tool.schema.shape)).toEqual(['content', 'id']);
  });

  it.each([
    ['empty content', { content: '' }],
    ['blank content', { content: '   ' }],
    [
      'content longer than the remember route allows',
      { content: 'a'.repeat(MAX_KI_CONTENT_LENGTH + 1) },
    ],
    ['an empty id', { content: 'Ada is on call.', id: '' }],
    [
      'an id longer than the remember route allows',
      { content: 'Ada is on call.', id: 'a'.repeat(MAX_MEMORY_ID_LENGTH + 1) },
    ],
  ])('rejects %s', (_case, params) => {
    const { tool } = setup();

    expect(tool.schema.safeParse(params).success).toBe(false);
  });

  it('accepts content as long as the remember route allows', () => {
    const { tool } = setup();

    expect(tool.schema.safeParse({ content: 'a'.repeat(MAX_KI_CONTENT_LENGTH) }).success).toBe(
      true
    );
  });

  it("saves the content against the conversation and the agent's AI Indices", async () => {
    const { contextEngine, remember } = setup();

    await remember({ content: 'Ada is on call this week.' });

    expect(contextEngine.remember).toHaveBeenCalledTimes(1);
    expect(contextEngine.remember).toHaveBeenCalledWith({
      sessionId: 'conversation-1',
      content: 'Ada is on call this week.',
      aiIndexIds: ['runbooks'],
      id: undefined,
    });
  });

  it('revises the memory with the given id', async () => {
    const { contextEngine, remember } = setup();

    await remember({ content: 'Grace is on call this week.', id: 'memory-1' });

    expect(contextEngine.remember).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Grace is on call this week.', id: 'memory-1' })
    );
  });

  it('returns the id of the memory', async () => {
    const { contextEngine, remember } = setup();
    contextEngine.remember.mockResolvedValue({ id: 'memory-9' });

    await expect(remember({ content: 'Ada is on call this week.' })).resolves.toEqual({
      results: [expect.objectContaining({ type: ToolResultType.other, data: { id: 'memory-9' } })],
    });
  });

  it('returns a tool error, without throwing, when remember fails', async () => {
    const { contextEngine, remember } = setup();
    contextEngine.remember.mockRejectedValue(new Error("AI index 'runbooks' is not writable."));

    await expect(remember({ content: 'Ada is on call this week.' })).resolves.toEqual({
      results: [
        expect.objectContaining({
          type: ToolResultType.error,
          data: { message: "Remember failed: AI index 'runbooks' is not writable." },
        }),
      ],
    });
  });
});
