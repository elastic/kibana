/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Conversation } from '@kbn/agent-builder-common';
import { getLatestVersion } from '@kbn/agent-builder-common/attachments';
import {
  CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID,
  CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID,
} from '@kbn/custom-content-common';
import { DASHBOARD_ATTACHMENT_TYPE } from '@kbn/agent-builder-dashboards-common';
import { VISUALIZATION_ATTACHMENT_TYPE } from '@kbn/agent-builder-visualizations-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { isRecord } from '../evaluator_utils';
import { extractVisualizations, type ExtractedVisualization } from '../extract_visualization';

/** A custom content panel as stored in the visualization attachment. */
export interface StoredCustomContent {
  /** The main query, the one the template reads as `rows`. Absent for a static panel. */
  esql?: string;
  /** Every query of the panel, in the order the template reads them: `rows`, `queries[1]`, ... */
  esqls?: string[];
  template?: string;
  height?: number;
}

/** A panel's attachment as it stood at one point of the conversation. */
export interface StoredPanelSnapshot {
  attachmentId?: string;
  /** The panel inside a dashboard attachment, which holds many panels; absent for a visualization. */
  panelId?: string;
  content?: StoredCustomContent;
  versionCount: number;
}

export interface CustomContentTaskOutput {
  errors: unknown[];
  messages: Array<{ message: string }>;
  steps?: Array<Record<string, unknown>>;
  /** The panel after the last turn; undefined when the agent created none. */
  after?: StoredCustomContent;
  /** The attachment holding `after`. */
  attachmentId?: string;
  /** The dashboard panel `after` was read from, when the attachment is a dashboard. */
  panelId?: string;
  /** Stored versions of that attachment after the last turn. */
  versionCount: number;
  /** The panel as it stood after the first turn; only for an example with a follow-up. */
  baseline?: StoredPanelSnapshot;
  /**
   * Where the agent stored the panel: a standalone visualization, a dashboard, the panel context that
   * "Refine with chat" attached, or nowhere.
   */
  storedIn: 'visualization' | 'dashboard' | 'panel_context' | 'none';
  /** Tool ids the agent called, in order, for diagnosing a run that produced no panel. */
  toolIds: string[];
  /** Tool ids of the follow-up turn alone; undefined for a single-turn example. */
  followUpToolIds?: string[];
  /** What the follow-up turn passed to the tools that build custom content, as short lines. */
  followUpToolArgs?: string[];
  /** The stored panel in the shape the low-score log prints, whichever attachment holds it. */
  visualizations: ExtractedVisualization[];
  /** Renderers of other visualizations the agent created instead (`lens`, `vega`). */
  otherRenderers: string[];
  agentTraceId?: string;
  traceId?: string;
  turns: number;
  prompts: unknown[];
}

/** Every query of a stored panel, the first one being the one the template reads as `rows`. */
export const getQueries = (content: StoredCustomContent | undefined): string[] =>
  content?.esqls ?? (content?.esql ? [content.esql] : []);

const toQueries = (value: unknown): string[] => {
  const queries = (Array.isArray(value) ? value : [value]).map((query) =>
    typeof query === 'string' ? query : ''
  );
  return queries.some((query) => query.trim().length > 0) ? queries : [];
};

/** Reads the fields the evaluators score from one stored version of a visualization attachment. */
export const toStoredCustomContent = (data: unknown): StoredCustomContent | undefined => {
  if (!isRecord(data) || data.renderer !== 'custom_content') {
    return undefined;
  }
  const { visualization } = data;
  const stored: StoredCustomContent = {};
  // A list since a panel can have several queries, a string in attachments saved before that.
  const esqls = toQueries(data.esql);
  if (esqls.length > 0) {
    [stored.esql] = esqls;
    stored.esqls = esqls;
  }
  if (isRecord(visualization)) {
    if (typeof visualization.template === 'string') {
      stored.template = visualization.template;
    }
    if (typeof visualization.height === 'number') {
      stored.height = visualization.height;
    }
  }
  return stored;
};

/** Id of the custom content attachment the agent wrote last, from the create_visualization results. */
export const getLastCustomContentAttachmentId = (
  steps: Array<Record<string, unknown>> | undefined
): string | undefined =>
  extractVisualizations({ steps })
    .filter(({ renderer, attachmentId }) => renderer === 'custom_content' && attachmentId)
    .map(({ attachmentId }) => attachmentId)
    .pop();

/** The first and latest stored versions of one custom content attachment. */
export const readStoredCustomContent = (
  conversation: Conversation,
  attachmentId: string
): { before?: StoredCustomContent; after?: StoredCustomContent; versionCount: number } => {
  const attachment = conversation.attachments?.find(
    ({ id, type }) => id === attachmentId && type === VISUALIZATION_ATTACHMENT_TYPE
  );
  if (!attachment) {
    return { versionCount: 0 };
  }
  return {
    before: toStoredCustomContent(attachment.versions[0]?.data),
    after: toStoredCustomContent(getLatestVersion(attachment)?.data),
    versionCount: attachment.versions.length,
  };
};

const CUSTOM_CONTENT_PANEL_TYPE = 'custom_content';

/** The attachment that the last successful call of a tool wrote, from its result's `attachment_id`. */
const getLastAttachmentIdOf = (
  steps: Array<Record<string, unknown>> | undefined,
  isTool: (toolId: string) => boolean
): string | undefined => {
  for (const step of [...(steps ?? [])].reverse()) {
    if (step.type !== 'tool_call' || !isTool(String(step.tool_id))) {
      continue;
    }
    for (const result of Array.isArray(step.results) ? step.results : []) {
      if (
        isRecord(result) &&
        isRecord(result.data) &&
        typeof result.data.attachment_id === 'string'
      ) {
        return result.data.attachment_id;
      }
    }
  }
  return undefined;
};

/**
 * Id of the dashboard attachment the agent wrote last. The tool result only carries a summary; the
 * panels live on the conversation attachment.
 */
export const getLastWrittenDashboardId = (
  steps: Array<Record<string, unknown>> | undefined
): string | undefined =>
  getLastAttachmentIdOf(steps, (toolId) => toolId === CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID);

/**
 * The attachment "Refine with chat" sends with a panel, as the custom content plugin defines it. The
 * plugin is not a dependency of this package, so its id is repeated here.
 */
export const CUSTOM_CONTENT_PANEL_CONTEXT_ATTACHMENT_TYPE = 'platform.custom_content.panel_context';

/** Id of the panel context the agent updated last with `custom_content_update_panel`. */
export const getLastUpdatedPanelContextId = (
  steps: Array<Record<string, unknown>> | undefined
): string | undefined =>
  getLastAttachmentIdOf(steps, (toolId) => toolId.includes(CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID));

/**
 * The panel as the latest version of a panel context holds it: the update tool writes the new
 * template and queries back into the attachment it was given.
 */
export const readStoredCustomContentFromPanelContext = (
  conversation: Conversation,
  attachmentId: string
): { after?: StoredCustomContent; versionCount: number } => {
  const attachment = conversation.attachments?.find(
    ({ id, type }) => id === attachmentId && type === CUSTOM_CONTENT_PANEL_CONTEXT_ATTACHMENT_TYPE
  );
  if (!attachment) {
    return { versionCount: 0 };
  }
  const data = getLatestVersion(attachment)?.data;
  const versionCount = attachment.versions.length;
  if (!isRecord(data)) {
    return { versionCount };
  }
  const after: StoredCustomContent = {};
  // The main query is `esql_query` and the others `additional_esql_queries`, as the plugin stores them.
  const esqls =
    typeof data.esql_query === 'string'
      ? toQueries([
          data.esql_query,
          ...(Array.isArray(data.additional_esql_queries) ? data.additional_esql_queries : []),
        ])
      : [];
  if (esqls.length > 0) {
    [after.esql] = esqls;
    after.esqls = esqls;
  }
  if (typeof data.panel_template === 'string') {
    after.template = data.panel_template;
  }
  return { after, versionCount };
};

interface DashboardPanel {
  id?: string;
  type?: string;
  config?: unknown;
}

/** Every custom content panel of a dashboard version, including those inside sections. */
const readCustomContentPanels = (dashboardData: unknown): DashboardPanel[] => {
  if (!isRecord(dashboardData) || !Array.isArray(dashboardData.panels)) {
    return [];
  }
  const widgets: unknown[] = dashboardData.panels.flatMap((widget: unknown) =>
    isRecord(widget) && Array.isArray(widget.panels) ? widget.panels : [widget]
  );
  return widgets.filter(
    (widget): widget is DashboardPanel =>
      isRecord(widget) && widget.type === CUSTOM_CONTENT_PANEL_TYPE
  );
};

const toStoredFromPanel = (panel: DashboardPanel | undefined): StoredCustomContent | undefined => {
  if (!panel) {
    return undefined;
  }
  const config = isRecord(panel.config) ? panel.config : {};
  const stored: StoredCustomContent = {};
  const esqls = toQueries(config.esql_query);
  if (esqls.length > 0) {
    [stored.esql] = esqls;
    stored.esqls = esqls;
  }
  if (typeof config.template === 'string') {
    stored.template = config.template;
  }
  return stored;
};

/**
 * The custom content panel of a dashboard attachment: the latest version of the panel the agent
 * wrote last, and that same panel (matched by id) in the first version that has it. A dashboard
 * carries no per-panel height, so `height` stays unset.
 */
export const readStoredCustomContentFromDashboard = (
  conversation: Conversation,
  attachmentId: string
): {
  before?: StoredCustomContent;
  after?: StoredCustomContent;
  versionCount: number;
  panelId?: string;
} => {
  const attachment = conversation.attachments?.find(
    ({ id, type }) => id === attachmentId && type === DASHBOARD_ATTACHMENT_TYPE
  );
  if (!attachment) {
    return { versionCount: 0 };
  }

  const latestPanels = readCustomContentPanels(getLatestVersion(attachment)?.data);
  const latest = latestPanels[latestPanels.length - 1];
  const first = attachment.versions
    .map(({ data }) => readCustomContentPanels(data).find(({ id }) => id === latest?.id))
    .find((panel) => panel !== undefined);

  return {
    before: toStoredFromPanel(first),
    after: toStoredFromPanel(latest),
    versionCount: attachment.versions.length,
    panelId: latest?.id,
  };
};

/** Renderers of the non-custom-content visualizations the agent created in these steps. */
export const getOtherRenderers = (steps: Array<Record<string, unknown>> | undefined): string[] => [
  ...new Set(
    extractVisualizations({ steps })
      .map(({ renderer }) => renderer ?? 'lens')
      .filter((renderer) => renderer !== 'custom_content')
  ),
];

/** Why a run has no custom content panel, naming what the agent did instead. */
/**
 * Finds the panel the agent stored in the steps of a conversation and reads it: a standalone
 * visualization or, when there is none, the dashboard written by `generate_dashboard`, or else the
 * panel context updated by `custom_content_update_panel` ("Refine with chat").
 */
export const findStoredPanel = (
  steps: Array<Record<string, unknown>> | undefined,
  conversation: Conversation
): StoredPanelSnapshot & { storedIn: CustomContentTaskOutput['storedIn'] } => {
  const visualizationId = getLastCustomContentAttachmentId(steps);
  if (visualizationId) {
    const { after, versionCount } = readStoredCustomContent(conversation, visualizationId);
    return {
      attachmentId: visualizationId,
      content: after,
      versionCount,
      storedIn: 'visualization',
    };
  }
  const dashboardId = getLastWrittenDashboardId(steps);
  if (dashboardId) {
    const { after, versionCount, panelId } = readStoredCustomContentFromDashboard(
      conversation,
      dashboardId
    );
    return {
      attachmentId: dashboardId,
      panelId,
      content: after,
      versionCount,
      storedIn: 'dashboard',
    };
  }
  const panelContextId = getLastUpdatedPanelContextId(steps);
  if (panelContextId) {
    const { after, versionCount } = readStoredCustomContentFromPanelContext(
      conversation,
      panelContextId
    );
    return {
      attachmentId: panelContextId,
      content: after,
      versionCount,
      storedIn: 'panel_context',
    };
  }
  return { versionCount: 0, storedIn: 'none' };
};

const CREATE_VISUALIZATION_TOOL_ID = 'platform.core.create_visualization';
const PROMPT_EXCERPT_LENGTH = 80;

const flag = (value: unknown): string =>
  value === undefined || value === null ? 'unset' : String(value);

const count = (value: unknown): string => (Array.isArray(value) ? String(value.length) : 'unset');

const excerpt = (value: unknown): string =>
  typeof value === 'string' ? JSON.stringify(value.slice(0, PROMPT_EXCERPT_LENGTH)) : 'unset';

/**
 * Summarizes what each tool call of these steps passed for a custom content panel: how many data
 * queries and whether it removed them all, never the queries themselves. It tells an agent that
 * left out `dataQueries` from one that passed them and still got no query.
 */
export const getCustomContentToolArgs = (
  steps: Array<Record<string, unknown>> | undefined
): string[] =>
  (steps ?? []).flatMap((step) => {
    if (step.type !== 'tool_call' || !isRecord(step.params)) {
      return [];
    }
    const { params } = step;
    const toolId = String(step.tool_id);

    if (toolId === CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID && Array.isArray(params.panels)) {
      return params.panels.flatMap((item: unknown) =>
        isRecord(item) && isRecord(item.content) && item.content.type === 'custom_content'
          ? [
              `${toolId} panel ${String(item.id)}: dataQueries=${count(
                item.content.dataQueries
              )} removeAllQueries=${flag(item.content.removeAllQueries)} query=${excerpt(
                item.content.query
              )}`,
            ]
          : []
      );
    }

    if (toolId === CREATE_VISUALIZATION_TOOL_ID && isRecord(params.target)) {
      const { target } = params;
      return target.type === 'custom_content' || target.type === 'attachment'
        ? [
            `${toolId} ${String(target.type)}: dataQueries=${count(
              target.dataQueries
            )} removeAllQueries=${flag(target.removeAllQueries)} query=${excerpt(params.query)}`,
          ]
        : [];
    }

    if (toolId.includes(CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID)) {
      return [
        `${toolId}: dataQueries=${count(params.dataQueries)} removeAllQueries=${flag(
          params.removeAllQueries
        )} prompt=${excerpt(params.prompt)}`,
      ];
    }

    return [];
  });

const TEMPLATE_EXCERPT_LENGTH = 200;

export const toLoggedVisualizations = (
  stored: StoredCustomContent | undefined,
  attachmentId: string | undefined
): ExtractedVisualization[] =>
  stored
    ? [
        {
          esql: getQueries(stored).join('\n\n'),
          renderer: 'custom_content',
          attachmentId,
          visualization: {
            height: stored.height,
            template: `${(stored.template ?? '').slice(0, TEMPLATE_EXCERPT_LENGTH)}${
              (stored.template ?? '').length > TEMPLATE_EXCERPT_LENGTH ? '…' : ''
            }`,
          },
        },
      ]
    : [];

export const describeMissingPanel = (output: CustomContentTaskOutput): string => {
  const instead =
    output.otherRenderers.length > 0 ? ` It created: ${output.otherRenderers.join(', ')}.` : '';
  const tools = output.toolIds.length > 0 ? ` Tools: ${output.toolIds.join(', ')}.` : '';
  return `The agent did not store a custom content panel.${instead}${tools}`;
};

/** Error messages from the agent's tool calls, shortened, for diagnosing a bypassed or failed path. */
export const getToolErrors = (steps: Array<Record<string, unknown>> | undefined): string[] =>
  (steps ?? []).flatMap((step) => {
    if (step.type !== 'tool_call' || !Array.isArray(step.results)) {
      return [];
    }
    return step.results.flatMap((result: unknown) =>
      isRecord(result) && result.type === ToolResultType.error && isRecord(result.data)
        ? [`${String(step.tool_id)}: ${String(result.data.message ?? '').slice(0, 200)}`]
        : []
    );
  });
