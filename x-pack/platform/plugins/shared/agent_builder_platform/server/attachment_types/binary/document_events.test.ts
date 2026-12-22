/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { analyticsServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  AGENT_BUILDER_EVENT_TYPES,
  type ReportDocumentReadParams,
} from '@kbn/agent-builder-common';
import { createReportDocumentRead } from './document_events';

const params: ReportDocumentReadParams = {
  outcome: 'success',
  mime_type: 'application/pdf',
  file_size: 1024,
  duration_ms: 10,
  text_length: 500,
};

describe('createReportDocumentRead', () => {
  it('reports the DocumentRead event', () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    const reportDocumentRead = createReportDocumentRead({ analytics, logger: loggerMock.create() });

    reportDocumentRead(params);

    expect(analytics.reportEvent).toHaveBeenCalledWith(
      AGENT_BUILDER_EVENT_TYPES.DocumentRead,
      params
    );
  });

  it('does not throw when reporting fails', () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    analytics.reportEvent.mockImplementation(() => {
      throw new Error('event type not registered');
    });
    const logger = loggerMock.create();
    const reportDocumentRead = createReportDocumentRead({ analytics, logger });

    expect(() => reportDocumentRead(params)).not.toThrow();
    expect(logger.debug).toHaveBeenCalled();
  });
});
