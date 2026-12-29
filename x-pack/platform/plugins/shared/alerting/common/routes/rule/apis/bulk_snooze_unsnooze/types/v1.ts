/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type { bulkUnsnoozeAlertsBodySchemaV1 } from '..';

export type BulkUnsnoozeAlertsRequestBody = TypeOf<typeof bulkUnsnoozeAlertsBodySchemaV1>;

export interface BulkSnoozeUnsnoozeAlertErrorResponse {
  rule_id: string;
  alert_instance_id?: string;
  message: string;
  status_code: number;
}

export interface BulkSnoozeUnsnoozeAlertsResponse {
  succeeded: Array<{
    rule_id: string;
    alert_instance_ids: string[];
  }>;
  errors: BulkSnoozeUnsnoozeAlertErrorResponse[];
}
