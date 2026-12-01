/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createContextEngineService } from './context_engine_service';

describe('createContextEngineService', () => {
  const request = httpServerMock.createKibanaRequest();

  const setup = () => {
    const recall = jest.fn().mockResolvedValue({ results: [], took_ms: 1 });
    const getRecallClient = jest.fn().mockReturnValue({ recall });
    const contextEngine = { getRecallClient } as unknown as ContextEnginePluginStart;
    return {
      service: createContextEngineService({ contextEngine, request }),
      getRecallClient,
      recall,
    };
  };

  describe('when the Context Engine plugin is installed', () => {
    it('is available', () => {
      const { service } = setup();

      expect(service.isAvailable()).toBe(true);
    });

    it('recalls as the user of the request, from the given AI Indices only', async () => {
      const { service, getRecallClient, recall } = setup();

      await service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks', 'elastic'] });

      expect(getRecallClient).toHaveBeenCalledWith(request);
      expect(recall).toHaveBeenCalledWith({
        query: 'who is on call?',
        include: ['ai_index:runbooks', 'ai_index:elastic'],
      });
    });

    it('returns the recalled results', async () => {
      const { service, recall } = setup();
      const results = [
        { id: 'ki-1', source: 'ai_index:runbooks', content: 'Ada is on call this week.' },
      ];
      recall.mockResolvedValue({ results, took_ms: 3 });

      await expect(
        service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks'] })
      ).resolves.toEqual(results);
    });

    it('lets the recall client error through', async () => {
      const { service, recall } = setup();
      const error = new Error('Context Engine is turned off in this space.');
      recall.mockRejectedValue(error);

      await expect(
        service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks'] })
      ).rejects.toBe(error);
    });
  });

  describe('when the Context Engine plugin is not installed', () => {
    const service = createContextEngineService({ contextEngine: undefined, request });

    it('is not available', () => {
      expect(service.isAvailable()).toBe(false);
    });

    it('refuses to recall', async () => {
      await expect(
        service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks'] })
      ).rejects.toThrow('Recall requires the Context Engine plugin.');
    });
  });
});
