/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQL_STEP_PREVIEW_EVENT_TYPE, reportStepPreviewEvent } from './report_step_preview_event';

describe('reportStepPreviewEvent', () => {
  it('reports what the user did and on which step', () => {
    const reportEvent = jest.fn();

    reportStepPreviewEvent(
      { reportEvent },
      { action: 'opened', trigger: 'shortcut', stepIndex: 1, stepCount: 4 }
    );
    reportStepPreviewEvent({ reportEvent }, { action: 'navigated', stepIndex: 2, stepCount: 4 });

    expect(reportEvent).toHaveBeenNthCalledWith(1, ESQL_STEP_PREVIEW_EVENT_TYPE, {
      action: 'opened',
      trigger: 'shortcut',
      step_index: 1,
      step_count: 4,
    });
    expect(reportEvent).toHaveBeenNthCalledWith(2, ESQL_STEP_PREVIEW_EVENT_TYPE, {
      action: 'navigated',
      step_index: 2,
      step_count: 4,
    });
  });

  it('does not throw when the event type is not registered', () => {
    const reportEvent = jest.fn(() => {
      throw new Error('not registered');
    });

    expect(() =>
      reportStepPreviewEvent({ reportEvent }, { action: 'navigated', stepIndex: 0, stepCount: 2 })
    ).not.toThrow();
  });
});
