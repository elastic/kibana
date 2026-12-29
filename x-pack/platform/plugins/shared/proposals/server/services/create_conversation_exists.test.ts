/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createConversationExists } from './create_conversation_exists';

describe('createConversationExists', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const logger = loggingSystemMock.createLogger();
    return { esClient, logger, conversationExists: createConversationExists({ esClient, logger }) };
  };

  it('returns true when the conversation is found', async () => {
    const { esClient, conversationExists } = setup();
    esClient.exists.mockResolvedValue(true);

    await expect(conversationExists('conv-1')).resolves.toBe(true);
    expect(esClient.exists).toHaveBeenCalledWith(expect.objectContaining({ id: 'conv-1' }));
  });

  it('returns false when the conversation is not found', async () => {
    const { esClient, conversationExists } = setup();
    esClient.exists.mockResolvedValue(false);

    await expect(conversationExists('conv-1')).resolves.toBe(false);
  });

  it('fails open and warns when the lookup throws', async () => {
    const { esClient, logger, conversationExists } = setup();
    esClient.exists.mockRejectedValue(new Error('boom'));

    await expect(conversationExists('conv-1')).resolves.toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('conv-1'));
  });
});
