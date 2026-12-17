/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import type { ConversationWithPermissions } from '@kbn/agent-builder-common';
import {
  CHAT_ATTACHMENT_TYPE,
  DASHBOARD_ATTACHMENT_TYPE,
  MAX_TITLE_LENGTH,
  SECURITY_ALERT_ATTACHMENT_TYPE,
} from '../../../common/constants';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
} from '../../../common/types/domain/attachment/chat/v2';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import { ChatAttachmentTranslatorRegistry } from '../../attachment_framework/chat_attachment_translator_registry';
import { registerPlatformChatAttachmentTranslators } from '../../attachment_framework/chat_translators/platform_translators';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import type { CasesClientArgs } from '../types';
import { expandChatAttachmentsOnWrite } from './expand_chat_attachments';

const makeConversation = (): ConversationWithPermissions =>
  ({
    id: 'conv-1',
    title: 'Suspicious login investigation',
    agent_id: 'alertzero-agent',
    template_id: 'investigation',
    attachments: [
      {
        id: 'att-dash',
        type: 'platform.dashboard.dashboard_state',
        active: true,
        current_version: 1,
        versions: [{ version: 1, data: { dashboardId: 'dash-1', title: 'Auth Dashboard' } }],
      },
      {
        id: 'att-subj',
        type: 'investigation_subject',
        active: true,
        current_version: 1,
        versions: [
          {
            version: 1,
            data: { subjectType: 'alert', subjectId: 'alert-1' },
          },
        ],
      },
    ],
  }) as unknown as ConversationWithPermissions;

const makeClientArgs = ({
  conversation,
  registeredTypes = [
    CHAT_ATTACHMENT_TYPE,
    DASHBOARD_ATTACHMENT_TYPE,
    SECURITY_ALERT_ATTACHMENT_TYPE,
  ],
  getError,
  getScopedClientError,
}: {
  conversation?: ConversationWithPermissions;
  registeredTypes?: string[];
  getError?: Error;
  getScopedClientError?: Error;
} = {}): CasesClientArgs => {
  const translatorRegistry = new ChatAttachmentTranslatorRegistry();
  registerPlatformChatAttachmentTranslators(translatorRegistry);
  translatorRegistry.registerAlertFinalizer(async (candidates) => ({
    attachments: [
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: candidates.map((c) => c.id),
        metadata: { index: candidates.map(() => '.alerts-security.alerts-default') },
      },
    ],
    truncatedCount: 0,
  }));

  const getConversation = getError
    ? jest.fn().mockRejectedValue(getError)
    : jest.fn().mockResolvedValue(conversation ?? makeConversation());

  const agentBuilderStart = {
    conversations: {
      getScopedClient: getScopedClientError
        ? jest.fn().mockRejectedValue(getScopedClientError)
        : jest.fn().mockResolvedValue({ get: getConversation }),
    },
  } as unknown as AgentBuilderPluginStart;

  const typeSet = new Set(registeredTypes);
  const unifiedAttachmentTypeRegistry = {
    has: (id: string) => typeSet.has(id),
  } as unknown as UnifiedAttachmentTypeRegistry;

  return {
    agentBuilderStart,
    chatAttachmentTranslatorRegistry: translatorRegistry,
    esClient: {} as ElasticsearchClient,
    logger: loggingSystemMock.createLogger(),
    request: {} as KibanaRequest,
    spaceId: 'default',
    unifiedAttachmentTypeRegistry,
  } as unknown as CasesClientArgs;
};

describe('expandChatAttachmentsOnWrite', () => {
  it('enriches chat metadata and expands all supported registered attachments by default', async () => {
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs(),
    });

    expect(result).toEqual([
      {
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'conv-1',
        metadata: {
          title: 'Suspicious login investigation',
          agentId: 'alertzero-agent',
          templateId: 'investigation',
        },
      },
      {
        type: DASHBOARD_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'dash-1',
        metadata: { title: 'Auth Dashboard', soType: 'dashboard' },
      },
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: ['alert-1'],
        metadata: { index: ['.alerts-security.alerts-default'] },
      },
    ]);
  });

  it('expands only alerts when expansionMode is alerts_only', async () => {
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs(),
      expansionMode: 'alerts_only',
    });

    expect(result).toEqual([
      {
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'conv-1',
        metadata: {
          title: 'Suspicious login investigation',
          agentId: 'alertzero-agent',
          templateId: 'investigation',
        },
      },
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: ['alert-1'],
        metadata: { index: ['.alerts-security.alerts-default'] },
      },
    ]);
  });

  it('filters out expanded attachments whose type is not registered in unifiedAttachmentTypeRegistry', async () => {
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'cases', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs({
        registeredTypes: [CHAT_ATTACHMENT_TYPE, DASHBOARD_ATTACHMENT_TYPE],
      }),
    });

    expect(result.map((item) => item.type)).toEqual([
      CHAT_ATTACHMENT_TYPE,
      DASHBOARD_ATTACHMENT_TYPE,
    ]);
  });

  it('filters out expanded attachments not allowed for the case owner even when registered', async () => {
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'cases', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs({
        registeredTypes: [
          CHAT_ATTACHMENT_TYPE,
          DASHBOARD_ATTACHMENT_TYPE,
          SECURITY_ALERT_ATTACHMENT_TYPE,
        ],
      }),
    });

    expect(result.map((item) => item.type)).toEqual([
      CHAT_ATTACHMENT_TYPE,
      DASHBOARD_ATTACHMENT_TYPE,
    ]);
  });

  it('truncates oversized client chat metadata and preserves server metadata when client fields are undefined or blank', async () => {
    const oversizedTitle = 'x'.repeat(MAX_TITLE_LENGTH + 50);
    const oversizedAgentId = 'a'.repeat(MAX_CHAT_AGENT_ID_LENGTH + 20);
    const input: UnifiedAttachmentPayload[] = [
      {
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'conv-1',
        metadata: {
          title: oversizedTitle,
          agentId: oversizedAgentId,
          templateId: '   ',
        },
      },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs(),
    });

    expect(result[0]).toEqual({
      type: CHAT_ATTACHMENT_TYPE,
      owner: 'securitySolution',
      attachmentId: 'conv-1',
      metadata: {
        title: 'x'.repeat(MAX_TITLE_LENGTH),
        agentId: 'a'.repeat(MAX_CHAT_AGENT_ID_LENGTH),
        templateId: 'investigation',
      },
    });
    expect(
      (result[0] as { metadata?: { templateId?: string } }).metadata?.templateId?.length
    ).toBeLessThanOrEqual(MAX_CHAT_TEMPLATE_ID_LENGTH);
  });

  it('gracefully keeps the original chat attachment if creating the scoped client fails', async () => {
    const input: UnifiedAttachmentPayload[] = [
      {
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'conv-1',
      },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs({ getScopedClientError: new Error('Agent Builder unavailable') }),
    });

    expect(result).toEqual(input);
  });

  it('gracefully keeps the original chat attachment if fetching the conversation fails', async () => {
    const input: UnifiedAttachmentPayload[] = [
      {
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
        attachmentId: 'conv-missing',
        metadata: { title: 'Fallback title' },
      },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs({ getError: new Error('Not found') }),
    });

    expect(result).toEqual(input);
  });
});
