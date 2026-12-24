/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RetryPolicy } from '@langchain/langgraph';

/** Same values as the dashboards graph's LLM nodes (dashboards/task/agent/constants.ts RETRY_POLICY). */
export const RETRY_POLICY: RetryPolicy = { initialInterval: 1000, maxAttempts: 8, jitter: true };
