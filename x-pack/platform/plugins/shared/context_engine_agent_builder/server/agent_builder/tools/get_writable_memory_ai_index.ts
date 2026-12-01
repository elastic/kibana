/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isIndexPattern } from '@kbn/context-engine-plugin/common/ai_index_dest';
import { isDreamingOn } from '@kbn/context-engine-plugin/common/dreaming';
import type { AiIndexItem } from '@kbn/context-engine-plugin/common/http_api/ai_indices';
import type { AiIndexService } from '@kbn/context-engine-plugin/server/ai_indices/service';
import type { CoreStart } from '@kbn/core/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';

/** Whether an AI index takes memory writes: dreaming is on, it is not shared by managed registrations, and it names one index. */
export const takesMemoryWrites = (
  aiIndex: Pick<AiIndexItem, 'dreaming' | 'managed' | 'dest'>
): boolean =>
  isDreamingOn(aiIndex.dreaming) && !aiIndex.managed && !isIndexPattern(aiIndex.dest.value);

export const getWritableMemoryAiIndex = async ({
  aiIndexId,
  spaceId,
  request,
  getAiIndexService,
  getCoreStart,
}: {
  aiIndexId: string;
  spaceId: string;
  request: KibanaRequest;
  getAiIndexService: () => Promise<AiIndexService>;
  getCoreStart: () => Promise<CoreStart>;
}): Promise<AiIndexItem> => {
  const coreStart = await getCoreStart();
  const savedObjectsClient = coreStart.savedObjects.getScopedClient(request);
  const globalUiSettings = coreStart.uiSettings.globalAsScopedToClient(savedObjectsClient);
  const [memoryEnabled, aiIndex] = await Promise.all([
    globalUiSettings.get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID),
    (await getAiIndexService()).get(aiIndexId, spaceId),
  ]);

  if (!memoryEnabled) {
    throw new Error('Context Engine memory is not enabled.');
  }
  if (!isDreamingOn(aiIndex.dreaming)) {
    throw new Error(
      aiIndex.dreaming?.enabled === true
        ? `AI index '${aiIndexId}' has dreaming turned on but no fact or entity type configured, so it does not take memories. Add a type to its dreaming config.`
        : `AI index '${aiIndexId}' does not have dreaming turned on, so it does not take memories.`
    );
  }
  if (aiIndex.managed) {
    throw new Error(`AI index '${aiIndexId}' is managed and cannot accept memory writes.`);
  }
  if (isIndexPattern(aiIndex.dest.value)) {
    throw new Error(
      `AI index '${aiIndexId}' uses an index pattern and cannot accept memory writes.`
    );
  }

  return aiIndex;
};
