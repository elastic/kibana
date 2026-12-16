/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Id prefixes of the Elastic-managed `[Elastic Security]` dashboards. The installed saved object
 * id is `<prefix>-<spaceId>`.
 */
export const SECURITY_MANAGED_DASHBOARD_ID_PREFIXES = {
  detectionResponse: 'security-detection-response',
  overview: 'security-overview',
  ruleMonitoring: 'security-detection-rule-monitoring',
} as const;

export type SecurityManagedDashboard = keyof typeof SECURITY_MANAGED_DASHBOARD_ID_PREFIXES;

/** Returns the saved object id of a managed Security dashboard in the given space. */
export const getSecurityManagedDashboardId = (
  dashboard: SecurityManagedDashboard,
  spaceId: string
): string => `${SECURITY_MANAGED_DASHBOARD_ID_PREFIXES[dashboard]}-${spaceId}`;
