/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { ContextEngineAnalyticsService } from './analytics_service';
import { CONTEXT_ENGINE_EVENT_TYPES, contextEngineServerEbtEvents } from './events';

describe('ContextEngineAnalyticsService', () => {
  let analytics: { registerEventType: jest.Mock; reportEvent: jest.Mock };
  let logger: { debug: jest.Mock };
  let service: ContextEngineAnalyticsService;

  beforeEach(() => {
    analytics = { registerEventType: jest.fn(), reportEvent: jest.fn() };
    logger = { debug: jest.fn() };
    service = new ContextEngineAnalyticsService(
      analytics as unknown as AnalyticsServiceSetup,
      logger as unknown as Logger
    );
  });

  describe('registerContextEngineEventTypes', () => {
    it('registers every context engine event type', () => {
      service.registerContextEngineEventTypes();

      expect(analytics.registerEventType).toHaveBeenCalledTimes(
        contextEngineServerEbtEvents.length
      );
      const registered = analytics.registerEventType.mock.calls.map(([event]) => event.eventType);
      expect(registered).toEqual(Object.values(CONTEXT_ENGINE_EVENT_TYPES));
    });
  });

  describe('reportKiWrite', () => {
    it.each([
      ['create', CONTEXT_ENGINE_EVENT_TYPES.KiCreate],
      ['update', CONTEXT_ENGINE_EVENT_TYPES.KiUpdate],
      ['delete', CONTEXT_ENGINE_EVENT_TYPES.KiDelete],
      ['restore', CONTEXT_ENGINE_EVENT_TYPES.KiRestore],
    ] as const)('reports a %s event with the expected fields', (action, eventType) => {
      service.reportKiWrite({ action, aiIndexId: 'my-index', managed: false, outcome: 'success' });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(eventType, {
        ai_index_id: 'my-index',
        managed: false,
        outcome: 'success',
      });
    });

    it('omits managed when the managed state is unknown', () => {
      service.reportKiWrite({ action: 'create', aiIndexId: 'my-index', outcome: 'failure' });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload.ai_index_id).toBe('my-index');
      expect(payload).not.toHaveProperty('managed');
    });

    it('reports the error type, not the message, on failure', () => {
      service.reportKiWrite({
        action: 'update',
        aiIndexId: 'my-index',
        outcome: 'failure',
        errorType: 'NotFoundError',
      });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({
        ai_index_id: 'my-index',
        outcome: 'failure',
        error_type: 'NotFoundError',
      });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportKiWrite({
          action: 'create',
          aiIndexId: 'my-index',
          managed: false,
          outcome: 'success',
        })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportKiVerification', () => {
    it('reports a passed verification', () => {
      service.reportKiVerification({
        outcome: 'success',
        passed: true,
        verifiersRun: 1,
        failedVerifierIds: [],
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(
        CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
        { outcome: 'success', passed: true, verifiers_run: 1 }
      );
    });

    it('reports failing verifier ids on failure', () => {
      service.reportKiVerification({
        outcome: 'success',
        passed: false,
        verifiersRun: 2,
        failedVerifierIds: ['verifier-a', 'verifier-b'],
      });

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
        {
          outcome: 'success',
          passed: false,
          verifiers_run: 2,
          failed_verifier_ids: ['verifier-a', 'verifier-b'],
        }
      );
    });

    it('reports failure and abort outcomes without run fields', () => {
      service.reportKiVerification({ outcome: 'failure', errorType: 'TypeError' });
      service.reportKiVerification({ outcome: 'aborted' });

      expect(analytics.reportEvent).toHaveBeenNthCalledWith(
        1,
        CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
        { outcome: 'failure', error_type: 'TypeError' }
      );
      expect(analytics.reportEvent).toHaveBeenNthCalledWith(
        2,
        CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
        { outcome: 'aborted' }
      );
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportKiVerification({
          outcome: 'success',
          passed: false,
          verifiersRun: 1,
          failedVerifierIds: ['verifier-a'],
        })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportRemember', () => {
    it('reports a remember event with the expected fields', () => {
      service.reportRemember({ outcome: 'success', totalMs: 42, operation: 'revise' });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.Remember, {
        outcome: 'success',
        total_ms: 42,
        operation: 'revise',
      });
    });

    it('reports the error type on failure', () => {
      service.reportRemember({
        outcome: 'failure',
        totalMs: 42,
        operation: 'create',
        errorType: 'Forbidden',
      });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({
        outcome: 'failure',
        total_ms: 42,
        operation: 'create',
        error_type: 'Forbidden',
      });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportRemember({ outcome: 'success', totalMs: 42, operation: 'create' })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportSaveEvent', () => {
    it('reports a save event with the expected fields', () => {
      service.reportSaveEvent({ outcome: 'success', totalMs: 42, eventsSaved: 3, eventsFailed: 1 });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.SaveEvent, {
        outcome: 'success',
        total_ms: 42,
        events_saved: 3,
        events_failed: 1,
      });
    });

    it('omits the counts on failure', () => {
      service.reportSaveEvent({ outcome: 'failure', totalMs: 42, errorType: 'ResponseError' });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({ outcome: 'failure', total_ms: 42, error_type: 'ResponseError' });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() => service.reportSaveEvent({ outcome: 'success', totalMs: 42 })).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportForget', () => {
    it('reports a forget event with the expected fields', () => {
      service.reportForget({
        outcome: 'success',
        totalMs: 42,
        memoriesForgotten: 2,
        memoriesAlreadyForgotten: 1,
        memoriesNotFound: 0,
        memoriesFailed: 0,
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.Forget, {
        outcome: 'success',
        total_ms: 42,
        memories_forgotten: 2,
        memories_already_forgotten: 1,
        memories_not_found: 0,
        memories_failed: 0,
      });
    });

    it('omits the counts on failure', () => {
      service.reportForget({ outcome: 'failure', totalMs: 42, errorType: 'Forbidden' });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({ outcome: 'failure', total_ms: 42, error_type: 'Forbidden' });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() => service.reportForget({ outcome: 'success', totalMs: 42 })).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportListMemories', () => {
    it('reports a list memories event with the expected fields', () => {
      service.reportListMemories({
        outcome: 'success',
        totalMs: 42,
        sessionScoped: true,
        memoriesReturned: 3,
        limitReached: false,
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.ListMemories, {
        outcome: 'success',
        total_ms: 42,
        session_scoped: true,
        memories_returned: 3,
        limit_reached: false,
      });
    });

    it('omits the counts on failure', () => {
      service.reportListMemories({
        outcome: 'failure',
        totalMs: 42,
        sessionScoped: false,
        errorType: 'Forbidden',
      });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({
        outcome: 'failure',
        total_ms: 42,
        session_scoped: false,
        error_type: 'Forbidden',
      });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportListMemories({ outcome: 'success', totalMs: 42, sessionScoped: false })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportAiIndexExport', () => {
    it('reports an export event with the expected fields', () => {
      service.reportAiIndexExport({
        aiIndexId: 'my-index',
        managed: false,
        outcome: 'success',
        totalMs: 42,
        itemsWritten: 2,
        bytesWritten: 512,
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.AiIndexExport, {
        ai_index_id: 'my-index',
        managed: false,
        outcome: 'success',
        total_ms: 42,
        items_written: 2,
        bytes_written: 512,
      });
    });

    it('omits what is unknown when the export failed before its response started', () => {
      service.reportAiIndexExport({
        aiIndexId: 'my-index',
        outcome: 'failure',
        totalMs: 42,
        errorType: 'AiIndexNotFoundError',
      });

      const [, payload] = analytics.reportEvent.mock.calls[0];
      expect(payload).toEqual({
        ai_index_id: 'my-index',
        outcome: 'failure',
        total_ms: 42,
        error_type: 'AiIndexNotFoundError',
      });
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportAiIndexExport({ aiIndexId: 'my-index', outcome: 'success', totalMs: 42 })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('reportRecall', () => {
    it('reports a recall success event with snake_case wire fields', () => {
      service.reportRecall({
        outcome: 'success',
        totalMs: 85,
        tokensReturned: 412,
        candidatesReranked: { total: 10, sessionEvents: 3, sessionMemory: 2, aiIndex: 5 },
        resultsReturned: { total: 4, sessionEvents: 1, sessionMemory: 1, aiIndex: 2 },
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(CONTEXT_ENGINE_EVENT_TYPES.Recall, {
        outcome: 'success',
        total_ms: 85,
        tokens_returned: 412,
        candidates_reranked: {
          total: 10,
          session_events: { total: 3 },
          session_memory: { total: 2 },
          ai_index: { total: 5 },
        },
        results_returned: {
          total: 4,
          session_events: { total: 1 },
          session_memory: { total: 1 },
          ai_index: { total: 2 },
        },
      });
    });

    it('reports a recall failure event with error_type and omits success fields', () => {
      service.reportRecall({
        outcome: 'failure',
        totalMs: 17,
        errorType: 'ResponseError',
      });

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, payload] = analytics.reportEvent.mock.calls[0];
      expect(eventType).toBe(CONTEXT_ENGINE_EVENT_TYPES.Recall);
      expect(payload).toEqual({
        outcome: 'failure',
        total_ms: 17,
        error_type: 'ResponseError',
      });
      expect(payload).not.toHaveProperty('tokens_returned');
      expect(payload).not.toHaveProperty('candidates_reranked');
      expect(payload).not.toHaveProperty('results_returned');
    });

    it('does not propagate a throwing reportEvent', () => {
      analytics.reportEvent.mockImplementation(() => {
        throw new Error('EBT unavailable');
      });

      expect(() =>
        service.reportRecall({
          outcome: 'success',
          totalMs: 42,
          tokensReturned: 0,
          candidatesReranked: { total: 0, sessionEvents: 0, sessionMemory: 0, aiIndex: 0 },
          resultsReturned: { total: 0, sessionEvents: 0, sessionMemory: 0, aiIndex: 0 },
        })
      ).not.toThrow();
      expect(logger.debug).toHaveBeenCalled();
    });
  });
});
