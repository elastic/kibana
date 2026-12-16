/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type { DashboardTarget, SecurityDashboardsUrl } from './use_security_dashboards_url';
export {
  getNativeDashboardPath,
  useIsNativeDashboardsEnabled,
  useSecurityDashboardsUrl,
} from './use_security_dashboards_url';
export {
  ManagedDashboardRedirect,
  NativeDashboardRedirect,
  getGlobalStateFromUrl,
} from './native_dashboard_redirect';
