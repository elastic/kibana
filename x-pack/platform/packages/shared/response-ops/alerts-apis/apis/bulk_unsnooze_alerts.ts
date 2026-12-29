/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';
import { INTERNAL_BASE_ALERTING_API_PATH } from '../constants';
import type { BulkSnoozeUnsnoozeAlertsResponse, BulkSnoozeUnsnoozeAlertsRule } from '../types';

export interface BulkUnsnoozeAlertsParams {
  rules: BulkSnoozeUnsnoozeAlertsRule[];
  http: HttpStart;
}

export const bulkUnsnoozeAlerts = ({
  rules,
  http,
}: BulkUnsnoozeAlertsParams): Promise<BulkSnoozeUnsnoozeAlertsResponse> => {
  return http.post<BulkSnoozeUnsnoozeAlertsResponse>(
    `${INTERNAL_BASE_ALERTING_API_PATH}/alerts/_bulk_unsnooze`,
    {
      body: JSON.stringify({ rules }),
    }
  );
};
