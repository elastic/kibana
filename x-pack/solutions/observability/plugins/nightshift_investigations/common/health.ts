/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type HealthStatus = 'healthy' | 'warning' | 'error' | 'unverified';
export type ServerHealthArea =
  | 'infrastructure'
  | 'automations'
  | 'model'
  | 'connectors'
  | 'alert_triggers';
export type HealthArea = ServerHealthArea | 'detection';
export type HealthFix = 'repair' | 'configure' | 'none';

export interface HealthCheck {
  area: HealthArea;
  status: HealthStatus;
  item: string;
  reason: string;
  fix: HealthFix;
  automationId?: string;
}

export interface HealthSummary {
  automations: number;
  enabledAutomations: number;
  alertTriggeredAutomations: number;
  connectorReferences: number;
}

export interface NightshiftHealth {
  status: HealthStatus;
  checks: HealthCheck[];
  summary?: HealthSummary;
}

export const HEALTH_STATUS_SEVERITY: Record<HealthStatus, number> = {
  healthy: 0,
  unverified: 1,
  warning: 2,
  error: 3,
};

export const getWorstHealthStatus = (checks: Array<{ status: HealthStatus }>): HealthStatus =>
  checks.reduce<HealthStatus>(
    (worst, { status }) =>
      HEALTH_STATUS_SEVERITY[status] > HEALTH_STATUS_SEVERITY[worst] ? status : worst,
    'healthy'
  );
