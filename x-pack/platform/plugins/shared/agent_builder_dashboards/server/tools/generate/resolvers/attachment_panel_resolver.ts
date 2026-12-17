/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { getLatestVersion } from '@kbn/agent-builder-common/attachments';
import {
  VISUALIZATION_ATTACHMENT_TYPE,
  getEffectiveRenderer,
  isCustomContentVisualization,
  isEmbeddableVisualization,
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

const PANEL_TYPE_BY_RENDERER: Readonly<
  Record<Exclude<VisualizationRenderer, 'embeddable'>, RequestPanelType>
> = {
  lens: 'vis',
  vega: 'vega',
  custom_content: 'custom_content',
};

/** Maps a stored visualization payload onto the embeddable that renders it. */
export const toPanelContent = (data: VisualizationAttachmentData): PanelContent => {
  if (isEmbeddableVisualization(data)) {
    return { type: data.visualization.type, config: data.visualization.config };
  }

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
        ...(data.visualization.title && { title: data.visualization.title }),
      },
    };
  }

  // Vega attachments store the spec as text; the native `vega` panel takes `{ format, value }`.
  if (renderer === 'vega') {
    const { spec, ...vegaConfig } = data.visualization as VegaConfig;
    return { type, config: { ...vegaConfig, spec: toHjsonSpec(spec) } };
  }

  // a copy of a panel with its own time range keeps one, following the copy's current range
  const { time_range: ownTimeRange, ...panelSettings } = data.panel_settings ?? {};
  return {
    type,
    config: {
      ...data.visualization,
      ...panelSettings,
      ...(ownTimeRange !== undefined && data.time_range && { time_range: data.time_range }),
    },
  };
};

/**
 * Reads a visualization attachment from the conversation and turns its latest version into panel
 * content, so the model can place a visualization it already created without copying the payload
 * back through a tool call. Failures are returned, not thrown, so one bad attachment fails only its
 * own panel — the same way an unresolvable panel request behaves.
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

    if (record.type !== VISUALIZATION_ATTACHMENT_TYPE) {
      return fail(
        `Attachment "${attachmentId}" is a "${record.type}" attachment; only ${VISUALIZATION_ATTACHMENT_TYPE} attachments can be added as panels.`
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
