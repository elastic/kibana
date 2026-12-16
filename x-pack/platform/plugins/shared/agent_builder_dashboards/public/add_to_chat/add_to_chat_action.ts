/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { upperFirst } from 'lodash';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import { toAsCodeQuery } from '@kbn/as-code-shared-transforms';
import { panelToVisualizationData } from '@kbn/agent-builder-dashboards-common';
import {
  addAttachmentToChat,
  buildLensChartAttachment,
  VISUALIZATION_ATTACHMENT_TYPE,
  type VisualizationAttachmentData,
  type VisualizationAttachmentInput,
  type VisualizationContext,
} from '@kbn/agent-builder-visualizations-common';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import { ADD_TO_CHAT_ACTION_ID } from '@kbn/embeddable-plugin/public';
import { isOfQueryType } from '@kbn/es-query';
import { isLensApi } from '@kbn/lens-plugin/public';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import {
  apiCanBePinned,
  apiHasParentApi,
  apiHasSerializableState,
  apiHasType,
  apiHasUniqueId,
  apiPublishesDataSources,
  apiPublishesTimeRange,
  apiPublishesTitle,
  apiPublishesUnifiedSearch,
  getTitle,
  type EmbeddableApiContext,
  type HasSerializableState,
  type HasType,
  type HasTypeDisplayName,
  type HasUniqueId,
} from '@kbn/presentation-publishing';
import type { UiActionsActionDefinition as ActionDefinition } from '@kbn/ui-actions-plugin/public';
import { canvasDashboardApis } from './canvas_dashboard_apis';

export const PANEL_ADD_TO_CHAT_PATHWAY = 'panel';

export interface AddToChatActionDeps {
  agentBuilder: Pick<
    AgentBuilderPluginStart,
    'openChat' | 'addAttachment' | 'getAgentBuilderAccess' | 'events'
  >;
  dashboardAppApi$: DashboardStart['dashboardAppClientApi$'];
  analytics: AnalyticsServiceStart;
}

type CopyablePanel = HasUniqueId & HasType & HasSerializableState;

/** Controls are the only pinnable panels, and they hold no chart to copy. */
const isCopyablePanel = (embeddable: unknown): embeddable is CopyablePanel =>
  apiHasUniqueId(embeddable) &&
  apiHasType(embeddable) &&
  apiHasSerializableState(embeddable) &&
  !apiCanBePinned(embeddable);

const hasTypeDisplayName = (embeddable: unknown): embeddable is HasTypeDisplayName =>
  typeof (embeddable as Partial<HasTypeDisplayName> | null)?.getTypeDisplayName === 'function';

/** The panel's title, else a label for its type. */
const getPanelTitle = (embeddable: CopyablePanel): string => {
  const title = apiPublishesTitle(embeddable) ? getTitle(embeddable) : undefined;
  if (title) return title;
  return hasTypeDisplayName(embeddable)
    ? upperFirst(embeddable.getTypeDisplayName())
    : i18n.translate('xpack.agentBuilderDashboards.addToChat.panelLabel', {
        defaultMessage: 'Panel',
      });
};

/** The panel's own time range, else its parent's. */
const getTimeRange = (embeddable: unknown): VisualizationAttachmentData['time_range'] => {
  const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
  const timeRange =
    (apiPublishesTimeRange(embeddable) ? embeddable.timeRange$.getValue() : undefined) ??
    (apiPublishesTimeRange(parent) ? parent.timeRange$.getValue() : undefined);
  return timeRange && { from: timeRange.from, to: timeRange.to };
};

/** The data views a panel reads, by id and index pattern. */
const describeDataViews = (embeddable: unknown): string => {
  const dataViews = apiPublishesDataSources(embeddable)
    ? (embeddable.dataSources$.getValue() ?? []).filter(({ kind }) => !kind)
    : [];
  return dataViews.length
    ? `Built on the data views ${dataViews
        .map(({ id, title }) => `${id} (index pattern: ${title})`)
        .join(', ')}`
    : '';
};

/** The query and filters of the page the panel is shown on. */
const getContext = (embeddable: unknown): VisualizationContext | undefined => {
  const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
  if (!apiPublishesUnifiedSearch(parent)) return undefined;
  const parentQuery = parent.query$.getValue();
  const query = isOfQueryType(parentQuery) ? toAsCodeQuery(parentQuery) : undefined;
  // Drop the pinned state so fromStoredFilters keeps pinned filters.
  const filters = fromStoredFilters(
    parent.filters$.getValue()?.map(({ $state, ...filter }) => filter)
  );
  if (!query?.expression && !filters?.length) return undefined;
  return { ...(query?.expression && { query }), ...(filters?.length && { filters }) };
};

const buildPanelCopy = (embeddable: CopyablePanel): VisualizationAttachmentInput => {
  const timeRange = getTimeRange(embeddable);
  const dataSourceDescription = describeDataViews(embeddable);
  const copy: VisualizationAttachmentInput = isLensApi(embeddable)
    ? buildLensChartAttachment({
        attributes: embeddable.getFullAttributes() as LensAttributes,
        title: getTitle(embeddable),
        dataSourceDescription,
        timeRange,
      })
    : {
        type: VISUALIZATION_ATTACHMENT_TYPE,
        data: panelToVisualizationData(
          { type: embeddable.type, config: embeddable.serializeState() },
          { title: getPanelTitle(embeddable), query: dataSourceDescription, time_range: timeRange }
        ),
      };
  const context = getContext(embeddable);
  return context && copy.data ? { ...copy, data: { ...copy.data, context } } : copy;
};

/** Sends a copy of any panel outside dashboards to the chat. */
export const createAddToChatAction = ({
  agentBuilder,
  analytics,
  dashboardAppApi$,
}: AddToChatActionDeps): ActionDefinition<EmbeddableApiContext> => {
  const canAddToChat = async (embeddable: unknown): Promise<boolean> => {
    if (!isCopyablePanel(embeddable)) return false;
    const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
    if (parent && (parent === dashboardAppApi$.getValue() || canvasDashboardApis.has(parent))) {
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
      if (!isCopyablePanel(embeddable) || !(await canAddToChat(embeddable))) {
        return;
      }
      await addAttachmentToChat(agentBuilder, buildPanelCopy(embeddable));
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
