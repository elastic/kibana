/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { SECURITY_EVENT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import { significantSecurityEventChatTranslator } from './significant_security_event_translator';

describe('significantSecurityEventChatTranslator', () => {
  it('extrapolates local alerts and verifies local events while skipping remote CCS indices', async () => {
    const addAlertCandidates = jest.fn();
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [{ _id: 'evt-1', _index: 'logs-endpoint-000001' }],
      },
    });

    const result = await significantSecurityEventChatTranslator.translate(
      [
        {
          id: 'sse-1',
          type: SecurityAgentBuilderAttachments.significantSecurityEvent,
          data: {
            alerts: [
              { alert_id: 'alert-local', index: '.alerts-security.alerts-default' },
              { alert_id: 'alert-remote', index: 'remote_cluster:.alerts-security.alerts-default' },
            ],
            events: [
              { event_id: 'evt-1', source_index: 'logs-endpoint-000001' },
              { event_id: 'evt-missing', source_index: 'logs-endpoint-000001' },
              { event_id: 'evt-remote', source_index: 'remote_cluster:logs-endpoint' },
            ],
          },
        },
      ],
      {
        request: {} as KibanaRequest,
        spaceId: 'default',
        esClient: { search } as unknown as ElasticsearchClient,
        logger: loggingSystemMock.createLogger(),
        conversationId: 'conv-1',
        addAlertCandidates,
      }
    );

    expect(addAlertCandidates).toHaveBeenCalledWith([
      { id: 'alert-local', index: '.alerts-security.alerts-default' },
    ]);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'logs-endpoint-000001',
        query: { ids: { values: ['evt-1', 'evt-missing'] } },
      })
    );
    expect(result.attachments).toEqual([
      {
        type: SECURITY_EVENT_ATTACHMENT_TYPE,
        attachmentId: ['evt-1'],
        metadata: { index: ['logs-endpoint-000001'] },
      },
    ]);
  });

  it('batches event verification queries when an index has more than 200 candidate events', async () => {
    const search = jest
      .fn()
      .mockImplementation(async ({ query }: { query: { ids: { values: string[] } } }) => ({
        hits: {
          hits: query.ids.values.map((id) => ({ _id: id, _index: 'logs-bulk' })),
        },
      }));

    const events = Array.from({ length: 250 }, (_, i) => ({
      event_id: `evt-${i}`,
      source_index: 'logs-bulk',
    }));

    const result = await significantSecurityEventChatTranslator.translate(
      [
        {
          id: 'sse-bulk',
          type: SecurityAgentBuilderAttachments.significantSecurityEvent,
          data: { events },
        },
      ],
      {
        request: {} as KibanaRequest,
        spaceId: 'default',
        esClient: { search } as unknown as ElasticsearchClient,
        logger: loggingSystemMock.createLogger(),
        conversationId: 'conv-bulk',
        addAlertCandidates: jest.fn(),
      }
    );

    expect(search).toHaveBeenCalledTimes(2);
    expect(result.attachments).toHaveLength(1);
    const first = result.attachments[0];
    expect('attachmentId' in first && first.attachmentId).toHaveLength(250);
  });
});
