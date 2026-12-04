/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import {
  DASHBOARD_PANEL_ATTACHMENT_TYPE,
  dashboardPanelAttachmentDataSchema,
  type DashboardPanelAttachment,
} from '@kbn/agent-builder-dashboards-common';
import {
  getConfigPanelContentType,
  getRequestPanelContentType,
} from '@kbn/dashboard-agent-authoring';
import { internalTools } from '@kbn/agent-builder-common';
import { dashboardTools } from '../../common';

/** A pointer carries only ids: the agent reads it and the dashboard through `attachment_read`. */
export const createDashboardPanelAttachmentType = ({
  canWriteDashboards,
}: {
  canWriteDashboards: (request: KibanaRequest) => Promise<boolean>;
}): AttachmentTypeDefinition<
  typeof DASHBOARD_PANEL_ATTACHMENT_TYPE,
  DashboardPanelAttachment['data']
> => ({
  id: DASHBOARD_PANEL_ATTACHMENT_TYPE,
  isReadonly: true,
  validate: (input) => {
    const parseResult = dashboardPanelAttachmentDataSchema.safeParse(input);
    return parseResult.success
      ? { valid: true, data: parseResult.data }
      : { valid: false, error: parseResult.error.message };
  },
  format: async (attachment, { request }) => {
    const value = formatDashboardPanelAttachment(attachment, await canWriteDashboards(request));
    return { getRepresentation: () => ({ type: 'text', value }) };
  },
  getAgentDescription: () =>
    `A dashboard panel attachment points at one panel of a dashboard attachment in this conversation: the user is referring to that panel in the message it is attached to. It carries no configuration: read it with \`attachment_read\` to get its \`dashboard_attachment_id\`, panel id and type. The panel's config, with the ES|QL of a chart or the text of a markdown panel, is in the dashboard attachment: read that by its \`dashboard_attachment_id\` and find the panel by id. To read the panel's data in the time range the user sees it in, take the first of: the panel's own custom time range in its config, the time slider control's selection, as its start and end percentages of the next range that applies, the dashboard attachment's \`time_range\`, and the screen context's time range. Keep any fixed time window the panel's query sets itself. This range is only for reading the panel's data: it never sets the dashboard's time range.
- The message a pointer is attached to is about that panel, even when it does not mention it. A message with several pointers is about all of their panels. Tell from the message what the user wants:
  - A question about the panel or its data (what it shows, why a value looks the way it does, an error): read the panel, then answer in chat with whichever skill fits the question. Do not change the dashboard.
  - A change to the panel: load the dashboards skill and edit the panel in place through \`${dashboardTools.generateDashboard}\`, with \`dashboardId\` set to its \`dashboard_attachment_id\` and the panel edit the pointer's text gives, by its panel id. Never create a new visualization attachment or add a new panel to refine a panel that already exists. After editing, render only the dashboard attachment.
  - A change that \`${dashboardTools.generateDashboard}\` says cannot be made because the panel cannot be edited: do not change it. Call \`${internalTools.askUserQuestion}\` on its own, never alongside other tool calls, with one question that says the panel cannot be edited and offers to recreate it as an ES|QL chart that can be, with the change applied. Recreate it only when the user accepts, as that error says, in the original panel's section, and leave the panel unchanged when they decline or skip the question. When that tool is not available or returns an error, tell the user in text that the panel cannot be edited and that recreating it as an ES|QL chart needs their confirmation, and leave it unchanged.
  - Moving or copying the panel, to a section or another dashboard: do it as the pointer's text says, whether or not the panel can be edited.
  - Any change, move, copy or removal when the pointer's text says the user cannot change the dashboard: do not call \`${dashboardTools.generateDashboard}\` or create any attachment. Tell the user they don't have permission to change dashboards; questions about the panel and its data can still be answered.
- A pointer from an earlier message does not make later messages about its panel: handle a later message on its own, unless it mentions the panel, continues the same change, or answers your question or offer about the panel.
- If the panel no longer exists, tell the user instead of recreating it.`,
});

/** A request kind takes the change as a query; a by-value kind takes its whole new config. */
const getEditContent = (panelType: string): string => {
  const requestType = getRequestPanelContentType(panelType);
  if (requestType) {
    return `{ type: ${JSON.stringify(requestType)}, query: <the change> }`;
  }
  const configType = getConfigPanelContentType(panelType);
  if (configType) {
    return `{ type: ${JSON.stringify(
      configType
    )}, config: <the panel's current config with the change applied> }`;
  }
  return "{ type: <the panel's kind>, query: <the change> }";
};

// The label is a user-authored panel title: quote every value so none can break out of the text.
const formatDashboardPanelAttachment = (
  {
    id: pointerId,
    data: {
      dashboard_attachment_id: dashboardAttachmentId,
      panel_id: panelId,
      label,
      panel_type: panelType,
    },
  }: DashboardPanelAttachment,
  canWrite: boolean
): string => {
  const quotedDashboardId = JSON.stringify(dashboardAttachmentId);
  const quotedPanelId = JSON.stringify(panelId);
  const panelText = `Points at the panel ${
    label ? `${JSON.stringify(label)} ` : ''
  }(panelId: ${quotedPanelId}, type: ${JSON.stringify(panelType)}) on the dashboard attachment ${quotedDashboardId}.`;
  if (!canWrite) {
    return `${panelText} The user cannot change dashboards: read the panel's config in the dashboard attachment to answer questions about it or its data, but do not edit, move, copy, recreate or remove it. If they ask for a change, tell them they don't have permission to change dashboards.`;
  }
  const generateCall = (panels: string): string =>
    `call \`${dashboardTools.generateDashboard}\` with \`dashboardId: ${quotedDashboardId}\` and \`panels: ${panels}\``;
  const editText = `To edit it, ${generateCall(
    `[{ id: ${quotedPanelId}, content: ${getEditContent(panelType)} }]`
  )}.`;
  return `${panelText} ${editText} To move it to a section, ${generateCall(
    `[{ id: ${quotedPanelId}, section: <the section id, or null for the top level> }]`
  )}. To copy it, add a panel with \`content: { type: "attachment", attachment_id: ${JSON.stringify(
    pointerId
  )} }\`.`;
};
