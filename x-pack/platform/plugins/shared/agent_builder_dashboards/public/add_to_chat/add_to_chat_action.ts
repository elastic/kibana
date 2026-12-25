/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, firstValueFrom, merge, skipWhile, takeUntil, type Observable } from 'rxjs';
import { pick, upperFirst } from 'lodash';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import {
  CUSTOM_CONTENT_EMBEDDABLE_TYPE,
  getCustomContentFingerprint,
  type CustomContentState,
} from '@kbn/custom-content-common';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import { toAsCodeQuery } from '@kbn/as-code-shared-transforms';
import {
  dashboardStateToAttachmentData,
  type AttachmentPanel,
  isSection,
  PANEL_SETTINGS_KEYS,
  panelToVisualizationData,
  toLegacyVegaPanelId,
} from '@kbn/agent-builder-dashboards-common';
import {
  addAttachmentToChat,
  buildLensChartAttachment,
  VISUALIZATION_ATTACHMENT_TYPE,
  type VisualizationAttachmentData,
  type VisualizationAttachmentInput,
  type VisualizationContext,
} from '@kbn/agent-builder-visualizations-common';
import type { DashboardApi, DashboardStart } from '@kbn/dashboard-plugin/public';
import { ADD_TO_CHAT_ACTION_ID } from '@kbn/embeddable-plugin/public';
import { isOfQueryType } from '@kbn/es-query';
import { apiPublishesESQLVariables } from '@kbn/esql-types';
import { isLensApi } from '@kbn/lens-plugin/public';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import {
  apiCanBePinned,
  apiHasParentApi,
  apiHasSections,
  apiHasSerializableState,
  apiHasType,
  apiHasUniqueId,
  apiPublishesApproximation,
  apiPublishesDataSources,
  apiPublishesProjectRouting,
  apiPublishesTimeRange,
  apiPublishesTimeslice,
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
import type { LinkedDashboard } from '../attachment_types/dashboard_integration/dashboard_app_integration';
import { canApplyAgentChangesInPlace } from '../attachment_types/dashboard_integration/show_attachment';
import { canvasDashboardApis } from './canvas_dashboard_apis';

export const PANEL_ADD_TO_CHAT_PATHWAY = 'panel';

export interface AddToChatActionDeps {
  agentBuilder: Pick<
    AgentBuilderPluginStart,
    'openChat' | 'addAttachment' | 'getAgentBuilderAccess' | 'events'
  >;
  analytics: AnalyticsServiceStart;
  canWriteDashboards: boolean;
  dashboardAppApi$: DashboardStart['dashboardAppClientApi$'];
  linkedDashboard$: Observable<LinkedDashboard | undefined>;
}

/**
 * Callers outside the panel menu name their pathway for telemetry. A panel editor passes its
 * unsaved state as a draft, which the copy holds in place of the panel's state.
 */
type AddToChatActionContext = EmbeddableApiContext & {
  pathway?: string;
  draft?: CustomContentState;
};

/** Where a copy of a dashboard panel links back to the panel. */
interface PanelLink {
  dashboardAttachmentId: string;
  panelId: string;
}

type CopyablePanel = HasUniqueId & HasType & HasSerializableState;

/** Controls are the only pinnable panels, and they hold no chart to copy. */
const isCopyablePanel = (embeddable: unknown): embeddable is CopyablePanel =>
  apiHasUniqueId(embeddable) &&
  apiHasType(embeddable) &&
  apiHasSerializableState(embeddable) &&
  !apiCanBePinned(embeddable);

const getPanelState = (embeddable: CopyablePanel, draft?: CustomContentState): object => ({
  ...embeddable.serializeState(),
  ...draft,
});

const isEmptyCustomPanel = (embeddable: CopyablePanel, draft?: CustomContentState): boolean =>
  embeddable.type === CUSTOM_CONTENT_EMBEDDABLE_TYPE &&
  !(getPanelState(embeddable, draft) as CustomContentState).template;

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

/** The panel's own time range, else its parent's time slider selection, else its parent's range. */
const getTimeRange = (embeddable: unknown): VisualizationAttachmentData['time_range'] => {
  const ownRange = apiPublishesTimeRange(embeddable) ? embeddable.timeRange$.getValue() : undefined;
  if (ownRange) return { from: ownRange.from, to: ownRange.to };
  const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
  const timeslice = apiPublishesTimeslice(parent) ? parent.timeslice$.getValue() : undefined;
  if (timeslice) {
    const [from, to] = timeslice.map((time) => new Date(time).toISOString());
    return { from, to };
  }
  const parentRange = apiPublishesTimeRange(parent) ? parent.timeRange$.getValue() : undefined;
  return parentRange && { from: parentRange.from, to: parentRange.to };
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

/** The query, filters, ES|QL variables, approximation and project routing of the page that apply to the panel. */
const getPageContext = (embeddable: unknown): VisualizationContext => {
  const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
  const panelId = apiHasUniqueId(embeddable) ? embeddable.uuid : undefined;
  const sectionId = panelId && apiHasSections(parent) ? parent.getPanelSection(panelId) : undefined;
  // As when the dashboard fetches: skip the panel's own filters and other sections' controls.
  const appliesToPanel = ({ meta }: { meta?: { controlledBy?: string; group?: string } }) =>
    meta?.controlledBy !== panelId && (!meta?.group || meta.group === sectionId);
  const esqlVariables = apiPublishesESQLVariables(parent)
    ? (parent.esqlVariables$.getValue() ?? [])
        .filter(appliesToPanel)
        .map(({ key, value, type }) => ({ key, value, type }))
    : [];
  const isApproximate = apiPublishesApproximation(parent) && parent.isApproximate$.getValue();
  const projectRouting = apiPublishesProjectRouting(parent)
    ? parent.projectRouting$.getValue()
    : undefined;
  const pageContext: VisualizationContext = {
    ...(esqlVariables.length && { esql_variables: esqlVariables }),
    ...(isApproximate && { is_approximate: true }),
    ...(projectRouting && { project_routing: projectRouting }),
  };
  if (!apiPublishesUnifiedSearch(parent)) return pageContext;
  const parentQuery = parent.query$.getValue();
  const query = isOfQueryType(parentQuery) ? toAsCodeQuery(parentQuery) : undefined;
  // Drop the pinned state so fromStoredFilters keeps pinned filters.
  const filters = fromStoredFilters(
    parent.filters$
      .getValue()
      ?.filter(appliesToPanel)
      .map(({ $state, ...storedFilter }) => storedFilter)
  );
  return {
    ...(query?.expression && { query }),
    ...(filters?.length && { filters }),
    ...pageContext,
  };
};

interface DashboardContext {
  context: VisualizationContext;
  /** Where the panel sits in the open dashboard. */
  grid?: AttachmentPanel['grid'];
  link?: PanelLink;
}

/** The open dashboard's controls, the panel's place in it, and the dashboard attachment panel the copy links to. */
const getDashboardContext = (
  embeddable: CopyablePanel,
  dashboardApi: DashboardApi,
  dashboardAttachmentId: string | undefined
): DashboardContext => {
  const { panels, pinned_panels: controls } = dashboardStateToAttachmentData(
    dashboardApi.getSerializedState().attributes
  );
  const context = controls?.length ? { controls } : {};
  const dashboardPanels = panels.flatMap((widget) => (isSection(widget) ? widget.panels : [widget]));
  const panel = [embeddable.uuid, toLegacyVegaPanelId(embeddable.uuid)]
    .map((id) => dashboardPanels.find((dashboardPanel) => dashboardPanel.id === id))
    .find(Boolean);
  if (!panel) return { context };
  const { grid, id: panelId } = panel;
  return dashboardAttachmentId
    ? { context, grid, link: { dashboardAttachmentId, panelId } }
    : { context, grid };
};

const buildPanelCopy = (
  embeddable: CopyablePanel,
  dashboardContext?: DashboardContext,
  draft?: CustomContentState
): VisualizationAttachmentInput => {
  const timeRange = getTimeRange(embeddable);
  const dataSourceDescription = describeDataViews(embeddable);
  const copy: VisualizationAttachmentInput = isLensApi(embeddable)
    ? buildLensChartAttachment({
        attributes: embeddable.getFullAttributes() as LensAttributes,
        title: getTitle(embeddable),
        dataSourceDescription,
        timeRange,
        panelSettings: pick(embeddable.serializeState(), [...PANEL_SETTINGS_KEYS, 'description']),
      })
    : {
        type: VISUALIZATION_ATTACHMENT_TYPE,
        data: panelToVisualizationData(
          {
            type: embeddable.type,
            config: getPanelState(embeddable, draft),
            grid: dashboardContext?.grid,
          },
          { title: getPanelTitle(embeddable), query: dataSourceDescription, time_range: timeRange }
        ),
      };
  const link = dashboardContext?.link;
  const context: VisualizationContext = {
    ...getPageContext(embeddable),
    ...dashboardContext?.context,
    ...(link && { dashboard_attachment_id: link.dashboardAttachmentId, panel_id: link.panelId }),
    ...(link &&
      draft && {
        draft: getCustomContentFingerprint(getPanelState(embeddable) as CustomContentState),
      }),
  };
  return {
    ...copy,
    // a linked copy keeps its id, so adding the panel again is a new version of the same copy
    ...(link && { id: `panel-${link.dashboardAttachmentId}-${link.panelId}` }),
    ...(copy.data && Object.keys(context).length && { data: { ...copy.data, context } }),
  };
};

/**
 * Sends a copy of any panel to the chat. A copy of a panel of the open dashboard links to the
 * dashboard attachment the chat has of it, so the agent edits the panel there.
 */
export const createAddToChatAction = ({
  agentBuilder,
  analytics,
  canWriteDashboards,
  dashboardAppApi$,
  linkedDashboard$,
}: AddToChatActionDeps): ActionDefinition<AddToChatActionContext> => {
  /** Adds the open dashboard to the chat unless it has it, returning the attachment copies link to. */
  const attachDashboard = async (dashboardApi: DashboardApi): Promise<string | undefined> => {
    const { activeConversation$ } = agentBuilder.events.ui;
    if (!(await firstValueFrom(activeConversation$))) {
      agentBuilder.openChat();
    }
    // the link arrives once the chat has published its conversation, however long it takes to load
    const chatClosed$ = activeConversation$.pipe(
      skipWhile((active) => !active),
      filter((active) => !active)
    );
    const dashboardClosed$ = dashboardAppApi$.pipe(filter((api) => api !== dashboardApi));
    const linkedDashboard = await firstValueFrom(
      linkedDashboard$.pipe(
        filter((linked) => linked?.api === dashboardApi),
        takeUntil(merge(chatClosed$, dashboardClosed$))
      ),
      { defaultValue: undefined }
    );
    return linkedDashboard?.attach();
  };

  const getOpenDashboardApi = (embeddable: CopyablePanel): DashboardApi | undefined => {
    const dashboardApi = dashboardAppApi$.getValue();
    return apiHasParentApi(embeddable) && embeddable.parentApi === dashboardApi
      ? dashboardApi
      : undefined;
  };

  /** An empty panel has nothing to copy, so it goes in only as a copy the agent fills on the dashboard. */
  const canLinkPanel = (embeddable: CopyablePanel): boolean => {
    const dashboardApi = getOpenDashboardApi(embeddable);
    return canWriteDashboards && !!dashboardApi && canApplyAgentChangesInPlace(dashboardApi);
  };

  const canAddToChat = async (embeddable: unknown, draft?: CustomContentState): Promise<boolean> => {
    if (!isCopyablePanel(embeddable)) return false;
    if (isEmptyCustomPanel(embeddable, draft) && !canLinkPanel(embeddable)) return false;
    const parent = apiHasParentApi(embeddable) ? embeddable.parentApi : undefined;
    if (parent && canvasDashboardApis.has(parent)) {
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
    isCompatible: ({ embeddable, draft }) => canAddToChat(embeddable, draft),
    execute: async ({ embeddable, pathway = PANEL_ADD_TO_CHAT_PATHWAY, draft }) => {
      if (!isCopyablePanel(embeddable) || !(await canAddToChat(embeddable, draft))) {
        return;
      }
      const dashboardApi = getOpenDashboardApi(embeddable);
      const dashboardContext = dashboardApi
        ? getDashboardContext(embeddable, dashboardApi, await attachDashboard(dashboardApi))
        : undefined;
      if (isEmptyCustomPanel(embeddable, draft) && !dashboardContext?.link) return;
      await addAttachmentToChat(agentBuilder, buildPanelCopy(embeddable, dashboardContext, draft));
      try {
        analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.AddToChatClicked, {
          pathway,
          attachments: [VISUALIZATION_ATTACHMENT_TYPE],
        });
      } catch {
        // never break the action on telemetry errors
      }
    },
  };
};
