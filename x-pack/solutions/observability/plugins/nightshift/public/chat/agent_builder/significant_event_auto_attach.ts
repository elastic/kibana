/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { combineLatest, map, type Observable, Subscription } from 'rxjs';
import { v4 as uuidv4 } from 'uuid';
import type { ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { ActiveConversation } from '@kbn/agent-builder-browser/events';
import type { SignificantEvent } from '@kbn/significant-events-schema';
import {
  SIGNIFICANT_EVENT_ATTACHMENT_TYPE,
  type PendingSignificantEventAttachment,
} from '@kbn/significant-events-plugin/common';
import type { FocusedSignificantEventService } from '../focused_significant_event_service';
import { formatChatAttachmentDescription } from '../chat_attachment_description';

// Match the routed app and legacy sidebar IDs without importing the plugin at runtime.
const AGENT_BUILDER_APP_ID = 'agent_builder';
const AGENT_BUILDER_SIDEBAR_ID = 'agentBuilder';

export interface IdGenerator {
  readonly current: string;
  next: () => string;
}

export const createIdGenerator = (): IdGenerator => {
  let id = uuidv4();

  return {
    get current() {
      return id;
    },
    next() {
      id = uuidv4();
      return id;
    },
  };
};

const toAttachment = (event: SignificantEvent, id: string): PendingSignificantEventAttachment => ({
  id,
  type: SIGNIFICANT_EVENT_ATTACHMENT_TYPE,
  origin: event.event_id,
  description: formatChatAttachmentDescription('significantEvent', event.title),
  data: event,
});

const isNewConversation = (conversation: ActiveConversation | null): boolean => {
  return conversation !== null && !conversation.id;
};

/*
 * Keep one stable id while the attachment is still a draft so opening another
 * SignificantEvent before send updates the existing input pill instead of adding duplicates.
 * Once the draft is sent, that id belongs to a persisted conversation attachment,
 * so rotate it to avoid later auto-attachments mutating the old attachment. Closing
 * the sidebar also discards the input draft, so the next open should start fresh.
 */
export const createSignificantEventAttachmentIdRegenerationSubscription = ({
  agentBuilder,
  isAgentBuilderOpen$,
  draftAttachmentId,
}: {
  agentBuilder: AgentBuilderPluginStart;
  isAgentBuilderOpen$: Observable<boolean>;
  draftAttachmentId: IdGenerator;
}): Subscription => {
  const subscription = new Subscription();
  let wasAgentBuilderOpen = false;

  subscription.add(
    isAgentBuilderOpen$.subscribe((isAgentBuilderOpen) => {
      if (wasAgentBuilderOpen && !isAgentBuilderOpen) {
        draftAttachmentId.next();
      }

      wasAgentBuilderOpen = isAgentBuilderOpen;
    })
  );

  subscription.add(
    agentBuilder.events.ui.activeConversation$.subscribe((activeConversation) => {
      if (
        activeConversation?.conversation?.attachments?.some(
          ({ id }) => id === draftAttachmentId.current
        )
      ) {
        draftAttachmentId.next();
      }
    })
  );

  return subscription;
};

/*
 * Auto-stage the SignificantEvent currently shown in the details flyout when the AI Agent
 * sidebar is opened. This intentionally only targets new conversations:
 * existing chats may already have unrelated context, so we avoid injecting the
 * viewed SignificantEvent unless the user is starting from a fresh draft.
 */
export const registerSignificantEventAutoAttach = ({
  agentBuilder,
  chrome,
  secondaryAppId$,
  focusedSignificantEventService,
  draftAttachmentId = createIdGenerator(),
}: {
  agentBuilder: AgentBuilderPluginStart;
  chrome: ChromeStart;
  secondaryAppId$?: Observable<string | null>;
  focusedSignificantEventService: FocusedSignificantEventService;
  draftAttachmentId?: IdGenerator;
}): (() => void) => {
  const subscription = new Subscription();
  let pendingAddAttachmentTimeout: ReturnType<typeof setTimeout> | undefined;

  const isAgentBuilderOpen$ = secondaryAppId$
    ? secondaryAppId$.pipe(map((id) => id === AGENT_BUILDER_APP_ID))
    : chrome.sidebar.getCurrentAppId$().pipe(map((id) => id === AGENT_BUILDER_SIDEBAR_ID));

  const addAttachment = (event: SignificantEvent) => {
    agentBuilder.addAttachment(toAttachment(event, draftAttachmentId.current));
  };

  subscription.add(
    createSignificantEventAttachmentIdRegenerationSubscription({
      agentBuilder,
      isAgentBuilderOpen$,
      draftAttachmentId,
    })
  );

  subscription.add(
    combineLatest([
      isAgentBuilderOpen$,
      focusedSignificantEventService.focusedEvent$,
      agentBuilder.events.ui.activeConversation$,
    ]).subscribe(([isAgentBuilderOpen, event, conversation]) => {
      if (pendingAddAttachmentTimeout !== undefined) {
        clearTimeout(pendingAddAttachmentTimeout);
        pendingAddAttachmentTimeout = undefined;
      }

      if (!isAgentBuilderOpen || !event || !isNewConversation(conversation)) {
        return;
      }

      /*
       * Defer until the active conversation change has fully propagated. The AI Agent
       * sidebar registers its attachment callbacks during render, so calling
       * addAttachment synchronously here can run before the sidebar is ready to accept it.
       */
      pendingAddAttachmentTimeout = setTimeout(() => {
        pendingAddAttachmentTimeout = undefined;
        addAttachment(event);
      });
    })
  );

  return () => {
    subscription.unsubscribe();

    if (pendingAddAttachmentTimeout !== undefined) {
      clearTimeout(pendingAddAttachmentTimeout);
      pendingAddAttachmentTimeout = undefined;
    }
  };
};
