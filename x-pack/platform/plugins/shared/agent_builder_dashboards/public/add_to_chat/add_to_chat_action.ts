/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import {
  addAttachmentToChat,
  buildLensChartAttachment,
  VISUALIZATION_ATTACHMENT_TYPE,
  type VisualizationAttachmentData,
} from '@kbn/agent-builder-visualizations-common';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import { ADD_TO_CHAT_ACTION_ID } from '@kbn/embeddable-plugin/public';
import { isLensApi, type LensApi } from '@kbn/lens-plugin/public';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import {
  apiHasParentApi,
  apiPublishesDataSources,
  apiPublishesTimeRange,
  getTitle,
  type EmbeddableApiContext,
} from '@kbn/presentation-publishing';
import type { UiActionsActionDefinition as ActionDefinition } from '@kbn/ui-actions-plugin/public';

export const PANEL_ADD_TO_CHAT_PATHWAY = 'panel';

export interface AddToChatActionDeps {
  agentBuilder: Pick<
    AgentBuilderPluginStart,
    'openChat' | 'addAttachment' | 'getAgentBuilderAccess' | 'events'
  >;
  dashboardAppApi$: DashboardStart['dashboardAppClientApi$'];
  analytics: AnalyticsServiceStart;
}

/** The panel's own time range, else its parent's. */
const getTimeRange = (embeddable: LensApi): VisualizationAttachmentData['time_range'] => {
  const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
  const timeRange =
    embeddable.timeRange$.getValue() ??
    (apiPublishesTimeRange(parent) ? parent.timeRange$.getValue() : undefined);
  return timeRange && { from: timeRange.from, to: timeRange.to };
};

/** The data views a panel reads, by id and index pattern. */
const describeDataViews = (embeddable: LensApi): string => {
  const dataViews = apiPublishesDataSources(embeddable)
    ? (embeddable.dataSources$.getValue() ?? [])
    : [];
  return dataViews.length
    ? `Built on the data views ${dataViews
        .map((dataView) => `${dataView.id} (index pattern: ${dataView.getIndexPattern()})`)
        .join(', ')}`
    : '';
};

/** Sends a copy of a Lens panel outside dashboards to the chat. */
export const createAddToChatAction = ({
  agentBuilder,
  analytics,
  dashboardAppApi$,
}: AddToChatActionDeps): ActionDefinition<EmbeddableApiContext> => {
  const canAddToChat = async (embeddable: unknown): Promise<boolean> => {
    if (
      !isLensApi(embeddable) ||
      (apiHasParentApi(embeddable) && embeddable.parentApi === dashboardAppApi$.getValue())
    ) {
      return false;
    }
    const { hasRequiredLicense, hasLlmConnector } = await agentBuilder.getAgentBuilderAccess();
    return hasRequiredLicense && hasLlmConnector;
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
    isCompatible: ({ embeddable }) => canAddToChat(embeddable),
    execute: async ({ embeddable }) => {
      if (!isLensApi(embeddable) || !(await canAddToChat(embeddable))) {
        return;
      }
      await addAttachmentToChat(
        agentBuilder,
        buildLensChartAttachment({
          attributes: embeddable.getFullAttributes() as LensAttributes,
          title: getTitle(embeddable),
          dataSourceDescription: describeDataViews(embeddable),
          timeRange: getTimeRange(embeddable),
        })
      );
      try {
        analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.AddToChatClicked, {
          pathway: PANEL_ADD_TO_CHAT_PATHWAY,
          attachments: [VISUALIZATION_ATTACHMENT_TYPE],
        });
      } catch {
        // never break the action on telemetry errors
      }
    },
  };
};
