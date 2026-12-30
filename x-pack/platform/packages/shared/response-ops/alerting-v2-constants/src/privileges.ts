/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * API privilege identifiers registered by the Universal Alerting (`alerting_v2`)
 * features. Shared so other plugins can guard routes that delegate to
 * Universal Alerting APIs without mirroring string literals.
 */
export const ALERTING_V2_API_PRIVILEGES = {
  rules: {
    read: 'read_alerting-v2-rules',
    write: 'manage_alerting-v2-rules',
  },
  alerts: {
    read: 'read_alerting-v2-alerts',
    write: 'manage_alerting-v2-alerts',
  },
  actionPolicies: {
    read: 'read_alerting-v2-action-policies',
    write: 'manage_alerting-v2-action-policies',
  },
  executionHistory: {
    read: 'read_alerting-v2-execution-history',
  },
} as const;
