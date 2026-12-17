/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { investigationSubjectChatTranslator } from './investigation_subject_translator';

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
