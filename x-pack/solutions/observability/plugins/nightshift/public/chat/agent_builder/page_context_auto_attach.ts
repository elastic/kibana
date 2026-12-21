/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { combineLatest, Subscription } from 'rxjs';
import type { ApplicationStart, ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE } from '../../../common/page_context_attachment';
import { buildNightshiftStartInvestigationUrl } from '../../common/url_params';
import {
  createIdGenerator,
  createSignificantEventAttachmentIdRegenerationSubscription,
  type IdGenerator,
} from './significant_event_auto_attach';

const AGENT_BUILDER_APP_ID = 'agentBuilder';

export const registerPageContextAutoAttach = ({
  agentBuilder,
  application,
  chrome,
  draftAttachmentId = createIdGenerator(),
}: {
  agentBuilder: AgentBuilderPluginStart;
  application: ApplicationStart;
  chrome: ChromeStart;
  draftAttachmentId?: IdGenerator;
}): (() => void) => {
  const subscription = new Subscription();
  let pendingTimeout: ReturnType<typeof setTimeout> | undefined;
  let attachedId: string | undefined;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);

  const clearPending = () => {
    clearTimeout(pendingTimeout);
    pendingTimeout = undefined;
  };

  subscription.add(
    createSignificantEventAttachmentIdRegenerationSubscription({
      agentBuilder,
      chrome,
      draftAttachmentId,
    })
  );

  subscription.add(
    combineLatest([
      chrome.sidebar.getCurrentAppId$(),
      application.currentAppId$,
      agentBuilder.events.ui.activeConversation$,
    ]).subscribe(([sidebarAppId, currentAppId, conversation]) => {
      clearPending();

      const isEligible =
        canManage &&
        sidebarAppId === AGENT_BUILDER_APP_ID &&
        currentAppId === NIGHTSHIFT_APP_ID &&
        conversation !== null &&
        !conversation.id;

      if (!isEligible) {
        if (attachedId === draftAttachmentId.current) {
          agentBuilder.removeAttachment(attachedId);
        }
        attachedId = undefined;
        return;
      }

      pendingTimeout = setTimeout(() => {
        pendingTimeout = undefined;
        attachedId = draftAttachmentId.current;
        agentBuilder.addAttachment({
          id: draftAttachmentId.current,
          type: NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE,
          hidden: true,
          data: {
            nightshiftUrl: buildNightshiftStartInvestigationUrl(application.getUrlForApp),
          },
        });
      });
    })
  );

  return () => {
    subscription.unsubscribe();
    clearPending();
  };
};
