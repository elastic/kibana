/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { createConversationAgentLookup } from './conversation_agent_lookup';

const notFound = () => Object.assign(new Error('not found'), { meta: { statusCode: 404 } });

const setup = (maxSize?: number) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggerMock.create();
  esClient.get.mockImplementation((async ({ id }: { id: string }) => ({
    _id: id,
    _source: { agent_id: `agent-of-${id}` },
  })) as never);
  const lookup = createConversationAgentLookup({ esClient, logger, maxSize });
  return { esClient, logger, lookup };
};

describe('createConversationAgentLookup', () => {
  it("reads only the conversation's agent", async () => {
    const { esClient, lookup } = setup();

    await expect(lookup.get('conv-1')).resolves.toBe('agent-of-conv-1');
    expect(esClient.get).toHaveBeenCalledWith({
      index: '.chat-conversations',
      id: 'conv-1',
      _source_includes: ['agent_id'],
    });
  });

  it('reads a conversation once, however many decisions it sees', async () => {
    const { esClient, lookup } = setup();

    await lookup.get('conv-1');
    await lookup.get('conv-1');
    await lookup.get('conv-1');

    expect(esClient.get).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing for a missing conversation, so a later decision reads it again', async () => {
    const { esClient, logger, lookup } = setup();
    esClient.get.mockRejectedValueOnce(notFound());

    await expect(lookup.get('conv-1')).resolves.toBeUndefined();
    await expect(lookup.get('conv-1')).resolves.toBe('agent-of-conv-1');
    expect(esClient.get).toHaveBeenCalledTimes(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns about, and keeps nothing for, a read that failed', async () => {
    const { esClient, logger, lookup } = setup();
    esClient.get.mockRejectedValueOnce(new Error('cluster unavailable'));

    await expect(lookup.get('conv-1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
    await expect(lookup.get('conv-1')).resolves.toBe('agent-of-conv-1');
  });

  it('reads a forgotten conversation again, as when its id is reused after a delete', async () => {
    const { esClient, lookup } = setup();
    esClient.get.mockResolvedValueOnce({ _source: { agent_id: 'elastic-ai-agent' } } as never);

    await expect(lookup.get('conv-1')).resolves.toBe('elastic-ai-agent');
    lookup.forget('conv-1');

    await expect(lookup.get('conv-1')).resolves.toBe('agent-of-conv-1');
    expect(esClient.get).toHaveBeenCalledTimes(2);
  });

  it('forgets a conversation it never read, without failing', () => {
    const { lookup } = setup();

    expect(() => lookup.forget('conv-unknown')).not.toThrow();
  });

  it('makes room by forgetting the oldest conversation', async () => {
    const { esClient, lookup } = setup(2);

    await lookup.get('conv-1');
    await lookup.get('conv-2');
    await lookup.get('conv-3');
    esClient.get.mockClear();

    await lookup.get('conv-3');
    await lookup.get('conv-2');
    expect(esClient.get).not.toHaveBeenCalled();
    await lookup.get('conv-1');
    expect(esClient.get).toHaveBeenCalledTimes(1);
  });
});
