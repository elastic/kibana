/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import { METRIC_TYPE } from '@kbn/analytics';
import { usageCollectionService } from '../../services/kibana_services';
import { logger } from '../../services/logger';
import { DASHBOARD_UI_METRIC_ID } from '../../utils/telemetry_constants';

export const reportPanelsRemoved = (panelTypes: readonly string[]): void => {
  if (panelTypes.length === 0) return;

  try {
    usageCollectionService?.reportUiCounter(
      DASHBOARD_UI_METRIC_ID,
      METRIC_TYPE.COUNT,
      panelTypes.map((panelType) => `${panelType}:panel_remove`)
    );
  } catch (error) {
    logger.warn(`Failed to report panels removed: ${error}`);
  }
};
