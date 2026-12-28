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
  MAX_SESSION_MEMORY_FORGET_IDS,
  type ForgetSessionMemoryResult,
} from '@kbn/context-engine-common';
import {
  createContextEngineServiceMock,
  createToolHandlerContextMock,
} from '../../../../test_utils/runner';
import { createForgetTool } from './forget';

describe('forget tool', () => {
  const setup = () => {
    const contextEngine = createContextEngineServiceMock();
    const tool = createForgetTool({ contextEngine });
    const forget = (ids: string[]) => tool.handler({ ids }, createToolHandlerContextMock());
    return { contextEngine, tool, forget };
  };

  it('is an internal tool whose results stay out of the filestore', () => {
    const { tool } = setup();

    expect(tool.id).toBe(internalTools.forget);
    expect(tool.id).toBe('forget');
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(true);
  });

  it('takes only memory ids from the model', () => {
    const { tool } = setup();

    expect(Object.keys(tool.schema.shape)).toEqual(['ids']);
  });

  it.each([
    ['no ids', []],
    ['an empty id', ['']],
    ['an id longer than the forget route allows', ['a'.repeat(MAX_MEMORY_ID_LENGTH + 1)]],
    [
      'more ids than the forget route allows',
      Array.from({ length: MAX_SESSION_MEMORY_FORGET_IDS + 1 }, (_, index) => `memory-${index}`),
    ],
  ])('rejects %s', (_case, ids) => {
    const { tool } = setup();

    expect(tool.schema.safeParse({ ids }).success).toBe(false);
  });

  it('accepts as many ids as the forget route allows', () => {
    const { tool } = setup();
    const ids = Array.from(
      { length: MAX_SESSION_MEMORY_FORGET_IDS },
      (_, index) => `memory-${index}`
    );

    expect(tool.schema.safeParse({ ids }).success).toBe(true);
  });

  it('forgets the memories with the given ids', async () => {
    const { contextEngine, forget } = setup();

    await forget(['memory-1', 'memory-2']);

    expect(contextEngine.forget).toHaveBeenCalledTimes(1);
    expect(contextEngine.forget).toHaveBeenCalledWith({ ids: ['memory-1', 'memory-2'] });
  });

  it('returns the outcome for each id', async () => {
    const { contextEngine, forget } = setup();
    const results: ForgetSessionMemoryResult[] = [
      { id: 'memory-1', outcome: 'forgotten' },
      { id: 'memory-2', outcome: 'not_found' },
    ];
    contextEngine.forget.mockResolvedValue(results);

    await expect(forget(['memory-1', 'memory-2'])).resolves.toEqual({
      results: [expect.objectContaining({ type: ToolResultType.other, data: { results } })],
    });
  });

  it('returns a tool error, without throwing, when forget fails', async () => {
    const { contextEngine, forget } = setup();
    contextEngine.forget.mockRejectedValue(
      new Error('Context Engine is turned off in this space.')
    );

    await expect(forget(['memory-1'])).resolves.toEqual({
      results: [
        expect.objectContaining({
          type: ToolResultType.error,
          data: { message: 'Forget failed: Context Engine is turned off in this space.' },
        }),
      ],
    });
  });
});
