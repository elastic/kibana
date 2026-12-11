/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  VISUALIZATION_ATTACHMENT_TYPE,
  MAX_VEGA_SPEC_LENGTH,
  DEFAULT_TIME_RANGE,
} from './constants';

export type {
  VisualizationAttachmentData,
  ChartVisualizationAttachmentData,
  EmbeddableVisualizationAttachmentData,
  VisualizationRenderer,
  VisualizationContext,
} from './visualization_types';
export {
  getEffectiveRenderer,
  isCustomContentVisualization,
  isAgentEditableVisualization,
  isEmbeddableVisualization,
  readAttachmentQueries,
  toQueryList,
} from './visualization_types';

export {
  addAttachmentToChat,
  buildLensChartAttachment,
  type LensChartCopyOptions,
  type VisualizationAttachmentInput,
} from './add_to_chat';

export { getLensConfigLabel, getVisualizationLabel } from './visualization_label';

export { buildVegaSavedVis, normalizeVegaConfig, type VegaConfig } from './vega_saved_vis';
