/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { bulkUnsnoozeAlertsBodySchema } from './schemas/latest';
export { bulkUnsnoozeAlertsBodySchema as bulkUnsnoozeAlertsBodySchemaV1 } from './schemas/v1';

export type {
  BulkUnsnoozeAlertsRequestBody,
  BulkSnoozeUnsnoozeAlertErrorResponse,
  BulkSnoozeUnsnoozeAlertsResponse,
} from './types/latest';
export type {
  BulkUnsnoozeAlertsRequestBody as BulkUnsnoozeAlertsRequestBodyV1,
  BulkSnoozeUnsnoozeAlertErrorResponse as BulkSnoozeUnsnoozeAlertErrorResponseV1,
  BulkSnoozeUnsnoozeAlertsResponse as BulkSnoozeUnsnoozeAlertsResponseV1,
} from './types/v1';
