/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { BehaviorSubject, Subject } from 'rxjs';
import { ChatEventType } from '@kbn/agent-builder-common';
import type { ActiveConversation, BrowserChatEvent } from '@kbn/agent-builder-browser/events';
import { STREAMS_UNIT_DRAFT_UI_EVENT } from '@kbn/streams-plugin/common';
import type { UnitDraftUiEventData } from '@kbn/streams-plugin/common';
import { otlpUnit as current, storedLogsUnit } from './__fixtures__/unit_fixtures';
import { useUnitCopilot } from './use_unit_copilot';
import type { UseUnitCopilotParams } from './use_unit_copilot';

const mockUseKibana = jest.fn();
jest.mock('../../../../../hooks/use_kibana', () => ({
  useKibana: () => mockUseKibana(),
}));

const draft: UnitDraftUiEventData = {
  unit_id: 'default',
  summary: 'Stores the OTLP logs in a new index.',
  needs_setup: [],
  based_on: current.unit,
  unit: storedLogsUnit,
};

const draftEvent = (data: UnitDraftUiEventData): BrowserChatEvent =>
  ({
    type: ChatEventType.toolUi,
    data: {
      tool_id: 'platform.streams.design_unit',
      tool_call_id: 'call-1',
      custom_event: STREAMS_UNIT_DRAFT_UI_EVENT,
      data,
    },
  }) as BrowserChatEvent;

const setup = ({
  access = { hasRequiredLicense: true, hasLlmConnector: true },
  canShowChat = true,
  params = {},
}: {
  access?: { hasRequiredLicense: boolean; hasLlmConnector: boolean };
  canShowChat?: boolean;
  params?: Partial<UseUnitCopilotParams>;
} = {}) => {
  const activeConversation$ = new BehaviorSubject<ActiveConversation | null>({ id: 'conv-1' });
  const chatEvents: Record<string, Subject<BrowserChatEvent>> = {};
  const chatEventsOf = (conversationId: string) =>
    (chatEvents[conversationId] ??= new Subject<BrowserChatEvent>());
  const uiDefinitions = new Map<string, unknown>();
  const agentBuilder = {
    getAgentBuilderAccess: jest.fn().mockResolvedValue(access),
    setChatConfig: jest.fn(),
    clearChatConfig: jest.fn(),
    addAttachment: jest.fn(),
    removeAttachment: jest.fn(),
    openChat: jest.fn(),
    attachments: {
      getAttachmentUiDefinition: (type: string) => uiDefinitions.get(type),
      addAttachmentType: jest.fn((type: string, definition: unknown) => {
        uiDefinitions.set(type, definition);
      }),
    },
    events: {
      ui: { activeConversation$ },
      getChatEvents$: (conversationId: string) => chatEventsOf(conversationId).asObservable(),
    },
  };
  const toasts = { addSuccess: jest.fn(), addWarning: jest.fn() };
  mockUseKibana.mockReturnValue({
    core: {
      application: { capabilities: { agentBuilder: { show: canShowChat } } },
      notifications: { toasts },
    },
    dependencies: { start: { agentBuilder } },
  });

  const stageDraft = jest.fn();
  const canStage = jest.fn().mockReturnValue(true);
  const initialProps: UseUnitCopilotParams = {
    unitId: 'default',
    unit: current,
    hasUnsavedChanges: false,
    readOnly: false,
    isReady: true,
    canStage,
    stageDraft,
    ...params,
  };
  const view = renderHook((props: UseUnitCopilotParams) => useUnitCopilot(props), {
    initialProps,
  });
  const emit = (data: UnitDraftUiEventData, conversationId = 'conv-1') =>
    act(() => chatEventsOf(conversationId).next(draftEvent(data)));

  return {
    ...view,
    initialProps,
    agentBuilder,
    toasts,
    stageDraft,
    canStage,
    emit,
    activeConversation$,
  };
};

const whenAvailable = async (result: { current: { isAvailable: boolean } }) =>
  waitFor(() => expect(result.current.isAvailable).toBe(true));

describe('useUnitCopilot', () => {
  it('shares the unit on the Map with the chat', async () => {
    const { result, agentBuilder } = setup({ params: { hasUnsavedChanges: true } });
    await whenAvailable(result);

    expect(agentBuilder.setChatConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionTag: 'streams-map:default',
        attachments: [
          {
            id: 'streams-unit-default',
            type: 'streams.unit',
            data: {
              unit_id: 'default',
              unit: current.unit,
              has_unsaved_changes: true,
              can_edit: true,
            },
          },
        ],
      })
    );
    expect(agentBuilder.attachments.addAttachmentType).toHaveBeenCalledTimes(1);
  });

  it('keeps the chat at what the Map shows', async () => {
    const { result, rerender, initialProps, agentBuilder } = setup();
    await whenAvailable(result);

    rerender({ ...initialProps, unit: { ...current, unit: draft.unit }, hasUnsavedChanges: true });

    expect(agentBuilder.setChatConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        attachments: [
          expect.objectContaining({
            data: expect.objectContaining({ unit: draft.unit, has_unsaved_changes: true }),
          }),
        ],
      })
    );
    expect(agentBuilder.attachments.addAttachmentType).toHaveBeenCalledTimes(1);
  });

  it('stages a draft for this unit as an unsaved edit', async () => {
    const { result, emit, stageDraft, toasts } = setup();
    await whenAvailable(result);

    emit(draft);

    expect(stageDraft).toHaveBeenCalledTimes(1);
    expect(stageDraft).toHaveBeenCalledWith({ unit: draft.unit, ui_metadata: {} });
    expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
  });

  it('does not stage while the Map saves, and says so', async () => {
    const { result, emit, stageDraft, canStage, toasts } = setup();
    await whenAvailable(result);
    canStage.mockReturnValue(false);

    emit(draft);

    expect(stageDraft).not.toHaveBeenCalled();
    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
  });

  it('follows the conversation the chat shows', async () => {
    const { result, emit, stageDraft, activeConversation$ } = setup();
    await whenAvailable(result);

    emit(draft, 'conv-2');
    expect(stageDraft).not.toHaveBeenCalled();

    act(() => activeConversation$.next({ id: 'conv-2' }));
    emit(draft, 'conv-2');
    expect(stageDraft).toHaveBeenCalledTimes(1);
  });

  it('attaches the Map again to a conversation that does not hold what it shows', async () => {
    const { result, agentBuilder, activeConversation$ } = setup();
    await whenAvailable(result);
    const attachment = {
      id: 'streams-unit-default',
      type: 'streams.unit',
      data: { unit_id: 'default', unit: current.unit, has_unsaved_changes: false, can_edit: true },
    };
    const holding = (unit: typeof current.unit) =>
      ({
        id: 'conv-1',
        conversation: {
          attachments: [
            {
              id: attachment.id,
              type: attachment.type,
              current_version: 1,
              versions: [{ version: 1, data: { ...attachment.data, unit } }],
            },
          ],
        },
      }) as unknown as ActiveConversation;

    // The conversation is still loading, so what it holds is not known yet.
    expect(agentBuilder.addAttachment).not.toHaveBeenCalled();

    act(() => activeConversation$.next(holding(current.unit)));
    expect(agentBuilder.addAttachment).not.toHaveBeenCalled();

    // The user deleted the conversation or started another, which begins without the Map.
    act(() => activeConversation$.next({ id: undefined }));
    expect(agentBuilder.addAttachment).toHaveBeenCalledTimes(1);
    expect(agentBuilder.addAttachment).toHaveBeenLastCalledWith(attachment);

    // The chat dropped an edit made on the Map while a round ran.
    act(() => activeConversation$.next(holding(storedLogsUnit)));
    expect(agentBuilder.addAttachment).toHaveBeenCalledTimes(2);
  });

  it('opens a new conversation with a question that is sent at once', async () => {
    const { result, agentBuilder } = setup();
    await whenAvailable(result);

    act(() => result.current.ask({ message: 'Explain the source "OTLP".', send: true }));

    expect(agentBuilder.openChat).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionTag: 'streams-map:default',
        attachments: [expect.objectContaining({ id: 'streams-unit-default' })],
        newConversation: true,
        initialMessage: 'Explain the source "OTLP".',
        autoSendInitialMessage: true,
      })
    );
  });

  it('takes the unit out of the chat when the Map goes away', async () => {
    const { result, unmount, agentBuilder, emit, stageDraft } = setup();
    await whenAvailable(result);

    unmount();
    emit(draft);

    expect(agentBuilder.clearChatConfig).toHaveBeenCalledTimes(1);
    expect(agentBuilder.removeAttachment).toHaveBeenCalledWith('streams-unit-default');
    expect(stageDraft).not.toHaveBeenCalled();
  });

  it.each([
    ['no model is connected', { access: { hasRequiredLicense: true, hasLlmConnector: false } }],
    [
      'the license does not cover it',
      { access: { hasRequiredLicense: false, hasLlmConnector: true } },
    ],
    ['the user may not use the chat', { canShowChat: false }],
    ['the Map has not loaded', { params: { isReady: false } }],
  ])('is unavailable when %s', async (_name, options) => {
    const { result, agentBuilder, emit, stageDraft } = setup(options);
    await act(async () => {});

    emit(draft);
    act(() => result.current.open());
    act(() => result.current.ask({ message: 'Explain this.', send: true }));

    expect(result.current.isAvailable).toBe(false);
    expect(agentBuilder.setChatConfig).not.toHaveBeenCalled();
    expect(agentBuilder.openChat).not.toHaveBeenCalled();
    expect(stageDraft).not.toHaveBeenCalled();
  });
});
