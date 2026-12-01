/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { ContextEngineService } from '@kbn/agent-builder-server/runner';
import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { RECALL_AI_INDEX_PREFIX } from '@kbn/context-engine-plugin/common/constants';

export const createContextEngineService = ({
  contextEngine,
  request,
}: {
  contextEngine: ContextEnginePluginStart | undefined;
  request: KibanaRequest;
}): ContextEngineService => {
  return {
    isAvailable: () => contextEngine !== undefined,
    recall: async ({ query, aiIndexIds }) => {
      if (!contextEngine) {
        throw new Error('Recall requires the Context Engine plugin.');
      }
      const { results } = await contextEngine.getRecallClient(request).recall({
        query,
        include: aiIndexIds.map((id) => `${RECALL_AI_INDEX_PREFIX}${id}` as const),
      });
      return results;
    },
  };
};
