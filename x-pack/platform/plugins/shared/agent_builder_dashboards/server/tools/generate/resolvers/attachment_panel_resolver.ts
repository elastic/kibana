/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { getLatestVersion } from '@kbn/agent-builder-common/attachments';
import {
  DASHBOARD_PANEL_ATTACHMENT_TYPE,
  isDashboardPanelAttachment,
} from '@kbn/agent-builder-dashboards-common';
import {
  VISUALIZATION_ATTACHMENT_TYPE,
  getEffectiveRenderer,
  isCustomContentVisualization,
  readAttachmentQueries,
  type VegaConfig,
  type VisualizationAttachmentData,
  type VisualizationRenderer,
} from '@kbn/agent-builder-visualizations-common';
import {
  getRequestPanelEmbeddableType,
  type PanelContent,
  type PanelContentAttempt,
  type RequestPanelType,
} from '@kbn/dashboard-agent-authoring';
import { toHjsonSpec } from '@kbn/vega-utils';
import { resolvePointedPanel } from './resolve_pointed_panel';

const PANEL_TYPE_BY_RENDERER: Readonly<Record<VisualizationRenderer, RequestPanelType>> = {
  lens: 'vis',
  vega: 'vega',
  custom_content: 'custom_content',
};

/** Maps a stored visualization payload onto the embeddable that renders it. */
const toPanelContent = (data: VisualizationAttachmentData): PanelContent => {
  const renderer = getEffectiveRenderer(data);
  const type = getRequestPanelEmbeddableType(PANEL_TYPE_BY_RENDERER[renderer]);

  // Custom content stores markup rather than a chart config, so its panel config is rebuilt.
  if (isCustomContentVisualization(data)) {
    const esqlQueries = readAttachmentQueries(data);
    return {
      type,
      config: {
        template: data.visualization.template,
        esql_query: esqlQueries.length ? esqlQueries : undefined,
      },
    };
  }

  // Vega attachments store the spec as text; the native `vega` panel takes `{ format, value }`.
  if (renderer === 'vega') {
    const { spec, ...vegaConfig } = data.visualization as VegaConfig;
    return { type, config: { ...vegaConfig, spec: toHjsonSpec(spec) } };
  }

  return { type, config: data.visualization };
};

/**
 * Turns a visualization attachment or a panel pointer into panel content, so the model never copies
 * the payload through a tool call. Failures are returned, not thrown, so they fail only their panel.
 */
export const createAttachmentPanelResolver = ({
  attachments,
}: {
  attachments: AttachmentStateManager;
}) => {
  return (attachmentId: string): PanelContentAttempt => {
    const fail = (error: string): PanelContentAttempt => ({ type: 'failure', error });

    const record = attachments.getAttachmentRecord(attachmentId);
    if (!record) {
      return fail(`Attachment "${attachmentId}" not found in this conversation.`);
    }

    if (isDashboardPanelAttachment(record)) {
      // copies the latest persisted version, without changes made earlier in this call
      const resolution = resolvePointedPanel(attachments, attachmentId);
      if ('error' in resolution) {
        return fail(resolution.error);
      }
      const { panel, pointerData } = resolution;
      if (pointerData.read_only) {
        return fail(
          `Panel pointer "${attachmentId}" was added when the user could not change dashboards, so its panel cannot be copied. If they have since been given access, ask them to add the panel to the chat again.`
        );
      }
      return { type: 'success', panelContent: { type: panel.type, config: panel.config } };
    }

    if (record.type !== VISUALIZATION_ATTACHMENT_TYPE) {
      return fail(
        `Attachment "${attachmentId}" is a "${record.type}" attachment; only ${VISUALIZATION_ATTACHMENT_TYPE} and ${DASHBOARD_PANEL_ATTACHMENT_TYPE} attachments can be added as panels.`
      );
    }

    const latestVersion = getLatestVersion(record);
    const data = latestVersion?.data as VisualizationAttachmentData | undefined;
    if (!data?.visualization) {
      return fail(`Attachment "${attachmentId}" has no readable visualization data.`);
    }

    return {
      type: 'success',
      panelContent: toPanelContent(data),
      ...(isCustomContentVisualization(data) ? { heightHint: data.visualization.height } : {}),
    };
  };
};
