/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import {
  AGENT_BUILDER_EVENT_TYPES,
  type ReportDocumentReadParams,
} from '@kbn/agent-builder-common';

/**
 * Returns a function that reports how the server read a document. Never fails the read.
 * The agentBuilder plugin registers the event type. It runs first: this plugin requires it.
 */
export const createReportDocumentRead =
  ({ analytics, logger }: { analytics: AnalyticsServiceSetup; logger: Logger }) =>
  (params: ReportDocumentReadParams): void => {
    try {
      analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.DocumentRead, params);
    } catch (error) {
      logger.debug('Failed to report DocumentRead telemetry event', { error });
    }
  };
