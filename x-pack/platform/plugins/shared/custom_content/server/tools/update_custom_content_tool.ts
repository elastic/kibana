/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { getToolResultId } from '@kbn/agent-builder-server';
import { ATTACHMENT_REF_ACTOR } from '@kbn/agent-builder-common/attachments';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server/tools/builtin';
import { buildCustomContentConfig } from '@kbn/agent-builder-visualizations-server';
import {
  CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID,
  CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID,
  customContentPanelUpdateSchema,
  isAddedDataQuery,
} from '@kbn/custom-content-common';
import {
  CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  type CustomContentContextAttachmentData,
} from '../../common/panel_context_attachment';
import { readContextQueries, toContextQueries } from '../../common/panel_context_queries';
import { readPanelContextData } from '../../common/read_panel_context_data';
import {
  CUSTOM_CONTENT_UPDATED_UI_EVENT,
  type CustomContentUpdatedUiEventData,
} from '../../common/ui_events';

const updateCustomContentSchema = customContentPanelUpdateSchema;

/**
 * Only panels the user explicitly sent to chat have a context attachment, but any panel on the
 * attached dashboard can still be edited through the dashboard tool, which targets the panel by id and
 * needs no attachment. Spelling that route out is what stops the agent from dead-ending — left to
 * itself it invents remediations like asking the user to click the panel, which attaches nothing.
 */
const NOT_ATTACHED_REMEDIATION =
  `If this panel is on the dashboard attached to this conversation, do not ask the user for anything — edit it with \`${CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID}\` by listing the panel's id in \`panels\` with \`content: { type: "custom_content" }\` plus the requested \`query\` and/or \`dataQueries\` (read the dashboard attachment to find the id; for a dashboard panel it is the same value as embeddable_id). ` +
  'Only if no dashboard is attached, ask the user to open that panel\'s context menu, choose Edit, then "Refine with chat". Never suggest clicking the panel — that attaches nothing.';

export const createUpdateCustomContentTool = (): BuiltinToolDefinition<
  typeof updateCustomContentSchema
> => ({
  id: CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID,
  type: ToolType.builtin,
  annotations: {
    title: 'Update Custom Content Panel',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  tags: ['custom_content'],
  excludeFromMcp: true,
  description: `Update the custom content panel from a natural-language prompt and/or changes to its queries.

- Provide \`prompt\` to describe what to create or change. The server generates the HTML template.
- When only \`prompt\` is provided (style or layout change, no change to the data), the server refines the existing template directly — no query generation or sampling, preserving layout and design. The panel's queries are kept.
- When the edit needs different data, such as a new measure ("also show the average bytes"), a new grouping or filter, or another time window, also pass \`dataQueries\` with an entry at the position of the query to change: \`{ description: "…", index: "…" }\`. Without it the stored query is kept and the new data can never appear. The server regenerates that query from the description, keeping the parts the request does not change, and samples the new schema before generating so the template matches the data. Do not write the query yourself; give \`esql\` only when the user supplied a query to use as it is.
- To make values clickable so that they filter the dashboard, when the panel's query renames the column they come from (\`BY host = host.keyword\`, or a \`RENAME\`), also pass \`dataQueries\` with a \`description\` at that position that says the grouping column keeps its field name (\"the ten host.keyword values with the most requests, grouped by host.keyword under its own name\"), so the query is regenerated without the rename. A click can only filter on a column that keeps its field name, so with \`prompt\` alone the template cannot add it.
- A panel can hold several queries (read by the template as \`queries[1]\`, \`queries[2]\`, … next to \`rows\`, the first query). In \`dataQueries\`, an entry with \`description\` regenerates the query at its position, one with \`esql\` replaces it, \`{}\` keeps it, \`{ remove: true }\` removes it (the later queries move up and the server updates the template), and an entry past the current queries adds one. Queries not listed are kept, and positions refer to the current queries. A description needs a \`prompt\` saying how the panel should now use the data.
- Pass \`removeAllQueries: true\` to make the panel static, with no data. It cannot be combined with \`dataQueries\`.

This tool only reaches panels whose context is attached to the conversation — that happens when the user picks "Refine with chat" on a panel. For any other custom content panel on the attached dashboard, use \`${CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID}\` instead, listing the panel's id in \`panels\` with \`type: "custom_content"\` content; it targets the panel by id and needs no attachment.

On success this returns \`attachment_id\` and \`version\`. You MUST render the updated panel inline as the last part of your response by emitting \`<render_attachment id="{attachment_id}" version="{version}" />\` — without it the user cannot preview or step back through earlier versions of the panel.`,
  schema: updateCustomContentSchema,
  handler: async (
    { embeddable_id, prompt, dataQueries, removeAllQueries },
    { attachments, events, logger, esClient, modelProvider }
  ) => {
    const panelAttachments = attachments
      .getAll()
      .filter((a) => a.type === CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE);
    const contextAttachment = panelAttachments.find(
      (a) => readPanelContextData(a)?.embeddable_id === embeddable_id
    );

    if (!contextAttachment) {
      logger.warn(
        `custom_content_update_panel: no custom_content_context attachment found for embeddable_id "${embeddable_id}"`
      );
      const availableIds = panelAttachments
        .map((a) => readPanelContextData(a)?.embeddable_id)
        .filter(Boolean);
      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.error,
            data: {
              message: availableIds.length
                ? `No custom content panel with embeddable_id "${embeddable_id}" is attached to this conversation. Attached panels: ${availableIds.join(
                    ', '
                  )}. ${NOT_ATTACHED_REMEDIATION}`
                : `No custom content panel is attached to this conversation. ${NOT_ATTACHED_REMEDIATION}`,
            },
          },
        ],
      };
    }

    const currentData = readPanelContextData(contextAttachment);

    let built: Awaited<ReturnType<typeof buildCustomContentConfig>>;
    try {
      const existingQueries = currentData ? readContextQueries(currentData) : [];
      // The template only learns how to use a new `queries[n]` from the prompt, as on the dashboard tool.
      if (
        prompt === undefined &&
        dataQueries?.some((dataQuery, position) =>
          isAddedDataQuery(dataQuery, position, existingQueries.length)
        )
      ) {
        throw new Error(
          'A data query that adds a query needs a "prompt" saying how the panel should now use the data.'
        );
      }
      built = await buildCustomContentConfig({
        nlQuery: prompt,
        dataQueries,
        removeAllQueries,
        resolveEsqlVariables: currentData?.esql_variables?.length
          ? async () => currentData.esql_variables
          : undefined,
        timeRange: currentData?.time_range,
        existing: {
          esqlQueries: existingQueries,
          template: currentData?.panel_template || undefined,
        },
        modelProvider,
        logger,
        events,
        esClient,
      });
    } catch (err) {
      logger.error(`custom_content_update_panel: building the panel failed — ${err}`);
      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.error,
            data: { message: err instanceof Error ? err.message : String(err) },
          },
        ],
      };
    }

    const newData: CustomContentContextAttachmentData = {
      panel_template: built.template,
      ...toContextQueries(built.esqlQueries),
      panel_title: currentData?.panel_title,
      embeddable_id: currentData?.embeddable_id ?? '',
      // Carried over so a refined version still previews against the range the panel was
      // sent with, rather than silently reverting to the default.
      ...(currentData?.time_range ? { time_range: currentData.time_range } : {}),
      ...(currentData?.panel_height ? { panel_height: currentData.panel_height } : {}),
      ...(currentData?.esql_variables?.length
        ? { esql_variables: currentData.esql_variables }
        : {}),
      ...(currentData?.filters?.length ? { filters: currentData.filters } : {}),
      ...(currentData?.query ? { query: currentData.query } : {}),
      ...(currentData?.is_approximate ? { is_approximate: true } : {}),
      ...(currentData?.project_routing ? { project_routing: currentData.project_routing } : {}),
    };

    const updated = await attachments.update(
      contextAttachment.id,
      { data: newData },
      ATTACHMENT_REF_ACTOR.agent
    );

    if (updated) {
      events.sendUiEvent<typeof CUSTOM_CONTENT_UPDATED_UI_EVENT, CustomContentUpdatedUiEventData>(
        CUSTOM_CONTENT_UPDATED_UI_EVENT,
        { attachmentId: contextAttachment.id, data: newData }
      );
    }

    return {
      results: [
        {
          tool_result_id: getToolResultId(),
          type: ToolResultType.other,
          data: {
            message: 'Panel updated successfully.',
            attachment_id: contextAttachment.id,
            version: updated?.current_version,
          },
        },
      ],
    };
  },
});
