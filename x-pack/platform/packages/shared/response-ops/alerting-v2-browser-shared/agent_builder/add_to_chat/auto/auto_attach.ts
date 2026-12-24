/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { combineLatest, Subscription, type Observable } from 'rxjs';
import type { ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { AGENTBUILDER_APP_ID, AGENTBUILDER_FEATURE_ID } from '@kbn/agent-builder-plugin/public';
import type { AttachmentConverter } from '../../types';

/*
 * Auto-stage the focused item while an Agent Builder conversation is active.
 * Stage once per item per conversation: first focus attaches even to an
 * existing chat, but later turns must not restage the same origin. A new
 * composer draft clears that memory so the current item can attach again.
 */
export const registerAutoAttach = <FocusedItem>({
  agentBuilder,
  chrome,
  secondaryAppId$,
  focusedItem$,
  converter,
}: {
  agentBuilder: AgentBuilderPluginStart;
  chrome: ChromeStart;
  secondaryAppId$?: Observable<string | null>;
  focusedItem$: Observable<FocusedItem | undefined>;
  converter: AttachmentConverter<FocusedItem>;
}): (() => void) => {
  const agentBuilderId = secondaryAppId$ ? AGENTBUILDER_APP_ID : AGENTBUILDER_FEATURE_ID;
  const subscription = new Subscription();
  let pendingAddAttachmentTimeout: ReturnType<typeof setTimeout> | undefined;
  let lastStagedOrigin: string | undefined;
  let lastStagedId: string | undefined;
  let lastConversationId: string | undefined;
  let isAgentBuilderOpen = false;

  const cancelPendingAddAttachment = () => {
    if (pendingAddAttachmentTimeout !== undefined) {
      clearTimeout(pendingAddAttachmentTimeout);
      pendingAddAttachmentTimeout = undefined;
    }
  };

  /* Stage the focused item when all three conditions are met: the Agent Builder
   * panel is open, a conversation exists, and a focused item is present.
   * Deduplicates by origin so the same item is not restaged, and resets when
   * the user starts a new conversation draft. When the focused item changes,
   * the previous staged attachment is removed first so only one draft pill of
   * this type is visible at a time.
   */
  subscription.add(
    combineLatest([
      secondaryAppId$ ?? chrome.sidebar.getCurrentAppId$(),
      focusedItem$,
      agentBuilder.events.ui.activeConversation$,
    ]).subscribe(([appId, focused, conversation]) => {
      isAgentBuilderOpen = appId === agentBuilderId && conversation !== null;

      if (conversation !== null) {
        const conversationId = conversation.id;

        if (!conversationId && lastConversationId) {
          lastStagedOrigin = undefined;
          lastStagedId = undefined;
        }

        lastConversationId = conversationId;
      }

      if (!isAgentBuilderOpen || !focused) {
        cancelPendingAddAttachment();

        if (!focused && isAgentBuilderOpen && lastStagedId) {
          agentBuilder.removeAttachment(lastStagedId);
          lastStagedId = undefined;
          lastStagedOrigin = undefined;
        }

        return;
      }

      cancelPendingAddAttachment();
      const origin = converter.getOrigin(focused);

      if (origin === lastStagedOrigin) {
        return;
      }

      const previousStagedId = lastStagedId;
      const attachment = converter.toAttachment(focused);

      /*
       * Defer until the active conversation change has fully propagated. The AI Agent
       * sidebar registers its attachment callbacks during render, so calling
       * addAttachment synchronously here can run before the sidebar is ready to accept it.
       */
      pendingAddAttachmentTimeout = setTimeout(() => {
        pendingAddAttachmentTimeout = undefined;

        if (previousStagedId && previousStagedId !== attachment.id) {
          agentBuilder.removeAttachment(previousStagedId);
        }

        // A panel switch can cancel this callback before the item is staged.
        lastStagedOrigin = origin;
        lastStagedId = attachment.id;
        agentBuilder.addAttachment(attachment);
      });
    })
  );

  return () => {
    subscription.unsubscribe();
    cancelPendingAddAttachment();

    if (isAgentBuilderOpen && lastStagedId) {
      agentBuilder.removeAttachment(lastStagedId);
    }
  };
};
