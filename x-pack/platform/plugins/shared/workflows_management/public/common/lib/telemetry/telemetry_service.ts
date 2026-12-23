/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { loadLibraryTelemetryEventTypes, runWorkflowExecutedEventType } from '@kbn/workflows-ui';
import { workflowSetupTelemetryEvents } from './events/workflows/setup_events';
import type { TelemetryServiceClient, TelemetryServiceSetupParams } from './types';

/**
 * Service that interacts with the Core's analytics module
 * to trigger custom events for Workflows plugin features
 */
export class TelemetryService {
  private analytics: AnalyticsServiceSetup | null = null;

  public setup({ analytics }: TelemetryServiceSetupParams) {
    this.analytics = analytics;
    workflowSetupTelemetryEvents.forEach((eventConfig) => analytics.registerEventType(eventConfig));
    // Reported by the visual editor, which loads long after setup.
    // Loaded on demand to keep the event schemas out of the page-load bundle.
    void import('./events/workflows/visual_editor')
      .then(({ workflowVisualEditorTelemetryEvents }) =>
        workflowVisualEditorTelemetryEvents.forEach((eventConfig) =>
          analytics.registerEventType(eventConfig)
        )
      )
      .catch(() => {
        // Telemetry registration must not break plugin setup.
      });
    // Reported by the shared RunWorkflowPanel that other plugins render, which cannot register it itself.
    analytics.registerEventType(runWorkflowExecutedEventType);
    // Reported by the shared Workflow Template library components, which load long after setup.
    // Loaded on demand to keep the event schemas out of the page-load bundle.
    void loadLibraryTelemetryEventTypes()
      .then((eventTypes) =>
        eventTypes.forEach((eventType) => analytics.registerEventType(eventType))
      )
      .catch(() => {
        // Telemetry registration must not break plugin setup.
      });

    // Lazy-load via @kbn/change-history-ui/telemetry to avoid pulling React UI into page-load bundle.
    void import('@kbn/change-history-ui/telemetry')
      .then(({ registerChangeHistoryTelemetryEvents }) => {
        registerChangeHistoryTelemetryEvents(analytics);
      })
      .catch(() => {
        // Telemetry registration must not break plugin setup.
      });
  }

  public getClient(): TelemetryServiceClient {
    const reportEvent = this.analytics?.reportEvent.bind(this.analytics);

    if (!this.analytics || !reportEvent) {
      throw new Error(
        'The TelemetryService.setup() method has not been invoked, be sure to call it during the plugin setup.'
      );
    }

    return { reportEvent };
  }
}
