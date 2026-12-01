/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexItem } from '@kbn/context-engine-plugin/common/http_api/ai_indices';
import type { AiIndexService } from '@kbn/context-engine-plugin/server/ai_indices/service';
import { coreMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import { getWritableMemoryAiIndex } from './get_writable_memory_ai_index';

const DREAMING_OFF_MESSAGE =
  "AI index 'support' does not have dreaming turned on, so it does not take memories.";

describe('getWritableMemoryAiIndex', () => {
  const request = httpServerMock.createKibanaRequest();
  const get = jest.fn();
  const coreStart = coreMock.createStart();
  const aiIndex = {
    id: 'support',
    managed: false,
    dreaming: { enabled: true, facts: [{ type: 'preference' }] },
    dest: { type: 'index', value: 'ai-index-idx-support' },
  } as AiIndexItem;
  let settings: Record<string, boolean>;

  const run = () =>
    getWritableMemoryAiIndex({
      aiIndexId: 'support',
      spaceId: 'space-1',
      request,
      getAiIndexService: async () => ({ get }) as unknown as AiIndexService,
      getCoreStart: async () => coreStart,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    settings = { [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true };
    coreStart.uiSettings.globalAsScopedToClient = jest
      .fn()
      .mockReturnValue({ get: async (id: string) => settings[id] });
    get.mockResolvedValue(aiIndex);
  });

  it('returns an AI index with dreaming turned on when global memory is on', async () => {
    await expect(run()).resolves.toEqual(aiIndex);

    expect(get).toHaveBeenCalledWith('support', 'space-1');
  });

  it('rejects writes when global memory is disabled', async () => {
    settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

    await expect(run()).rejects.toThrow('Context Engine memory is not enabled.');
  });

  it('rejects writes to an AI index without dreaming set up', async () => {
    const { dreaming, ...withoutDreaming } = aiIndex;
    get.mockResolvedValue(withoutDreaming);

    await expect(run()).rejects.toThrow(DREAMING_OFF_MESSAGE);
  });

  it('rejects writes to an AI index whose dreaming is turned off', async () => {
    get.mockResolvedValue({ ...aiIndex, dreaming: { ...aiIndex.dreaming, enabled: false } });

    await expect(run()).rejects.toThrow(DREAMING_OFF_MESSAGE);
  });

  it('tells the caller to add a type when dreaming is on but builds nothing', async () => {
    get.mockResolvedValue({ ...aiIndex, dreaming: { enabled: true } });

    await expect(run()).rejects.toThrow(
      "AI index 'support' has dreaming turned on but no fact or entity type configured, so it does not take memories. Add a type to its dreaming config."
    );
  });

  it('rejects managed AI indices, whose backing index is shared between spaces', async () => {
    get.mockResolvedValue({ ...aiIndex, managed: true });

    await expect(run()).rejects.toThrow(
      "AI index 'support' is managed and cannot accept memory writes."
    );
  });

  it('rejects index-pattern destinations', async () => {
    get.mockResolvedValue({
      ...aiIndex,
      dest: { type: 'index', value: 'ai-index-idx-*' },
    });

    await expect(run()).rejects.toThrow(
      "AI index 'support' uses an index pattern and cannot accept memory writes."
    );
  });
});
