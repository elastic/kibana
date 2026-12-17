/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { SECURITY_ENTITY_ATTACHMENT_TYPE, SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  EntityAttachmentPayloadSchema,
  MAX_ENTITY_ATTACHMENT_ID_LENGTH,
  MAX_ENTITY_NAME_LENGTH,
  MAX_ENTITY_RISK_LEVEL_LENGTH,
} from '../../../../common/cases/attachments/entity';
import { ENTITY_STORE_INDEX_PATTERN } from '../../../../common/entity_analytics/entity_store/constants';
import { createEntityChatTranslator } from './entity_translator';

const makeCtx = (search = jest.fn()) => ({
  request: {} as KibanaRequest,
  spaceId: 'default',
  esClient: { search } as unknown as ElasticsearchClient,
  logger: loggingSystemMock.createLogger(),
  conversationId: 'conv-1',
  addAlertCandidates: jest.fn(),
});

describe('createEntityChatTranslator', () => {
  it('truncates entityName and riskLevel, clamps riskScore, and omits non-finite riskScore so output matches EntityAttachmentPayloadSchema', async () => {
    const search = jest.fn();
    const translator = createEntityChatTranslator({ entityAttachmentsEnabled: true });

    const result = await translator.translate(
      [
        {
          id: 'att-1',
          type: SecurityAgentBuilderAttachments.entity,
          data: {
            entities: [
              {
                identifierType: 'user',
                identifier: 'u'.repeat(MAX_ENTITY_NAME_LENGTH + 40),
                entityStoreId: 'user:alice',
                riskStats: {
                  calculated_score_norm: 135,
                  calculated_level: `  ${'L'.repeat(MAX_ENTITY_RISK_LEVEL_LENGTH + 15)}  `,
                },
              },
              {
                identifierType: 'host',
                identifier: 'web-01',
                entityStoreId: 'host:web-01',
                riskStats: {
                  calculated_score_norm: -12,
                  calculated_level: '   ',
                },
              },
              {
                identifierType: 'service',
                identifier: 'auth-svc',
                entityStoreId: 'service:auth-svc',
                riskStats: {
                  calculated_score_norm: Number.NaN,
                  calculated_level: 'High',
                },
              },
              {
                identifierType: 'unknown_type',
                identifier: 'ignored',
                entityStoreId: 'unknown:ignored',
              },
            ],
          },
        },
      ],
      makeCtx(search)
    );

    expect(search).not.toHaveBeenCalled();
    expect(result.attachments).toEqual([
      {
        type: SECURITY_ENTITY_ATTACHMENT_TYPE,
        attachmentId: 'user:alice',
        metadata: {
          entityName: 'u'.repeat(MAX_ENTITY_NAME_LENGTH),
          entityType: 'user',
          index: ENTITY_STORE_INDEX_PATTERN,
          riskScore: 100,
          riskLevel: 'L'.repeat(MAX_ENTITY_RISK_LEVEL_LENGTH),
        },
      },
      {
        type: SECURITY_ENTITY_ATTACHMENT_TYPE,
        attachmentId: 'host:web-01',
        metadata: {
          entityName: 'web-01',
          entityType: 'host',
          index: ENTITY_STORE_INDEX_PATTERN,
          riskScore: 0,
        },
      },
      {
        type: SECURITY_ENTITY_ATTACHMENT_TYPE,
        attachmentId: 'service:auth-svc',
        metadata: {
          entityName: 'auth-svc',
          entityType: 'service',
          index: ENTITY_STORE_INDEX_PATTERN,
          riskLevel: 'High',
        },
      },
    ]);

    for (const attachment of result.attachments) {
      expect(
        EntityAttachmentPayloadSchema.safeParse({ ...attachment, owner: SECURITY_SOLUTION_OWNER })
          .success
      ).toBe(true);
    }
  });

  it('resolves legacy local users by user.name even when entity.name is a composite', async () => {
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              entity: { id: 'user:alice@web-01@local', type: 'user', name: 'alice@web-01' },
              user: { name: 'alice' },
            },
          },
        ],
      },
    });
    const translator = createEntityChatTranslator({ entityAttachmentsEnabled: true });
    const result = await translator.translate(
      [
        {
          id: 'att-user',
          type: SecurityAgentBuilderAttachments.entity,
          data: { identifierType: 'user', identifier: 'alice' },
        },
      ],
      makeCtx(search)
    );

    expect(search.mock.calls[0][0].query.bool.should[0].bool.filter).toEqual([
      { term: { 'entity.type': 'user' } },
      { term: { 'user.name': 'alice' } },
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]).toEqual(
      expect.objectContaining({ attachmentId: 'user:alice@web-01@local' })
    );
  });

  it('resolves legacy hosts whose host.name is multi-valued by either name', async () => {
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              entity: { id: 'host:new-name', type: 'host' },
              host: { name: ['old-name', 'new-name'] },
            },
          },
        ],
      },
    });
    const translator = createEntityChatTranslator({ entityAttachmentsEnabled: true });
    const result = await translator.translate(
      [
        {
          id: 'att-host',
          type: SecurityAgentBuilderAttachments.entity,
          data: { identifierType: 'host', identifier: 'old-name' },
        },
      ],
      makeCtx(search)
    );

    expect(result.skipped).toEqual([]);
    expect(result.attachments).toEqual([
      expect.objectContaining({ attachmentId: 'host:new-name' }),
    ]);
  });

  it('resolves missing entityStoreIds in batches of 50 and skips entities with oversized ids', async () => {
    const search = jest.fn().mockImplementation(async ({ query }) => ({
      hits: {
        hits: query.bool.should.map(
          (clause: { bool: { filter: Array<{ term: Record<string, string> }> } }) => {
            const type = clause.bool.filter[0].term['entity.type'];
            const name = clause.bool.filter[1].term['host.name'];
            return {
              _source: {
                entity: {
                  id:
                    name === 'oversized-id-host'
                      ? 'e'.repeat(MAX_ENTITY_ATTACHMENT_ID_LENGTH + 1)
                      : `${type}:${name}`,
                  type,
                },
                host: { name },
              },
            };
          }
        ),
      },
    }));

    const entities = [
      ...Array.from({ length: 55 }, (_, i) => ({
        identifierType: 'host',
        identifier: `host-${i}`,
      })),
      {
        identifierType: 'host',
        identifier: 'oversized-id-host',
      },
    ];

    const translator = createEntityChatTranslator({ entityAttachmentsEnabled: true });
    const result = await translator.translate(
      [
        {
          id: 'att-batch',
          type: SecurityAgentBuilderAttachments.entity,
          data: { entities },
        },
      ],
      makeCtx(search)
    );

    expect(search).toHaveBeenCalledTimes(2);
    // Resolves against the current space's latest-entities alias only, not `.entities.*`.
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'entities-latest-default' })
    );
    expect(result.attachments).toHaveLength(55);
    expect(result.skipped).toEqual([
      {
        id: 'att-batch',
        type: SecurityAgentBuilderAttachments.entity,
        reason: 'missing_entity_store_id',
      },
    ]);
  });

  it('skips all attachments when entityAttachmentsEnabled is false', async () => {
    const search = jest.fn();
    const translator = createEntityChatTranslator({ entityAttachmentsEnabled: false });

    const result = await translator.translate(
      [
        {
          id: 'att-disabled',
          type: SecurityAgentBuilderAttachments.entity,
          data: { identifierType: 'user', identifier: 'alice', entityStoreId: 'user:alice' },
        },
      ],
      makeCtx(search)
    );

    expect(search).not.toHaveBeenCalled();
    expect(result.attachments).toEqual([]);
    expect(result.skipped).toEqual([
      {
        id: 'att-disabled',
        type: SecurityAgentBuilderAttachments.entity,
        reason: 'entity_attachments_disabled',
      },
    ]);
  });
});
