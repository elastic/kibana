/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  changeHistoryTelemetryEvents,
  ChangeHistoryTelemetryEventTypes,
} from '@kbn/change-history-ui';
import { analyticsServiceMock } from '@kbn/core/public/mocks';
import {
  loadLibraryTelemetryEventTypes,
  RUN_WORKFLOW_EXECUTED_EVENT_TYPE,
} from '@kbn/workflows-ui';
import { workflowsTelemetryEvents } from './events/workflows';
import { WorkflowVisualEditorEventTypes } from './events/workflows/visual_editor/types';
import { TelemetryService } from './telemetry_service';

describe('TelemetryService', () => {
  it('registers workflow, visual editor, run workflow panel, template library, and change history event types', async () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    const service = new TelemetryService();

    service.setup({ analytics });

    await new Promise((resolve) => setImmediate(resolve));

    const libraryTelemetryEventTypes = await loadLibraryTelemetryEventTypes();
    const expectedEventCount =
      workflowsTelemetryEvents.length +
      1 +
      libraryTelemetryEventTypes.length +
      changeHistoryTelemetryEvents.length;

    expect(analytics.registerEventType).toHaveBeenCalledTimes(expectedEventCount);
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: RUN_WORKFLOW_EXECUTED_EVENT_TYPE })
    );
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: WorkflowVisualEditorEventTypes.GraphStepInserted })
    );
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'workflows_template_viewed' })
    );
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: ChangeHistoryTelemetryEventTypes.Opened,
      })
    );
  });
});
