/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, firstValueFrom, take, timeout, type BehaviorSubject } from 'rxjs';
import { upperFirst } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AnalyticsServiceStart, NotificationsStart } from '@kbn/core/public';
import {
  DASHBOARD_PANEL_ATTACHMENT_TYPE,
  DASHBOARD_PANEL_LABEL_MAX_LENGTH,
  dashboardStateToAttachmentData,
  findPanelById,
  getDashboardPanelAttachmentId,
  getPanelLabel,
  type AttachmentPanel,
  type PendingDashboardPanelAttachment,
} from '@kbn/agent-builder-dashboards-common';
import type { DashboardApi, DashboardStart } from '@kbn/dashboard-plugin/public';
import { ADD_TO_CHAT_ACTION_ID } from '@kbn/embeddable-plugin/public';
import {
  apiHasParentApi,
  apiHasType,
  apiHasUniqueId,
  apiPublishesTitle,
  getTitle,
  type EmbeddableApiContext,
  type HasType,
  type HasTypeDisplayName,
  type HasUniqueId,
} from '@kbn/presentation-publishing';
import type { UiActionsActionDefinition as ActionDefinition } from '@kbn/ui-actions-plugin/public';
import type { OpenDashboardIntegration } from '../attachment_types';

export const DASHBOARD_PANEL_ADD_TO_CHAT_PATHWAY = 'dashboard_panel';

/** How long to wait for the chat to open and load its conversation before giving up. */
export const CHAT_READY_TIMEOUT_MS = 10_000;

export interface DashboardAddToChatActionDeps {
  agentBuilder: Pick<
    AgentBuilderPluginStart,
    'openChat' | 'addAttachment' | 'events' | 'getAgentBuilderAccess'
  >;
  dashboardAppApi$: DashboardStart['dashboardAppClientApi$'];
  analytics: AnalyticsServiceStart;
  openDashboardIntegration$: BehaviorSubject<OpenDashboardIntegration | undefined>;
  toasts: NotificationsStart['toasts'];
}

/** The dashboard open in the dashboard app, when it holds the panel. */
const getPanelDashboard = (
  embeddable: unknown,
  { dashboardAppApi$ }: DashboardAddToChatActionDeps
): DashboardApi | undefined => {
  const dashboardAppApi = dashboardAppApi$.getValue();
  return dashboardAppApi && apiHasParentApi(embeddable) && embeddable.parentApi === dashboardAppApi
    ? dashboardAppApi
    : undefined;
};

const isDashboardPanel = (embeddable: unknown): embeddable is HasUniqueId & HasType =>
  apiHasUniqueId(embeddable) && apiHasType(embeddable);

const hasTypeDisplayName = (embeddable: unknown): embeddable is HasTypeDisplayName =>
  typeof (embeddable as Partial<HasTypeDisplayName> | null)?.getTypeDisplayName === 'function';

const getFallbackLabel = (embeddable: unknown): string => {
  const displayName = hasTypeDisplayName(embeddable) ? embeddable.getTypeDisplayName() : undefined;
  return displayName
    ? upperFirst(displayName)
    : i18n.translate('xpack.agentBuilderDashboards.attachments.dashboardPanel.visualizationLabel', {
        defaultMessage: 'Visualization',
      });
};

/** Title, else a label derived from the config, else a label for the panel type. */
const getPointerLabel = (
  embeddable: HasUniqueId & HasType,
  panel: AttachmentPanel | undefined
): string => {
  const title = apiPublishesTitle(embeddable) ? getTitle(embeddable) : undefined;
  const derived = panel ? getPanelLabel(panel) : undefined;
  return (title || derived || getFallbackLabel(embeddable)).slice(
    0,
    DASHBOARD_PANEL_LABEL_MAX_LENGTH
  );
};

const reportClicked = (
  analytics: AnalyticsServiceStart,
  attachmentTypes: readonly string[]
): void => {
  try {
    analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.AddToChatClicked, {
      pathway: DASHBOARD_PANEL_ADD_TO_CHAT_PATHWAY,
      attachments: [...attachmentTypes],
    });
  } catch {
    // never break the action on telemetry errors
  }
};

/**
 * Sends a pointer to any panel. The dashboard app integration stages the dashboard it points at.
 */
export const createDashboardAddToChatAction = (
  deps: DashboardAddToChatActionDeps
): ActionDefinition<EmbeddableApiContext> => {
  const { agentBuilder, analytics, openDashboardIntegration$, toasts } = deps;
  const { activeConversation$ } = agentBuilder.events.ui;

  const getPointableDashboard = async (embeddable: unknown): Promise<DashboardApi | undefined> => {
    const dashboardApi = getPanelDashboard(embeddable, deps);
    if (!dashboardApi || !isDashboardPanel(embeddable)) {
      return undefined;
    }
    const { hasRequiredLicense, hasLlmConnector } = await agentBuilder.getAgentBuilderAccess();
    return hasRequiredLicense && hasLlmConnector ? dashboardApi : undefined;
  };

  // the integration runs once the chat is open, and links the dashboard once its conversation loaded
  const stageDashboard = async (dashboardApi: DashboardApi): Promise<string | undefined> => {
    if (!(await firstValueFrom(activeConversation$.pipe(take(1))))) {
      agentBuilder.openChat({ newConversation: true, sessionTag: 'dashboard' });
    }
    const [integration] = await Promise.all([
      firstValueFrom(
        openDashboardIntegration$.pipe(
          filter((openIntegration) => openIntegration?.api === dashboardApi),
          timeout(CHAT_READY_TIMEOUT_MS)
        )
      ),
      firstValueFrom(
        activeConversation$.pipe(
          filter((active) => Boolean(active) && (!active?.id || active.conversation !== undefined)),
          timeout(CHAT_READY_TIMEOUT_MS)
        )
      ),
    ]);
    return integration?.stageForPointer();
  };

  return {
    id: ADD_TO_CHAT_ACTION_ID,
    type: ADD_TO_CHAT_ACTION_ID,
    order: 25,
    getDisplayName: () =>
      i18n.translate('xpack.agentBuilderDashboards.addToChat.displayName', {
        defaultMessage: 'Add to chat',
      }),
    getIconType: () => 'addToChat',
    isCompatible: async ({ embeddable }) => Boolean(await getPointableDashboard(embeddable)),
    execute: async ({ embeddable }) => {
      const dashboardApi = await getPointableDashboard(embeddable);
      if (!dashboardApi || !isDashboardPanel(embeddable)) {
        return;
      }

      const dashboardAttachmentId = await stageDashboard(dashboardApi).catch(() => undefined);
      if (!dashboardAttachmentId) {
        toasts.addWarning({
          title: i18n.translate('xpack.agentBuilderDashboards.addToChat.notAddedTitle', {
            defaultMessage: "Couldn't add the panel to the chat",
          }),
          text: i18n.translate('xpack.agentBuilderDashboards.addToChat.notAddedText', {
            defaultMessage: 'Try again.',
          }),
        });
        return;
      }

      const { attributes: dashboardState } = dashboardApi.getSerializedState();
      const panel = findPanelById(
        dashboardStateToAttachmentData(dashboardState).panels,
        embeddable.uuid
      );
      const pointer: PendingDashboardPanelAttachment = {
        id: getDashboardPanelAttachmentId({ dashboardAttachmentId, panelId: embeddable.uuid }),
        type: DASHBOARD_PANEL_ATTACHMENT_TYPE,
        data: {
          dashboard_attachment_id: dashboardAttachmentId,
          panel_id: embeddable.uuid,
          label: getPointerLabel(embeddable, panel),
          // the serialized type, e.g. `vega` for a by-value ES|QL Vega panel the embeddable reports
          // as `visualization`, is the one the agent edits by
          panel_type: panel?.type ?? embeddable.type,
          request_id: uuidv4(),
        },
      };
      agentBuilder.addAttachment(pointer);
      reportClicked(analytics, [DASHBOARD_PANEL_ATTACHMENT_TYPE]);
    },
  };
};
