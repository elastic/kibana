/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, firstValueFrom } from 'rxjs';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import {
  VISUALIZATION_ATTACHMENT_TYPE,
  type VisualizationAttachmentData,
} from '@kbn/agent-builder-visualizations-common';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import { ADD_TO_CHAT_ACTION_ID } from '@kbn/embeddable-plugin/public';
import { isLensApi, type LensApi } from '@kbn/lens-plugin/public';
import {
  getLensESQLQuery,
  LensConfigBuilder,
  type LensAttributes,
} from '@kbn/lens-embeddable-utils';
import {
  apiHasParentApi,
  apiPublishesDataSources,
  apiPublishesTimeRange,
  getTitle,
  type EmbeddableApiContext,
} from '@kbn/presentation-publishing';
import type { UiActionsActionDefinition as ActionDefinition } from '@kbn/ui-actions-plugin/public';

export const PANEL_ADD_TO_CHAT_PATHWAY = 'panel';
const TITLE_MAX_LENGTH = 512;
const QUERY_MAX_LENGTH = 2048;
const ESQL_MAX_LENGTH = 4096;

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

const buildLensCopy = (
  embeddable: LensApi
): AttachmentInput<typeof VISUALIZATION_ATTACHMENT_TYPE, VisualizationAttachmentData> => {
  const attributes = embeddable.getFullAttributes() as LensAttributes;
  const { title, ...visualization } = new LensConfigBuilder().toAPIFormat(attributes);
  const esql = getLensESQLQuery(visualization)?.slice(0, ESQL_MAX_LENGTH);
  return {
    type: VISUALIZATION_ATTACHMENT_TYPE,
    data: {
      renderer: 'lens',
      query: (esql ?? describeDataViews(embeddable)).slice(0, QUERY_MAX_LENGTH),
      visualization: {
        ...visualization,
        title: (getTitle(embeddable) || title || '').slice(0, TITLE_MAX_LENGTH),
      },
      chart_type: visualization.type,
      ...(esql && { esql }),
      time_range: getTimeRange(embeddable),
    },
  };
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
      const attachment = buildLensCopy(embeddable);
      const { activeConversation$ } = agentBuilder.events.ui;
      if (!(await firstValueFrom(activeConversation$))) {
        // opens with the config of the page, e.g. the Discover session and tools
        agentBuilder.openChat();
        await firstValueFrom(activeConversation$.pipe(filter(Boolean)));
      }
      agentBuilder.addAttachment(attachment);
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
