/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** An integration an automation needs before it can run as configured. */
export type AutomationRequirement = 'slack' | 'github';

export type ConnectionStatus =
  | 'loading'
  | 'unavailable'
  | 'disconnected'
  | 'needsChannels'
  | 'connected';

export interface ConnectionState {
  readonly id: AutomationRequirement;
  readonly status: ConnectionStatus;
  /** Short status line, such as the workspace name and channel count. */
  readonly detail?: string;
}
