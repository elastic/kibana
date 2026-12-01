/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import type { AiIndexService } from '@kbn/context-engine-plugin/server/ai_indices/service';
import type { CoreStart } from '@kbn/core/server';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import { takesMemoryWrites } from './get_writable_memory_ai_index';

// Only reads a setting, so caching per space is safe. Privileges are checked in each handler.
export const aiIndexToolsAvailability: ToolAvailabilityConfig = {
  cacheMode: 'space',
  handler: async ({ uiSettings }) => {
    const contextEngineEnabled = await uiSettings
      .get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID)
      .catch(() => false);
    if (!contextEngineEnabled) {
      return { status: 'unavailable', reason: 'Context Engine is disabled in this space.' };
    }
    return { status: 'available' };
  },
};

export const createMemoryToolsAvailability = ({
  getCoreStart,
  getAiIndexService,
}: {
  getCoreStart: () => Promise<CoreStart>;
  getAiIndexService: () => Promise<AiIndexService>;
}): ToolAvailabilityConfig => ({
  cacheMode: 'none',
  handler: async ({ request, uiSettings, spaceId }) => {
    const contextEngineEnabled = await uiSettings
      .get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID)
      .catch(() => false);
    if (!contextEngineEnabled) {
      return { status: 'unavailable', reason: 'Context Engine is disabled in this space.' };
    }

    const coreStart = await getCoreStart();
    const savedObjectsClient = coreStart.savedObjects.getScopedClient(request);
    const globalUiSettings = coreStart.uiSettings.globalAsScopedToClient(savedObjectsClient);
    const memoryEnabled = await globalUiSettings
      .get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID)
      .catch(() => false);
    if (!memoryEnabled) {
      return { status: 'unavailable', reason: 'Context Engine memory is disabled.' };
    }
    const aiIndices = await (await getAiIndexService()).list(spaceId).catch(() => []);
    return aiIndices.some(takesMemoryWrites)
      ? { status: 'available' }
      : {
          status: 'unavailable',
          reason: 'No AI index in this space has dreaming turned on to take memories.',
        };
  },
});
