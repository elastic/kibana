/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { AiIndexService } from '@kbn/context-engine-plugin/server/ai_indices/service';
import type { CoreStart } from '@kbn/core/server';
import type { AvailabilityContext } from '@kbn/agent-builder-server';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import {
  aiIndexToolsAvailability,
  createMemoryToolsAvailability,
} from './ai_index_tools_availability';

describe('aiIndexToolsAvailability', () => {
  const createContext = (settings: Record<string, boolean | Error>): AvailabilityContext => ({
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    uiSettings: {
      get: jest.fn(async (key: string) => {
        const value = settings[key];
        if (value instanceof Error) {
          throw value;
        }
        return value;
      }),
    } as unknown as AvailabilityContext['uiSettings'],
  });

  it('caches per space', () => {
    expect(aiIndexToolsAvailability.cacheMode).toBe('space');
  });

  it('is available when Context Engine is enabled', async () => {
    const result = await aiIndexToolsAvailability.handler(
      createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true })
    );

    expect(result).toEqual({ status: 'available' });
  });

  it('is unavailable when Context Engine is off', async () => {
    const result = await aiIndexToolsAvailability.handler(
      createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false })
    );

    expect(result.status).toBe('unavailable');
    expect(result.reason).toContain('Context Engine');
  });

  it('treats an unreadable setting as disabled', async () => {
    const result = await aiIndexToolsAvailability.handler(
      createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: new Error('unregistered') })
    );

    expect(result.status).toBe('unavailable');
  });

  describe('memory tools', () => {
    const dreamingIndex = {
      id: 'support',
      dest: { type: 'index', value: 'idx-a' },
      dreaming: { enabled: true, facts: [{ type: 'preference' }] },
    };
    const createAvailability = (memoryEnabled: boolean, aiIndices: unknown[] = [dreamingIndex]) => {
      const coreStart = {
        savedObjects: { getScopedClient: jest.fn().mockReturnValue({}) },
        uiSettings: {
          globalAsScopedToClient: jest.fn().mockReturnValue({
            get: jest.fn(async (key: string) =>
              key === CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID ? memoryEnabled : undefined
            ),
          }),
        },
      } as unknown as CoreStart;
      return createMemoryToolsAvailability({
        getCoreStart: async () => coreStart,
        getAiIndexService: async () =>
          ({ list: jest.fn().mockResolvedValue(aiIndices) }) as unknown as AiIndexService,
      });
    };

    it('does not cache the global memory flag', () => {
      expect(createAvailability(true).cacheMode).toBe('none');
    });

    it('is available when Context Engine and memory are enabled', async () => {
      const availability = createAvailability(true);

      await expect(
        availability.handler(createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true }))
      ).resolves.toEqual({ status: 'available' });
    });

    it('is unavailable when no AI index in the space takes memories', async () => {
      const unavailable = {
        status: 'unavailable',
        reason: 'No AI index in this space has dreaming turned on to take memories.',
      };
      const context = createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true });

      for (const aiIndices of [
        [],
        [{ ...dreamingIndex, dreaming: { enabled: false, facts: [{ type: 'preference' }] } }],
        [{ ...dreamingIndex, dreaming: { enabled: true } }],
        [{ ...dreamingIndex, managed: true }],
        [{ ...dreamingIndex, dest: { type: 'index', value: 'idx-*' } }],
      ]) {
        await expect(createAvailability(true, aiIndices).handler(context)).resolves.toEqual(
          unavailable
        );
      }
    });

    it('is unavailable when the global memory flag is disabled', async () => {
      const availability = createAvailability(false);

      await expect(
        availability.handler(createContext({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true }))
      ).resolves.toEqual({
        status: 'unavailable',
        reason: 'Context Engine memory is disabled.',
      });
    });
  });
});
