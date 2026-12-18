/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import {
  createConversationNotFoundError,
  createForbiddenError,
  type ConversationWithPermissions,
} from '@kbn/agent-builder-common';
import {
  CHAT_ATTACHMENT_TYPE,
  DASHBOARD_ATTACHMENT_TYPE,
  MAX_ALERTS_PER_CASE,
  MAX_TITLE_LENGTH,
  SECURITY_ALERT_ATTACHMENT_TYPE,
} from '../../../common/constants';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
} from '../../../common/types/domain/attachment/chat/v2';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import type { ChatAlertFinalizer } from '../../attachment_framework/chat_attachment_translator_registry';
import { ChatAttachmentTranslatorRegistry } from '../../attachment_framework/chat_attachment_translator_registry';
import { registerPlatformChatAttachmentTranslators } from '../../attachment_framework/chat_translators/platform_translators';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import type { CasesClientArgs } from '../types';
import { Operations } from '../../authorization';
import { expandChatAttachmentsOnWrite as expandOnWrite } from './expand_chat_attachments';

const CASE_ID = 'case-1';

const expandChatAttachmentsOnWrite = (
  args: Omit<Parameters<typeof expandOnWrite>[0], 'caseId' | 'operation'>
) => expandOnWrite({ caseId: CASE_ID, operation: Operations.bulkCreateAttachments, ...args });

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
  alreadyAttachedChatIds = [],
  alertsOnCase = 0,
  finalizerImpl,
  ensureAuthorized = jest.fn().mockResolvedValue(undefined),
}: {
  conversation?: ConversationWithPermissions;
  registeredTypes?: string[];
  getError?: Error;
  getScopedClientError?: Error;
  /** When defined, RBAC is enforced for the request and this is the privilege check result. */
  hasAgentBuilderPrivilege?: boolean;
  alreadyAttachedChatIds?: string[];
  /** Number of alerts that are already attached to the case. */
  alertsOnCase?: number;
  finalizerImpl?: ChatAlertFinalizer;
  ensureAuthorized?: jest.Mock;
} = {}): CasesClientArgs => {
  const translatorRegistry = new ChatAttachmentTranslatorRegistry();
  registerPlatformChatAttachmentTranslators(translatorRegistry);
  // Stand-in for the Security-owned `investigation_subject` translator.
  translatorRegistry.registerTranslator({
    id: 'test.investigation_subject',
    supportedTypes: ['investigation_subject'],
    translate: async (items, ctx) => {
      ctx.addAlertCandidates(
        items.map((item) => ({ id: (item.data as { subjectId: string }).subjectId }))
      );
      return { attachments: [] };
    },
  });
  translatorRegistry.registerAlertFinalizer(async (candidates, ctx) => finalizer(candidates, ctx));
  const finalizer =
    finalizerImpl ??
    (async (candidates) => ({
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
    authorization: { ensureAuthorized },
    services: {
      attachmentService: {
        getter: {
          getAttachedChatIds: jest.fn().mockResolvedValue(new Set(alreadyAttachedChatIds)),
          getAllAlertIds: jest
            .fn()
            .mockResolvedValue(new Set(Array.from({ length: alertsOnCase }, (_, i) => `a-${i}`))),
        },
      },
    },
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
  it('enriches chat metadata and expands all supported registered attachments when expansionMode is all', async () => {
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs: makeClientArgs(),
      expansionMode: 'all',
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
      expansionMode: 'all',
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
      expansionMode: 'all',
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

  it('only enriches metadata and does not expand children by default', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs(),
    });

    expect(result).toHaveLength(1);
    expect((result[0] as { metadata?: { title?: string } }).metadata?.title).toBe(
      'Suspicious login investigation'
    );
  });

  it('authorizes the chat owners before reading the conversation', async () => {
    const ensureAuthorized = jest.fn().mockRejectedValue(new Error('Unauthorized'));
    const clientArgs = makeClientArgs({ ensureAuthorized });

    await expect(
      expandChatAttachmentsOnWrite({
        attachments: [
          { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
        ],
        clientArgs,
      })
    ).rejects.toThrow('Unauthorized');

    expect(ensureAuthorized).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: Operations.bulkCreateAttachments,
        entities: [expect.objectContaining({ owner: 'securitySolution' })],
      })
    );
    expect(clientArgs.agentBuilderStart?.conversations.getScopedClient).not.toHaveBeenCalled();
  });

  it('rejects when creating the scoped client fails', async () => {
    await expect(
      expandChatAttachmentsOnWrite({
        attachments: [
          { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
        ],
        clientArgs: makeClientArgs({ getScopedClientError: new Error('Agent Builder down') }),
      })
    ).rejects.toMatchObject({ output: { statusCode: 502 } });
  });

  it('rejects with 404 when the conversation does not exist', async () => {
    await expect(
      expandChatAttachmentsOnWrite({
        attachments: [
          { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-missing' },
        ],
        clientArgs: makeClientArgs({
          getError: createConversationNotFoundError({ conversationId: 'conv-missing' }),
        }),
      })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });

  it('rejects with 403 when the conversation is not accessible', async () => {
    await expect(
      expandChatAttachmentsOnWrite({
        attachments: [
          { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
        ],
        clientArgs: makeClientArgs({ getError: createForbiddenError('nope') }),
      })
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
  });

  it('leaves the payloads untouched when Agent Builder is not installed', async () => {
    const clientArgs = { ...makeClientArgs(), agentBuilderStart: undefined } as CasesClientArgs;
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    expect(await expandChatAttachmentsOnWrite({ attachments: input, clientArgs })).toEqual(input);
  });

  it('does not read or expand a chat that is already attached to the case', async () => {
    const clientArgs = makeClientArgs({ alreadyAttachedChatIds: ['conv-1'] });
    const input: UnifiedAttachmentPayload[] = [
      { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
    ];

    const result = await expandChatAttachmentsOnWrite({
      attachments: input,
      clientArgs,
      expansionMode: 'all',
    });

    expect(result).toEqual(input);
  });

  it('rejects without the Agent Builder read privilege and never loads the conversation', async () => {
    const clientArgs = makeClientArgs({ hasAgentBuilderPrivilege: false });

    await expect(
      expandChatAttachmentsOnWrite({
        attachments: [
          { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
        ],
        clientArgs,
      })
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(clientArgs.agentBuilderStart?.conversations.getScopedClient).not.toHaveBeenCalled();
  });

  it('expands the conversation when the Agent Builder read privilege is granted', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs({ hasAgentBuilderPrivilege: true }),
      expansionMode: 'all',
    });

    expect(result.length).toBeGreaterThan(1);
  });

  it('merges the live attachment state of the current conversation over the persisted one', async () => {
    const result = await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      expansionMode: 'all',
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
      expansionMode: 'all',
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

  it('hands the finalizer only the alert budget that is left on the case', async () => {
    const finalizerImpl = jest.fn().mockResolvedValue({ attachments: [], truncatedCount: 0 });

    await expandChatAttachmentsOnWrite({
      attachments: [
        { type: CHAT_ATTACHMENT_TYPE, owner: 'securitySolution', attachmentId: 'conv-1' },
      ],
      clientArgs: makeClientArgs({ alertsOnCase: 3, finalizerImpl }),
      expansionMode: 'all',
    });

    expect(finalizerImpl).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'alert-1' })],
      expect.objectContaining({ maxAlerts: MAX_ALERTS_PER_CASE - 3 })
    );
  });

  it('does not resolve alerts for a case whose owner does not support them', async () => {
    const finalizerImpl = jest.fn();

    const result = await expandChatAttachmentsOnWrite({
      attachments: [{ type: CHAT_ATTACHMENT_TYPE, owner: 'observability', attachmentId: 'conv-1' }],
      clientArgs: makeClientArgs({ finalizerImpl }),
      expansionMode: 'all',
    });

    expect(finalizerImpl).not.toHaveBeenCalled();
    expect(result.some((item) => item.type === SECURITY_ALERT_ATTACHMENT_TYPE)).toBe(false);
  });
});
