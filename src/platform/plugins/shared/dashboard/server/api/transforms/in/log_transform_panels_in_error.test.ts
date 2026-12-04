/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaRequest } from '@kbn/core/server';
import { logTransformPanelsInError } from './log_transform_panels_in_error';
import { TransformPanelInError, TransformPanelsInError } from './transform_panels_in_error';

const req = {
  route: { method: 'post' },
  url: { pathname: '/api/dashboards' },
} as unknown as KibanaRequest;

describe('logTransformPanelsInError', () => {
  it('logs the summary and one structured entry per failing panel', () => {
    const logger = loggerMock.create();
    const error = new TransformPanelsInError('Unable to transform 2 panels', [
      new TransformPanelInError('Validation error: bad', 'lens', {}, 'panel-1'),
      new TransformPanelInError('Transform error: worse', 'markdown', {}),
    ]);

    logTransformPanelsInError(logger, req, 'create', 'warn', error);

    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenNthCalledWith(
      1,
      'POST /api/dashboards: Unable to transform 2 panels'
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      2,
      'POST /api/dashboards: lens: Validation error: bad',
      { labels: { dashboard_operation: 'create', panel_type: 'lens' } }
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      3,
      'POST /api/dashboards: markdown: Transform error: worse',
      { labels: { dashboard_operation: 'create', panel_type: 'markdown' } }
    );
  });

  it('uses the given log level', () => {
    const logger = loggerMock.create();
    const error = new TransformPanelsInError('Unable to transform 1 panels', [
      new TransformPanelInError('bad', 'lens', {}, 'p'),
    ]);

    logTransformPanelsInError(logger, req, 'sanitize', 'error', error);

    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
