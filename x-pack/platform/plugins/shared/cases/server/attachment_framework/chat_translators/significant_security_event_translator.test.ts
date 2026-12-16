/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { SECURITY_EVENT_ATTACHMENT_TYPE } from '../../../common/constants';
import { significantSecurityEventChatTranslator } from './significant_security_event_translator';
import { investigationSubjectChatTranslator } from './investigation_subject_translator';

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
          type: 'security.significant_security_event',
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
});

describe('investigationSubjectChatTranslator', () => {
  it('extrapolates alert-type investigation_subject attachments into alert candidates', async () => {
    const addAlertCandidates = jest.fn();

    const result = await investigationSubjectChatTranslator.translate(
      [
        {
          id: 'subj-1',
          type: 'investigation_subject',
          data: {
            subjectType: 'alert',
            subjectId: 'alert-subject-1',
            snapshot: {
              rule_id: 'rule-1',
              rule_name: 'Suspicious Login',
            },
          },
        },
        {
          id: 'subj-2',
          type: 'investigation_subject',
          data: {
            subjectType: 'host',
            subjectId: 'host-1',
          },
        },
      ],
      {
        request: {} as KibanaRequest,
        spaceId: 'default',
        esClient: {} as unknown as ElasticsearchClient,
        logger: loggingSystemMock.createLogger(),
        conversationId: 'conv-1',
        addAlertCandidates,
      }
    );

    expect(result.attachments).toEqual([]);
    expect(addAlertCandidates).toHaveBeenCalledWith([
      {
        id: 'alert-subject-1',
        rule: { id: 'rule-1', name: 'Suspicious Login' },
      },
    ]);
  });
});
