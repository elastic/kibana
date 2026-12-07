/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { external_api_detection_engine_SignalIds as AlertIds } from '@kbn/security-solution-detection-common';

export const getQueryAlertIds = (alertIds: AlertIds) => ({
  query: {
    terms: {
      _id: alertIds,
    },
  },
});
