/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  InboundRateLimitBudgetConfig,
  InboundRateLimitConfig,
  InboundRateLimitDecision,
} from './src/inbound_rate_limiter';
export { InboundRateLimiter } from './src/inbound_rate_limiter';
export type { InboundAdmissionConfig, InboundAdmissionDecision } from './src/inbound_admission';
export { InboundAdmission } from './src/inbound_admission';
