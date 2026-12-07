/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Status,
  external_api_detection_engine_SignalIds as AlertIds,
  external_api_detection_engine_ClosingReason as ClosingReason,
} from '@kbn/security-solution-detection-common';

export const setAlertStatus = ({
  alertIds,
  query,
  status,
  reason,
}: {
  alertIds?: AlertIds;
  query?: object;
  status: Status;
  reason?: ClosingReason;
}) => ({
  signal_ids: alertIds,
  query,
  status,
  reason,
});
