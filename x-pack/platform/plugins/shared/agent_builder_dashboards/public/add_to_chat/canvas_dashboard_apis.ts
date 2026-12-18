/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardApi } from '@kbn/dashboard-plugin/public';

/** Dashboards shown in the agent canvas, by API, with the dashboard attachment each one shows. */
export const canvasDashboards = new WeakMap<
  object,
  { dashboardApi: DashboardApi; attachmentId: string }
>();
