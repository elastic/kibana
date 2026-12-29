/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chatSystemIndex } from '@kbn/agent-builder-server';

/**
 * Builds the conversation existence check. It fails open: an ES error resolves to `true`,
 * so a transient failure never suppresses a legitimate retry.
 */
export const createConversationExists =
  ({ esClient, logger }: { esClient: ElasticsearchClient; logger: Logger }) =>
  async (conversationId: string): Promise<boolean> => {
    try {
      return await esClient.exists({ index: chatSystemIndex('conversations'), id: conversationId });
    } catch (error) {
      logger.warn(`Could not check conversation [${conversationId}]: ${error}`);
      return true;
    }
  };
