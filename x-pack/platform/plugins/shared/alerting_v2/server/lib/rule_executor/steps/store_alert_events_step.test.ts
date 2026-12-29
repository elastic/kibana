/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StoreAlertEventsStep } from './store_alert_events';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { resolveRuleEventId } from '../build_alert_events';
import { buildLatestAlertEvent } from '../../director/test_utils';
import {
  collectStreamResults,
  createPipelineStream,
  createRulePipelineState,
  createAlertEvent,
} from '../test_utils';
import { createStorageService } from '../../services/storage_service/storage_service.mock';

describe('StoreAlertEventsStep', () => {
  let step: StoreAlertEventsStep;
  let mockEsClient: ReturnType<typeof createStorageService>['mockEsClient'];

  beforeEach(() => {
    const { storageService, mockEsClient: esClient } = createStorageService();
    mockEsClient = esClient;
    step = new StoreAlertEventsStep(storageService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('execute', () => {
    it('stores alert events, threads them onto storedAlertEvents and emits the persistence outcome', async () => {
      const alertEventsBatch = [
        createAlertEvent({ group_hash: 'hash-1', status: 'breached' }),
        createAlertEvent({ group_hash: 'hash-2', status: 'recovered' }),
      ];

      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }, { create: { _id: '2', status: 201 } }],
        errors: false,
        took: 1,
      };

      // @ts-expect-error - not all BulkResponseItem fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const state = createRulePipelineState({ alertEventsBatch });
      const [result] = await collectStreamResults(
        step.executeStream(createPipelineStream([state]))
      );

      expect(result).toEqual({
        type: 'continue',
        state: { ...state, storedAlertEvents: alertEventsBatch },
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: alertEventsBatch.length,
              docs: alertEventsBatch,
              errors: [],
            },
          },
        },
      });
      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);

      const bulkCall = mockEsClient.bulk.mock.calls[0][0];
      expect(bulkCall.refresh).toBe(false);
      expect(bulkCall.operations).toHaveLength(4);

      const operations = bulkCall.operations as Array<Record<string, unknown>>;

      expect(operations[0]).toEqual({
        create: { _index: ALERT_EVENTS_DATA_STREAM },
      });

      expect(operations[1]).toMatchObject({
        group_hash: 'hash-1',
        status: 'breached',
      });

      expect(operations[2]).toEqual({
        create: { _index: ALERT_EVENTS_DATA_STREAM },
      });

      expect(operations[3]).toMatchObject({
        group_hash: 'hash-2',
        status: 'recovered',
      });
    });

    it('handles empty alert events array without calling bulk and emits a zero bulk-index observation', async () => {
      const state = createRulePipelineState({ alertEventsBatch: [] });
      const [result] = await collectStreamResults(
        step.executeStream(createPipelineStream([state]))
      );

      expect(result).toEqual({
        type: 'continue',
        state: { ...state, storedAlertEvents: [] },
        meta: {
          observations: {
            bulkIndexResult: { attempted: 0, docs: [], errors: [] },
          },
        },
      });
      expect(mockEsClient.bulk).not.toHaveBeenCalled();
    });

    it('keeps rejected docs out of storedAlertEvents and surfaces them on meta.observations.bulkIndexResult.errors', async () => {
      const alertEventsBatch = [
        createAlertEvent({ group_hash: 'hash-1', status: 'breached' }),
        createAlertEvent({ group_hash: 'hash-2', status: 'breached' }),
      ];

      const mockBulkResponse = {
        items: [
          { create: { _id: '1', status: 201 } },
          {
            create: {
              _id: '2',
              status: 400,
              error: { type: 'mapper_parsing_exception', reason: 'boom', status: 400 },
            },
          },
        ],
        errors: true,
      };

      // @ts-expect-error - not all BulkResponseItem fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const state = createRulePipelineState({ alertEventsBatch });
      const [result] = await collectStreamResults(
        step.executeStream(createPipelineStream([state]))
      );

      expect(result).toEqual({
        type: 'continue',
        state: { ...state, storedAlertEvents: [alertEventsBatch[0]] },
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 2,
              docs: [alertEventsBatch[0]],
              errors: [
                {
                  code: 'mapper_parsing_exception',
                  message: 'boom',
                  details: { statusCode: 400 },
                  index: ALERT_EVENTS_DATA_STREAM,
                  document: alertEventsBatch[1],
                },
              ],
            },
          },
        },
      });

      // @ts-expect-error: meta is present on the result
      expect(result.meta?.observations?.bulkIndexResult?.docs[0]).toBe(alertEventsBatch[0]);
      // @ts-expect-error: meta is present on the result
      expect(result.meta?.observations?.bulkIndexResult?.errors[0].document).toBe(
        alertEventsBatch[1]
      );
    });

    it('uses the deterministic rule-event id as the create _id for rows that carry _deduplication_id', async () => {
      const deduplicated = createAlertEvent({
        status: 'breached',
        data: { _deduplication_id: 'doc-1', 'host.name': 'a' },
      });
      const plain = createAlertEvent({ status: 'breached', data: { 'host.name': 'b' } });
      const recovered = createAlertEvent({ status: 'recovered', data: {} });

      const mockBulkResponse = {
        items: [
          { create: { _id: 'x', status: 201 } },
          { create: { _id: 'y', status: 201 } },
          { create: { _id: 'z', status: 201 } },
        ],
        errors: false,
      };

      // @ts-expect-error - not all BulkResponseItem fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const state = createRulePipelineState({
        alertEventsBatch: [deduplicated, plain, recovered],
      });
      await collectStreamResults(step.executeStream(createPipelineStream([state])));

      const operations = mockEsClient.bulk.mock.calls[0][0].operations as Array<
        Record<string, Record<string, unknown>>
      >;
      expect(operations[0].create._id).toBe(resolveRuleEventId(deduplicated));
      expect(operations[2].create._id).toBeUndefined();
      expect(operations[4].create._id).toBeUndefined();
    });

    it('scopes the create _id with the prior state of the event group, like the pre-check', async () => {
      const event = createAlertEvent({
        status: 'breached',
        type: 'alert',
        group_hash: 'hash-1',
        alert: { id: 'episode-1', status: 'active' },
        data: { _deduplication_id: 'host-a' },
      });
      const previousState = buildLatestAlertEvent({
        episodeStatus: 'active',
        eventStatus: 'breached',
        episodeId: 'episode-1',
        groupHash: 'hash-1',
        phaseStartedAt: '2025-01-01T00:00:00.000Z',
      });

      // @ts-expect-error - not all BulkResponseItem fields are used
      mockEsClient.bulk.mockResolvedValue({ errors: false, items: [{ create: { status: 201 } }] });

      const state = createRulePipelineState({
        alertEventsBatch: [event],
        previousAlertStateByGroupHash: new Map([['hash-1', previousState]]),
      });
      await collectStreamResults(step.executeStream(createPipelineStream([state])));

      const operations = mockEsClient.bulk.mock.calls[0][0].operations as Array<
        Record<string, Record<string, unknown>>
      >;
      expect(operations[0].create._id).toBe(resolveRuleEventId(event, previousState));
      expect(operations[0].create._id).not.toBe(resolveRuleEventId(event));
    });

    it('halts with state_not_ready when alertEventsBatch is missing from state', async () => {
      const state = createRulePipelineState();
      const [result] = await collectStreamResults(
        step.executeStream(createPipelineStream([state]))
      );

      expect(result).toEqual({ type: 'halt', reason: 'state_not_ready', state });
      expect(mockEsClient.bulk).not.toHaveBeenCalled();
    });

    it('propagates storage service errors', async () => {
      const alertEventsBatch = [createAlertEvent()];
      mockEsClient.bulk.mockRejectedValue(new Error('Bulk index failed'));

      const state = createRulePipelineState({ alertEventsBatch });

      await expect(
        collectStreamResults(step.executeStream(createPipelineStream([state])))
      ).rejects.toThrow('Bulk index failed');
    });
  });
});
