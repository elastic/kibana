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
        origin: 'dash-1',
        active: true,
        current_version: 1,
        versions: [{ version: 1, data: { title: 'Auth Dashboard' } }],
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
  hasAgentBuilderPrivilege,
}: {
  conversation?: ConversationWithPermissions;
  registeredTypes?: string[];
  getError?: Error;
  getScopedClientError?: Error;
  /** When defined, RBAC is enforced for the request and this is the privilege check result. */
  hasAgentBuilderPrivilege?: boolean;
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

  const securityStartPlugin = {
    authz: {
      mode: { useRbacForRequest: () => hasAgentBuilderPrivilege !== undefined },
      actions: { api: { get: (privilege: string) => `api:${privilege}` } },
      checkPrivilegesDynamicallyWithRequest: () => async () => ({
        hasAllRequested: hasAgentBuilderPrivilege === true,
      }),
    },
  };

  return {
    securityStartPlugin,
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

  it('does not load or expand the conversation without the Agent Builder read privilege', async () => {
    const clientArgs = makeClientArgs({ hasAgentBuilderPrivilege: false });
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({ attachments: input, clientArgs });

    expect(result).toEqual(input);
    expect(clientArgs.agentBuilderStart?.conversations.getScopedClient).not.toHaveBeenCalled();
  });

  it('expands the conversation when the Agent Builder read privilege is granted', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs({ hasAgentBuilderPrivilege: true }),
    });

    expect(result.length).toBeGreaterThan(1);
  });

  it('merges the live attachment state of the current conversation over the persisted one', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs(),
      liveChatAttachments: {
        conversationId: 'conv-1',
        attachments: [
          {
            id: 'att-dash',
            type: 'platform.dashboard.dashboard_state',
            origin: 'dash-1',
            active: true,
            current_version: 2,
            versions: [{ version: 2, data: { title: 'Renamed in this round' } }],
          },
          {
            id: 'att-new-dash',
            type: 'platform.dashboard.dashboard_state',
            origin: 'dash-2',
            active: true,
            current_version: 1,
            versions: [{ version: 1, data: { title: 'Created in this round' } }],
          },
        ] as never,
      },
    });

    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: DASHBOARD_ATTACHMENT_TYPE,
          attachmentId: 'dash-1',
          metadata: expect.objectContaining({ title: 'Renamed in this round' }),
        }),
        expect.objectContaining({ type: DASHBOARD_ATTACHMENT_TYPE, attachmentId: 'dash-2' }),
      ])
    );
  });

  it('ignores live attachments that belong to another conversation', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs(),
      liveChatAttachments: {
        conversationId: 'other-conv',
        attachments: [
          {
            id: 'att-new-dash',
            type: 'platform.dashboard.dashboard_state',
            origin: 'dash-2',
            active: true,
            current_version: 1,
            versions: [{ version: 1, data: { title: 'Other' } }],
          },
        ] as never,
      },
    });

    expect(result).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ attachmentId: 'dash-2' })])
    );
  });
});
