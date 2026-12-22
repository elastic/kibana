/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const EXECUTION_RUN_AS_MODES = ['owner', 'initiator', 'service_account'] as const;

export interface ExecutionIdentityFilters {
  ranAsProfileUid?: string;
  ranAsServiceAccountId?: string;
  runAsMode?: (typeof EXECUTION_RUN_AS_MODES)[number];
}
