/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { logRequest } from '@kbn/as-code-utils';
import type { TransformPanelsInError } from './transform_panels_in_error';

export type TransformPanelsInOperation = 'create' | 'update' | 'sanitize';

/**
 * Logs the summary of a failed panel transform, then one structured entry per failing panel
 * so errors can be queried by `labels.panel_type`.
 */
export const logTransformPanelsInError = (
  logger: Logger,
  req: KibanaRequest,
  operation: TransformPanelsInOperation,
  level: 'warn' | 'error',
  { message, panelErrors }: TransformPanelsInError
): void => {
  logRequest(logger, req, level, message);

  panelErrors.forEach(({ type, message: panelMessage }) => {
    logger[level](
      `${req.route.method.toUpperCase()} ${req.url.pathname}: ${type}: ${panelMessage}`,
      {
        labels: {
          dashboard_operation: operation,
          panel_type: type,
        },
      }
    );
  });
};
