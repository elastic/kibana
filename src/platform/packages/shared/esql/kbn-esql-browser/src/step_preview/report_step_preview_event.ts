/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnalyticsServiceStart } from '@kbn/core-analytics-browser';
import type { StepPreviewTrigger } from './types';

export const ESQL_STEP_PREVIEW_EVENT_TYPE = 'esql.step_preview';

export interface StepPreviewEvent {
  action: 'opened' | 'navigated' | 'continued_in_new_tab';
  /** What opened the preview. Only for the `opened` action. */
  trigger?: StepPreviewTrigger;
  /** The step the action is about, counting from 0. */
  stepIndex: number;
  stepCount: number;
}

/** Reports how a step preview is used. It never throws, so it cannot stop the action it measures. */
export const reportStepPreviewEvent = (
  analytics: Pick<AnalyticsServiceStart, 'reportEvent'>,
  { action, trigger, stepIndex, stepCount }: StepPreviewEvent
): void => {
  try {
    analytics.reportEvent(ESQL_STEP_PREVIEW_EVENT_TYPE, {
      action,
      ...(trigger ? { trigger } : {}),
      step_index: stepIndex,
      step_count: stepCount,
    });
  } catch {
    // The event type is registered by the esql plugin, which can be disabled.
  }
};
