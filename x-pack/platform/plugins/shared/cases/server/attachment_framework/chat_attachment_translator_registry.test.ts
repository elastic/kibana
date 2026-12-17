/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ConversationWithPermissions } from '@kbn/agent-builder-common';
import {
  CHAT_ATTACHMENT_TYPE,
  DASHBOARD_ATTACHMENT_TYPE,
  DASHBOARD_SO_TYPE,
  DISCOVER_SESSION_ATTACHMENT_TYPE,
  DISCOVER_SESSION_SO_TYPE,
  MAX_BULK_CREATE_ATTACHMENTS,
  SECURITY_ALERT_ATTACHMENT_TYPE,
} from '../../common/constants';
import {
  ChatAttachmentTranslatorRegistry,
  formatConversationCaseDescription,
} from './chat_attachment_translator_registry';
import {
  registerPlatformChatAttachmentTranslators,
  platformChatAttachmentsTranslator,
} from './chat_translators/platform_translators';

const makeConversation = (
  overrides: Partial<ConversationWithPermissions> = {}
): ConversationWithPermissions =>
  ({
    id: 'conv-1',
    title: 'Suspicious credential access',
    agent_id: 'alertzero-agent',
    template_id: 'investigation',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    user: { username: 'elastic' },
    rounds: [],
    metadata: {
      summary: 'High-confidence credential dumping investigation.',
      description: 'LSASS memory read observed on host web-01.',
      assignees: ['u-1', 'u-2', 'u-1'],
    },
    attachments: [],
    ...overrides,
  }) as unknown as ConversationWithPermissions;

const makeTranslateArgs = (conversation: ConversationWithPermissions) => ({
  conversation,
  request: {} as never,
  spaceId: 'default',
  esClient: {} as never,
  logger: loggingSystemMock.createLogger(),
});

describe('ChatAttachmentTranslatorRegistry', () => {
  it('always prepends the chat attachment and extracts conversation metadata', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();

    const result = await registry.translateConversation(makeTranslateArgs(makeConversation()));

    expect(result.conversation).toEqual({
      id: 'conv-1',
      title: 'Suspicious credential access',
      summary: 'High-confidence credential dumping investigation.',
      description: 'LSASS memory read observed on host web-01.',
      agentId: 'alertzero-agent',
      templateId: 'investigation',
      assignees: ['u-1', 'u-2'],
    });
    expect(result.attachments).toEqual([
      {
        type: CHAT_ATTACHMENT_TYPE,
        attachmentId: 'conv-1',
        metadata: {
          title: 'Suspicious credential access',
          agentId: 'alertzero-agent',
          templateId: 'investigation',
        },
      },
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.truncatedAlertsCount).toBe(0);
  });

  it('skips inactive, hidden, and excluded attachment types', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    const translatorSpy = jest.fn(async () => ({ attachments: [] }));
    registry.registerTranslator({
      id: 'test-translator',
      supportedTypes: ['screen_context', 'custom.type'],
      translate: translatorSpy,
    });

    const result = await registry.translateConversation(
      makeTranslateArgs(
        makeConversation({
          attachments: [
            {
              id: 'att-excluded',
              type: 'screen_context',
              active: true,
              versions: [{ version: 1, data: {} }],
            },
            {
              id: 'att-routing',
              type: 'nightshift.notification_routing',
              active: true,
              versions: [{ version: 1, data: {} }],
            },
            {
              id: 'att-inactive',
              type: 'custom.type',
              active: false,
              versions: [{ version: 1, data: {} }],
            },
            {
              id: 'att-hidden',
              type: 'custom.type',
              active: true,
              hidden: true,
              versions: [{ version: 1, data: {} }],
            },
            {
              id: 'att-unknown',
              type: 'unregistered.type',
              active: true,
              versions: [{ version: 1, data: {} }],
            },
          ] as never,
        })
      )
    );

    expect(translatorSpy).not.toHaveBeenCalled();
    expect(result.attachments).toHaveLength(1);
    expect(result.skipped).toEqual([
      { id: 'att-excluded', type: 'screen_context', reason: 'excluded' },
      { id: 'att-routing', type: 'nightshift.notification_routing', reason: 'excluded' },
      { id: 'att-inactive', type: 'custom.type', reason: 'inactive' },
      { id: 'att-hidden', type: 'custom.type', reason: 'hidden' },
      { id: 'att-unknown', type: 'unregistered.type', reason: 'unsupported_type' },
    ]);
  });

  it('translates discover.session and platform.dashboard.dashboard_state attachments', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registry.registerTranslator(platformChatAttachmentsTranslator);

    const result = await registry.translateConversation(
      makeTranslateArgs(
        makeConversation({
          attachments: [
            {
              id: 'disc-1',
              type: 'discover.session',
              origin: 'session-abc',
              active: true,
              current_version: 1,
              versions: [
                {
                  version: 1,
                  data: {
                    title: 'Auth failures query',
                    tabs: [],
                  },
                },
              ],
            },
            {
              id: 'dash-1',
              type: 'platform.dashboard.dashboard_state',
              origin: 'dashboard-xyz',
              active: true,
              current_version: 1,
              versions: [
                {
                  version: 1,
                  data: {
                    title: 'SOC overview',
                  },
                },
              ],
            },
            {
              id: 'dash-unsaved',
              type: 'platform.dashboard.dashboard_state',
              active: true,
              current_version: 1,
              versions: [{ version: 1, data: { title: 'Unsaved dashboard' } }],
            },
          ] as never,
        })
      )
    );

    expect(result.attachments).toEqual([
      expect.objectContaining({ type: CHAT_ATTACHMENT_TYPE, attachmentId: 'conv-1' }),
      {
        type: DISCOVER_SESSION_ATTACHMENT_TYPE,
        attachmentId: 'session-abc',
        metadata: { title: 'Auth failures query', soType: DISCOVER_SESSION_SO_TYPE },
      },
      {
        type: DASHBOARD_ATTACHMENT_TYPE,
        attachmentId: 'dashboard-xyz',
        metadata: { title: 'SOC overview', soType: DASHBOARD_SO_TYPE },
      },
    ]);
    expect(result.skipped).toEqual([
      {
        id: 'dash-unsaved',
        type: 'platform.dashboard.dashboard_state',
        reason: 'missing_saved_object_id',
      },
    ]);
  });

  it('collects alert candidates across translators and runs the alert finalizer once', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registry.registerTranslator({
      id: 'source-a',
      supportedTypes: ['type.a'],
      translate: async (_items, ctx) => {
        ctx.addAlertCandidates([{ id: 'alert-1' }]);
        return { attachments: [] };
      },
    });
    registry.registerTranslator({
      id: 'source-b',
      supportedTypes: ['type.b'],
      translate: async (_items, ctx) => {
        ctx.addAlertCandidates([{ id: 'alert-2' }]);
        return { attachments: [] };
      },
    });
    const finalizer = jest.fn(async (candidates) => ({
      attachments: [
        {
          type: SECURITY_ALERT_ATTACHMENT_TYPE,
          attachmentId: candidates.map((c: { id: string }) => c.id),
          metadata: { index: '.alerts-security.alerts-default' },
        },
      ],
      truncatedCount: 3,
    }));
    registry.registerAlertFinalizer(finalizer);

    const result = await registry.translateConversation(
      makeTranslateArgs(
        makeConversation({
          attachments: [
            { id: 'a1', type: 'type.a', active: true, versions: [{ version: 1, data: {} }] },
            { id: 'b1', type: 'type.b', active: true, versions: [{ version: 1, data: {} }] },
          ] as never,
        })
      )
    );

    expect(finalizer).toHaveBeenCalledTimes(1);
    expect(finalizer.mock.calls[0][0]).toEqual([{ id: 'alert-1' }, { id: 'alert-2' }]);
    expect(result.truncatedAlertsCount).toBe(3);
    expect(result.attachments).toHaveLength(2);
    expect(result.attachments[1]).toEqual({
      type: SECURITY_ALERT_ATTACHMENT_TYPE,
      attachmentId: ['alert-1', 'alert-2'],
      metadata: { index: '.alerts-security.alerts-default' },
    });
  });

  it('caps emitted attachments at MAX_BULK_CREATE_ATTACHMENTS', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registry.registerTranslator({
      id: 'many-items',
      supportedTypes: ['custom.many'],
      translate: async () => ({
        attachments: Array.from({ length: MAX_BULK_CREATE_ATTACHMENTS + 5 }, (_, i) => ({
          type: DASHBOARD_ATTACHMENT_TYPE,
          attachmentId: `dash-${i}`,
        })),
      }),
    });

    const result = await registry.translateConversation(
      makeTranslateArgs(
        makeConversation({
          attachments: [
            { id: 'm1', type: 'custom.many', active: true, versions: [{ version: 1, data: {} }] },
          ] as never,
        })
      )
    );

    expect(result.attachments).toHaveLength(MAX_BULK_CREATE_ATTACHMENTS);
    expect(result.attachments[0].type).toBe(CHAT_ATTACHMENT_TYPE);
  });

  it('keeps only the chat link and alerts (stripping sourceAttachmentId) when expansionMode is alerts_only', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registerPlatformChatAttachmentTranslators(registry);
    registry.registerTranslator({
      id: 'attack-with-alerts',
      supportedTypes: ['security.attack_discovery'],
      translate: async (_items, ctx) => {
        ctx.addAlertCandidates([{ id: 'alert-from-attack', sourceAttachmentId: 'attack-1' }]);
        return {
          attachments: [
            {
              type: 'security.attack',
              attachmentId: 'attack-1',
            },
          ],
        };
      },
    });
    const finalizer = jest.fn(async (candidates) => ({
      attachments: [
        {
          type: SECURITY_ALERT_ATTACHMENT_TYPE,
          attachmentId: candidates.map((c: { id: string }) => c.id),
          metadata: { index: '.alerts-security.alerts-default' },
        },
      ],
      truncatedCount: 0,
    }));
    registry.registerAlertFinalizer(finalizer);

    const result = await registry.translateConversation({
      ...makeTranslateArgs(
        makeConversation({
          attachments: [
            {
              id: 'dash-1',
              type: 'platform.dashboard.dashboard_state',
              active: true,
              current_version: 1,
              versions: [{ version: 1, data: { dashboardId: 'dash-so-1', title: 'Dash' } }],
            },
            {
              id: 'att-attack',
              type: 'security.attack_discovery',
              active: true,
              current_version: 1,
              versions: [{ version: 1, data: {} }],
            },
          ] as never,
        })
      ),
      expansionMode: 'alerts_only',
    });

    expect(finalizer.mock.calls[0][0]).toEqual([{ id: 'alert-from-attack' }]);
    expect(result.attachments.map((att) => att.type)).toEqual([
      CHAT_ATTACHMENT_TYPE,
      SECURITY_ALERT_ATTACHMENT_TYPE,
    ]);
  });

  it('strips metadata.sourceAttachmentIds on directly emitted alert attachments under alerts_only mode', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registry.registerTranslator({
      id: 'direct-alert-emitter',
      supportedTypes: ['custom.direct_alerts'],
      translate: async () => ({
        attachments: [
          {
            type: SECURITY_ALERT_ATTACHMENT_TYPE,
            attachmentId: ['alert-1'],
            metadata: {
              index: ['.alerts-security.alerts-default'],
              sourceAttachmentIds: ['attack-1'],
            },
          },
          {
            type: SECURITY_ALERT_ATTACHMENT_TYPE,
            attachmentId: ['alert-2'],
            metadata: {
              sourceAttachmentIds: ['attack-2'],
            },
          },
        ],
      }),
    });

    const result = await registry.translateConversation({
      ...makeTranslateArgs(
        makeConversation({
          attachments: [
            {
              id: 'da-1',
              type: 'custom.direct_alerts',
              active: true,
              versions: [{ version: 1, data: {} }],
            },
          ] as never,
        })
      ),
      expansionMode: 'alerts_only',
    });

    expect(result.attachments).toEqual([
      expect.objectContaining({ type: CHAT_ATTACHMENT_TYPE }),
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: ['alert-1'],
        metadata: { index: ['.alerts-security.alerts-default'] },
      },
      {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: ['alert-2'],
      },
    ]);
  });

  it('trims and deduplicates conversation assignee UIDs', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();

    const result = await registry.translateConversation({
      ...makeTranslateArgs(
        makeConversation({
          metadata: {
            assignees: [' user-1 ', 'user-1', '  ', 'user-2'],
          },
        })
      ),
      expansionMode: 'none',
    });

    expect(result.conversation.assignees).toEqual(['user-1', 'user-2']);
  });

  it('emits only the chat attachment when expansionMode is none', async () => {
    const registry = new ChatAttachmentTranslatorRegistry();
    registerPlatformChatAttachmentTranslators(registry);

    const result = await registry.translateConversation({
      ...makeTranslateArgs(
        makeConversation({
          attachments: [
            {
              id: 'dash-1',
              type: 'platform.dashboard.dashboard_state',
              active: true,
              versions: [{ version: 1, data: { dashboardId: 'dash-so-1', title: 'Dash' } }],
            },
          ] as never,
        })
      ),
      expansionMode: 'none',
    });

    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0].type).toBe(CHAT_ATTACHMENT_TYPE);
  });
});

describe('formatConversationCaseDescription', () => {
  it('combines distinct summary and description, deduplicates equal values, and handles missing fields', () => {
    expect(
      formatConversationCaseDescription({ summary: 'Short summary', description: 'Long details' })
    ).toBe('### Summary\n\nShort summary\n\n### Description\n\nLong details');
    expect(formatConversationCaseDescription({ summary: 'Same', description: 'Same' })).toBe(
      'Same'
    );
    expect(formatConversationCaseDescription({ summary: 'Only summary' })).toBe('Only summary');
    expect(formatConversationCaseDescription({ description: 'Only desc' })).toBe('Only desc');
    expect(formatConversationCaseDescription({ summary: '  ', description: '' })).toBeUndefined();
  });

  describe('registration', () => {
    const translator = (id: string, supportedTypes: string[]) => ({
      id,
      supportedTypes,
      translate: async () => ({ attachments: [] }),
    });

    it('throws when two translators claim the same attachment type', () => {
      const registry = new ChatAttachmentTranslatorRegistry();
      registry.registerTranslator(translator('first', ['a', 'b']));

      expect(() => registry.registerTranslator(translator('second', ['c', 'b']))).toThrow(
        /'b' is already handled by translator 'first'/
      );
    });

    it('does not partially register a translator that is rejected', () => {
      const registry = new ChatAttachmentTranslatorRegistry();
      registry.registerTranslator(translator('first', ['b']));
      expect(() => registry.registerTranslator(translator('second', ['c', 'b']))).toThrow();

      expect(() => registry.registerTranslator(translator('third', ['c']))).not.toThrow();
    });

    it('throws when a second alert finalizer is registered', () => {
      const registry = new ChatAttachmentTranslatorRegistry();
      registry.registerAlertFinalizer(async () => ({ attachments: [], truncatedCount: 0 }));

      expect(() =>
        registry.registerAlertFinalizer(async () => ({ attachments: [], truncatedCount: 0 }))
      ).toThrow(/already registered/);
    });
  });
});
