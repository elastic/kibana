/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { SECURITY_EVENT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type { ChatAttachmentTranslationContext } from '@kbn/cases-plugin/server';
import { significantSecurityEventChatTranslator } from './significant_security_event_translator';

describe('significantSecurityEventChatTranslator', () => {
  it('emits local alert candidates, skips remote alerts/events, and verifies local events in ES', async () => {
    const addAlertCandidates = jest.fn();
    const searchMock = jest.fn().mockResolvedValue({
      hits: {
        hits: [{ _id: 'evt-local-1', _index: 'logs-endpoint.events.process-default' }],
      },
    });
    const ctx: ChatAttachmentTranslationContext = {
      request: {} as never,
      spaceId: 'default',
      esClient: { search: searchMock } as never,
      logger: loggingSystemMock.createLogger(),
      conversationId: 'conv-1',
      addAlertCandidates,
    };

    const result = await significantSecurityEventChatTranslator.translate(
      [
        {
          id: 'sse-1',
          type: 'security.significant_security_event',
          data: {
            alerts: [
              { alert_id: 'alert-local', index: '.internal.alerts-security.alerts-default-000001' },
              { alert_id: 'alert-remote', index: 'cluster_b:.alerts-security.alerts-default' },
            ],
            events: [
              { event_id: 'evt-local-1', source_index: 'logs-endpoint.events.process-default' },
              { event_id: 'evt-missing', source_index: 'logs-endpoint.events.process-default' },
              { event_id: 'evt-remote', source_index: 'cluster_b:logs-endpoint.events' },
            ],
          },
        },
      ],
      ctx
    );

    expect(addAlertCandidates).toHaveBeenCalledWith([
      { id: 'alert-local', index: '.internal.alerts-security.alerts-default-000001' },
    ]);
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(result.attachments).toEqual([
      {
        type: SECURITY_EVENT_ATTACHMENT_TYPE,
        attachmentId: ['evt-local-1'],
        metadata: { index: ['logs-endpoint.events.process-default'] },
      },
    ]);
  });
});
