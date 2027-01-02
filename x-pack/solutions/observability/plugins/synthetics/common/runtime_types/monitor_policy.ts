/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MonitorTypeEnum } from './monitor_management/monitor_configs';

export const MINIMUM_INTERVAL_MONITOR_TYPES = [
  MonitorTypeEnum.ICMP,
  MonitorTypeEnum.TCP,
  MonitorTypeEnum.HTTP,
  MonitorTypeEnum.BROWSER,
] as const;

export type MinimumIntervalMonitorType = (typeof MINIMUM_INTERVAL_MONITOR_TYPES)[number];

/** Minimum check interval in seconds per monitor type, `0` or unset means no minimum. */
export type MinimumCheckIntervals = Partial<Record<MonitorTypeEnum, number>>;

export interface MonitorPolicy {
  allowedMonitorTypes: string[];
  minimumCheckIntervals: MinimumCheckIntervals;
  spaces: string[];
}
