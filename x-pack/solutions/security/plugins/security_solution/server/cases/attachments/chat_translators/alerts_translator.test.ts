/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { MAX_ALERTS_PER_CASE, SECURITY_ALERT_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type {
  ChatAlertCandidate,
  ChatAttachmentTranslationContext,
} from '@kbn/cases-plugin/server';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  finalizeSecurityAlertCandidates,
  parseSecurityAlertCandidate,
  securityAlertsChatTranslator,
} from './alerts_translator';

const makeContext = (
  searchMock: jest.Mock = jest.fn(),
  addAlertCandidates: jest.Mock = jest.fn()
): ChatAttachmentTranslationContext => ({
  request: {} as never,
  spaceId: 'default',
  esClient: { search: searchMock } as never,
  logger: loggingSystemMock.createLogger(),
  conversationId: 'conv-1',
  addAlertCandidates,
});

describe('securityAlertsChatTranslator', () => {
  it('parses JSON security.alert payloads and rejects prose-only payloads', () => {
    expect(
      parseSecurityAlertCandidate({
        alert: JSON.stringify({
          _id: 'alert-1',
          _index: '.internal.alerts-security.alerts-default-000001',
          'kibana.alert.rule.uuid': 'rule-1',
          'kibana.alert.rule.name': 'Credential Dumping',
        }),
      })
    ).toEqual({
      id: 'alert-1',
      index: '.internal.alerts-security.alerts-default-000001',
      rule: { id: 'rule-1', name: 'Credential Dumping' },
    });

    expect(parseSecurityAlertCandidate({ alert: 'Just a prose summary of an alert' })).toBeNull();
  });

  it('extracts candidates from security.alert and security.alerts (alertIds and tags)', async () => {
    const searchMock = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'alert-tag-1',
            _index: '.internal.alerts-security.alerts-default-000001',
            _source: {
              kibana: {
                alert: {
                  rule: { uuid: 'rule-tag', name: 'Tagged Rule' },
                },
              },
            },
          },
        ],
      },
    });
    const addAlertCandidates = jest.fn();

    const result = await securityAlertsChatTranslator.translate(
      [
        {
          id: 'att-1',
          type: SecurityAgentBuilderAttachments.alert,
          data: { alert: JSON.stringify({ _id: 'alert-single' }) },
        },
        {
          id: 'att-prose',
          type: SecurityAgentBuilderAttachments.alert,
          data: { alert: 'Unstructured text' },
        },
        {
          id: 'att-multi',
          type: SecurityAgentBuilderAttachments.alerts,
          data: { alertIds: ['alert-list-1', 'alert-list-2'], tags: ['triage'] },
        },
      ],
      makeContext(searchMock, addAlertCandidates)
    );

    expect(result.attachments).toEqual([]);
    expect(result.skipped).toEqual([
      {
        id: 'att-prose',
        type: SecurityAgentBuilderAttachments.alert,
        reason: 'unparseable_or_non_local_alert',
      },
    ]);
    const collected = addAlertCandidates.mock.calls.flatMap((call) => call[0]);
    expect(collected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'alert-single' }),
        expect.objectContaining({ id: 'alert-list-1' }),
        expect.objectContaining({ id: 'alert-list-2' }),
        expect.objectContaining({
          id: 'alert-tag-1',
          index: '.internal.alerts-security.alerts-default-000001',
          rule: { id: 'rule-tag', name: 'Tagged Rule' },
        }),
      ])
    );
  });
});

const makeFinalizerContext = (
  searchMock: jest.Mock = jest.fn(),
  maxAlerts: number = MAX_ALERTS_PER_CASE
) => ({
  request: {} as never,
  spaceId: 'default',
  esClient: { search: searchMock } as never,
  logger: loggingSystemMock.createLogger(),
  conversationId: 'conv-1',
  maxAlerts,
});

describe('finalizeSecurityAlertCandidates', () => {
  it('deduplicates, resolves concrete index and rule metadata, filters remote indices, and groups by rule', async () => {
    const searchMock = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'a-1',
            _index: '.internal.alerts-security.alerts-default-000001',
            _source: { kibana: { alert: { rule: { uuid: 'r-1', name: 'Rule One' } } } },
          },
          {
            _id: 'a-2',
            _index: '.internal.alerts-security.alerts-default-000001',
            _source: { kibana: { alert: { rule: { uuid: 'r-1', name: 'Rule One' } } } },
          },
          {
            _id: 'a-3',
            _index: '.internal.alerts-security.alerts-default-000002',
            _source: { kibana: { alert: { rule: { uuid: 'r-2', name: 'Rule Two' } } } },
          },
        ],
      },
    });

    const candidates: ChatAlertCandidate[] = [
      { id: 'a-1' },
      { id: 'a-1', sourceAttachmentId: 'atk-1' },
      { id: 'a-2', sourceAttachmentId: 'atk-1' },
      { id: 'a-3' },
      { id: 'remote-1', index: 'remote_cluster:.alerts-security.alerts-default' },
      { id: 'missing-1' },
    ];

    const result = await finalizeSecurityAlertCandidates(
      candidates,
      makeFinalizerContext(searchMock)
    );

    expect(result.truncatedCount).toBe(0);
    expect(result.attachments).toEqual([
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: ['a-1', 'a-2'],
        metadata: {
          index: [
            '.internal.alerts-security.alerts-default-000001',
            '.internal.alerts-security.alerts-default-000001',
          ],
          rule: { id: 'r-1', name: 'Rule One' },
          sourceAttachmentIds: ['atk-1'],
        },
      },
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: ['a-3'],
        metadata: {
          index: ['.internal.alerts-security.alerts-default-000002'],
          rule: { id: 'r-2', name: 'Rule Two' },
        },
      },
    ]);
  });

  it('only searches the current space alerts index, never an index from the payload', async () => {
    const searchMock = jest.fn().mockResolvedValue({ hits: { hits: [] } });

    await finalizeSecurityAlertCandidates(
      [
        { id: 'a-1', index: '.alerts-security.alerts-other-space' },
        { id: 'a-2', index: '.kibana_security_solution' },
      ],
      makeFinalizerContext(searchMock)
    );

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(searchMock.mock.calls[0][0].index).toEqual(['.alerts-security.alerts-default']);
  });

  it('truncates candidates beyond maxAlerts and reports truncatedCount', async () => {
    const candidates: ChatAlertCandidate[] = Array.from({ length: 8 }, (_, i) => ({
      id: `alert-${i}`,
      index: '.internal.alerts-security.alerts-default-000001',
      rule: { id: 'rule-1', name: 'Rule One' },
    }));

    const searchMock = jest.fn().mockResolvedValue({
      hits: {
        hits: candidates.map((c) => ({
          _id: c.id,
          _index: c.index,
          _source: { kibana: { alert: { rule: { uuid: 'rule-1', name: 'Rule One' } } } },
        })),
      },
    });
    const result = await finalizeSecurityAlertCandidates(
      candidates,
      makeFinalizerContext(searchMock, 3)
    );

    expect(result.truncatedCount).toBe(5);
    expect(result.attachments).toHaveLength(1);
    expect((result.attachments[0] as { attachmentId: string[] }).attachmentId).toHaveLength(3);
  });
});
