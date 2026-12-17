/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardPanel } from '@kbn/as-code-dashboard-schema';
import type { VisualizationAttachmentData } from '@kbn/agent-builder-visualizations-common';
import { CUSTOM_CONTENT_EMBEDDABLE_TYPE, type CustomContentState } from '@kbn/custom-content-common';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import { specToEditorValue, type VegaReplacementPanelConfig } from '@kbn/vega-utils';
import { toAttachmentPanelContent } from './to_attachment';

interface PanelCopyOptions {
  title?: string;
  /** What the panel is built on, e.g. its data views, for the agent to query its data. */
  query?: string;
  time_range?: { from: string; to: string };
}

/**
 * Copies the serialized state of a panel other than Lens into visualization attachment data: a
 * by-value Vega panel and a custom content panel keep their renderers, any other panel is stored as
 * an embeddable.
 */
export const panelToVisualizationData = (
  panel: Pick<DashboardPanel, 'type' | 'config'>,
  { title, query = '', time_range }: PanelCopyOptions = {}
): VisualizationAttachmentData => {
  const { type, config } = toAttachmentPanelContent(panel);
  const shared = { query, ...(time_range && { time_range }) };
  if (type === VEGA_EMBEDDABLE_TYPE && 'spec' in config) {
    const { spec, ...vegaConfig } = config as VegaReplacementPanelConfig;
    return {
      ...shared,
      renderer: 'vega',
      visualization: {
        ...(title && { title }),
        ...vegaConfig,
        spec: specToEditorValue(spec),
      },
    };
  }
  if (type === CUSTOM_CONTENT_EMBEDDABLE_TYPE) {
    const { template = '', esql_query: esql } = config as CustomContentState;
    return {
      ...shared,
      renderer: 'custom_content',
      visualization: { template, ...(title && { title }) },
      ...(esql?.length && { esql }),
    };
  }
  return {
    ...shared,
    renderer: 'embeddable',
    ...(title && { title }),
    visualization: { type, config },
  };
};
