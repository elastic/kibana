/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  RememberCapacityError,
  SessionMemoryNotFoundError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import { DEFAULT_RECALL_TOKEN_BUDGET } from '@kbn/context-engine-common';
import { createContextEngineService, UNEXPECTED_ERROR_MESSAGE } from './context_engine_service';

describe('createContextEngineService', () => {
  const request = httpServerMock.createKibanaRequest();
  const recallParams = { query: 'who is on call?', aiIndexIds: ['runbooks'] };
  const rememberParams = {
    sessionId: 'conversation-1',
    content: 'Ada is on call this week.',
    aiIndexIds: ['runbooks'],
  };
  const forgetParams = { ids: ['memory-1', 'memory-2'] };

  const setup = () => {
    const logger = loggerMock.create();
    const recall = jest.fn().mockResolvedValue({ results: [], took_ms: 1 });
    const getRecallClient = jest.fn().mockReturnValue({ recall });
    const remember = jest.fn().mockResolvedValue({ id: 'memory-1' });
    const forget = jest.fn().mockResolvedValue([]);
    const getSessionMemoryClient = jest.fn().mockReturnValue({ remember, forget });
    const contextEngine = {
      getRecallClient,
      getSessionMemoryClient,
    } as unknown as ContextEnginePluginStart;
    return {
      service: createContextEngineService({ contextEngine, request, logger }),
      getRecallClient,
      recall,
      getSessionMemoryClient,
      remember,
      forget,
      logger,
    };
  };

  describe('when the Context Engine plugin is installed', () => {
    it('is available', () => {
      const { service } = setup();

      expect(service.isAvailable()).toBe(true);
    });

    it('recalls as the user of the request, from the given AI Indices only by default, within the default token budget', async () => {
      const { service, getRecallClient, recall } = setup();

      await service.recall({ query: 'who is on call?', aiIndexIds: ['runbooks', 'elastic'] });

      expect(getRecallClient).toHaveBeenCalledWith(request);
      expect(recall).toHaveBeenCalledWith({
        query: 'who is on call?',
        include: ['ai_index:runbooks', 'ai_index:elastic'],
        tokenBudget: DEFAULT_RECALL_TOKEN_BUDGET,
      });
    });

    it("recalls from the user's session stores when they are included, alongside the AI Indices", async () => {
      const { service, recall } = setup();

      await service.recall({
        query: 'staging cluster',
        aiIndexIds: ['runbooks', 'elastic'],
        include: ['ai_indices', 'session_events', 'session_memory'],
      });

      expect(recall).toHaveBeenCalledWith({
        query: 'staging cluster',
        include: ['ai_index:runbooks', 'ai_index:elastic', 'session_events', 'session_memory'],
        tokenBudget: DEFAULT_RECALL_TOKEN_BUDGET,
      });
    });

    it('recalls from the session events of the given conversations only, when the AI Indices are left out', async () => {
      const { service, recall } = setup();

      await service.recall({
        query: 'staging cluster',
        aiIndexIds: ['runbooks'],
        include: ['session_events'],
        sessionIds: ['conversation-1'],
      });

      expect(recall).toHaveBeenCalledWith({
        query: 'staging cluster',
        include: ['session_events'],
        sessionIds: ['conversation-1'],
        tokenBudget: DEFAULT_RECALL_TOKEN_BUDGET,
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

    it('remembers as the user of the request, for the given session and AI Indices', async () => {
      const { service, getSessionMemoryClient, remember } = setup();

      await service.remember({ ...rememberParams, id: 'memory-1' });

      expect(getSessionMemoryClient).toHaveBeenCalledWith(request);
      expect(remember).toHaveBeenCalledWith({
        id: 'memory-1',
        sessionId: 'conversation-1',
        content: 'Ada is on call this week.',
        aiIndexIds: ['runbooks'],
      });
    });

    it('returns the id of the remembered memory', async () => {
      const { service, remember } = setup();
      remember.mockResolvedValue({ id: 'memory-9' });

      await expect(service.remember(rememberParams)).resolves.toEqual({ id: 'memory-9' });
    });

    it.each([
      ['Context Engine is off', new ContextEngineDisabledError()],
      ['memory is off', new MemoryDisabledError()],
      ['the user may not write memory', new MemoryForbiddenError('Writing needs [write].')],
      ['an AI Index does not exist', new AiIndexNotFoundError('runbooks')],
      ['an AI Index is not writable', new AiIndexWriteForbiddenError('runbooks')],
      ['the memory to revise does not exist', new SessionMemoryNotFoundError('memory-1')],
      ['too many writes are in progress', new RememberCapacityError()],
    ])('lets the remember error through when %s', async (_case, error) => {
      const { service, remember, logger } = setup();
      remember.mockRejectedValue(error);

      await expect(service.remember(rememberParams)).rejects.toBe(error);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('hides and logs the details of any other remember error', async () => {
      const { service, remember, logger } = setup();
      remember.mockRejectedValue(new Error('index_not_found_exception: .kibana_secret'));

      await expect(service.remember(rememberParams)).rejects.toThrow(UNEXPECTED_ERROR_MESSAGE);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('.kibana_secret'));
    });

    it('forgets the given memories as the user of the request', async () => {
      const { service, getSessionMemoryClient, forget } = setup();

      await service.forget(forgetParams);

      expect(getSessionMemoryClient).toHaveBeenCalledWith(request);
      expect(forget).toHaveBeenCalledWith({
        items: [
          { source: 'session_memory', id: 'memory-1' },
          { source: 'session_memory', id: 'memory-2' },
        ],
      });
    });

    it('returns one result per forgotten memory without the scoped source', async () => {
      const { service, forget } = setup();
      forget.mockResolvedValue([
        { source: 'session_memory', id: 'memory-1', outcome: 'forgotten' },
        { source: 'session_memory', id: 'memory-2', outcome: 'not_found' },
      ]);

      await expect(service.forget(forgetParams)).resolves.toEqual([
        { id: 'memory-1', outcome: 'forgotten' },
        { id: 'memory-2', outcome: 'not_found' },
      ]);
    });

    it('hides and logs the reason a memory could not be forgotten', async () => {
      const { service, forget, logger } = setup();
      forget.mockResolvedValue([
        { source: 'session_memory', id: 'memory-1', outcome: 'forgotten' },
        {
          source: 'session_memory',
          id: 'memory-2',
          outcome: 'failed',
          error: 'cluster_block_exception: .kibana_secret',
        },
      ]);

      await expect(service.forget(forgetParams)).resolves.toEqual([
        { id: 'memory-1', outcome: 'forgotten' },
        { id: 'memory-2', outcome: 'failed', error: UNEXPECTED_ERROR_MESSAGE },
      ]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('memory-2'));
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('.kibana_secret'));
    });

    it.each([
      ['Context Engine is off', new ContextEngineDisabledError()],
      ['the user may not write memory', new MemoryForbiddenError('Writing needs [write].')],
    ])('lets the forget error through when %s', async (_case, error) => {
      const { service, forget, logger } = setup();
      forget.mockRejectedValue(error);

      await expect(service.forget(forgetParams)).rejects.toBe(error);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('hides and logs the details of any other forget error', async () => {
      const { service, forget, logger } = setup();
      forget.mockRejectedValue(new Error('index_not_found_exception: .kibana_secret'));

      await expect(service.forget(forgetParams)).rejects.toThrow(UNEXPECTED_ERROR_MESSAGE);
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
        'The Context Engine plugin is required to recall.'
      );
    });

    it('refuses to remember', async () => {
      await expect(service.remember(rememberParams)).rejects.toThrow(
        'The Context Engine plugin is required to remember.'
      );
    });

    it('refuses to forget', async () => {
      await expect(service.forget(forgetParams)).rejects.toThrow(
        'The Context Engine plugin is required to forget.'
      );
    });
  });
});
