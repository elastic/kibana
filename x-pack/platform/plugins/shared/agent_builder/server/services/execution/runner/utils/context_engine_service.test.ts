/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  ContextEngineDisabledError,
  MemoryForbiddenError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import { MAX_RECALL_TOKEN_BUDGET } from '@kbn/context-engine-plugin/common/constants';
import { createContextEngineService, UNEXPECTED_ERROR_MESSAGE } from './context_engine_service';

describe('createContextEngineService', () => {
  const request = httpServerMock.createKibanaRequest();
  const recallParams = { query: 'who is on call?', aiIndexIds: ['runbooks'] };

  const setup = () => {
    const logger = loggerMock.create();
    const recall = jest.fn().mockResolvedValue({ results: [], took_ms: 1 });
    const getRecallClient = jest.fn().mockReturnValue({ recall });
    const contextEngine = { getRecallClient } as unknown as ContextEnginePluginStart;
    return {
      service: createContextEngineService({ contextEngine, request, logger }),
      getRecallClient,
      recall,
      logger,
    };
  };

  describe('when the Context Engine plugin is installed', () => {
    it('is available', () => {
      const { service } = setup();

      expect(service.isAvailable()).toBe(true);
    });

    it('recalls as the user of the request, from the given AI Indices only, up to the largest token budget', async () => {
      const { service, getRecallClient, recall } = setup();

      await service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks', 'elastic'] });

      expect(getRecallClient).toHaveBeenCalledWith(request);
      expect(recall).toHaveBeenCalledWith({
        query: 'who is on call?',
        include: ['ai_index:runbooks', 'ai_index:elastic'],
        tokenBudget: MAX_RECALL_TOKEN_BUDGET,
      });
    });

    it('returns the recalled results', async () => {
      const { service, recall } = setup();
      const results = [
        { id: 'ki-1', source: 'ai_index:runbooks', content: 'Ada is on call this week.' },
      ];
      recall.mockResolvedValue({ results, took_ms: 3 });

      await expect(service.recall(recallParams)).resolves.toEqual(results);
    });

    it.each([
      ['Context Engine is off', new ContextEngineDisabledError()],
      ['the user may not recall', new MemoryForbiddenError('Recalling context requires [read].')],
    ])('lets the error through when %s', async (_case, error) => {
      const { service, recall, logger } = setup();
      recall.mockRejectedValue(error);

      await expect(service.recall(recallParams)).rejects.toBe(error);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('hides and logs the details of any other error', async () => {
      const { service, recall, logger } = setup();
      recall.mockRejectedValue(new Error('index_not_found_exception: .kibana_secret'));

      await expect(service.recall(recallParams)).rejects.toThrow(UNEXPECTED_ERROR_MESSAGE);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('.kibana_secret'));
    });
  });

  describe('when the Context Engine plugin is not installed', () => {
    const service = createContextEngineService({
      contextEngine: undefined,
      request,
      logger: loggerMock.create(),
    });

    it('is not available', () => {
      expect(service.isAvailable()).toBe(false);
    });

    it('refuses to recall', async () => {
      await expect(service.recall(recallParams)).rejects.toThrow(
        'Recall requires the Context Engine plugin.'
      );
    });
  });
});
