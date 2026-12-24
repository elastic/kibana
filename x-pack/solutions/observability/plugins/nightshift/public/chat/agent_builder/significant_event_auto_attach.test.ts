/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { ActiveConversation } from '@kbn/agent-builder-browser/events';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { SignificantEvent } from '@kbn/significant-events-schema';
import {
  SIGNIFICANT_EVENT_ATTACHMENT_TYPE,
  type PendingSignificantEventAttachment,
} from '@kbn/significant-events-plugin/common';
import { FocusedSignificantEventService } from '../focused_significant_event_service';
import {
  registerSignificantEventAutoAttach,
  type IdGenerator,
} from './significant_event_auto_attach';

const AGENT_BUILDER_APP_ID = 'agent_builder';

const createEvent = (overrides?: Partial<SignificantEvent>): SignificantEvent => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  event_id: 'payment-outage',
  source_ids: ['logs.payment'],
  title: 'Payment outage',
  summary: 'Payments are failing.',
  severity: 'high',
  confidence: 0.8,
  status: 'active',
  ...overrides,
});

const createVersionedAttachment = (id: string): VersionedAttachment => ({
  id,
  type: SIGNIFICANT_EVENT_ATTACHMENT_TYPE,
  versions: [
    {
      version: 1,
      data: createEvent(),
      created_at: '2026-01-01T00:00:00.000Z',
      content_hash: 'hash',
    },
  ],
  current_version: 1,
});

const createIdGenerator = (): IdGenerator => {
  let current = 'draft-id-1';

  return {
    get current() {
      return current;
    },
    next: jest.fn(() => {
      current = current === 'draft-id-1' ? 'draft-id-2' : 'draft-id-3';
      return current;
    }),
  };
};

describe('registerSignificantEventAutoAttach', () => {
  let currentAppId$: BehaviorSubject<string | null>;
  let activeConversation$: BehaviorSubject<ActiveConversation | null>;
  let focusedSignificantEventService: FocusedSignificantEventService;
  let addAttachment: jest.Mock;
  let draftAttachmentId: IdGenerator;
  let cleanup: () => void;

  beforeEach(() => {
    jest.useFakeTimers();
    currentAppId$ = new BehaviorSubject<string | null>(null);
    activeConversation$ = new BehaviorSubject<ActiveConversation | null>(null);
    focusedSignificantEventService = new FocusedSignificantEventService();
    addAttachment = jest.fn();
    draftAttachmentId = createIdGenerator();

    const chrome = {
      sidebar: {
        getCurrentAppId$: () => new BehaviorSubject('agentBuilder'),
      },
    } as unknown as ChromeStart;

    const agentBuilder = {
      addAttachment,
      events: {
        ui: { activeConversation$: activeConversation$.asObservable() },
      },
    } as unknown as AgentBuilderPluginStart;

    cleanup = registerSignificantEventAutoAttach({
      agentBuilder,
      chrome,
      secondaryAppId$: currentAppId$,
      focusedSignificantEventService,
      draftAttachmentId,
    });
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
  });

  it('does not attach when the Agent Builder sidebar is closed', () => {
    focusedSignificantEventService.setFocusedEvent(createEvent());
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).not.toHaveBeenCalled();
  });

  it('attaches the focused event to a new conversation draft when chat is open', () => {
    const event = createEvent();

    focusedSignificantEventService.setFocusedEvent(event);
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).toHaveBeenCalledWith({
      id: 'draft-id-1',
      type: SIGNIFICANT_EVENT_ATTACHMENT_TYPE,
      origin: 'payment-outage',
      description: '[Significant Event] Payment outage',
      data: event,
    });
  });

  it('does not attach to an existing conversation', () => {
    focusedSignificantEventService.setFocusedEvent(createEvent());
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: 'conversation-1', conversation: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).not.toHaveBeenCalled();
  });

  it('updates the same draft attachment when the focused event changes before send', () => {
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });

    focusedSignificantEventService.setFocusedEvent(createEvent({ event_id: 'first-event' }));
    jest.runOnlyPendingTimers();
    focusedSignificantEventService.setFocusedEvent(createEvent({ event_id: 'second-event' }));
    jest.runOnlyPendingTimers();

    expect(addAttachment).toHaveBeenCalledTimes(2);
    expect(addAttachment).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'draft-id-1', origin: 'first-event' })
    );
    expect(addAttachment).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'draft-id-1', origin: 'second-event' })
    );
  });

  it('rotates the draft id once the active conversation contains it', () => {
    focusedSignificantEventService.setFocusedEvent(createEvent());
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    activeConversation$.next({
      id: 'conversation-1',
      conversation: { attachments: [createVersionedAttachment('draft-id-1')] } as never,
    });

    currentAppId$.next(null);
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'draft-id-3' }));
  });

  it('does not rotate the draft id when the active conversation does not contain it', () => {
    focusedSignificantEventService.setFocusedEvent(createEvent());
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    activeConversation$.next({
      id: 'conversation-1',
      conversation: { attachments: [createVersionedAttachment('other-attachment-id')] } as never,
    });

    currentAppId$.next(null);
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'draft-id-2' }));
  });

  it('cancels a pending attachment and rotates the draft when another app takes the panel', () => {
    focusedSignificantEventService.setFocusedEvent(createEvent());
    activeConversation$.next({ id: undefined });
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    currentAppId$.next('otherApp');
    jest.runOnlyPendingTimers();
    expect(addAttachment).not.toHaveBeenCalled();

    currentAppId$.next(AGENT_BUILDER_APP_ID);
    jest.runOnlyPendingTimers();
    expect(addAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: 'draft-id-2' }));
  });

  it('unsubscribes on cleanup', () => {
    cleanup();

    focusedSignificantEventService.setFocusedEvent(createEvent());
    currentAppId$.next(AGENT_BUILDER_APP_ID);
    activeConversation$.next({ id: undefined });
    jest.runOnlyPendingTimers();

    expect(addAttachment).not.toHaveBeenCalled();
  });

  describe('New chat about this event', () => {
    let draft: Map<string, PendingSignificantEventAttachment>;

    beforeEach(() => {
      draft = new Map();
      addAttachment.mockImplementation((attachment: PendingSignificantEventAttachment) => {
        if (!attachment.id) {
          throw new Error('Expected the draft attachment to have an id');
        }
        draft.set(attachment.id, attachment);
      });
    });

    const expectSingleSignificantEventAttachment = () => {
      jest.runOnlyPendingTimers();
      const significantEventAttachments = [...draft.values()].filter(
        ({ type }) => type === SIGNIFICANT_EVENT_ATTACHMENT_TYPE
      );

      expect(significantEventAttachments).toHaveLength(1);
      expect(significantEventAttachments[0]).toEqual(
        expect.objectContaining({
          origin: 'payment-outage',
          description: '[Significant Event] Payment outage',
        })
      );
    };

    it('stages one event when the sidebar is closed', () => {
      const event = createEvent();
      focusedSignificantEventService.setFocusedEvent(event);
      currentAppId$.next(null);
      activeConversation$.next(null);

      currentAppId$.next(AGENT_BUILDER_APP_ID);
      activeConversation$.next({ id: undefined });
      focusedSignificantEventService.setFocusedEvent(event);

      expectSingleSignificantEventAttachment();
    });

    it('stages one event when the sidebar is open on an existing conversation', () => {
      const event = createEvent();
      currentAppId$.next(AGENT_BUILDER_APP_ID);
      activeConversation$.next({ id: 'conversation-1' });
      focusedSignificantEventService.setFocusedEvent(event);

      focusedSignificantEventService.setFocusedEvent(event);
      activeConversation$.next({ id: undefined });

      expectSingleSignificantEventAttachment();
    });

    it('restages one event when the sidebar is open on a new conversation', () => {
      const event = createEvent();
      currentAppId$.next(AGENT_BUILDER_APP_ID);
      activeConversation$.next({ id: undefined });
      focusedSignificantEventService.setFocusedEvent(event);
      jest.runOnlyPendingTimers();
      expect([...draft.values()]).toHaveLength(1);

      draft.clear();
      focusedSignificantEventService.setFocusedEvent(event);

      expectSingleSignificantEventAttachment();
    });
  });
});
