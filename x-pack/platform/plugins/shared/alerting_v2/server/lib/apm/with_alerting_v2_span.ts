/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createWithActiveSpan } from '@kbn/tracing-utils';
import { APP_ID } from '../constants';

/**
 * Span attributes shared by every alerting_v2 span, so all of them can be filtered the same way.
 */
export const ALERTING_V2_SPAN_ATTRIBUTES = {
  'kibana.plugin': APP_ID,
} as const;

/**
 * OpenTelemetry `withActiveSpan` preset with the alerting_v2 span attributes.
 */
export const withAlertingV2Span = createWithActiveSpan({
  attributes: ALERTING_V2_SPAN_ATTRIBUTES,
});
