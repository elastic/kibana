/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import {
  ATTACK_DISCOVERY_ADHOC_ALERTS_COMMON_INDEX_PREFIX,
  ATTACK_DISCOVERY_ALERTS_COMMON_INDEX_PREFIX,
} from '@kbn/elastic-assistant-common';
import { SECURITY_ATTACK_ATTACHMENT_TYPE, SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  AttackAttachmentPayloadSchema,
  MAX_ATTACK_ATTACHMENT_ID_LENGTH,
  MAX_ATTACK_INDEX_LENGTH,
  MAX_ATTACK_TITLE_LENGTH,
} from '../../../../common/cases/attachments/attack';
import { createAttackDiscoveryChatTranslator } from './attack_discovery_translator';

const makeCtx = (search = jest.fn(), addAlertCandidates = jest.fn()) => ({
  request: {} as KibanaRequest,
  spaceId: 'my-space',
  esClient: { search } as unknown as ElasticsearchClient,
  logger: loggingSystemMock.createLogger(),
  conversationId: 'conv-1',
  addAlertCandidates,
});

describe('createAttackDiscoveryChatTranslator', () => {
  it('resolves scheduled/adhoc attack indices, enforces schema bounds, rounds riskScore, and extrapolates alerts', async () => {
    const scheduledIndex = `${ATTACK_DISCOVERY_ALERTS_COMMON_INDEX_PREFIX}-my-space`;
    const adhocIndex = `${ATTACK_DISCOVERY_ADHOC_ALERTS_COMMON_INDEX_PREFIX}-my-space`;
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'attack-1',
            _index: scheduledIndex,
            _source: { kibana: { alert: { risk_score: 142.7 } } },
          },
          {
            _id: 'attack-neg-risk',
            _index: adhocIndex,
            _source: { kibana: { alert: { risk_score: -5 } } },
          },
          {
            _id: 'attack-long-index',
            _index: 'i'.repeat(MAX_ATTACK_INDEX_LENGTH + 10),
            _source: { kibana: { alert: { risk_score: 50 } } },
          },
        ],
      },
    });
    const addAlertCandidates = jest.fn();
    const translator = createAttackDiscoveryChatTranslator({ attackAttachmentsEnabled: true });

    const result = await translator.translate(
      [
        {
          id: 'ab-1',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: {
            id: ' attack-1 ',
            title: 'T'.repeat(MAX_ATTACK_TITLE_LENGTH + 50),
            alert_ids: ['alert-1', 'alert-2', 'alert-1'],
            summary_markdown: 'Summary text',
            mitre_attack_tactics: ['Execution'],
            timestamp: '2026-12-01T00:00:00.000Z',
          },
        },
        {
          id: 'ab-2',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: {
            id: 'attack-neg-risk',
            title: 'Negative risk attack',
          },
        },
        {
          id: 'ab-long-index',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: {
            id: 'attack-long-index',
            title: 'Oversized index attack',
          },
        },
      ],
      makeCtx(search, addAlertCandidates)
    );

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: [scheduledIndex, adhocIndex],
        query: { ids: { values: ['attack-1', 'attack-neg-risk', 'attack-long-index'] } },
      })
    );

    expect(result.attachments).toHaveLength(2);
    expect(result.attachments[0]).toEqual({
      type: SECURITY_ATTACK_ATTACHMENT_TYPE,
      attachmentId: 'attack-1',
      metadata: {
        title: 'T'.repeat(MAX_ATTACK_TITLE_LENGTH),
        alertCount: 2,
        index: scheduledIndex,
        summaryMarkdown: 'Summary text',
        mitreAttackTactics: ['Execution'],
        timestamp: '2026-12-01T00:00:00.000Z',
        riskScore: 143,
      },
    });
    expect(result.attachments[1]).toEqual({
      type: SECURITY_ATTACK_ATTACHMENT_TYPE,
      attachmentId: 'attack-neg-risk',
      metadata: {
        title: 'Negative risk attack',
        alertCount: 0,
        index: adhocIndex,
      },
    });

    // Every emitted attachment must satisfy AttackAttachmentPayloadSchema.
    for (const attachment of result.attachments) {
      expect(
        AttackAttachmentPayloadSchema.safeParse({ ...attachment, owner: SECURITY_SOLUTION_OWNER })
          .success
      ).toBe(true);
    }

    expect(result.skipped).toEqual([
      {
        id: 'ab-long-index',
        type: SecurityAgentBuilderAttachments.attackDiscovery,
        reason: 'attack_index_not_found_alerts_extrapolated',
      },
    ]);
    expect(addAlertCandidates).toHaveBeenCalledWith([
      { id: 'alert-1', sourceAttachmentId: 'attack-1' },
      { id: 'alert-2', sourceAttachmentId: 'attack-1' },
    ]);
  });

  it('skips payloads with empty, whitespace-only, or oversized attack ids', async () => {
    const search = jest.fn();
    const translator = createAttackDiscoveryChatTranslator({ attackAttachmentsEnabled: true });

    const result = await translator.translate(
      [
        {
          id: 'ab-empty',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: { id: '   ', title: 'Blank id' },
        },
        {
          id: 'ab-huge',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: { id: 'x'.repeat(MAX_ATTACK_ATTACHMENT_ID_LENGTH + 1), title: 'Huge id' },
        },
      ],
      makeCtx(search)
    );

    expect(search).not.toHaveBeenCalled();
    expect(result.attachments).toEqual([]);
    expect(result.skipped).toEqual([
      {
        id: 'ab-empty',
        type: SecurityAgentBuilderAttachments.attackDiscovery,
        reason: 'invalid_attack_payload',
      },
      {
        id: 'ab-huge',
        type: SecurityAgentBuilderAttachments.attackDiscovery,
        reason: 'invalid_attack_payload',
      },
    ]);
  });

  it('extrapolates alerts without sourceAttachmentId when attackAttachmentsEnabled is false', async () => {
    const search = jest.fn();
    const addAlertCandidates = jest.fn();
    const translator = createAttackDiscoveryChatTranslator({ attackAttachmentsEnabled: false });

    const result = await translator.translate(
      [
        {
          id: 'ab-1',
          type: SecurityAgentBuilderAttachments.attackDiscovery,
          data: {
            id: 'attack-1',
            title: 'Attack title',
            alert_ids: ['alert-1'],
          },
        },
      ],
      makeCtx(search, addAlertCandidates)
    );

    expect(search).not.toHaveBeenCalled();
    expect(result.attachments).toEqual([]);
    expect(result.skipped).toEqual([
      {
        id: 'ab-1',
        type: SecurityAgentBuilderAttachments.attackDiscovery,
        reason: 'attack_attachments_disabled_alerts_extrapolated',
      },
    ]);
    expect(addAlertCandidates).toHaveBeenCalledWith([{ id: 'alert-1' }]);
  });
});
