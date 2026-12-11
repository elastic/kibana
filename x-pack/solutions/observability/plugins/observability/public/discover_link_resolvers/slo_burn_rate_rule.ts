/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';

/** Opens the SLO's data view. */
export const resolveSloBurnRateTarget: AlertDiscoverLinkResolver = ({
  'slo.dataViewId': dataViewId,
}) => (typeof dataViewId === 'string' ? { locatorParams: { dataViewId } } : undefined);
