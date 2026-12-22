/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { ESQLValuesPreview } from './src/esql_values_preview';
export { ApproximationBadge } from './src/approximation_badge';
export {
  StepPreviewBanner,
  type StepPreviewBannerProps,
} from './src/step_preview/step_preview_banner';
export { getStepColumnChanges, type StepColumnChanges } from './src/step_preview/column_changes';
export {
  canPreviewStep,
  getStepPreviewQuery,
  STEP_PREVIEW_ROWS,
} from './src/step_preview/step_preview_query';
export {
  ESQL_STEP_PREVIEW_EVENT_TYPE,
  reportStepPreviewEvent,
  type StepPreviewEvent,
} from './src/step_preview/report_step_preview_event';
export type {
  StepPreviewHost,
  StepPreviewRequest,
  StepPreviewTrigger,
} from './src/step_preview/types';
