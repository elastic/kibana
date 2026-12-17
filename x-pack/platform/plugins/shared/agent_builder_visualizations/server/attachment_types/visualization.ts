/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  VISUALIZATION_ATTACHMENT_TYPE,
  isCustomContentVisualization,
  isAgentEditableVisualization,
  isEmbeddableVisualization,
  type ChartVisualizationAttachmentData,
  type VisualizationContext,
  type VisualizationAttachmentData,
  readAttachmentQueries,
} from '@kbn/agent-builder-visualizations-common';
import type {
  AttachmentResolveContext,
  AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import { GENERATE_DASHBOARD_TOOL_ID } from '@kbn/agent-builder-dashboards-common';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import {
  withLensReferences,
  toLensApiConfig,
  toSupportedChartType,
  extractEsqlFromLens,
} from '../lens_reference';
import { visualizationAttachmentDataSchema } from './visualization_schema';

/**
 * How the attachment describes itself to the agent, which picks its edit path from this.
 * Lens is the fallback because attachments predating the `renderer` field are Lens.
 */
/** What the model is told about the queries behind a visualization, one line each. */
const describeQueries = (data: VisualizationAttachmentData): string[] => {
  if (!isAgentEditableVisualization(data)) {
    return [
      'ES|QL: none (you cannot edit it: built on a data view, or a copy of another panel type)',
    ];
  }
  const queries = readAttachmentQueries(data);
  // Custom content is the only editable renderer that can be static.
  if (queries.length === 0) return ['ES|QL: none (static content)'];
  if (queries.length === 1) return [`ES|QL: ${queries[0]}`];
  return queries.map(
    (query, position) =>
      `ES|QL, read by the template as ${
        position === 0 ? 'rows' : `queries[${position}].rows`
      }: ${query}`
  );
};

/** The query and filters stored on the panel itself, which apply on top of the page ones. */
const getPanelSearchContext = (
  data: VisualizationAttachmentData
): VisualizationContext | undefined => {
  if (isCustomContentVisualization(data)) return undefined;
  const { query, filters } = (
    isEmbeddableVisualization(data) ? data.visualization.config : data.visualization
  ) as VisualizationContext;
  if (!query && !filters?.length) return undefined;
  return { ...(query && { query }), ...(filters?.length && { filters }) };
};

const describeKind = (data: VisualizationAttachmentData): string => {
  if (isCustomContentVisualization(data)) {
    return 'Renderer: Custom content (HTML template)';
  }
  if (isEmbeddableVisualization(data)) {
    return data.title
      ? `Panel type: ${data.visualization.type}, titled "${data.title}"`
      : `Panel type: ${data.visualization.type}`;
  }
  if (data.renderer === 'vega') {
    return 'Renderer: Vega';
  }
  return data.chart_type ? `Chart type: ${data.chart_type}` : 'Renderer: Lens';
};

/**
 * Creates the definition for the unified `visualization` attachment type.
 *
 * This type supports both:
 * - **By-value**: consumer provides content (`data`) directly.
 * - **By-reference**: consumer provides `origin` (a saved object ID string) →
 *   `resolve()` snapshots the content once at add time.
 *
 * After creation, all attachments behave identically — the agent doesn't know
 * whether something was originally by-reference.
 */
export const createVisualizationAttachmentType = (): AttachmentTypeDefinition<
  typeof VISUALIZATION_ATTACHMENT_TYPE,
  VisualizationAttachmentData
> => {
  return {
    id: VISUALIZATION_ATTACHMENT_TYPE,

    validate: (input) => {
      const parseResult = visualizationAttachmentDataSchema.safeParse(input);
      if (parseResult.success) {
        return { valid: true, data: parseResult.data };
      }
      return { valid: false, error: parseResult.error.message };
    },

    resolve: async (
      origin: string,
      context: AttachmentResolveContext
    ): Promise<ChartVisualizationAttachmentData | undefined> => {
      if (!context.savedObjectsClient) return undefined;

      try {
        const resolveResult = await context.savedObjectsClient.resolve('lens', origin);
        const savedObject = resolveResult.saved_object;

        if (isSavedObjectErrorResult(savedObject)) {
          return undefined;
        }

        const lensAttributes = withLensReferences(
          savedObject.attributes as LensAttributes,
          savedObject.references
        );

        const lensApiConfig = toLensApiConfig(lensAttributes);

        return {
          renderer: 'lens',
          query: lensAttributes.title ?? origin,
          visualization: lensApiConfig as unknown as Record<string, unknown>,
          chart_type: toSupportedChartType(lensApiConfig.type),
          esql: extractEsqlFromLens(lensAttributes),
        };
      } catch {
        return undefined;
      }
    },

    format: (attachment) => ({
      getRepresentation: () => {
        const { data } = attachment;
        const panelSearchContext = getPanelSearchContext(data);
        return {
          type: 'text',
          value: [
            'Visualization attachment',
            ...(data.query ? [`Query: ${data.query}`] : []),
            describeKind(data),
            ...(data.time_range
              ? [`Time range: ${data.time_range.from} to ${data.time_range.to}`]
              : []),
            ...(data.context ? [`Context: ${JSON.stringify(data.context)}`] : []),
            ...(panelSearchContext
              ? [`Panel query and filters: ${JSON.stringify(panelSearchContext)}`]
              : []),
            ...describeQueries(data),
          ].join('\n'),
        };
      },
    }),

    isReadonly: false,

    getAgentDescription: () => {
      return `A visualization attachment contains a shared visualization payload and a renderer discriminator (lens, vega, custom_content, or embeddable). Vega specs live at visualization.spec; custom content HTML templates live at visualization.template; an embeddable is any other Kibana panel, stored as visualization.type and visualization.config. Time range can be controlled by configuring a time_range property directly on the attachment.data with from and to fields. Rendering it inline displays the visualization as a dynamic, interactive chart component in the conversation UI. Visualization attachments can also be added to dashboard compositions through dashboard panel-ingestion operations.
Only visualizations backed by ES|QL, and custom content, can be edited. You cannot edit the others (a copy of another panel type such as a map or saved search, or a Lens chart built on a data view): answer questions about them, and before recreating one as an ES|QL chart to apply a change, ask the user to confirm.
A visualization with \`context\` is a copy of a panel as the user saw it: \`time_range\` is the range it showed, and \`context\` holds the page query, filters, controls and ES|QL variables. Use them to read its data, keeping any time window its own query sets. A message with copies attached is about their panels, even when it does not name them. Later messages are about them only if they mention them or continue the same request.
When \`context.dashboard_attachment_id\` names a dashboard attachment in the conversation that still has the panel \`context.panel_id\`, that panel is the source of truth:
- Answer questions from the copy, without changing the dashboard.
- Make changes, including ones involving other panels (merging, layout, sizes, sections), in that dashboard with \`${GENERATE_DASHBOARD_TOOL_ID}\` and \`dashboardId\` set to \`context.dashboard_attachment_id\`, starting from the panel's config there. Never edit the copy or create a new visualization instead. If the panel cannot be edited, ask the user before recreating it as an ES|QL chart.
- When \`context.draft\` is set, the copy holds the user's unsaved edits from the panel editor, which the panel doesn't have yet. An edit to the panel starts from them, unless the panel changed since.
- To add it to another dashboard, add a panel with content \`{ type: "attachment", attachment_id: <the copy's attachment id> }\`.
Otherwise treat the copy like any other visualization. If you change a copy whose \`context.dashboard_attachment_id\` is set, tell the user the change applies to this copy only, not to the dashboard.`;
    },

    getTools: () => [],
  };
};
